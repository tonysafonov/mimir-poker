"""POST /api/reports/spot-lines for a line node: the player's bets on the node's last street
(app/reports/spot_lines.py "Line nodes"; spec docs/specs/MODERN-UI.md "Spots" › "Lines").

Mimir Poker's own analytics, not checked against Hand2Note: the tests pin what the Overview's
"Your bet" promises. Each bet is read over the line through it (a called line alone would show
no folds), its fold from the line keys in SQL equals the fold the decoded sequence shows on every
row, fold and not fold add up to the prefix's hands, and the field is there.
"""

from __future__ import annotations

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

import app.db as app_db
from app.api import spot_tree as api
from app.h2n import lines as street_lines
from app.heroes import invalidate_hero_cache
from app.reports import chain as chain_mod
from app.reports import responses
from app.reports import spot_lines as sl
from app.reports.chain import CHAIN, SeqSource, fetch_seqs
from app.reports.spot_tree import ROWS_FROM

NO_MERGE = {"min_hands": 0, "max_rows": 10_000}
STREET = {"preflop": 0, "flop": 1, "turn": 2, "river": 3}


def _app() -> TestClient:
    app = FastAPI()
    app.include_router(api.router, prefix="/api")
    return TestClient(app)


def _clear() -> None:
    chain_mod.clear_cache()
    responses.clear_cache()


def _tree(client, **body) -> dict:
    r = client.post("/api/reports/spot-tree", json={"workspace_id": 1, **body})
    assert r.status_code == 200, r.text
    return r.json()


def _bets(client, **body) -> dict:
    r = client.post("/api/reports/spot-lines", json={"workspace_id": 1, **body})
    assert r.status_code == 200, r.text
    return r.json()


def _res(db, hero, steps):
    return chain_mod.resolve(db, 1, hero, CHAIN.validate_python(steps))


def _sline(street: str, keys: list[str]) -> dict:
    return {"k": "sline", "street": street, "v": keys}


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
    tree = _tree(client, view="pot", field=False)
    parents = {n["parent"] for n in tree["nodes"]}
    return max((n for n in tree["nodes"] if n["id"] not in parents and n["steps"] is not None
                and n["keys"].get("pot") != "no_flop"), key=lambda n: n["hands"])


@pytest.fixture
def flop(client, pot_leaf) -> dict:
    return _tree(client, view="pot", under=pot_leaf["keys"], field=False, lines=NO_MERGE)


@pytest.fixture
def single_raised_flop(client) -> dict:
    """Pool positions so both leading bets and raises over a lead are represented."""
    return _tree(client, view="pot", dims=[], under={"pot": "single_raised"},
                 field=False, lines=NO_MERGE)


def _node(sub: dict, key: str) -> dict:
    return next(n for n in sub["nodes"] if n["key"] == key)


def _with_bets(sub: dict) -> list[dict]:
    """Group and line nodes whose key holds a bet or raise of the player."""
    return [n for n in sub["nodes"] if n["key"] not in ("A", "none", "other", "more")
            and any(t in "BR" for t in n["key"])]


def _street_of(node: dict) -> str:
    return node["dim"].rsplit("_", 1)[0]


# ── the pure parts ───────────────────────────────────────────────────────


@pytest.mark.parametrize("key, want", [
    ("xBrRc", [("xB", 1), ("xBrR", 2)]),
    ("mXbR", [("mXbR", 2)]),
    ("XbC", []),
    ("RrRc", [("R", 1), ("RrR", 2)]),
    ("bR", [("bR", 1)]),
    ("Xx", []),
])
def test_bet_prefixes(key, want):
    assert sl.bet_prefixes(key) == want


@pytest.mark.parametrize("node, want", [
    ({"pot": "single_raised", "flop_first": "xB"}, ("flop", "xB", True, ())),
    ({"pot": "single_raised", "flop_first": "X", "flop_line": "XbR"},
     ("flop", "XbR", False, ())),
    ({"pot": "single_raised", "flop_line": "XbC", "turn_first": "mxB"},
     ("turn", "mxB", True, (("flop", "XbC"),))),
    ({"pot": "single_raised", "flop_line": "Xx", "turn_line": "xBc", "river_first": "B"},
     ("river", "B", True, (("flop", "Xx"), ("turn", "xBc")))),
])
def test_node_lines(node, want):
    at = sl.node_lines("pot", node)
    assert (at.street, at.key, at.group, at.open) == want
    assert at.levels == {"pot": "single_raised"}


def test_a_node_without_line_levels_has_none():
    assert sl.node_lines("pot", {"pot": "single_raised", "role": "raiser"}) is None


