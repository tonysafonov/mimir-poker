"""A player's class, Fish or Reg, and the user's rules for them (docs/specs/FIELD.md §3.2, §14.2,
§14.5, §19): resolution order (by hand, then the Reg rule, then the Fish rule, then the reg rule's
verdict with its min_hands, then none), the SQL CASE equal to the Python resolution on a table of
cases (every range kind, its edges, no sample, no classification row, the manual tags), rule
validation, the classification columns written by the pass (hands = 0 for a tournament-only
player), the one-time fill, a rule edit leaving the rebuild fingerprint unchanged, the players
list and its class filter, and the counter / hash the caches key on."""

from __future__ import annotations

import itertools
from pathlib import Path

import duckdb
import pytest
from fastapi.testclient import TestClient

import app.db as app_db
from app import config_sections as cs
from app import player_markers as pm
from app import player_notes as pn
from app.api.general import compute_general
from app.api.import_hands import _process_hands, insert_parsed_hand
from app.h2n.rows import sql_case, sql_opp
from app.heroes import invalidate_hero_cache
from app.main import app
from app.parsers.ggpoker import parse_hand_history
from app.player_classification import batch_update_player_types
from tests.test_h2n_matcher import hh

GG = Path(__file__).parent / "fixtures" / "ggpoker"

FISH_REF = {"id": 1, "name": "Fish", "color": "chart-fish"}
REG_REF = {"id": 2, "name": "Reg", "color": "chart-reg"}


@pytest.fixture
def client(db, monkeypatch):
    pm.ensure_schema(db)
    pn.ensure_schema(db)
    monkeypatch.setattr(app_db, "_conn", db)
    invalidate_hero_cache()
    yield TestClient(app)
    invalidate_hero_cache()


def _hands(db, n, actions="V R2.5, Hero F", start=1, players=("Hero", "V")):
    for i in range(n):
        insert_parsed_hand(db, parse_hand_history(
            hh(list(players), actions, max_seats=2, hand_no=start + i, collected={"V": 2})))
    batch_update_player_types(db)


def _pid(db, name: str) -> int:
    return db.execute("SELECT id FROM players WHERE username = ?", [name]).fetchone()[0]


def _cls(**kw) -> dict:
    base = {c: 0 for c in pm.COUNT_NAMES}
    base["won_bb"] = 0.0
    base["is_reg"] = None
    return base | kw


def _rules(min_hands: int = 10, reg=None, fish=None) -> pm.ClassRules:
    return pm.ClassRules(min_hands=min_hands, reg=reg, fish=fish)


# ── resolution order (Python) ───────────────────────────────────────────────────────────────


def test_by_hand_then_rule_then_type_then_none():
    loose_rule = {"min_hands": 50, "vpip": [40, 100]}
    rules = _rules(fish=loose_rule)
    loose = _cls(is_reg=True, hands=100, vpip_hits=50, vpip_opps=100)
    # 1. set by hand: '1' Fish, '2' Reg (spaces as SQL's TRIM)
    assert pm.resolve_class(rules, " 2 ", loose) == ("reg", "manual")
    assert pm.resolve_class(rules, "1", _cls(is_reg=True, hands=100)) == ("fish", "manual")
    assert pm.resolve_marker(rules, "2", loose) == (REG_REF, "manual")
    # a retired marker id or an old colour name is no class set by hand
    assert pm.resolve_class(rules, "7", loose) == ("fish", "rule")
    assert pm.resolve_class(rules, "red", loose) == ("fish", "rule")
    assert pm.resolve_class(rules, "", loose) == ("fish", "rule")
    # 2. the rule beats the reg rule's verdict (is_reg TRUE here)
    assert pm.resolve_marker(rules, None, loose) == (FISH_REF, "rule")
    # under the rule's min_hands: the reg rule's verdict
    assert pm.resolve_class(rules, None, loose | {"hands": 49}) == ("reg", "type")
    # 3. the reg rule's verdict needs its min_hands
    assert pm.resolve_class(_rules(10), None, _cls(is_reg=False, hands=10)) == ("fish", "type")
    assert pm.resolve_class(_rules(10), None, _cls(is_reg=False, hands=9)) == ("untyped", None)
    assert pm.resolve_class(_rules(10), None, _cls(is_reg=True, hands=9)) == ("untyped", None)
    assert pm.resolve_class(_rules(10), None, _cls(is_reg=True, hands=None)) == ("untyped", None)
    # 4. none: no classification row, or no verdict
    assert pm.resolve_marker(rules, None, None) == (None, None)
    assert pm.resolve_class(rules, None, _cls(is_reg=None, hands=100)) == ("untyped", None)


