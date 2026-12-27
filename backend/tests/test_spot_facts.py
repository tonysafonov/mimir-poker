"""Stored per-seat spot facts (`hand_players.h2n_start`, `h2n_pot`, app/h2n/spot_facts.py) and the
plain Reports steps on them: raiser, covering, pot, noallin, nohu, plus bounty and vs.

None of these is a Hand2Note number: the definitions are Mimir Poker's own, read from what a hand
history states, so the tests pin those definitions on small hands, and on the 20k bench hands
that each step partitions or complements what it should. The `faced` prefilter must not move a
number: its chains are compared with the same chains decoded in full.

Small hands come from `tests.test_h2n_matcher.hh` (blinds $0.5/$1, BTN SB BB UTG MP CO).
"""

from __future__ import annotations

import math
from pathlib import Path
from unittest.mock import patch

import duckdb
import pytest
from fastapi.testclient import TestClient

import app.db as app_db
from app import player_markers
from app import data_generation
from app.api.import_hands import _process_hands, reset_import_cache
from app.db import init_schema
from app.h2n import compute_h2n
from app.h2n import spot_facts as sf
from app.h2n.seqcodec import decode_sequence
from app.h2n.sequence import build_sequence
from app.heroes import invalidate_hero_cache
from app.main import app
from app.parsers.ggpoker import parse_hand_history
from app.reports import chain as chain_mod
from app.reports import fact_plan, spots, stat_sets
from app.reports.chain import CHAIN
from tests.test_h2n_matcher import SIX, hh

FIXTURES = Path(__file__).parent / "fixtures"


def _cols(script: str, order=SIX, **kw) -> dict[str, dict]:
    return compute_h2n(parse_hand_history(hh(order, script, **kw)), use_cache=False)


def _faced(c: dict) -> int:
    return c["h2n_start"] & 15


def _raiser(c: dict) -> int:
    return (c["h2n_start"] >> sf.RAISER_SHIFT) & 7


def _cover(c: dict) -> int:
    return (c["h2n_start"] >> sf.COVER_SHIFT) & 3


def _pot(c: dict) -> tuple[int, int, int, bool, int]:
    v = c["h2n_pot"]
    return (v & 7, (v >> sf.ROLE_SHIFT) & 3, (v >> sf.PLACE_SHIFT) & 3,
            bool(v & sf.MULTIWAY_BIT), (v >> sf.OPP_SHIFT) & 7)


POT, ROLE, PLACE, POS = sf.POT_CODE, sf.ROLE_CODE, sf.PLACE_CODE, sf.POS_CODE


def test_stored_codes_are_fixed():
    # Stored in hand_players: a changed code needs a STAT_VERSION bump
    assert set(sf.START_FACED_CODE) == set(spots.FACED_START)
    assert sorted(sf.START_FACED_CODE.values()) == list(range(1, 12))
    assert sf.START_FACED_CODE["open_raise"] == 5 and sf.START_FACED_CODE["open_complete"] == 11
    assert POS == {"EP": 1, "MP": 2, "CO": 3, "BTN": 4, "SB": 5, "BB": 6}
    assert POT == {"no_flop": 1, "limped": 2, "single_raised": 3, "three_bet": 4,
                   "four_bet_plus": 5}


# ── h2n_start ────────────────────────────────────────────────────────────


def test_first_raiser_is_the_first_raise_in_front_of_the_first_action():
    c = _cols("UTG F, MP R3, CO R9, BTN F, SB F, BB F, MP F")
    assert _raiser(c["BB"]) == POS["MP"] and _faced(c["BB"]) == sf.START_FACED_CODE["open_raise_3bet"]
    assert _raiser(c["CO"]) == POS["MP"] and _faced(c["CO"]) == sf.START_FACED_CODE["open_raise"]
    # no raise in front of the opener, nor of the player who folded before it
    assert _raiser(c["MP"]) == 0 and _faced(c["MP"]) == sf.START_FACED_CODE["unopened"]
    assert _raiser(c["UTG"]) == 0


