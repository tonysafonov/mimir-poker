"""POST /api/reports/spot-tree with `under`: one street of line levels under a leaf
(app/reports/spot_tree.py "Line levels"; spec docs/specs/MODERN-UI.md "Spots" › "Lines").

Mimir Poker's own analytics, not checked against Hand2Note: the tests pin what the map promises.
Groups add up to the leaf and lines to their group, every node's steps give its hands on the
Reports, ids are stable, each rate is the node's hands over its prefix's (the field's prefix
counting lines the player never took), thin lines merge into a `more` that opens, and a request
without `under` answers the base tree exactly as before.
"""

from __future__ import annotations

import hashlib
import json
import time
from pathlib import Path
from unittest.mock import patch

import duckdb
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

import app.db as app_db
from app import data_generation
from app.api import spot_tree as api
from app.api.import_hands import _process_hands, reset_import_cache
from app.db import init_schema
from app.h2n import lines as street_lines
from app.heroes import invalidate_hero_cache
from app.reports import chain as chain_mod
from app.reports import responses
from app.reports import spot_tree as st
from app.reports.chain import CHAIN

GG = Path(__file__).parent / "fixtures" / "ggpoker"
TOURNAMENT_FILES = ("tournament_basic", "tournament_headers", "tournament_allin_ev",
                    "tournament_short_stacks")
NO_MERGE = {"min_hands": 0, "max_rows": 10_000}


def _app() -> TestClient:
    app = FastAPI()
    app.include_router(api.router, prefix="/api")
    return TestClient(app)


def _clear() -> None:
    chain_mod.clear_cache()
    responses.clear_cache()


def _post(client, **body):
    return client.post("/api/reports/spot-tree", json={"workspace_id": 1, **body})


def _tree(client, **body) -> dict:
    r = _post(client, **body)
    assert r.status_code == 200, r.text
    return r.json()


def _kids(nodes: list[dict], parent) -> list[dict]:
    return [n for n in nodes if n["parent"] == parent]


def _leaves(tree: dict) -> list[dict]:
    """Leaves a street opens under, most hands first."""
    parents = {n["parent"] for n in tree["nodes"]}
    return sorted((n for n in tree["nodes"] if n["id"] not in parents and n["steps"] is not None
                   and n["keys"].get("pot") != "no_flop"), key=lambda n: -n["hands"])


def _groups(sub: dict) -> list[dict]:
    return [n for n in sub["nodes"] if n["dim"].endswith("_first")]


def _lines(sub: dict) -> list[dict]:
    return [n for n in sub["nodes"] if n["dim"].endswith("_line")]


def _res(db, hero, steps):
    return chain_mod.resolve(db, 1, hero, CHAIN.validate_python(steps))


# ── the 20k fixture ──────────────────────────────────────────────────────


@pytest.fixture(scope="module")
def bench_db(bench_db_copy):
    conn = bench_db_copy("processed_20k")
    yield conn
    conn.close()
    invalidate_hero_cache()