# ── requests ─────────────────────────────────────────────────────────────


@pytest.mark.parametrize("node", [
    {"pot": "single_raised", "turn_line": "XbC"},                       # skips the flop
    {"pot": "single_raised", "flop_first": "xB", "turn_first": "X"},   # under a group
    {"pot": "single_raised", "flop_line": "XbF", "turn_first": "X"},   # under a fold
    {"pot": "single_raised", "flop_line": "xBf", "turn_first": "X"},   # everyone folded
    {"pot": "single_raised", "flop_line": "xB*"},                      # a prefix
    {"pot": "single_raised", "flop_first": "xBc"},                     # no group
    {"pot": "single_raised", "flop_first": "xB", "flop_line": "XbC"},  # not its group
    {"pot": "single_raised", "flop_line": "XFb"},                      # no line
    {"pot": "single_raised", "flop_line": "none"},                     # preflop's
    {"pot": "single_raised", "preflop_first": "R"},                    # the start view's
])
def test_bad_line_nodes_are_422(client, node):
    r = client.post("/api/reports/spot-lines", json={"view": "pot", "node": node})
    assert r.status_code == 422, node


def test_the_start_view_takes_no_postflop_line(client):
    r = client.post("/api/reports/spot-lines",
                    json={"view": "start", "node": {"spot": "unopened", "flop_first": "B"}})
    assert r.status_code == 422


# ── a line node's bets ───────────────────────────────────────────────────


def test_sizes_are_read_over_the_line_through_the_bet(client, bench_db, hero, pot_leaf, flop):
    """A called line's bet is read over every line through that bet, so its folds show."""
    called = [n for n in flop["nodes"] if n["dim"] == "flop_line" and n["key"] != "more"
              and n["key"][-1] == "c" and n["key"][-2] in "BR"]
    assert called, "the fixture has called bets"
    node = max(called, key=lambda n: n["hands"])
    prefix = node["key"][:-1]
    out = _bets(client, view="pot", node=node["keys"])
    assert out["hands"] == node["hands"]
    line = next(ln for ln in out["lines"] if ln["key"] == prefix)
    steps = [*pot_leaf["steps"], _sline("flop", [f"{prefix}*"])]
    assert line["opps"] == _res(bench_db, hero, steps).n_cases > node["hands"]
    assert line["hits"] == _res(bench_db, hero, [*pot_leaf["steps"],
                                                 _sline("flop", [f"{prefix}f"])]).n_cases
    assert line["steps"] == [{**_sline("flop", [f"{prefix}*"]), "label": f"Flop {prefix}*"}]
    assert line["sized"] == "bet" and line["vs_me"] is None
    # the size rows hold bets that were folded to, which the called line alone never does
    assert sum(s["count"] for s in line["sizes"]) <= line["opps"]
    if line["hits"]:
        assert any(s["fold"]["hits"] for s in line["sizes"])


def test_fold_and_not_fold_add_up_to_the_prefix(client, single_raised_flop):
    """Every bet's fold + the other lines through it = its prefix's hands (no merge, so the
    group's lines are every key)."""
    checked = set()
    for g in (n for n in _with_bets(single_raised_flop) if n["dim"] == "flop_first"):
        out = _bets(client, view="pot", node=g["keys"])
        lines = [n for n in single_raised_flop["nodes"] if n["parent"] == g["id"]]
        for b in out["lines"]:
            through = [n for n in lines if n["key"].startswith(b["key"])]
            folded = sum(n["hands"] for n in through if n["key"] == f"{b['key']}f")
            rest = sum(n["hands"] for n in through if n["key"] != f"{b['key']}f")
            assert b["hits"] == folded
            assert b["hits"] + rest == b["opps"]
            if b["key"] == g["key"]:
                assert b["opps"] == g["hands"] == out["hands"]
            checked.add(b["key"])
    assert {"B", "xB", "bR"} <= checked


def _prefix_rows(db, res, node_steps_sql, street: str, prefix: str):
    sql, params = node_steps_sql
    on, on_params = sl._sline(street, [f"{prefix}*"])
    return db.execute(
        f"SELECT hp.hand_id, pl.username, hp.line_{street} {ROWS_FROM} "
        f"JOIN players pl ON pl.id = hp.player_id WHERE {res.where}{sql}{on}",
        [*res.params, *params, *on_params]).fetchall()