def test_limper_has_no_raiser_in_front_and_a_limp_and_raise_has():
    c = _cols("UTG C, MP R4, CO F, BTN F, SB F, BB F, UTG F")
    assert _raiser(c["UTG"]) == 0
    assert _raiser(c["BB"]) == POS["MP"]
    assert _faced(c["BB"]) == sf.START_FACED_CODE["limp_and_raise"]


def test_walk_big_blind_has_no_start_row():
    c = _cols("UTG F, MP F, CO F, BTN F, SB F")
    assert c["BB"]["h2n_start"] == 0
    assert _pot(c["BB"])[0] == POT["no_flop"]


def test_heads_up_bit_is_two_players_seated():
    hu = _cols("BTN R3, BB C | BB X, BTN X", order=["BTN", "BB"])
    assert hu["BTN"]["h2n_start"] & sf.HEADS_UP_BIT and hu["BB"]["h2n_start"] & sf.HEADS_UP_BIT
    # heads-up on the flop of a full table is no heads-up hand
    c = _cols("UTG F, MP F, CO F, BTN R3, SB F, BB C | BB X, BTN X")
    assert not c["BB"]["h2n_start"] & sf.HEADS_UP_BIT


# ── covering ─────────────────────────────────────────────────────────────


def test_covering_compares_stacks_with_the_raiser_in_front():
    script = "UTG F, MP F, CO R3, BTN F, SB F, BB F"
    c = _cols(script, stacks={"CO": 50, "BB": 80, "SB": 20, "BTN": 50})
    assert _cover(c["BB"]) == sf.COVER_CODE["covers"]
    assert _cover(c["SB"]) == sf.COVER_CODE["covered"]
    assert _cover(c["BTN"]) == sf.COVER_CODE["equal"]
    assert _cover(c["CO"]) == 0               # he raised first and nobody raised him
    assert _cover(c["UTG"]) == 0              # folded before the raise


def test_covering_counts_a_blind_as_part_of_the_stack():
    # the big blind's $1 is in front of him, not gone: 50 against 50 is no cover
    c = _cols("UTG R3, MP F, CO F, BTN F, SB F, BB F", stacks={"UTG": 50, "BB": 50})
    assert _cover(c["BB"]) == sf.COVER_CODE["equal"]


def test_covering_reads_the_three_bet_of_an_open():
    c = _cols("UTG R3, MP F, CO R9, BTN F, SB F, BB F, UTG F", stacks={"UTG": 40, "CO": 100})
    assert _raiser(c["UTG"]) == 0
    assert _cover(c["UTG"]) == sf.COVER_CODE["covered"]
    assert _cover(c["CO"]) == sf.COVER_CODE["covers"]        # against UTG's open


def test_covering_needs_a_decision():
    # the big blind is all-in on his post: he decides nothing
    c = _cols("UTG R3, MP F, CO F, BTN F, SB F", stacks={"BB": 1})
    assert _cover(c["BB"]) == 0 and _raiser(c["BB"]) == 0


# ── h2n_pot ──────────────────────────────────────────────────────────────


def test_single_raised_pot_roles_and_places():
    c = _cols("UTG F, MP F, CO R3, BTN F, SB F, BB C | BB X, CO X")
    assert _pot(c["CO"]) == (POT["single_raised"], ROLE["raiser"], PLACE["ip"], False, POS["BB"])
    assert _pot(c["BB"]) == (POT["single_raised"], ROLE["caller"], PLACE["oop"], False, POS["CO"])
    assert _pot(c["UTG"]) == (POT["no_flop"], 0, 0, False, 0)