def test_both_rules_match_the_reg_rule_wins():
    every = {"min_hands": 1, "vpip": [0, 100]}
    cls = _cls(is_reg=False, hands=5, vpip_hits=1, vpip_opps=5)
    assert pm.resolve_class(_rules(reg=every, fish=every), None, cls) == ("reg", "rule")
    assert pm.resolve_class(_rules(fish=every), None, cls) == ("fish", "rule")
    # a rule that types a short name: under the reg rule's min_hands it is No type without it
    assert pm.resolve_class(_rules(10), None, cls) == ("untyped", None)
    # by hand still wins over both rules
    assert pm.resolve_class(_rules(reg=every, fish=every), "1", cls) == ("fish", "manual")


def test_class_marker_and_manual_class():
    assert pm.class_marker("fish") == FISH_REF and pm.class_marker("reg") == REG_REF
    assert pm.class_marker("untyped") is None and pm.class_marker(None) is None
    assert [pm.manual_class(t) for t in ("1", " 2 ", "3", "red", "", None)] == [
        "fish", "reg", None, None, None, None]


# ── SQL = Python on a table of cases ────────────────────────────────────────────────────────

# Per range kind: (stat, counts making the value exactly 40, counts making it 60). Every rule
# below is a [40, 60] range (bb100 [-20, 20], vpip_minus_pfr [-5, 5]).
_EDGE_CASES = {
    "vpip": [dict(vpip_hits=40, vpip_opps=100), dict(vpip_hits=60, vpip_opps=100),
             dict(vpip_hits=39, vpip_opps=100), dict(vpip_hits=61, vpip_opps=100),
             dict(vpip_hits=0, vpip_opps=0), dict(vpip_hits=2, vpip_opps=5)],
    "pfr": [dict(pfr_hits=40, pfr_opps=100), dict(pfr_hits=3, pfr_opps=5),
            dict(pfr_hits=1, pfr_opps=3), dict(pfr_hits=0, pfr_opps=0)],
    "three_bet": [dict(tb_hits=4, tb_opps=10), dict(tb_hits=6, tb_opps=10),
                  dict(tb_hits=7, tb_opps=10), dict(tb_hits=0, tb_opps=0)],
    "limp": [dict(limp_hits=2, limp_opps=5), dict(limp_hits=1, limp_opps=1),
             dict(limp_hits=0, limp_opps=0)],
    "fold_to_steal": [dict(fts_hits=40, fts_opps=100), dict(fts_hits=3, fts_opps=7),
                      dict(fts_hits=0, fts_opps=0)],
    "wtsd": [dict(wtsd_hits=12, wtsd_opps=30), dict(wtsd_hits=18, wtsd_opps=30),
             dict(wtsd_hits=19, wtsd_opps=30), dict(wtsd_hits=0, wtsd_opps=0)],
    "vpip_minus_pfr": [dict(vpip_hits=30, vpip_opps=100, pfr_hits=25, pfr_opps=100),
                       dict(vpip_hits=30, vpip_opps=100, pfr_hits=35, pfr_opps=100),
                       dict(vpip_hits=30, vpip_opps=100, pfr_hits=24, pfr_opps=100),
                       dict(vpip_hits=1, vpip_opps=3, pfr_hits=0, pfr_opps=3),
                       dict(vpip_hits=30, vpip_opps=100, pfr_hits=0, pfr_opps=0)],
    "bb100": [dict(won_bb=-20.0, bb_hands=100), dict(won_bb=20.0, bb_hands=100),
              dict(won_bb=20.5, bb_hands=100), dict(won_bb=-7.0, bb_hands=35),
              dict(won_bb=5.0, bb_hands=0)],
}
_RANGE = {"vpip_minus_pfr": [-5, 5], "bb100": [-20, 20]}


def _rule(key: str, min_hands: int = 30) -> dict:
    return {"min_hands": min_hands, key: _RANGE.get(key, [40, 60])}


