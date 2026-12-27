"""Stored vs-user bits (PLAN 3.4, app/h2n/vs_user.py) = the raw_text replay.

An opponent's General cells carry vs-user counters (H2N-COMPATIBLE-STATS.md 3.5). The import
stores, per hand_players row, the vs-user opportunity / case bits of every General action row
against one known-cards player of the hand (`h2n_vs_seat`); the endpoint sums them where that
player is the workspace hero and replays the other shared hands. These tests check that the
sum always equals replaying every shared hand, row by row and per endpoint, including heroes
the stored bits were not computed against.
"""

from __future__ import annotations

import os
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import app.db as app_db
from app.api import general as general_api
from app.api.import_hands import insert_parsed_hand
from app.general_cells import GENERAL_CELLS, ActionCell
from app.h2n.definitions import COMPILED
from app.h2n.matcher import evaluate, gate
from app.h2n.replay import parser_for
from app.h2n.sequence import build_sequence
from app.h2n.vs_user import VS_BIT, VS_ROWS, active_names, is_vs_user
from app.heroes import invalidate_hero_cache
from app.main import app
from app.parsers.ggpoker import parse_hand_history
from tests.test_h2n_matcher import hh

N_HANDS = int(os.environ.get("OHM_TEST_VS_HANDS", "3000"))  # 20000: the whole fixture
SIX = ["V", "S", "Hero", "U", "M", "C"]   # clockwise from the button; Hero is the BB

_WHERE = "hp.player_id = ? AND hp.workspace_id = ? AND COALESCE(hp.h2n_valid, TRUE)"


def test_vs_rows_are_the_general_action_rows():
    """Every action cell's row has a stored bit (append-only list, CONTRACT.md)."""
    rows = {c.ref.row for c in GENERAL_CELLS.values() if isinstance(c, ActionCell)}
    assert rows == set(VS_ROWS) == set(general_api._VS_USER_ROWS)
    assert len(VS_ROWS) <= 63


# ── synthetic hands ──────────────────────────────────────────────────────