def test_three_bet_pot_the_last_raiser_is_the_raiser():
    c = _cols("UTG R3, MP F, CO F, BTN R9, SB F, BB F, UTG C | UTG X, BTN X")
    assert _pot(c["BTN"]) == (POT["three_bet"], ROLE["raiser"], PLACE["ip"], False, POS["EP"])
    assert _pot(c["UTG"]) == (POT["three_bet"], ROLE["caller"], PLACE["oop"], False, POS["BTN"])


def test_four_bet_pot_and_more():
    c = _cols("UTG R3, MP F, CO F, BTN R9, SB F, BB F, UTG R20, BTN R50, UTG C | UTG X, BTN X")
    assert _pot(c["BTN"])[:2] == (POT["four_bet_plus"], ROLE["raiser"])
    assert _pot(c["UTG"])[:2] == (POT["four_bet_plus"], ROLE["caller"])


def test_limped_pot_has_no_role():
    c = _cols("UTG C, MP F, CO F, BTN F, SB F, BB X | BB X, UTG X")
    assert _pot(c["UTG"]) == (POT["limped"], 0, PLACE["ip"], False, POS["BB"])
    assert _pot(c["BB"]) == (POT["limped"], 0, PLACE["oop"], False, POS["EP"])


def test_multiway_places_and_no_opponent():
    c = _cols("UTG F, MP F, CO R3, BTN C, SB F, BB C | BB X, CO X, BTN X")
    assert _pot(c["BB"]) == (POT["single_raised"], ROLE["caller"], PLACE["oop"], True, 0)
    assert _pot(c["CO"]) == (POT["single_raised"], ROLE["raiser"], PLACE["middle"], True, 0)
    assert _pot(c["BTN"]) == (POT["single_raised"], ROLE["caller"], PLACE["ip"], True, 0)


def test_uncalled_raise_is_no_flop_for_the_raiser_too():
    c = _cols("UTG F, MP F, CO R3, BTN F, SB F, BB F")
    assert _pot(c["CO"]) == (POT["no_flop"], 0, 0, False, 0)


def test_heads_up_hand_button_acts_last():
    c = _cols("BTN R3, BB C | BB X, BTN X", order=["BTN", "BB"])
    assert _pot(c["BTN"])[2] == PLACE["ip"] and _pot(c["BB"])[2] == PLACE["oop"]


def test_seat_sitting_out_has_no_pot_type():
    # parsers mostly drop such a seat; build_sequence marks one it keeps with an infinite
    # start_left
    seq = build_sequence(parse_hand_history(hh(SIX, "UTG F, MP F, CO R3, BTN F, SB F, BB C")))
    away = seq.index["UTG"]
    seq.start_left[away] = math.inf
    seq.fold_street[away] = -1
    pots = sf.pot_values(seq)
    assert pots[away] == 0
    assert pots[seq.index["CO"]] & 7 == POT["single_raised"]
    assert not pots[seq.index["CO"]] & sf.MULTIWAY_BIT


def test_all_in_preflop_keeps_its_pot_type():
    c = _cols("UTG R3, MP F, CO F, BTN F, SB F, BB R100, UTG C", board=["2c", "7d", "9h", "Ts", "Kd"])
    assert _pot(c["BB"])[:2] == (POT["three_bet"], ROLE["raiser"])
    assert _pot(c["UTG"])[:2] == (POT["three_bet"], ROLE["caller"])


# ── on stored hands ──────────────────────────────────────────────────────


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


def _res(db, hero, steps: list[dict]):
    return chain_mod.resolve(db, 1, hero, CHAIN.validate_python(steps))


def _n(db, hero, *steps: dict) -> int:
    return _res(db, hero, list(steps)).n_cases