def _case_rows():
    """(id, color_tag, cls | None) rows covering every range kind, hands around the min_hands
    (the reg rule's 50 and the rules' 30), no classification row and the manual tags."""
    rows = []
    ids = itertools.count(1)
    for counts in itertools.chain.from_iterable(_EDGE_CASES.values()):
        for hands, is_reg in ((100, False), (100, True), (50, True), (49, False), (30, None),
                              (29, False)):
            rows.append((next(ids), None, _cls(is_reg=is_reg, hands=hands, **counts)))
    rows.append((next(ids), None, None))                       # no classification row
    rows.append((next(ids), None, _cls(is_reg=None, hands=0)))  # tournament-only player
    rows.append((next(ids), None, _cls(is_reg=True, hands=None)))  # counts not filled in yet
    for tag in ("1", " 2", "7", "99", "red", ""):
        rows.append((next(ids), tag, _cls(is_reg=True, hands=100, vpip_hits=50, vpip_opps=100)))
    return rows


def _case_db(rows) -> duckdb.DuckDBPyConnection:
    con = duckdb.connect(":memory:")
    con.execute("CREATE TABLE players (id INTEGER, color_tag VARCHAR)")
    cols = ", ".join(f"{c} {t}" for c, t in pm.COUNT_COLUMNS)
    con.execute(f"CREATE TABLE player_classifications (player_id INTEGER, workspace_id INTEGER, "
                f"is_reg BOOLEAN, {cols})")
    for pid, tag, cls in rows:
        con.execute("INSERT INTO players VALUES (?, ?)", [pid, tag])
        if cls is not None:
            names = ("is_reg",) + pm.COUNT_NAMES
            con.execute(f"INSERT INTO player_classifications (player_id, workspace_id, "
                        f"{', '.join(names)}) VALUES (?, 1, {', '.join('?' for _ in names)})",
                        [pid, *[cls[n] for n in names]])
    return con


def _configs():
    """Rule sets: none, each range kind as the Fish rule and as the Reg rule, both at once (some
    players match both), every range in one rule."""
    yield _rules(50)
    for key in pm.RANGE_KEYS:
        yield _rules(50, fish=_rule(key))
        yield _rules(50, reg=_rule(key, 100))
        yield _rules(50, reg=_rule(key), fish=_rule(key))
    every = {"min_hands": 30, **{k: _RANGE.get(k, [0, 100]) for k in pm.RANGE_KEYS}}
    yield _rules(50, fish=_rule("vpip"), reg=every)
    yield _rules(50, fish=_rule("wtsd"), reg=_rule("bb100"))
    yield _rules(1)


def test_class_sql_equals_resolve_class():
    rows = _case_rows()
    con = _case_db(rows)
    try:
        by_id = {pid: (tag, cls) for pid, tag, cls in rows}
        for rules in _configs():
            got = con.execute(
                f"SELECT p.id, {pm.class_sql(rules)}, {pm.class_source_sql(rules)}, "
                f"{pm.marker_id_sql(rules)} "
                f"FROM players p LEFT JOIN player_classifications pc "
                f"ON pc.player_id = p.id AND pc.workspace_id = 1 ORDER BY p.id").fetchall()
            assert len(got) == len(rows)
            for pid, cohort, src, mid in got:
                tag, cls = by_id[pid]
                want = pm.resolve_class(rules, tag, cls)
                ref = pm.class_marker(want[0])
                assert (cohort, src, mid) == (*want, ref["id"] if ref else None), (rules, tag, cls)
        # each rule matched somewhere and failed somewhere (the table covers both sides)
        for key in pm.RANGE_KEYS:
            hits = {pm.resolve_class(_rules(10 ** 6, fish=_rule(key)), None, cls)[1]
                    for _, _, cls in rows}
            assert hits == {"rule", None}, key
    finally:
        con.close()


def test_class_sql_on_other_aliases():
    rules = _rules(fish=_rule("vpip"))
    for sql in (pm.class_sql(rules, pc="c", p="pl"), pm.marker_id_sql(rules, pc="c", p="pl"),
                pm.class_source_sql(rules, pc="c", p="pl")):
        assert "pc." not in sql and "p.color_tag" not in sql and "?" not in sql
        assert "c.vpip_hits" in sql and "pl.color_tag" in sql


