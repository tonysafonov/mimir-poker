"""The plain `sline` step (`chain.StreetLineStep`): the player's line on one street, in display
keys, matched against the stored canonical `hand_players.line_<street>` with
`app.h2n.lines.display_regex`.

The lines are Mimir Poker's own (not checked against Hand2Note). The reference here is
`display_line` itself: on the 20k bench database every key, prefix, list, `m` key and `A` /
`none` selects exactly the player's rows whose stored line `display_line` maps to it, through
`resolve` and through the endpoints that read a chain (spot stats, split, range, hands list).
Spec: docs/specs/MODERN-UI.md "Lines" (the spot map's line levels).
"""

from __future__ import annotations

import json
from collections import Counter

import pytest
from fastapi.testclient import TestClient

import app.db as app_db
from app import data_generation
from app.h2n.lines import STREETS, display_line
from app.heroes import invalidate_hero_cache
from app.main import app
from app.reports import chain as chain_mod
from app.reports import stat_sets
from app.reports.chain import CHAIN
from app.targets import Target

SRP = {"k": "pot", "v": ["single_raised"]}


def _sline(street: str, *keys: str) -> dict:
    return {"k": "sline", "street": street, "v": list(keys)}


# ── the model ────────────────────────────────────────────────────────────


@pytest.mark.parametrize("step", [
    _sline("flop", "XbC"), _sline("flop", "mxB", "Xx"), _sline("flop", "Xb*"),
    _sline("turn", "A"), _sline("preflop", "none"), _sline("preflop", "RrC"),
    _sline("river", "bR*"), _sline("flop", "mX*"),
], ids=str)
def test_good_keys_validate(step):
    st = CHAIN.validate_python([step])[0]
    assert st.k == "sline" and st.k in chain_mod.PLAIN_KINDS
    sql, params = chain_mod.plain_sql([st])
    assert sql == f" AND regexp_full_match(hp.line_{step['street']}, ?)" and len(params) == 1


@pytest.mark.parametrize("step", [
    _sline("flop"),                       # no key
    _sline("flop", "XQ"),                 # not a letter of a line
    _sline("flop", "X b"),
    _sline("flop", "Xbx"),                # two groups of theirs in a row
    _sline("flop", "XFb"),                # goes on after a fold
    _sline("flop", "Xc"),                 # a check is not answered by a call
    _sline("flop", "x"),                  # a group alone: no line ends there
    _sline("flop", "none"),               # `none` is preflop's
    _sline("preflop", "A"),               # `A` is postflop's
    _sline("preflop", "mR"),              # no `m` preflop
    _sline("preflop", "xR"),              # preflop drops the group before the first decision
    _sline("flop", "X" * 49),             # longer than the cap
    _sline("flop", "*"),
    {"k": "sline", "street": "showdown", "v": ["X"]},
    {"k": "sline", "street": "flop", "v": "X"},
], ids=str)
def test_bad_keys_are_refused(step):
    with pytest.raises(ValueError):
        CHAIN.validate_python([step])


# ── on the bench database ────────────────────────────────────────────────


@pytest.fixture(scope="module")
def bench_db(bench_db_copy):
    conn = bench_db_copy("processed_20k")
    yield conn
    conn.close()
    invalidate_hero_cache()