def _field_rows(db, res, node_steps_sql, street: str, prefix: str, hero: int):
    sql, params = node_steps_sql
    on, on_params = sl._sline(street, [f"{prefix}*"])
    return db.execute(
        f"SELECT hp.hand_id, pl.username, hp.line_{street} {ROWS_FROM} "
        f"JOIN players pl ON pl.id = hp.player_id WHERE hp.workspace_id = 1 "
        f"AND hp.player_id <> ? AND COALESCE(hp.h2n_valid, TRUE) {sql}{on} "
        f"ORDER BY h.rowid DESC LIMIT 1000",
        [hero, *params, *on_params]).fetchall()


def test_the_sql_fold_is_the_decoded_fold(client, bench_db, hero, single_raised_flop):
    """On every row through a bet, the player's own and the field's: the k-th capital letter is
    a bet or raise in the decoded sequence, and its fold is the line key's trailing `f`."""
    turn_under = max((n for n in single_raised_flop["nodes"] if n["dim"] == "flop_line"
                      and n["key"] != "more" and not n["key"].endswith(("F", "f"))),
                     key=lambda n: n["hands"])["keys"]
    turn = _tree(client, view="pot", dims=[], under=turn_under, field=False, lines=NO_MERGE)
    res = _res(bench_db, hero, [])
    rows_checked = folds = 0
    for sub in (single_raised_flop, turn):
        seen = set()
        for node in sorted(_with_bets(sub), key=lambda n: -n["hands"])[:8]:
            street = _street_of(node)
            at = sl.node_lines("pot", node["keys"])
            pred, params, _own, _own_params = sl._node_sql(at)
            out = _bets(client, view="pot", node=node["keys"])
            for b, (prefix, k) in zip(out["lines"], sl.bet_prefixes(at.key)):
                assert b["key"] == prefix
                # The group and its called/folded lines read the same bets.
                if prefix in seen:
                    continue
                seen.add(prefix)
                mine = _prefix_rows(bench_db, res, (pred, params), street, prefix)
                field = _field_rows(bench_db, res, (pred, params), street, prefix, hero)
                assert len(mine) == b["opps"]
                fold_key = f"{prefix}f"
                sql_folds = sum(street_lines.display_line(street, r[2]) == fold_key
                                for r in mine)
                assert sql_folds == b["hits"]
                every = mine + field
                ids = list({r[0] for r in every})
                seqs = SeqSource(bench_db, 1, fetch_seqs(bench_db, 1, ids))
                for hid, user, raw in every:
                    seq = seqs.get(hid)
                    at_bet = sl.bet_at(seq, seq.index[user], STREET[street], k)
                    assert at_bet is not None, (hid, user, raw, prefix)
                    decoded = sl.folded_to(seq, at_bet)
                    assert decoded == (street_lines.display_line(street, raw) == fold_key), \
                        (hid, user, raw, prefix)
                    folds += decoded
                rows_checked += len(every)
    assert rows_checked > 1000 and folds > 100


def test_the_field_is_there(client, flop):
    node = max(_with_bets(flop), key=lambda n: n["hands"])
    out = _bets(client, view="pot", node=node["keys"])
    assert out["lines"]
    for b in out["lines"]:
        f = b["field"]
        assert f is not None and f["opps"] > 0 and 0 <= f["hits"] <= f["opps"]
        assert 0 < f["coverage"] <= 1
    assert any(s["field_fold"] for b in out["lines"] for s in b["sizes"])
    assert all(s["required_fold"] for b in out["lines"] for s in b["sizes"])
    # no field: a card step blocks it
    blocked = client.post("/api/reports/spot-lines", json={
        "workspace_id": 1, "view": "pot", "node": node["keys"],
        "chain": [{"k": "known"}]}).json()
    assert blocked["blocked_steps"] == ["known"]
    assert all(b["field"] is None and not any(s["field_fold"] for s in b["sizes"])
               for b in blocked["lines"])


def test_shares_are_of_the_bets_read(client, flop):
    node = max((n for n in _with_bets(flop) if n["key"].endswith("B")),
               key=lambda n: n["hands"])
    out = _bets(client, view="pot", node=node["keys"])
    (b,) = out["lines"]
    assert sum(s["share"] for s in b["sizes"]) == pytest.approx(
        sum(s["count"] for s in b["sizes"]) * 100.0 / b["opps"], abs=0.01)
    assert out["sizes_capped"] is False