def test_edges_are_inclusive_with_the_tolerance():
    rule = {"min_hands": 1, "vpip": [40, 60]}
    assert pm.rule_matches(rule, _cls(hands=1, vpip_hits=40, vpip_opps=100))
    assert pm.rule_matches(rule, _cls(hands=1, vpip_hits=60, vpip_opps=100))
    assert pm.rule_matches(rule, _cls(hands=1, vpip_hits=401, vpip_opps=1000))      # 40.1
    assert not pm.rule_matches(rule, _cls(hands=1, vpip_hits=601, vpip_opps=1000))  # 60.1
    # the reg rule's 1e-6 tolerance (bb/100 = won bb x 100 / hands with a main blind)
    bb = {"min_hands": 1, "bb100": [-20, 20]}
    assert pm.rule_matches(bb, _cls(hands=1, won_bb=-20.0000005, bb_hands=100))
    assert not pm.rule_matches(bb, _cls(hands=1, won_bb=-20.00001, bb_hands=100))
    assert not pm.rule_matches(bb, _cls(hands=1, won_bb=5.0, bb_hands=0))
    # no sample: the range does not hold
    assert not pm.rule_matches(rule, _cls(hands=1, vpip_hits=0, vpip_opps=0))
    assert not pm.rule_matches(rule, None)


# ── rule validation ─────────────────────────────────────────────────────────────────────────


def _put(client, fish=None, reg=None):
    return client.put("/api/config/player_class_rules", json={"fish": fish, "reg": reg})


@pytest.mark.parametrize("key,lo,hi", [
    ("vpip", 0, 100), ("pfr", 0, 100), ("three_bet", 0, 100), ("limp", 0, 100),
    ("fold_to_steal", 0, 100), ("wtsd", 0, 100), ("vpip_minus_pfr", -100, 100),
    ("bb100", -1000, 1000)])
def test_rule_validation_per_range_kind(client, key, lo, hi):
    ok = _put(client, fish={"min_hands": 1, key: [lo, hi]}, reg={"min_hands": 2, key: [lo, hi]})
    assert ok.status_code == 200, ok.text
    assert ok.json()["value"] == {"fish": {"min_hands": 1, key: [lo, hi]},
                                  "reg": {"min_hands": 2, key: [lo, hi]}}
    for bad in ([lo - 1, hi], [lo, hi + 1], [hi, lo], [lo]):
        for side in ("fish", "reg"):
            r = _put(client, **{side: {"min_hands": 1, key: bad}})
            assert r.status_code == 422, (key, bad, side)


def test_rule_validation_min_hands_and_one_range(client):
    assert _put(client, fish={"min_hands": 1_000_000, "vpip": [10, 10]}).status_code == 200
    for bad in ({"min_hands": 0, "vpip": [0, 1]}, {"min_hands": 1_000_001, "vpip": [0, 1]},
                {"vpip": [0, 1]}, {"min_hands": 5}, {"min_hands": 5, "vpip": None},
                {"min_hands": 5, "vpip": [0, 1], "af": [0, 1]}, {"min_hands": 5.5, "vpip": [0, 1]}):
        assert _put(client, reg=bad).status_code == 422, bad
    # only the two classes
    r = client.put("/api/config/player_class_rules", json={"fish": None, "reg": None, "nit": None})
    assert r.status_code == 422


def test_defaults_have_no_rule_and_the_custom_markers_are_gone(client, db):
    d = client.get("/api/config/player_class_rules").json()
    assert d["is_default"] and d["value"] == {"fish": None, "reg": None}
    assert pm.get_rules(db) == pm.ClassRules(min_hands=10, reg=None, fish=None)
    # the retired section and its id counter are no longer served
    assert client.get("/api/config/color_markers").status_code == 404
    assert client.get("/api/config/color_markers/next-id").status_code == 404
    # absent ranges are left out of the stored value
    r = _put(client, reg={"min_hands": 5, "vpip": [10, 20], "pfr": None})
    assert r.json()["value"]["reg"] == {"min_hands": 5, "vpip": [10, 20]}
    assert pm.get_rules(db).reg == {"min_hands": 5, "vpip": [10, 20]}