def test_stored_start_equals_the_decoded_hand(bench_db):
    names = dict(bench_db.execute("SELECT id, username FROM players").fetchall())
    seqs = {h: decode_sequence(b) for h, b in bench_db.execute(
        "SELECT hand_id, h2n_seq FROM hand_players WHERE h2n_seq IS NOT NULL").fetchall()}
    raised = 0
    for hid, pid, start in bench_db.execute(
            "SELECT hand_id, player_id, h2n_start FROM hand_players").fetchall():
        seq = seqs[hid]
        p = seq.index[names[pid]]
        faced = spots.start_faced(seq, p)
        assert start & 15 == (sf.START_FACED_CODE[faced[0]] if faced else 0), (hid, names[pid])
        q = sf.first_raiser(seq, p)
        assert (start >> sf.RAISER_SHIFT) & 7 == (POS[seq.pos[q]] if q is not None else 0)
        raised += q is not None
    assert raised > 40_000


def test_no_flop_is_exactly_not_having_seen_the_flop(bench_db):
    bad = bench_db.execute("SELECT COUNT(*) FROM hand_players WHERE (h2n_pot & 7 = 1) = saw_flop "
                           "OR h2n_pot & 7 = 0").fetchone()[0]
    assert bad == 0


def test_every_flop_has_one_player_acting_first_and_one_last(bench_db):
    bad = bench_db.execute(
        "SELECT COUNT(*) FROM (SELECT hand_id, "
        "COUNT(*) FILTER (WHERE (h2n_pot >> 5) & 3 = 1) i, "
        "COUNT(*) FILTER (WHERE (h2n_pot >> 5) & 3 = 2) o, "
        "COUNT(*) FILTER (WHERE (h2n_pot >> 3) & 3 = 1) r FROM hand_players "
        "WHERE h2n_pot & 7 > 1 GROUP BY hand_id HAVING i <> 1 OR o <> 1 OR r > 1)").fetchone()[0]
    assert bad == 0


def test_pot_types_partition_the_players_hands(db, hero):
    total = _n(db, hero)
    parts = [_n(db, hero, {"k": "pot", "v": [t]}) for t in POT]
    assert sum(parts) == total and all(parts)
    assert _n(db, hero, {"k": "pot", "v": list(POT)}) == total


def test_pot_narrowing_fields_add_up(db, hero):
    srp = {"k": "pot", "v": ["single_raised"]}
    assert (_n(db, hero, {**srp, "role": "raiser"}) + _n(db, hero, {**srp, "role": "caller"})
            == _n(db, hero, srp))
    assert (_n(db, hero, {**srp, "players": "heads_up"}) + _n(db, hero, {**srp, "players": "multiway"})
            == _n(db, hero, srp))
    assert (sum(_n(db, hero, {**srp, "place": p}) for p in PLACE) == _n(db, hero, srp))
    heads_up = _n(db, hero, {**srp, "players": "heads_up"})
    opps = sum(_n(db, hero, {**srp, "opp": [p]})
               for p in ("EP", "MP", "CO", "BTN", "SB", "BB", "SBHU", "BBHU"))
    assert opps == heads_up
    assert _n(db, hero, {"k": "pot", "v": ["no_flop"], "players": "heads_up"}) == 0


def test_raiser_step_reads_the_position_in_front(db, hero):
    in_front = sum(_n(db, hero, {"k": "raiser", "v": [p]})
                   for p in ("EP", "MP", "CO", "BTN", "SB", "BB", "SBHU", "BBHU"))
    assert in_front == db.execute(
        "SELECT COUNT(*) FROM hand_players hp WHERE player_id = ? AND h2n_valid "
        "AND (h2n_start >> 4) & 7 <> 0", [hero]).fetchone()[0]
    want = sum(1 for h in _res(db, hero, [{"k": "faced", "street": "preflop", "a": "open_raise"}]).hands
               if h.case)
    got = sum(_n(db, hero, {"k": "faced", "street": "preflop", "a": "open_raise"},
                 {"k": "raiser", "v": [p]})
              for p in ("EP", "MP", "CO", "BTN", "SB", "BB", "SBHU", "BBHU"))
    assert got == want