@pytest.fixture
def client(db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", db)
    return TestClient(app)


def _insert(db, *texts: str) -> None:
    for t in texts:
        insert_parsed_hand(db, parse_hand_history(t))


def _pid(db, name: str) -> int:
    return db.execute("SELECT id FROM players WHERE username = ?", [name]).fetchone()[0]


def _vs(client, db, name: str) -> dict:
    general_api.clear_vs_cache()
    general_api.clear_general_cache()
    resp = client.get("/api/general", params={"player_id": _pid(db, name)})
    assert resp.status_code == 200, resp.text
    return {cid: c["vs_user"] for cid, c in resp.json()["cells"].items() if c["vs_user"]}


def _replayed_all(client, db, name: str) -> dict:
    """The same endpoint with every shared hand replayed (the reference)."""
    stored, real = general_api._stored_vs_user, general_api._replay_vs_user
    general_api._stored_vs_user = lambda *a: ({}, 1)
    general_api._replay_vs_user = lambda *a: real(*a, only_unstored=False)
    try:
        return _vs(client, db, name)
    finally:
        general_api._stored_vs_user, general_api._replay_vs_user = stored, real


def test_stored_counters_with_dealt_cards(client, db, monkeypatch):
    """The vs-user test of test_general_api with the hero's dealt cards: served from the
    stored bits, nothing replayed."""
    _insert(
        db,
        hh(["V", "Hero"], "V R2.5, Hero F", max_seats=2, hand_no=1, collected={"V": 2},
           cards={"Hero": "AhKd"}),
        hh(SIX, "U F, M F, C F, V R2.5, S F, Hero F", hand_no=2, collected={"V": 4},
           cards={"Hero": "7h2c"}),
    )
    hero_seat = {h: s for h, s in db.execute(
        "SELECT hand_id, seat FROM hand_players WHERE player_id = ?", [_pid(db, "Hero")]).fetchall()}
    rows = db.execute(
        "SELECT hand_id, h2n_vs_seat FROM hand_players WHERE player_id = ?", [_pid(db, "V")]).fetchall()
    assert all(seat == hero_seat[h] for h, seat in rows) and len(rows) == 2
    replays = []
    real = general_api._replay_vs_user
    monkeypatch.setattr(general_api, "_replay_vs_user",
                        lambda *a: replays.append(real(*a)) or replays[-1])
    vs = _vs(client, db, "V")
    assert vs["steal.steal.Total"] == {"value": 100.0, "sample": 1, "cases": 1, "opps": 1}
    assert vs["steal.steal.SB"]["opps"] == 1 and vs["steal.steal.BTN"]["opps"] == 0
    # every shared hand is answered by the stored bits: nothing is replayed
    assert replays == []
    monkeypatch.setattr(general_api, "_replay_vs_user", real)
    assert _replayed_all(client, db, "V") == vs


def test_vs_hero_steal_replies_include_a_covering_shove(client, db):
    _insert(db, hh(["Hero", "S", "B"], "Hero R100, S F, B C",
                   cards={"Hero": "AhAd", "B": "QcQh"}, shows=("Hero", "B"),
                   collected={"Hero": 200.5}))
    for name, pos, answer in (("S", "SB", "fold"), ("B", "BB", "call")):
        vs = _vs(client, db, name)
        assert vs == _replayed_all(client, db, name)
        for action in ("fold", "call", "3bet"):
            cell = vs[f"steal.vs_steal_{action}.{pos}"]
            assert (cell["cases"], cell["opps"]) == (int(action == answer), 1)
        assert vs[f"preflop.three_bet.{pos}"]["opps"] == 0


def _showdown_hands() -> list[str]:
    """Hands where the stored reference is not always the active hero: V's own history (V
    dealt first, Hero shown at the showdown), Hero's history with a showdown, and a hand with
    no known cards."""
    board = ["2c", "7d", "9h", "Js", "3c"]
    return [
        # V's history: V is the dealt-to player, Hero shows down. S's and C's reference is V.
        hh(SIX, "U F, M F, C C, V R3, S C, Hero C, C C | S X, Hero B2, C C, V R8, S F, Hero C, C F"
           " | Hero X, V B10, Hero C | Hero X, V X",
           hand_no=11, cards={"V": "AsAd", "Hero": "KhKc"}, shows=("V", "Hero"), board=board,
           collected={"V": 50}),
        # Hero's history, Hero and C show down: V's and S's reference is Hero
        hh(SIX, "U F, M F, C R2.5, V C, S F, Hero C | Hero X, C B3, V C, Hero C"
           " | Hero X, C B6, V F, Hero C | Hero X, C X",
           hand_no=12, cards={"Hero": "QhQc", "C": "JhJd"}, shows=("Hero", "C"), board=board,
           collected={"Hero": 29}),
        # nobody's cards known: every row replays
        hh(SIX, "U F, M F, C R2.5, V F, S F, Hero C | Hero X, C B2, Hero F",
           hand_no=13, collected={"C": 6}),
        hh(SIX, "U F, M F, C F, V R2.5, S F, Hero F", hand_no=14, collected={"V": 4},
           cards={"Hero": "7h2c"}),
    ]


@pytest.mark.parametrize("hero", ["Hero", "V", "C"])
def test_stored_plus_replay_equals_replay_for_any_hero(client, db, hero):
    """Whoever the active hero is (a manual account wins over detection), the counters of
    every opponent equal replaying all shared hands."""
    _insert(db, *_showdown_hands())
    db.execute("DELETE FROM hero_accounts")
    db.execute("INSERT INTO hero_accounts (workspace_id, site_id, username, source) "
               "VALUES (1, 1, ?, 'manual')", [hero])
    invalidate_hero_cache()
    assert app_db.get_hero_player_id(db, 1) == _pid(db, hero)
    assert db.execute("SELECT bool_and(h2n_valid) FROM hand_players").fetchone()[0]
    stored = replayed = 0
    for name in ["V", "S", "Hero", "U", "M", "C"]:
        if name == hero:
            continue
        vs = _vs(client, db, name)
        assert vs == _replayed_all(client, db, name), name
        args = (db, _WHERE, [_pid(db, name), 1], _pid(db, name), _pid(db, hero))
        stored += len(general_api._stored_vs_user(*args)[0])
        replayed += len(general_api._replay_vs_user(*args))
    # both halves contribute: stored bits against this hero, and replayed hands (no known
    # cards, or another known-cards player first)
    assert stored and replayed


# ── the 20k bench fixture ────────────────────────────────────────────────


@pytest.fixture(scope="module")
def fixture_db(bench_db_copy):
    db = bench_db_copy(f"processed_first:{N_HANDS}")   # this module's own copy (bench_dbs.py)
    yield db
    db.close()
    invalidate_hero_cache()


def _reference_masks(seq, parsed, p: int, u: int) -> tuple[int, int]:
    """The replay's rule (general._replay_vs_user) for every row, without the import's
    opportunity-bit prefilter or preflop memo."""
    active = active_names(parsed)
    opp = case = 0
    cache: dict = {}
    for key in VS_ROWS:
        d = COMPILED[key]
        if not gate(d, seq, p):
            continue
        res = evaluate(d, seq, p, cache)
        if not res.opp or res.hit is None or not is_vs_user(active, seq, res.hit, u, p):
            continue
        opp |= 1 << VS_BIT[key]
        if res.case:
            case |= 1 << VS_BIT[key]
    return opp, case


def _check_hand(raw: str, site_id: int, players: list[dict]) -> tuple[int, int]:
    """Replay one stored hand and compare every player's vs bits with `_reference_masks`
    against the player in his h2n_vs_seat. `players`: name, seat, opp, cs, vseat, known.
    Returns (rows with stored bits, of which with an opportunity)."""
    parsed = parser_for(int(site_id)).parse_hand_history(raw)
    seq = build_sequence(parsed)
    by_seat = {pl["seat"]: pl for pl in players}
    stored = nonzero = 0
    for pl in players:
        if pl["vseat"] is None:
            assert (pl["opp"], pl["cs"]) == (0, 0)
            continue
        ref = by_seat[pl["vseat"]]
        assert ref["known"] and ref["name"] != pl["name"]
        p, u = seq.index[pl["name"]], seq.index[ref["name"]]
        assert (pl["opp"], pl["cs"]) == _reference_masks(seq, parsed, p, u), (parsed.hand_id, pl)
        assert pl["cs"] & ~pl["opp"] == 0
        stored += 1
        nonzero += pl["opp"] != 0
    return stored, nonzero


def test_stored_bits_equal_the_replay_for_every_row(fixture_db):
    """Fact-vs-replay: every hand_players row's stored bits equal the replay of its hand
    against the player in h2n_vs_seat, who has known cards."""
    db = fixture_db
    rows = db.execute("""
        SELECT h.id, h.raw_text, h.site_id,
               list(struct_pack(name := p.username, seat := hp.seat, opp := hp.h2n_vs_opp,
                                cs := hp.h2n_vs_case, vseat := hp.h2n_vs_seat,
                                known := hp.card1 IS NOT NULL) ORDER BY hp.seat)
        FROM hands h
        JOIN hand_players hp ON hp.hand_id = h.id AND hp.workspace_id = h.workspace_id
        JOIN players p ON p.id = hp.player_id
        GROUP BY ALL
    """).fetchall()
    assert len(rows) == N_HANDS
    stored = nonzero = 0
    for _hid, raw, site, players in rows:
        a, b = _check_hand(raw, site, players)
        stored += a
        nonzero += b
    # every hand is a hero history: each row but the hero's own (when nobody else showed)
    # is stored
    assert stored > 0.8 * sum(len(r[3]) for r in rows) and nonzero > 0.05 * stored


SITES = ("ggpoker", "pokerstars", "winamax", "wpn", "partypoker", "poker888")


@pytest.mark.parametrize("site", SITES)
def test_stored_bits_equal_the_replay_on_every_site_fixture(site):
    """The same check on every parser's fixtures (flags as the import computes them, the
    replay re-parses the hand's raw_text with the site parser)."""
    from app import parsers
    from app.stat_flags import compute_stat_flags

    module = next(m for m in parsers.PARSERS if m.__name__.rsplit(".", 1)[-1] == site)
    hands = stored = 0
    for f in sorted((Path(__file__).parent / "fixtures" / site).glob("*.txt")):
        text = f.read_text(encoding="utf-8-sig", errors="replace")
        for h in module.split_hands(text):
            if not h.strip():
                continue
            try:
                parsed = module.parse_hand_history(h.strip())
            except Exception:
                continue   # not importable: no row to check
            flags = compute_stat_flags(parsed)
            known = parsed.hero_cards or {}
            players = [{"name": st["username"], "seat": st["seat"], "known": st["username"] in known,
                        "opp": flags[st["username"]]["h2n_vs_opp"],
                        "cs": flags[st["username"]]["h2n_vs_case"],
                        "vseat": flags[st["username"]]["h2n_vs_seat"]}
                       for st in parsed.seats]
            stored += _check_hand(parsed.raw_text, parsed.site_id, players)[0]
            hands += 1
    assert hands and stored


def _top_players(db, n: int) -> list[int]:
    return [r[0] for r in db.execute(
        "SELECT player_id FROM hand_players GROUP BY 1 ORDER BY COUNT(*) DESC, 1 LIMIT ?",
        [n]).fetchall()]


def test_endpoint_counts_equal_the_replay_on_the_fixture(fixture_db):
    """`_vs_user_counts` (stored + replay of the rest) = replaying every shared hand, for the
    top opponents of the fixture's hero and of two other "heroes" (a hero the stored bits
    were not computed against), with and without a filter."""
    db = fixture_db
    top = _top_players(db, 8)
    hero = top[0]
    assert db.execute("SELECT username FROM players WHERE id = ?", [hero]).fetchone()[0] == "Hero"
    stakes = db.execute("SELECT stakes FROM hands GROUP BY 1 ORDER BY COUNT(*) DESC LIMIT 1").fetchone()[0]
    for hero_id in (hero, top[1], top[2]):
        for player in top:
            if player == hero_id:
                continue
            for extra, extra_params in (("", []), (" AND h.stakes = ?", [stakes])):
                where, params = _WHERE + extra, [player, 1, *extra_params]
                general_api.clear_vs_cache()
                got = general_api._vs_user_counts(db, where, params, player, hero_id)
                want = general_api._replay_vs_user(db, where, params, player, hero_id,
                                                   only_unstored=False)
                assert got == want, (hero_id, player, extra)


def test_every_opponent_equals_the_replay(fixture_db):
    """Per opponent: `_vs_user_counts` = replaying every hand he shares with the hero, for every
    opponent seated in the first 400 hands (~900 players, over all their hands in the fixture
    DB); OHM_TEST_VS_ALL_OPPS=1: every opponent of the fixture DB."""
    db = fixture_db
    hero = _top_players(db, 1)[0]
    first = "" if os.environ.get("OHM_TEST_VS_ALL_OPPS") else \
        "AND hand_id IN (SELECT id FROM hands ORDER BY id LIMIT 400)"
    opps = [r[0] for r in db.execute(f"""
        SELECT DISTINCT player_id FROM hand_players WHERE player_id <> ? {first} ORDER BY 1
    """, [hero]).fetchall()]
    # ~970 players at the default 3,000 hands; ~290 with OHM_TEST_VS_HANDS=20000, where the
    # first 400 hand ids of the bigger import seat fewer distinct players.
    assert len(opps) > (800 if N_HANDS <= 3000 else 250)
    with_vs = 0
    for player in opps:
        params = [player, 1]
        general_api.clear_vs_cache()
        got = general_api._vs_user_counts(db, _WHERE, params, player, hero, False)
        want = general_api._replay_vs_user(db, _WHERE, params, player, hero, only_unstored=False)
        assert got == want, player
        with_vs += bool(want)
    assert with_vs > 0.1 * len(opps)   # opponents with some vs-user counts


def test_all_opponents_at_once_equal_the_replay(fixture_db):
    """Every opponent of the hero together (the where clause is any SQL): stored + replay of
    the rest = replay of everything, and with the fixture's hero nothing is left to replay."""
    db = fixture_db
    hero = _top_players(db, 1)[0]
    where = "hp.player_id <> ? AND hp.workspace_id = ? AND COALESCE(hp.h2n_valid, TRUE)"
    params = [hero, 1]
    stored, unstored = general_api._stored_vs_user(db, where, params, 0, hero)
    assert unstored == 0
    assert general_api._stored_vs_user(db, where, params, 0, hero, False) == (stored, 0)
    assert general_api._replay_vs_user(db, where, params, 0, hero) == {}
    assert stored == general_api._replay_vs_user(db, where, params, 0, hero, only_unstored=False)