def test_a_rule_edit_leaves_the_rebuild_fingerprint_unchanged(client, db):
    cs.ensure_rebuild_fingerprint(db)
    before = cs.current_fingerprint(db)
    assert _put(client, fish={"min_hands": 50, "vpip": [40, 100]}).status_code == 200
    assert cs.current_fingerprint(db) == before
    assert not cs.stats_rebuild_required(db)


# ── classification columns ──────────────────────────────────────────────────────────────────


def _expected_counts(db, pid: int) -> dict:
    hits = {"vpip": "V01", "pfr": "V02", "tb": "P07", "limp": "P22", "fts": "P26F"}
    parts = ["COUNT(*)"]
    for k, row in hits.items():
        parts += [f"SUM({sql_case(row)})", f"SUM({sql_opp(row)})"]
    parts += [f"COUNT(*) FILTER (WHERE {sql_case('E_FLOP_ANY')} = 1 AND hp.went_to_showdown)",
              f"COUNT(*) FILTER (WHERE {sql_case('E_FLOP_ANY')} = 1)",
              "SUM(CAST(COALESCE(hp.won_bb, 0) AS DOUBLE))",
              "SUM(CASE WHEN h.bb_amount > 0 THEN 1 ELSE 0 END)"]
    vals = db.execute(
        f"SELECT {', '.join(parts)} FROM hand_players hp JOIN hands h ON h.id = hp.hand_id "
        f"AND h.workspace_id = hp.workspace_id WHERE hp.player_id = ? AND hp.workspace_id = 1 "
        f"AND hp.is_tournament IS NOT TRUE AND COALESCE(hp.h2n_valid, TRUE)", [pid]).fetchone()
    return dict(zip(pm.COUNT_NAMES, vals))


def _stored(db, pid: int) -> dict:
    vals = db.execute(f"SELECT {', '.join(pm.COUNT_NAMES)} FROM player_classifications "
                      f"WHERE player_id = ? AND workspace_id = 1", [pid]).fetchone()
    return dict(zip(pm.COUNT_NAMES, vals))


def test_the_pass_writes_the_classification_columns(client, db):
    # hands that end preflop: no Board line (the hh() helper always writes one, and a summary
    # board counts as a dealt flop for the players still in)
    for i in range(6):
        text = hh(["Hero", "V"], "V R2.5, Hero F", max_seats=2, hand_no=1 + i, collected={"V": 2})
        text = "".join(line for line in text.splitlines(keepends=True)
                       if not line.startswith("Board ["))
        insert_parsed_hand(db, parse_hand_history(text))
    for i in range(2):   # limped, checked down, both show
        insert_parsed_hand(db, parse_hand_history(hh(
            ["Hero", "V"], "Hero C, V X|V X, Hero X|V X, Hero X|V X, Hero X", max_seats=2,
            hand_no=20 + i, collected={"V": 2}, shows=("Hero", "V"),
            cards={"Hero": "2c3d", "V": "AhAs"})))
    batch_update_player_types(db)
    for name in ("Hero", "V"):
        pid = _pid(db, name)
        got, want = _stored(db, pid), _expected_counts(db, pid)
        assert got["hands"] == 8
        assert got == pytest.approx(want), name
    v = _stored(db, _pid(db, "V"))
    assert v["pfr_hits"] == 6 and v["vpip_hits"] >= 6
    assert v["bb_hands"] == 8 and (v["wtsd_hits"], v["wtsd_opps"]) == (2, 2)
    # is_reg and player_type come out as before (the counts are extra columns)
    assert db.execute("SELECT COUNT(*) FROM player_classifications WHERE is_reg IS NULL "
                      "AND hands > 0").fetchone()[0] == 0