def test_raiser_keeps_a_heads_up_seat_apart_like_pos():
    assert "NOT" in sf.seat_sql(sf.RAISER_SQL, ["SB"])
    assert "NOT" not in sf.seat_sql(sf.RAISER_SQL, ["SBHU"])
    assert "h2n_start & 128" not in sf.seat_sql(sf.RAISER_SQL, ["BTN"])


def test_noallin_is_the_complement_of_the_allin_steps(db, hero):
    allin = sum(_n(db, hero, {"k": "allin", "street": s})
                for s in ("preflop", "flop", "turn", "river"))
    assert allin > 0
    assert _n(db, hero, {"k": "noallin"}) + allin == _n(db, hero)


def test_noallin_leaves_out_rows_that_were_not_computed(bench_db_copy):
    conn = bench_db_copy("processed_20k")
    hero = conn.execute("SELECT id FROM players WHERE username = 'Hero'").fetchone()[0]
    with patch.object(app_db, "_conn", conn):
        invalidate_hero_cache()
        chain_mod.clear_cache()
        before = _n(conn, hero, {"k": "noallin"})
        conn.execute("UPDATE hand_players SET h2n_first = NULL WHERE id = (SELECT MIN(id) FROM "
                     "hand_players WHERE player_id = ? AND h2n_allin_street IS NULL)", [hero])
        data_generation.bump()
        assert _n(conn, hero, {"k": "noallin"}) == before - 1
    chain_mod.clear_cache()
    invalidate_hero_cache()
    conn.close()


def test_nohu_is_the_complement_of_the_heads_up_positions(db, hero):
    hu = _n(db, hero, {"k": "pos", "v": ["SBHU", "BBHU"]})
    assert hu > 0
    assert _n(db, hero, {"k": "nohu"}) + hu == _n(db, hero)


def test_covering_values_leave_out_equal_stacks_and_no_raise():
    # Hero has 50 BB. Two smaller stacks raise, one matches, one covers.
    # The final short stack only limps, so neither covering filter counts it.
    hands = [
        hh(["BTN", "Hero"], preflop + " | Hero X, BTN X" * 3, hand_no=i,
           stacks={"BTN": stack, "Hero": 50}, cards={"BTN": "AcAd", "Hero": "QsJd"},
           shows=("Hero", "BTN"), collected={"BTN": pot})
        for i, (stack, preflop, pot) in enumerate([
            (20, "BTN R3, Hero C", 6),
            (40, "BTN R3, Hero C", 6),
            (50, "BTN R3, Hero C", 6),
            (80, "BTN R3, Hero C", 6),
            (20, "BTN C, Hero X", 2),
        ], 1)
    ]
    reset_import_cache()
    invalidate_hero_cache()
    data_generation.bump()
    with duckdb.connect(":memory:") as db, patch.object(app_db, "_conn", db):
        init_schema(db)
        assert _process_hands(db, hands).imported == 5
        hero = db.execute("SELECT id FROM players WHERE username = 'Hero'").fetchone()[0]
        covers = _n(db, hero, {"k": "covering", "v": "covers"})
        covered = _n(db, hero, {"k": "covering", "v": "covered"})
        assert (covers, covered) == (2, 1)
        assert covers + covered == db.execute(
            "SELECT COUNT(*) FROM hand_players WHERE player_id = ? AND h2n_valid "
            "AND (h2n_start >> 8) & 3 IN (1, 2)", [hero]).fetchone()[0]
        assert covers + covered < _n(db, hero) == 5
    chain_mod.clear_cache()
    invalidate_hero_cache()


# ── the hand-start faced prefilter moves no number ───────────────────────


def _hands(res) -> list[tuple]:
    return [(h.hid, h.case, h.hit, h.won_bb) for h in res.hands]


@pytest.mark.parametrize("key", sorted(sf.START_FACED_CODE))
def test_faced_prefilter_keeps_the_same_hands(db, hero, key):
    steps = [{"k": "faced", "street": "preflop", "a": key}]
    res = _res(db, hero, steps)
    assert "h2n_start" in res.where
    with patch.object(fact_plan, "decode_prefilter", lambda chain: ""):
        chain_mod.clear_cache()
        full = _res(db, hero, steps)
    assert "h2n_start" not in full.where
    assert _hands(res) == _hands(full) and res.n_cases == full.n_cases