@pytest.fixture
def db(bench_db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", bench_db)
    invalidate_hero_cache()
    chain_mod.clear_cache()
    yield bench_db
    chain_mod.clear_cache()


@pytest.fixture(scope="module")
def hero(bench_db):
    return bench_db.execute("SELECT id FROM players WHERE username = 'Hero'").fetchone()[0]


@pytest.fixture(scope="module")
def rows(bench_db, hero):
    """The hero's report rows (resolve's base: H2N-valid, cash) as (pot code, display keys)."""
    where, params = chain_mod.base_where(Target.player(hero), 1)
    cols = ", ".join(f"hp.line_{s}" for s in STREETS)
    out = []
    for r in bench_db.execute(f"SELECT hp.h2n_pot & 7, {cols} {chain_mod._FROM} WHERE {where}",
                              params).fetchall():
        out.append((r[0], {s: display_line(s, raw) for s, raw in zip(STREETS, r[1:])}))
    assert len(out) > 10_000
    return out


def _n(db, hero, *steps: dict) -> int:
    return chain_mod.resolve(db, 1, hero, CHAIN.validate_python(list(steps))).n_cases


def _want(rows, street: str, *keys: str, pot: int | None = None) -> int:
    def hit(key: str, shown: str | None) -> bool:
        if not shown:
            return False
        return shown.startswith(key[:-1]) if key.endswith("*") else shown == key
    return sum(1 for p, shown in rows if (pot is None or p == pot)
               and any(hit(k, shown[street]) for k in keys))


def _keys(rows, street: str) -> Counter:
    return Counter(shown[street] for _, shown in rows if shown[street])


@pytest.mark.parametrize("street", STREETS)
def test_every_key_selects_exactly_its_rows(db, hero, rows, street):
    keys = _keys(rows, street)
    assert len(keys) > 10
    for key, n in keys.items():
        assert _n(db, hero, _sline(street, key)) == n, (street, key)
    # the keys partition the rows that have a line on the street
    assert sum(keys.values()) == _want(rows, street, *keys)


def test_no_decision_keys(db, hero, rows):
    keys = {s: _keys(rows, s) for s in STREETS}
    assert keys["preflop"]["none"] > 0 and keys["flop"]["A"] > 0 and keys["river"]["A"] > 0
    assert _n(db, hero, _sline("preflop", "none")) == keys["preflop"]["none"]
    for s in ("flop", "turn", "river"):
        assert _n(db, hero, _sline(s, "A")) == keys[s]["A"]


def test_multiway_and_heads_up_keys_never_share_rows(db, hero, rows):
    flop = _keys(rows, "flop")
    multi = [k for k in flop if k.startswith("m")]
    assert multi and sum(flop[k] for k in multi) > 100
    assert _n(db, hero, _sline("flop", "mX*")) == sum(n for k, n in flop.items()
                                                      if k.startswith("mX"))
    assert _n(db, hero, _sline("flop", "X*")) == sum(n for k, n in flop.items()
                                                     if k.startswith("X"))
    # the HU key and the m key of the same letters are apart
    assert _n(db, hero, _sline("flop", "X*"), _sline("flop", "mX*")) == 0


@pytest.mark.parametrize("street,prefix", [
    ("preflop", "R*"), ("preflop", "Rr*"), ("preflop", "C*"), ("flop", "Xb*"), ("flop", "xB*"),
    ("flop", "b*"), ("flop", "B*"), ("turn", "X*"), ("turn", "mx*"), ("river", "bC*"),
])
def test_a_prefix_is_every_line_that_starts_so(db, hero, rows, street, prefix):
    want = _want(rows, street, prefix)
    assert want > 0, prefix
    assert _n(db, hero, _sline(street, prefix)) == want
    assert want == sum(n for k, n in _keys(rows, street).items() if k.startswith(prefix[:-1]))


def test_a_list_is_any_of_its_keys(db, hero, rows):
    flop = _keys(rows, "flop")
    top = [k for k, _ in flop.most_common(3)]
    assert _n(db, hero, _sline("flop", *top)) == sum(flop[k] for k in top)
    # a key and a prefix that covers it: each row once
    assert _n(db, hero, _sline("flop", "XbC", "Xb*")) == _want(rows, "flop", "Xb*")


def test_lines_of_several_streets_and_a_pot_combine(db, hero, rows):
    srp = chain_mod.POT_CODE["single_raised"]
    want = sum(1 for p, s in rows if p == srp and s["preflop"].startswith("R")
               and s["flop"] and s["flop"].startswith("xB") and s["turn"] == "xX")
    assert want > 0
    assert _n(db, hero, SRP, _sline("preflop", "R*"), _sline("flop", "xB*"),
              _sline("turn", "xX")) == want


def test_a_key_no_row_shows_matches_nothing(db, hero):
    assert _n(db, hero, _sline("flop", "XbRrRrRrRrC")) == 0


# ── endpoints ────────────────────────────────────────────────────────────

CHAINS = [
    [_sline("flop", "XbC")],
    [SRP, _sline("flop", "xB*")],
    [_sline("preflop", "R*"), _sline("flop", "mX*", "B")],
    [SRP, _sline("flop", "Xx"), _sline("turn", "Xx", "B*")],
]


@pytest.mark.parametrize("chain", CHAINS, ids=lambda c: json.dumps(c[-1]["v"]))
def test_endpoints_count_the_lines_hands(db, hero, rows, chain):
    want = sum(1 for p, s in rows if all(_row_hits(st, p, s) for st in chain))
    assert want > 0
    c = TestClient(app)
    body = {"workspace_id": 1, "player_id": hero, "chain": chain}
    r = c.post("/api/reports/spot", json=body)
    assert r.status_code == 200, r.text
    assert r.json()["hands"] == want
    r = c.post("/api/reports/split", json={**body, "type": "positions"})
    assert r.status_code == 200, r.text
    assert sum(row["values"]["hands"] for row in r.json()["rows"]) == want
    r = c.post("/api/reports/preflop-range", json=body)
    assert r.status_code == 200, r.text
    assert r.json()["total"] == want            # the hero's cards are always known
    r = c.get("/api/hands", params={"workspace_id": 1, "player_id": hero,
                                    "chain": json.dumps(chain), "per_page": 1})
    assert r.status_code == 200, r.text
    assert r.json()["total"] == want


def _row_hits(step: dict, pot: int, shown: dict) -> bool:
    if step["k"] == "pot":
        return pot in {chain_mod.POT_CODE[t] for t in step["v"]}
    line = shown[step["street"]]
    return bool(line) and any(line.startswith(k[:-1]) if k.endswith("*") else line == k
                              for k in step["v"])


def test_endpoints_refuse_a_bad_key(db):
    c = TestClient(app)
    r = c.post("/api/reports/split", json={"workspace_id": 1, "type": "positions",
                                           "chain": [_sline("flop", "XFb")]})
    assert r.status_code == 422, r.text
    r = c.post("/api/reports/spot-tree", json={"workspace_id": 1, "view": "pot",
                                               "chain": [_sline("preflop", "A")]})
    assert r.status_code == 422, r.text


def test_the_general_screen_refuses_a_line(db):
    # A line selects on how the hand went: not a Statistics matrix step (general_filters)
    r = TestClient(app).get("/api/general", params={
        "workspace_id": 1, "chain": json.dumps([_sline("flop", "XbC")])})
    assert r.status_code == 422, r.text


def test_the_spot_tree_reads_a_line_chain(db, hero, rows):
    r = TestClient(app).post("/api/reports/spot-tree", json={
        "workspace_id": 1, "player_id": hero, "view": "pot", "chain": [_sline("flop", "Xb*")]})
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["total_hands"] == _want(rows, "flop", "Xb*")
    assert j["unstored_hands"] == 0


# ── the page's stat set ──────────────────────────────────────────────────


def test_a_line_keeps_the_pages_stat_set():
    def cat(*steps):
        return stat_sets.category(CHAIN.validate_python(list(steps)), chain_mod.chain_ctx)

    line = _sline("flop", "XbC")
    allin = {"k": "allin", "street": "preflop"}
    session = {"k": "session", "start": "2026-01-01T10:00:00", "end": "2026-01-01T12:00:00"}
    assert cat(line) == cat()
    assert cat(allin, line) == cat(allin) and cat(allin).kind == "allin"
    assert cat(session, line) == cat(session)
    assert cat(SRP, line) == cat(SRP)
    # filters single hands of a tournament page, like `pot` (stat_sets.tournament_scope)
    assert stat_sets.tournament_scope(CHAIN.validate_python([line])) == "hand_winnings"


# ── rows from before STAT_VERSION 33 ─────────────────────────────────────


def test_unstored_rows_behind_a_line_that_matches_nothing(bench_db_copy, monkeypatch):
    conn = bench_db_copy("processed_20k")
    try:
        monkeypatch.setattr(app_db, "_conn", conn)
        invalidate_hero_cache()
        chain_mod.clear_cache()
        hero = conn.execute("SELECT id FROM players WHERE username = 'Hero'").fetchone()[0]
        where, params = chain_mod.base_where(Target.player(hero), 1)
        flop = conn.execute(f"SELECT COUNT(*) {chain_mod._FROM} WHERE {where} "
                            "AND hp.line_flop <> ''", params).fetchone()[0]
        # the flop lines of every hero row are not computed (as before the rebuild)
        conn.execute("UPDATE hand_players SET line_flop = NULL WHERE player_id = ?", [hero])
        data_generation.bump()
        chain_mod.clear_cache()
        c = TestClient(app)

        def tree(chain):
            r = c.post("/api/reports/spot-tree", json={"workspace_id": 1, "player_id": hero,
                                                       "view": "pot", "chain": chain})
            assert r.status_code == 200, r.text
            return r.json()

        j = tree([_sline("flop", "X*")])
        assert j["total_hands"] == 0
        # every hero row behind the chain: its other steps are none, and line_flop is NULL
        assert j["unstored_hands"] == _all_rows(conn, where, params) > flop > 0
        j = tree([SRP, _sline("flop", "X*")])
        assert j["total_hands"] == 0
        assert j["unstored_hands"] == _all_rows(conn, where, params)   # pot dropped as well
        # a line on another street, whose column is stored: nothing unread
        j = tree([_sline("turn", "XbRrRrRrRrC")])
        assert j["total_hands"] == 0 and j["unstored_hands"] == 0
    finally:
        chain_mod.clear_cache()
        conn.close()
        invalidate_hero_cache()


def _all_rows(conn, where, params) -> int:
    return conn.execute(f"SELECT COUNT(*) {chain_mod._FROM} WHERE {where}",
                        params).fetchone()[0]