def test_wtsd_on_cards_seats_and_marker_rules_matches_general(client, db):
    # Stats §4.7, Field §14.2. V covers Short, but neither has a flop decision.
    for text in (
        hh(["Short", "V"], "Short R15, V C", stacks={"Short": 15}, hand_no=1,
           cards={"Short": "QcQh", "V": "AsAd"}, shows=("Short", "V"), collected={"V": 30}),
        hh(["V", "Hero"], "V R3, Hero C | Hero B4, V F", hand_no=2,
           board=["2c", "7d", "9h"], collected={"Hero": 10}),
        hh(["Hero", "V"], "Hero R3, V C | V X, Hero B97, V C | |", hand_no=3,
           cards={"Hero": "QcQh", "V": "AsAd"}, shows=("Hero", "V"), collected={"V": 200}),
    ):
        insert_parsed_hand(db, parse_hand_history(text))
    batch_update_player_types(db)
    vid, short = _pid(db, "V"), _pid(db, "Short")
    assert _put(client, reg={"min_hands": 1, "wtsd": [50, 50]},
                fish={"min_hands": 1, "wtsd": [0, 100]}).status_code == 200

    seats = client.get("/api/names/seat-facts", params={"ids": f"{vid},{short}"}).json()["players"]
    assert [s["player_id"] for s in seats] == [vid, short]
    for seat in seats:
        pid = seat["player_id"]
        card = client.get(f"/api/names/{pid}/card").json()
        assert seat["stats"] == card["stats"]
        assert seat["marker"] == card["marker"]
        cell = compute_general(db, pid).cells["postflop.wtsd.Total"]
        counts = _stored(db, pid)
        if pid == short:
            assert counts["hands"] == 1
            assert (counts["wtsd_hits"], counts["wtsd_opps"]) == (0, 0)
            assert (cell.value, cell.sample) == (None, 0)
            assert card["stats"]["wtsd"] is None and card["marker"] is None
        else:
            assert counts["hands"] == 3
            assert (counts["wtsd_hits"], counts["wtsd_opps"]) == (1, 2)
            assert cell.inputs == {"went_to_showdown": 1, "flop_action_hands": 2}
            freq = card["stats"]["wtsd"]
            assert (cell.sample, cell.value) == (2, 50)
            assert (freq["hits"], freq["opps"], freq["pct"]) == (1, cell.sample, cell.value)
            assert (card["marker"], card["marker_source"]) == (REG_REF, "rule")

    # The players list applies the same rules in SQL, including the empty-sample check.
    for marker, expected in ((2, {vid}), (1, set())):
        rows = client.get("/api/players", params={"min_hands": 0, "marker": marker}).json()["players"]
        assert {p["id"] for p in rows} & {vid, short} == expected


def test_a_tournament_only_player_gets_hands_zero(client, db):
    _process_hands(db, [(GG / "tournament_basic.txt").read_text()], 1)
    batch_update_player_types(db)
    rows = db.execute(f"SELECT p.username, pc.is_reg, {', '.join('pc.' + c for c in pm.COUNT_NAMES)} "
                      "FROM player_classifications pc JOIN players p ON p.id = pc.player_id "
                      "WHERE pc.workspace_id = 1").fetchall()
    assert rows
    for name, is_reg, *counts in rows:
        assert is_reg is None, name
        assert all(c == 0 for c in counts), (name, counts)   # 0, never NULL
    pid = _pid(db, "p1aa")
    card = client.get(f"/api/names/{pid}/card", params={"session_type": "tournament"}).json()
    assert card["stats"] is None and card["cohort"] == "untyped" and card["hands"] > 0
    # Won from you follows the session type (FIELD.md §14.3): chips in tournaments
    assert card["won_from_you_unit"] == "chips" and card["hands_with_you"] > 0
    assert card["won_from_you"] is not None


def test_backfill_runs_once_and_waits_for_a_pending_rebuild(client, db, monkeypatch):
    _hands(db, 3)
    db.execute("UPDATE player_classifications SET hands = NULL, vpip_hits = NULL")
    db.execute("DELETE FROM settings WHERE key = ?", [pm.COUNTS_SETTING])
    # a pending rebuild writes the columns itself: skipped, tried again next start
    monkeypatch.setitem(app_db._rebuild_status, "active", True)
    assert pm.backfill_counts_if_needed(db) is False
    assert db.execute("SELECT 1 FROM settings WHERE key = ?", [pm.COUNTS_SETTING]).fetchone() is None
    monkeypatch.setitem(app_db._rebuild_status, "active", False)
    assert pm.backfill_counts_if_needed(db) is True
    assert db.execute("SELECT COUNT(*) FROM player_classifications WHERE hands IS NULL "
                      "OR vpip_hits IS NULL").fetchone()[0] == 0
    assert db.execute("SELECT value FROM settings WHERE key = ?",
                      [pm.COUNTS_SETTING]).fetchone()[0] == "1"
    db.execute("UPDATE player_classifications SET hands = NULL")
    assert pm.backfill_counts_if_needed(db) is False   # once