def test_faced_prefilter_under_plain_and_later_spot_steps(db, hero):
    steps = [{"k": "pos", "v": ["BB"]}, {"k": "faced", "street": "preflop", "a": "open_raise"},
             {"k": "next", "street": "preflop", "a": "call"}]
    res = _res(db, hero, steps)
    with patch.object(fact_plan, "decode_prefilter", lambda chain: ""):
        chain_mod.clear_cache()
        full = _res(db, hero, steps)
    assert res.n_cases == full.n_cases > 0 and _hands(res) == _hands(full)


def test_faced_prefilter_only_applies_to_a_hand_start_step():
    assert fact_plan.decode_prefilter(CHAIN.validate_python(
        [{"k": "faced", "street": "flop", "a": "villain_bet"}])) == ""
    assert "h2n_start" not in fact_plan.decode_prefilter(CHAIN.validate_python(
        [{"k": "row", "key": "P03"}, {"k": "faced", "street": "preflop", "a": "open_raise"}]))


def test_faced_prefilter_keeps_rows_without_a_stored_value(bench_db_copy):
    conn = bench_db_copy("processed_20k")
    hero = conn.execute("SELECT id FROM players WHERE username = 'Hero'").fetchone()[0]
    steps = [{"k": "faced", "street": "preflop", "a": "open_raise"}]
    with patch.object(app_db, "_conn", conn):
        invalidate_hero_cache()
        chain_mod.clear_cache()
        want = _hands(_res(conn, hero, steps))
        conn.execute("UPDATE hand_players SET h2n_start = NULL WHERE player_id = ?", [hero])
        data_generation.bump()
        assert _hands(_res(conn, hero, steps)) == want
    chain_mod.clear_cache()
    invalidate_hero_cache()
    conn.close()


# ── vs ───────────────────────────────────────────────────────────────────


def _vs_want(db, hero) -> tuple[int, int]:
    """(`regs`, `fish`) hand counts of the hero, counted without the step's SQL: each opponent's
    class (app/player_markers.py: a hand-set mark, else a Fish / Reg rule, else the reg rule's
    verdict for a name with its minimum hands; any other name has no type)."""
    rules = chain_mod.class_rules(db)
    kinds = {}
    for cohort, flag in (("reg", True), ("fish", False)):
        for (pid,) in db.execute(chain_mod.class_ids_sql(rules, 1, cohort)).fetchall():
            kinds[pid] = flag
    seats: dict = {}
    for hid, pid in db.execute("SELECT hand_id, player_id FROM hand_players").fetchall():
        seats.setdefault(hid, []).append(pid)
    regs = fish = 0
    for (hid,) in db.execute("SELECT hand_id FROM hand_players WHERE player_id = ? AND h2n_valid",
                             [hero]).fetchall():
        others = [kinds.get(p) for p in seats[hid] if p != hero]
        fish += any(k is False for k in others)
        regs += all(k is True for k in others)
    return regs, fish