def test_postflop_raises_have_size_rows(client, single_raised_flop):
    """A raise line's sizes are read in the line raise buckets, which cover every size: every
    raise read lands in exactly one row."""
    raised = [n for n in _with_bets(single_raised_flop) if n["key"].endswith("R")]
    assert raised, "the fixture has postflop raises"
    node = max(raised, key=lambda n: n["hands"])
    out = _bets(client, view="pot", node=node["keys"])
    line = next(b for b in out["lines"] if b["key"] == node["key"])
    assert line["sizes"], "a raise line has size rows"
    assert sum(s["count"] for s in line["sizes"]) == line["opps"]
    assert {s["bucket"] for s in line["sizes"]} <= {b.id for b in sl.LINE_RAISE_BUCKETS}
    assert sum(s["share"] for s in line["sizes"]) == pytest.approx(100.0, abs=0.01)


def test_a_node_without_a_bet_has_no_lines(client, flop):
    node = next(n for n in flop["nodes"] if n["dim"] == "flop_line"
                and n["key"] not in ("more", "other") and not any(t in "BR" for t in n["key"]))
    out = _bets(client, view="pot", node=node["keys"])
    assert out["lines"] == [] and out["hands"] == node["hands"]


def test_more_and_other_have_no_lines(client, pot_leaf):
    merged = _tree(client, view="pot", under=pot_leaf["keys"], field=False,
                   lines={"keep": []})
    more = next(n for n in merged["nodes"] if n["key"] == "more")
    out = _bets(client, view="pot", node=more["keys"])
    assert (out["hands"], out["lines"]) == (0, [])


def test_turn_bets_read_under_the_flop_line(client, bench_db, hero, pot_leaf, flop):
    under = max((n for n in flop["nodes"] if n["dim"] == "flop_line" and n["key"] != "more"
                 and not n["key"].endswith(("F", "f"))), key=lambda n: n["hands"])
    turn = _tree(client, view="pot", under=under["keys"], field=False, lines=NO_MERGE)
    node = max(_with_bets(turn), key=lambda n: n["hands"])
    out = _bets(client, view="pot", node=node["keys"])
    assert out["hands"] == node["hands"]
    b = out["lines"][-1]
    steps = [*under["steps"], _sline("turn", [f"{b['key']}*"])]
    assert b["opps"] == _res(bench_db, hero, steps).n_cases


@pytest.mark.parametrize("spot, family", [
    ("unopened", "pre_open_"),
    ("open_raise", "pre_reraise_"),
])
def test_the_start_views_preflop_raise(client, bench_db, hero, spot, family):
    tree = _tree(client, view="start", field=False)
    parents = {n["parent"] for n in tree["nodes"]}
    leaf = max((n for n in tree["nodes"] if n["id"] not in parents and n["steps"] is not None
                and n["keys"]["spot"] == spot),
               key=lambda n: n["hands"])
    sub = _tree(client, view="start", under=leaf["keys"], field=False, lines=NO_MERGE)
    group = next(n for n in sub["nodes"] if n["key"] == "R")
    out = _bets(client, view="start", node=group["keys"])
    (b,) = out["lines"]
    assert b["key"] == "R" and b["street"] == "preflop" and b["opps"] == group["hands"]
    assert b["hits"] == _res(bench_db, hero, [*leaf["steps"],
                                              _sline("preflop", ["Rf"])]).n_cases
    assert b["sizes"]
    assert all(s["bucket"].startswith(family) for s in b["sizes"])


def test_a_cap_cuts_the_sizes_not_the_fold(client, flop, monkeypatch):
    node = max(_with_bets(flop), key=lambda n: n["hands"])
    full = _bets(client, view="pot", node=node["keys"])
    _clear()
    monkeypatch.setattr(sl, "SIZE_ROWS_TARGET", 10)
    cut = _bets(client, view="pot", node=node["keys"])
    assert cut["sizes_capped"] is True
    for a, b in zip(full["lines"], cut["lines"]):
        assert (a["hits"], a["opps"]) == (b["hits"], b["opps"])
        assert sum(s["count"] for s in b["sizes"]) <= 10


def test_a_vs_node_reads_its_bets(client, bench_db, hero):
    tree = _tree(client, view="pot", dims=["vs"], field=False)
    leaf = max((n for n in tree["nodes"] if n["dim"] == "vs" and n["steps"] is not None
                and n["keys"].get("pot") != "no_flop"), key=lambda n: n["hands"])
    sub = _tree(client, view="pot", dims=["vs"], under=leaf["keys"], field=False,
                lines=NO_MERGE)
    node = max(_with_bets(sub), key=lambda n: n["hands"])
    out = _bets(client, view="pot", node=node["keys"])
    assert out["hands"] == node["hands"]
    b = out["lines"][0]
    assert b["opps"] == _res(bench_db, hero, [
        *leaf["steps"], _sline("flop", [f"{b['key']}*"])]).n_cases
    assert b["field"] is not None