# ── the players list, the counter ───────────────────────────────────────────────────────────


def _player(client, name: str, **params) -> dict:
    pl = client.get("/api/players", params={"min_hands": 0, **params}).json()["players"]
    return next(p for p in pl if p["username"] == name)


def test_players_list_reads_the_rules(client, db):
    _hands(db, 12)   # V opens 12 of 12: VPIP = PFR = 100; the reg rule calls him a fish
    assert _player(client, "V")["marker"] == FISH_REF
    loose = {"min_hands": 10, "vpip": [90, 100], "pfr": [90, 100]}
    assert _put(client, reg=loose).status_code == 200
    assert _player(client, "V")["marker"] == REG_REF
    filtered = client.get("/api/players", params={"min_hands": 0, "marker": 2}).json()["players"]
    assert "V" in [p["username"] for p in filtered]
    assert "V" not in [p["username"] for p in client.get(
        "/api/players", params={"min_hands": 0, "marker": 1}).json()["players"]]
    vid = _pid(db, "V")
    assert client.get(f"/api/players/{vid}").json()["marker"] == REG_REF
    # the Fish / Reg filter stays the reg rule's verdict
    fish = client.get("/api/players", params={"min_hands": 0, "reg": False}).json()["players"]
    assert "V" in [p["username"] for p in fish]
    # a class id other than Fish / Reg is refused
    for bad in (0, 3, 9):
        assert client.get("/api/players", params={"min_hands": 0, "marker": bad}).status_code == 422


def test_a_short_name_has_no_class_without_a_rule(client, db):
    _hands(db, 3)    # under the reg rule's 10 hands
    assert _player(client, "V")["marker"] is None
    assert _put(client, fish={"min_hands": 3, "pfr": [50, 100]}).status_code == 200
    assert _player(client, "V")["marker"] == FISH_REF


def test_a_manual_class_bumps_the_counter_and_is_seen_at_once(client, db):
    _hands(db, 12)
    vid = _pid(db, "V")
    params = {"min_hands": 0, "marker": 2}
    # V is a fish: not in the Reg list, which is now cached
    assert vid not in [p["id"] for p in client.get("/api/players", params=params).json()["players"]]
    before = pm.marker_counter()
    assert client.patch(f"/api/players/{vid}/notes", json={"color_tag": "2"}).status_code == 200
    assert pm.marker_counter() == before + 1
    marked = client.get("/api/players", params=params).json()["players"]
    assert [p["username"] for p in marked if p["id"] == vid] == ["V"]
    assert marked[[p["id"] for p in marked].index(vid)]["marker"] == REG_REF
    # a notes-only write leaves the counter
    client.patch(f"/api/players/{vid}/notes", json={"notes": "x"})
    assert pm.marker_counter() == before + 1
    # only Fish / Reg can be set by hand ('' clears)
    for bad in ("3", "red", "12"):
        assert client.patch(f"/api/players/{vid}/notes", json={"color_tag": bad}).status_code == 422
    assert client.patch(f"/api/players/{vid}/notes", json={"color_tag": ""}).status_code == 200
    assert _player(client, "V")["marker"] == FISH_REF


def test_a_rule_edit_reaches_the_cached_marker_filter(client, db):
    _hands(db, 12)
    params = {"min_hands": 0, "marker": 2}
    assert "V" not in [p["username"] for p in client.get("/api/players", params=params).json()["players"]]
    assert _put(client, reg={"min_hands": 10, "pfr": [90, 100]}).status_code == 200
    assert "V" in [p["username"] for p in client.get("/api/players", params=params).json()["players"]]


def test_rules_hash_is_stable():
    a = _rules(10, reg={"min_hands": 5, "vpip": [1, 2]})
    b = _rules(10, reg={"vpip": [1, 2], "min_hands": 5})
    assert pm.rules_hash(a) == pm.rules_hash(b)
    assert pm.rules_hash(a) != pm.rules_hash(_rules(10))
    assert pm.rules_hash(a) != pm.rules_hash(_rules(11, reg={"min_hands": 5, "vpip": [1, 2]}))
    # the same range as the Fish rule instead of the Reg rule is another key
    assert pm.rules_hash(a) != pm.rules_hash(_rules(10, fish={"min_hands": 5, "vpip": [1, 2]}))