def test_vs_reads_the_opponents_classification(bench_db_copy):
    conn = bench_db_copy("processed_20k")
    hero = conn.execute("SELECT id FROM players WHERE username = 'Hero'").fetchone()[0]
    with patch.object(app_db, "_conn", conn):
        invalidate_hero_cache()
        chain_mod.clear_cache()
        regs, fish = _vs_want(conn, hero)
        assert fish > 0
        assert _n(conn, hero, {"k": "vs", "v": "fish"}) == fish
        assert _n(conn, hero, {"k": "vs", "v": "regs"}) == regs

        # every opponent of one hand marked Reg by hand: the hand moves over, with no hand
        # changing, and a cached resolution notices (the marker counter is part of its key)
        hid = conn.execute("SELECT hand_id FROM hand_players WHERE player_id = ? LIMIT 1",
                           [hero]).fetchone()[0]
        others = [r[0] for r in conn.execute(
            "SELECT player_id FROM hand_players WHERE hand_id = ? AND player_id <> ?",
            [hid, hero]).fetchall()]
        conn.execute("UPDATE players SET color_tag = '2' WHERE id = ANY(?::INTEGER[])", [others])
        player_markers.bump_marker_counter()
        regs2, fish2 = _vs_want(conn, hero)
        assert regs2 > regs
        assert _n(conn, hero, {"k": "vs", "v": "regs"}) == regs2
        assert _n(conn, hero, {"k": "vs", "v": "fish"}) == fish2

        # an unclassified opponent (no mark, no classification row): neither reg nor fish
        conn.execute("UPDATE players SET color_tag = NULL WHERE id = ?", [others[0]])
        conn.execute("DELETE FROM player_classifications WHERE player_id = ?", [others[0]])
        player_markers.bump_marker_counter()
        data_generation.bump_derived(1)
        regs3, fish3 = _vs_want(conn, hero)
        assert regs3 < regs2
        assert _n(conn, hero, {"k": "vs", "v": "regs"}) == regs3
        assert _n(conn, hero, {"k": "vs", "v": "fish"}) == fish3
    chain_mod.clear_cache()
    invalidate_hero_cache()
    conn.close()


def test_vs_ignores_the_players_own_classification(bench_db_copy):
    conn = bench_db_copy("processed_20k")
    hero = conn.execute("SELECT id FROM players WHERE username = 'Hero'").fetchone()[0]
    with patch.object(app_db, "_conn", conn):
        invalidate_hero_cache()
        chain_mod.clear_cache()
        want = _n(conn, hero, {"k": "vs", "v": "fish"})
        conn.execute("DELETE FROM player_classifications WHERE player_id = ?", [hero])
        conn.execute("INSERT INTO player_classifications (player_id, workspace_id, is_reg) "
                     "VALUES (?, 1, FALSE)", [hero])
        data_generation.bump_derived(1)
        assert _n(conn, hero, {"k": "vs", "v": "fish"}) == want
    chain_mod.clear_cache()
    invalidate_hero_cache()
    conn.close()


# ── tournaments: bounty, and cash / tournament isolation ─────────────────


@pytest.fixture(scope="module")
def mixed_db():
    reset_import_cache()
    invalidate_hero_cache()
    data_generation.bump()
    conn = duckdb.connect(":memory:")
    init_schema(conn)
    texts = [(FIXTURES / "ggpoker" / f"{n}.txt").read_text(encoding="utf-8")
             for n in ("sample", "tournament_basic", "tournament_headers")]
    with patch("app.api.import_hands._calc_equity", None):
        _process_hands(conn, texts, 1)
    yield conn
    conn.close()
    invalidate_hero_cache()


def _session(db, steps: list[dict], session: str) -> int:
    pid = db.execute("SELECT id FROM players WHERE username = 'Hero'").fetchone()[0]
    return chain_mod.resolve(db, 1, pid, CHAIN.validate_python(steps), session=session).n_cases