@pytest.fixture
def client(bench_db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", bench_db)
    invalidate_hero_cache()
    _clear()
    yield _app()
    _clear()


@pytest.fixture(scope="module")
def hero(bench_db):
    return bench_db.execute("SELECT id FROM players WHERE username = 'Hero'").fetchone()[0]


@pytest.fixture
def pot_leaf(client) -> dict:
    """The biggest leaf of the default pot tree."""
    return _leaves(_tree(client, view="pot", field=False))[0]


@pytest.fixture
def start_leaf(client) -> dict:
    return _leaves(_tree(client, view="start", field=False))[0]


def _turn_under(client, leaf: dict) -> dict:
    """`under` of the turn below the flop line with the most hands that goes on."""
    flop = _tree(client, view="pot", under=leaf["keys"], field=False)
    going = [n for n in _lines(flop) if n["key"] != "more" and not n["key"].endswith(("F", "f"))]
    return max(going, key=lambda n: n["hands"])["keys"]


# ── without `under` ──────────────────────────────────────────────────────


def _rounded(x):
    if isinstance(x, float):
        return round(x, 2)
    if isinstance(x, dict):
        return {k: _rounded(v) for k, v in x.items()}
    if isinstance(x, list):
        return [_rounded(v) for v in x]
    return x


# The synthetic 20k fixture replaces the old hand set in v40. Pin each base
# tree without line levels, including its field estimates. Round to two decimals
# and omit the echoed null "under" just as for the earlier fixture.
BASE_DIGESTS = {
    '{"view": "start"}': "47cd05e1e6709749",
    '{"view": "pot"}': "5278d54bebb8b56e",
    '{"norm": {"min_node_hands": 100, "min_player_hands": 50}, "view": "pot"}': "5592dd5241d17a0b",
    '{"dims": ["stack", "vs"], "norm": {}, "view": "start"}': "f61f3b9c5e80c091",
}


@pytest.mark.parametrize("body", list(BASE_DIGESTS))
def test_without_under_the_default_trees_are_unchanged(client, body):
    t = _tree(client, **json.loads(body))
    assert t.pop("under") is None
    assert all("rate" not in n and "first" not in n for n in t["nodes"])
    text = json.dumps(_rounded(t), sort_keys=True, separators=(",", ":"))
    assert hashlib.sha256(text.encode()).hexdigest()[:16] == BASE_DIGESTS[body]
    _clear()
    again = _tree(client, **json.loads(body), under=None, lines={"min_hands": 1})
    again.pop("under")
    assert again == t


# ── additivity, steps, ids ───────────────────────────────────────────────


def _check_additive(sub: dict, parent: dict) -> None:
    groups = _groups(sub)
    assert groups and {g["parent"] for g in groups} == {parent["id"]}
    assert sum(g["hands"] for g in groups) == parent["hands"]
    assert sum(g["contribution_bb100"] for g in groups) == pytest.approx(
        parent["contribution_bb100"], abs=1e-2)
    assert sum(g["share"] for g in groups) == pytest.approx(parent["share"], abs=1e-5)
    for g in groups:
        kids = _kids(sub["nodes"], g["id"])
        if g["key"] in ("A", "none", "other"):
            assert kids == []
            continue
        assert kids, g["id"]
        assert sum(k["hands"] for k in kids) == g["hands"], g["id"]
        assert sum(k["contribution_bb100"] for k in kids) == pytest.approx(
            g["contribution_bb100"], abs=1e-2)


def test_flop_groups_sum_to_the_leaf_and_lines_to_their_group(client, pot_leaf):
    sub = _tree(client, view="pot", under=pot_leaf["keys"])
    assert sub["under"] == pot_leaf["keys"]
    assert sub["total_hands"] > 19_000 and sub["unstored_hands"] == 0
    _check_additive(sub, pot_leaf)
    assert {n["dim"] for n in sub["nodes"]} == {"flop_first", "flop_line"}


def test_turn_groups_sum_to_the_flop_line(client, pot_leaf):
    under = _turn_under(client, pot_leaf)
    flop = _tree(client, view="pot", under=pot_leaf["keys"], field=False)
    parent = next(n for n in flop["nodes"] if n["keys"] == under)
    sub = _tree(client, view="pot", under=under, field=False)
    _check_additive(sub, parent)
    assert {n["dim"] for n in sub["nodes"]} == {"turn_first", "turn_line"}


def test_preflop_groups_sum_to_the_start_leaf(client, start_leaf):
    sub = _tree(client, view="start", under=start_leaf["keys"], field=False)
    _check_additive(sub, start_leaf)
    assert {g["key"] for g in _groups(sub)} <= {"F", "C", "R", "X", "none", "other"}


def test_each_nodes_steps_give_its_hands(client, bench_db, hero, pot_leaf, start_leaf):
    subs = [_tree(client, view="pot", under=pot_leaf["keys"], field=False),
            _tree(client, view="pot", under=_turn_under(client, pot_leaf), field=False),
            _tree(client, view="start", under=start_leaf["keys"], field=False)]
    done = 0
    for sub in subs:
        for n in sub["nodes"]:
            if n["key"] == "other":
                assert n["steps"] is None
                continue
            steps = n["steps"]
            assert steps[-1]["k"] == "sline"
            assert _res(bench_db, hero, steps).n_cases == n["hands"], n["id"]
            done += 1
    # the start view's chain opens with the hand-start row
    assert subs[2]["nodes"][0]["steps"][0]["k"] == "faced"
    assert done >= 20


def test_ids_are_the_parents_and_stable(client, pot_leaf):
    under = _turn_under(client, pot_leaf)
    a = _tree(client, view="pot", under=under)
    _clear()
    b = _tree(client, view="pot", under=under)
    assert a == b
    base = "/".join([pot_leaf["id"], under["flop_first"], under["flop_line"]])
    for n in a["nodes"]:
        assert n["id"] == f"{n['parent']}/{n['key']}"
        if n["dim"] == "turn_first":
            assert n["parent"] == base
            assert n["keys"] == {**under, "turn_first": n["key"]}
        else:
            assert n["keys"]["turn_line"] == n["key"]
        assert n["label"] in (n["key"], "Other", "Other lines")


# ── rates ────────────────────────────────────────────────────────────────


def _expected_opps(key: str, keys: dict[str, int]) -> int:
    """The hands of the keys sharing the node's prefix (module docstring of spot_tree)."""
    of = key[:-1]
    you = key[-1].isupper()
    return sum(n for k, n in keys.items()
               if k.startswith(of) and (not you or (len(k) > len(of) and k[len(of)].isupper())))


@pytest.mark.parametrize("street", ["flop", "turn", "preflop"])
def test_a_rate_is_the_node_over_its_prefix(client, pot_leaf, start_leaf, street):
    if street == "preflop":
        view, under = "start", start_leaf["keys"]
    else:
        view = "pot"
        under = pot_leaf["keys"] if street == "flop" else _turn_under(client, pot_leaf)
    sub = _tree(client, view=view, under=under, lines=NO_MERGE)
    lines = {n["key"]: n["hands"] for n in _lines(sub)}
    rated = with_field = 0
    for n in sub["nodes"]:
        r = n["rate"]
        if n["key"] in ("A", "none", "other", "more"):
            assert r is None
            continue
        assert r["hits"] == n["hands"]
        assert r["opps"] == _expected_opps(n["key"], lines), n["id"]
        assert r["who"] == ("you" if n["key"][-1].isupper() else "they")
        assert r["of"] == ("" if n["key"][:-1] in ("", "m") else n["key"][:-1])
        with_field += r["field"] is not None
        if n["dim"].endswith("_line"):
            group = next(g for g in sub["nodes"] if g["id"] == n["parent"])
            assert n["first"] == group["rate"]
        rated += 1
    assert rated >= 5 and with_field >= rated // 2
    # rates are computed before the merge
    merged = _tree(client, view=view, under=under)
    by_id = {n["id"]: n for n in sub["nodes"]}
    for n in merged["nodes"]:
        if n["key"] != "more":
            assert n["rate"] == by_id[n["id"]]["rate"]


def _display_counts(rows, street: str) -> dict[tuple, dict[str, int]]:
    out: dict[tuple, dict[str, int]] = {}
    for *c, raw, n in rows:
        key = street_lines.display_line(street, raw) if raw else None
        if key and key not in ("A", "none"):
            by = out.setdefault(tuple(c), {})
            by[key] = by.get(key, 0) + n
    return out


def test_the_fields_prefix_counts_lines_the_player_never_took(client, bench_db, hero):
    """The field's sample of each rate, counted here from its raw rows: over the hero's cohorts,
    every field key with the prefix, the ones he never took included."""
    res = _res(bench_db, hero, [])
    cohort = st.COHORT_CASH
    cols = ", ".join(cohort)
    widened = 0
    for leaf in _leaves(_tree(client, view="pot", field=False))[:8]:
        under = leaf["keys"]
        pred = st.node_pred(under)[0]
        sub = _tree(client, view="pot", under=under, lines=NO_MERGE)
        mine = _display_counts(bench_db.execute(
            f"SELECT {cols}, hp.line_flop, COUNT(*) {st.ROWS_FROM} WHERE {res.where}{pred} "
            "GROUP BY ALL", [*res.params, *under.values()]).fetchall(), "flop")
        others = st.others_scope(bench_db, res, cohort, set(mine))
        field = _display_counts(bench_db.execute(
            f"SELECT {cols}, hp.line_flop, COUNT(*) {st.ROWS_FROM} WHERE {others.where}{pred} "
            "GROUP BY ALL", [*others.params, *under.values()]).fetchall(), "flop")
        mine_keys = {k for by in mine.values() for k in by}
        field_only = {k for by in field.values() for k in by} - mine_keys
        for n in sub["nodes"]:
            if n["rate"] is None:
                continue
            key = n["key"]
            want = sum(_expected_opps(key, field[c]) for c, by in mine.items()
                       if c in field and _expected_opps(key, by))
            got = n["rate"]["field"]
            assert (got["opps"] if got else 0) == want, n["id"]
            if got and any(k.startswith(key[:-1]) for k in field_only):
                widened += 1
    assert widened, "the fixture's field took lines the hero never did"


# ── thin lines ───────────────────────────────────────────────────────────


def test_more_is_a_leaf_that_opens_and_keep_reproduces_the_merge(client, bench_db, hero,
                                                                    pot_leaf):
    under = pot_leaf["keys"]
    sub = _tree(client, view="pot", under=under)
    more = [n for n in sub["nodes"] if n["key"] == "more"]
    assert more, "the biggest leaf's flop has thin lines"
    full = _tree(client, view="pot", under=under, lines=NO_MERGE)
    for m in more:
        assert m["rate"] is None and m["label"] == "Other lines"
        assert _kids(sub["nodes"], m["id"]) == []
        merged = m["steps"][-1]["v"]
        assert len(merged) >= 2
        assert _res(bench_db, hero, m["steps"]).n_cases == m["hands"]
        assert sum(n["hands"] for n in full["nodes"] if n["parent"] == m["parent"]
                   and n["key"] in merged) == m["hands"]
        assert _post(client, view="pot", under=m["keys"]).status_code == 422
    for g in _groups(sub):
        kept = [n for n in _kids(sub["nodes"], g["id"]) if n["key"] != "more"]
        assert len(kept) <= st.LINE_MAX_ROWS
        if any(n["key"] == "more" for n in _kids(sub["nodes"], g["id"])):
            # thin lines merged, or every kept one is thin and only the cap merged
            thin = [n["hands"] < st.LINE_MIN_HANDS for n in kept]
            assert not any(thin) or (all(thin) and len(kept) == st.LINE_MAX_ROWS)
        assert [n["key"] for n in _kids(sub["nodes"], g["id"])] != ["more"]
    keep = [n["key"] for n in _lines(sub) if n["key"] != "more"]
    again = _tree(client, view="pot", under=under, lines={"keep": keep, "min_hands": 10 ** 6})
    assert [(n["id"], n["hands"]) for n in again["nodes"]] == [
        (n["id"], n["hands"]) for n in sub["nodes"]]


def test_one_thin_line_alone_stays_itself():
    lines = [("XbC", 500.0), ("XbF", 400.0), ("XbRc", 3.0)]
    assert st._merged(lines, st.LineRules()) == set()
    assert st._merged([*lines, ("XbRf", 2.0)], st.LineRules()) == {"XbRc", "XbRf"}
    assert st._merged(lines, st.LineRules(keep=["XbC"])) == {"XbF", "XbRc"}
    many = [(f"k{i}", 100.0 - i) for i in range(14)]
    assert st._merged(many, st.LineRules()) == {"k12", "k13"}
    # every line thin: the group is their sum, an "Other lines" alone under it says nothing
    assert st._merged([("bRc", 15.0), ("bRf", 12.0)], st.LineRules()) == set()
    thin = [(f"k{i}", 10.0) for i in range(14)]
    assert st._merged(thin, st.LineRules()) == {"k12", "k13"}


# ── what `under` may name ────────────────────────────────────────────────


@pytest.mark.parametrize("last", ["XbF", "xBf", "A", "more", "other"])
def test_nothing_opens_under_a_line_that_ends(client, pot_leaf, last):
    under = {**pot_leaf["keys"], "flop_line": last}
    assert _post(client, view="pot", under=under).status_code == 422


def test_a_multiway_fold_opens_the_next_street():
    # someone all in may still be in the hand after everyone else folded
    assert not st._line_ends("mbRf") and not st._line_ends("mxBf")
    assert st._line_ends("xBf") and st._line_ends("mXbF") and st._line_ends("bRf")


def test_no_street_after_the_river(client, pot_leaf):
    under = {**pot_leaf["keys"], "flop_line": "XbC", "turn_line": "Xx", "river_line": "XbC"}
    assert _post(client, view="pot", under=under).status_code == 422
    under.pop("river_line")
    assert _post(client, view="pot", under=under, field=False).status_code == 200


LEAF = {"pot": "single_raised", "role": "raiser", "place": "ip", "pair": "BTN_vs_BB"}


@pytest.mark.parametrize("body", [
    {"view": "pot", "under": {**LEAF, "pos": "BTN"}},                       # not a pot level
    {"view": "pot", "dims": ["role"], "under": LEAF},                       # not in the dims
    {"view": "pot", "under": {"pot": "single_raised", "role": "raiser"}},   # not a leaf
    {"view": "pot", "under": {"role": "raiser", "place": "ip", "pair": "BTN_vs_BB"}},  # no top
    {"view": "pot", "under": {**LEAF, "pair": "other"}},
    {"view": "pot", "under": {"pot": "no_flop"}},
    {"view": "pot", "under": {**LEAF, "pot": "five_bet"}},
    {"view": "pot", "under": {**LEAF, "place": "behind"}},
    {"view": "pot", "under": {**LEAF, "pair": "BTN"}},
    {"view": "pot", "under": {**LEAF, "pair": "zz_vs_yy"}},
    {"view": "pot", "under": {**LEAF, "pair": "BTN_vs_zz"}},
    {"view": "start", "under": {"spot": "unopened", "pos": "zz"}},
    {"view": "start", "under": {"spot": "open_raise", "pos": "BB", "raiser": "zz"}},
    {"view": "pot", "under": {**LEAF, "flop_line": "XQ"}},
    {"view": "pot", "under": {**LEAF, "flop_line": "X*"}},
    {"view": "pot", "under": {**LEAF, "flop_line": "none"}},
    {"view": "pot", "under": {**LEAF, "flop_first": "B", "flop_line": "XbC"}},
    {"view": "pot", "under": {**LEAF, "flop_first": "X"}},
    {"view": "pot", "under": {**LEAF, "turn_line": "XbC"}},                 # skips the flop
    {"view": "pot", "under": {**LEAF, "preflop_line": "R"}},                # not a pot street
    {"view": "start", "under": {"spot": "unopened", "pos": "BTN", "preflop_line": "R"}},
    {"view": "start", "under": {"spot": "unopened", "pos": "BTN", "flop_line": "XbC"}},
    {"view": "start", "under": {"spot": "unopened"}},                       # not a leaf
    {"view": "start", "under": {"spot": "open_raise", "pos": "BB"}},        # raiser missing
    {"view": "start", "under": {"spot": "other"}},
    {"view": "pot", "under": LEAF, "lines": {"max_rows": 0}},
])
def test_bad_under_is_422(client, body):
    assert _post(client, **body).status_code == 422


def test_a_level_skipped_under_the_top_is_no_part_of_the_leaf(client):
    # an unopened hand has no raiser: its leaf is spot + pos
    t = _tree(client, view="start", under={"spot": "unopened", "pos": "BTN"}, field=False)
    assert t["nodes"] and _groups(t)[0]["parent"] == "unopened/BTN"


# ── other dims, formats, rules ───────────────────────────────────────────


def test_under_a_vs_leaf(client, bench_db, hero):
    base = _tree(client, view="pot", dims=["vs"], field=False)
    leaf = _leaves(base)[0]
    assert "vs" in leaf["keys"]
    sub = _tree(client, view="pot", dims=["vs"], under=leaf["keys"])
    _check_additive(sub, leaf)
    big = max(_lines(sub), key=lambda n: n["hands"])
    assert _res(bench_db, hero, big["steps"]).n_cases == big["hands"]


def test_no_norm_no_gain_no_actions_at_the_line_levels(client, pot_leaf):
    sub = _tree(client, view="pot", under=pot_leaf["keys"],
                norm={"min_player_hands": 1, "min_node_hands": 1})
    assert sub["norm"] is None and sub["cohort"] is None and sub["norm_source"] == "none"
    assert sub["overlaps"] == [] and sub["ev_bb100"] is None
    for n in sub["nodes"]:
        assert n["norm"] is None and n["gain_bb100"] is None and n["gain_ci"] is None
        assert n["actions"] == [] and n["group"] is None


def test_no_field_without_field(client, pot_leaf):
    sub = _tree(client, view="pot", under=pot_leaf["keys"], field=False)
    assert all(n["rate"] is None or n["rate"]["field"] is None for n in sub["nodes"])


def test_a_chain_on_cards_has_no_field_at_the_line_levels(client, pot_leaf):
    sub = _tree(client, view="pot", under=pot_leaf["keys"],
                chain=[{"k": "known"}])
    assert sub["blocked_steps"] == ["known"]
    assert all(n["rate"] is None or n["rate"]["field"] is None for n in sub["nodes"])


def test_each_under_and_rule_is_its_own_answer(client, pot_leaf):
    a = _tree(client, view="pot", under=pot_leaf["keys"])
    b = _tree(client, view="pot", under=pot_leaf["keys"], lines=NO_MERGE)
    assert len(b["nodes"]) > len(a["nodes"])
    q = st.SpotTreeQuery(view="pot", under=pot_leaf["keys"])
    assert st.tree_kind(q, [1]) != st.tree_kind(st.SpotTreeQuery(view="pot"), [1])
    with patch.object(st, "_groups", side_effect=AssertionError("computed again")):
        assert _tree(client, view="pot", under=pot_leaf["keys"]) == a


def test_a_chain_without_hands_has_no_lines(client, pot_leaf):
    sub = _tree(client, view="pot", under=pot_leaf["keys"],
                chain=[{"k": "date", "to": "1999-01-01"}])
    assert sub["nodes"] == [] and sub["total_hands"] == 0 and sub["under"] == pot_leaf["keys"]


def test_unstored_hands_are_counted_per_street_and_sit_in_other(client, bench_db, hero,
                                                                  pot_leaf):
    under = pot_leaf["keys"]
    res = _res(bench_db, hero, pot_leaf["steps"])
    picked = bench_db.execute(
        f"SELECT hp.hand_id, hp.player_id, hp.line_flop {st.ROWS_FROM} WHERE {res.where} "
        "ORDER BY hp.hand_id LIMIT 7", res.params).fetchall()
    try:
        for hid, pid, _line in picked:
            bench_db.execute("UPDATE hand_players SET line_flop = NULL WHERE hand_id = ? "
                             "AND player_id = ?", [hid, pid])
        _clear()
        sub = _tree(client, view="pot", under=under)
        assert sub["unstored_hands"] == 7
        other = next(n for n in sub["nodes"] if n["key"] == "other")
        assert other["hands"] == 7 and other["steps"] is None and other["rate"] is None
        assert _groups(sub)[-1]["key"] == "other"
        _check_additive(sub, pot_leaf)
        assert _tree(client, view="pot", field=False)["unstored_hands"] == 0
    finally:
        for hid, pid, line in picked:
            bench_db.execute("UPDATE hand_players SET line_flop = ? WHERE hand_id = ? "
                             "AND player_id = ?", [line, hid, pid])
        _clear()


# ── tournaments ──────────────────────────────────────────────────────────


@pytest.fixture(scope="module")
def mixed_db():
    reset_import_cache()
    invalidate_hero_cache()
    data_generation.bump()
    conn = duckdb.connect(":memory:")
    init_schema(conn)
    conn.execute("INSERT INTO hero_accounts (workspace_id, site_id, username, source) "
                 "VALUES (1, 1, 'Hero', 'manual')")
    texts = [(GG / f"{n}.txt").read_text(encoding="utf-8")
             for n in ("sample", "h2n_parity_r1", *TOURNAMENT_FILES)]
    with patch("app.api.import_hands._calc_equity", None):
        _process_hands(conn, texts, 1)
    yield conn
    conn.close()
    invalidate_hero_cache()


@pytest.fixture
def mixed(mixed_db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", mixed_db)
    invalidate_hero_cache()
    _clear()
    yield _app()
    _clear()


@pytest.mark.parametrize("view", ["start", "pot"])
def test_tournament_lines_read_tournament_rows(mixed, mixed_db, view):
    t = _tree(mixed, session_type="tournament", view=view, field=False)
    leaf = _leaves(t)[0]
    assert "stack" in leaf["keys"]
    sub = _tree(mixed, session_type="tournament", view=view, under=leaf["keys"])
    _check_additive(sub, leaf)
    hero = mixed_db.execute("SELECT id FROM players WHERE username = 'Hero'").fetchone()[0]
    for n in sub["nodes"]:
        if n["steps"] is not None:
            res = chain_mod.resolve(mixed_db, 1, hero, CHAIN.validate_python(n["steps"]),
                                    session="tournament")
            assert res.n_cases == n["hands"], n["id"]
    # cash keys under a tournament leaf: the stack level makes it no leaf of the cash tree
    assert _post(mixed, view=view, under=leaf["keys"]).status_code == 422


# ── speed ────────────────────────────────────────────────────────────────


@pytest.mark.perf
def test_a_street_reads_fast_cold(client, pot_leaf, capsys):
    """Cold (no chain, no response cache), field and norm asked, the biggest pot leaf: within
    400 ms on the 20k fixture. The base tree is measured for reference."""
    body = {"view": "pot", "norm": {}}

    def cold(**extra) -> float:
        _clear()
        t0 = time.perf_counter()
        _tree(client, **body, **extra)
        return (time.perf_counter() - t0) * 1000.0

    base = min(cold() for _ in range(3))
    flop = min(cold(under=pot_leaf["keys"]) for _ in range(3))
    turn = min(cold(under=_turn_under(client, pot_leaf)) for _ in range(3))
    with capsys.disabled():
        print(f"\nspot tree cold: base {base:.0f} ms, flop under {pot_leaf['id']} {flop:.0f} ms "
              f"({pot_leaf['hands']} hands), turn {turn:.0f} ms")
    assert flop <= 400 and turn <= 400