def test_bounty_splits_the_tournament_hands(mixed_db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", mixed_db)
    chain_mod.clear_cache()
    invalidate_hero_cache()
    pid = mixed_db.execute("SELECT id FROM players WHERE username = 'Hero'").fetchone()[0]
    want = dict(mixed_db.execute(
        "SELECT t.is_knockout, COUNT(*) FROM hand_players hp JOIN hands h ON h.id = hp.hand_id "
        "AND h.workspace_id = hp.workspace_id JOIN tournaments t ON t.workspace_id = h.workspace_id "
        "AND t.site_id = h.site_id AND t.tournament_id = h.tournament_id "
        "WHERE hp.player_id = ? AND COALESCE(hp.h2n_valid, TRUE) GROUP BY 1", [pid]).fetchall())
    assert want[True] and want[False]
    assert _session(mixed_db, [{"k": "bounty", "v": "bounty"}], "tournament") == want[True]
    assert _session(mixed_db, [{"k": "bounty", "v": "no_bounty"}], "tournament") == want[False]
    assert _session(mixed_db, [], "tournament") == want[True] + want[False]


def test_cash_hands_match_no_bounty_step_and_tournament_hands_no_vs_step(mixed_db, monkeypatch):
    monkeypatch.setattr(app_db, "_conn", mixed_db)
    chain_mod.clear_cache()
    invalidate_hero_cache()
    assert _session(mixed_db, [], "cash") > 0
    assert _session(mixed_db, [{"k": "bounty", "v": "bounty"}], "cash") == 0
    assert _session(mixed_db, [{"k": "bounty", "v": "no_bounty"}], "cash") == 0
    assert _session(mixed_db, [{"k": "vs", "v": "fish"}], "tournament") == 0
    assert _session(mixed_db, [{"k": "vs", "v": "regs"}], "tournament") == 0


# ── contract ─────────────────────────────────────────────────────────────

NEW_STEPS = [
    {"k": "raiser", "v": ["BTN", "SBHU"]},
    {"k": "covering", "v": "covers"},
    {"k": "pot", "v": ["single_raised", "three_bet"], "role": "caller", "place": "oop",
     "players": "heads_up", "opp": ["BTN"]},
    {"k": "noallin"},
    {"k": "nohu"},
    {"k": "bounty", "v": "no_bounty"},
    {"k": "vs", "v": "regs"},
]


@pytest.mark.parametrize("step", NEW_STEPS, ids=lambda s: s["k"])
def test_new_steps_are_plain_and_reach_the_endpoints(db, step):
    assert step["k"] in chain_mod.PLAIN_KINDS
    assert chain_mod.plain_sql(CHAIN.validate_python([step]))[0]
    r = TestClient(app).post("/api/reports/split", json={"workspace_id": 1, "chain": [step],
                                                         "type": "positions"})
    assert r.status_code == 200, r.text


@pytest.mark.parametrize("step", [
    {"k": "raiser", "v": []}, {"k": "raiser", "v": ["UTG"]}, {"k": "covering", "v": "equal"},
    {"k": "pot", "v": []}, {"k": "pot", "v": ["limp"]}, {"k": "pot", "v": ["limped"], "role": "x"},
    {"k": "noallin", "v": True}, {"k": "bounty", "v": "freezeout"}, {"k": "vs", "v": "nits"},
], ids=str)
def test_bad_steps_are_refused(db, step):
    r = TestClient(app).post("/api/reports/split", json={"workspace_id": 1, "chain": [step],
                                                         "type": "positions"})
    assert r.status_code == 422, r.text


def test_own_filters_keep_the_pages_stat_set():
    def cat(*steps):
        chain = CHAIN.validate_python(list(steps))
        return stat_sets.category(chain, chain_mod.chain_ctx)

    session = {"k": "session", "start": "2026-01-01T10:00:00", "end": "2026-01-01T12:00:00"}
    allin = {"k": "allin", "street": "preflop"}
    for step in NEW_STEPS:
        assert cat(step) == cat()
        assert cat(step, session) == cat(session)
        assert cat(session, step) == cat(session)
        assert cat(allin, step) == cat(allin)


def test_tournament_scope_of_the_new_steps():
    def scope(step):
        return stat_sets.tournament_scope(CHAIN.validate_python([step]))

    hand_level = {s["k"]: scope(s) for s in NEW_STEPS}
    assert hand_level == {"raiser": "hand_winnings", "covering": "hand_winnings",
                          "pot": "hand_winnings", "noallin": "hand_winnings",
                          "nohu": "tournaments", "bounty": "tournaments", "vs": "tournaments"}
