"""Stored bet facts (docs/specs/FIELD.md §6, tests listed in §19): `hp_bets` / `hp_bet_answers`
rows and `hand_players.h2n_bets`, from small GG hands built per case, the import paths (in-process,
pool, single hand), the background fill and the delete paths. Spot 10 / 20 against the Reports rows
RC01 / RC02 on the 20k fixture.

The rules under test are Mimir Poker's own (FIELD.md §16.2: not checked against Hand2Note), except
spots 10 and 20, which select what rows RC01 and RC02 select."""

from __future__ import annotations

from pathlib import Path
from unittest.mock import patch

import duckdb
import pytest

import app.api.import_hands as ih
import app.db as app_db
from app import bet_facts_backfill as bf
from app.bet_facts import (
    ANSWER_COLUMNS, BET_COLUMNS, BET_FACTS_VERSION, BET_SPOT, NO_ROOM, RERAISE_BUCKETS,
    RERAISE_EDGES, bet_facts, bucket_id,
)
from app.bet_facts_schema import ensure_schema, stored_version
from app.db import init_schema
from app.h2n import rows as h2n_rows
from app.h2n.seqcodec import decode_sequence, encode_sequence
from app.h2n.sequence import ALLIN, BET
from app.heroes import invalidate_hero_cache
from app.parsers import ggpoker
from app.parsers.ggpoker import parse_hand_history
from app.popup_records import _BUCKETS, _size_hits, buckets_for, hit_sizes, pot_parts_bb
from app.popup_sizing import describe
from app.stat_flags import compute_stat_flags_and_seq
from tests.test_h2n_matcher import SIX, hh

BACKEND = Path(__file__).resolve().parent.parent
FIXTURE_20K = BACKEND / "tests" / "fixtures" / "bench_sample_20k.txt"
needs_fixture = pytest.mark.skipif(not FIXTURE_20K.exists(), reason="20k fixture missing")

# CO opens, the blinds: SB folds, BB calls (pot on the flop 5.5 bb)
CO_VS_BB = "UTG F, MP F, CO R2.5, BTN F, SB F, BB C"


def _first_hands(n: int) -> list[str]:
    with open(FIXTURE_20K, encoding="utf-8") as f:
        head = f.read(n * 1600)
    return [h.strip() for h in ggpoker.split_hands(head) if h.strip()][:n]


def facts(script: str, order: list[str] = SIX, **kw):
    """(bets {name: [row dict]}, answers {name: [row dict]}, stats) of one built hand. Checks on
    the way that the sequence decoded from storage gives the same rows."""
    parsed = parse_hand_history(hh(order, script, **kw))
    stats, seq = compute_stat_flags_and_seq(parsed)
    pos = {u: s["h2n_pos"] for u, s in stats.items()}
    bets, answers = bet_facts(seq, pos)
    assert bet_facts(decode_sequence(encode_sequence(seq)), pos) == (bets, answers)
    return ({n: [dict(zip(BET_COLUMNS, r)) for r in rows] for n, rows in bets.items()},
            {n: [dict(zip(ANSWER_COLUMNS, r)) for r in rows] for n, rows in answers.items()},
            stats)


def only(rows: list[dict], **where) -> dict:
    hit = [r for r in rows if all(r[k] == v for k, v in where.items())]
    assert len(hit) == 1, (where, rows)
    return hit[0]


# ── Codes ───────────────────────────────────────────────────────────────


def test_spot_codes_are_append_only():
    # Stored codes: this table may only grow (FIELD.md §6.3)
    assert BET_SPOT == {
        "open": 1, "steal": 2, "iso": 3, "three_bet": 4, "squeeze": 5, "four_bet_plus": 6,
        "flop_cbet": 10, "flop_donk": 11, "flop_bet_vs_check": 12, "flop_bet_limped": 13,
        "flop_other": 14, "turn_barrel": 20, "turn_delayed": 21, "turn_probe": 22,
        "turn_lead": 23, "turn_other": 24, "river_barrel": 30, "river_after_check": 31,
        "river_lead": 32, "river_other": 33, "check_raise": 40, "bet_raise": 41,
    }


def test_bucket_ids():
    assert RERAISE_EDGES == (3.0, 3.5, 4.0)
    assert RERAISE_BUCKETS == {100: "rr_le_3x", 101: "rr_3_35x", 102: "rr_35_4x", 103: "rr_gt_4x"}
    assert [bucket_id(c) for c in (5, 4, 3, 2, 1, 0)] == [
        "bet_le_35", "bet_35_50", "bet_50_70", "bet_70_100", "bet_100_150", "bet_gt_150"]
    assert [bucket_id(c) for c in (15, 16, 17, 18)] == [
        "pre_open_2bb", "pre_open_2_25bb", "pre_open_25_3bb", "pre_open_gt_3bb"]
    assert [bucket_id(c) for c in (100, 101, 102, 103, NO_ROOM)] == [
        "rr_le_3x", "rr_3_35x", "rr_35_4x", "rr_gt_4x", "no_room"]
    with pytest.raises(ValueError):
        bucket_id(200)


# ── Preflop ─────────────────────────────────────────────────────────────


def test_open_three_bet_fold():
    bets, answers, _ = facts("UTG R2.5, MP F, CO R8, BTN F, SB F, BB F, UTG F")
    op = only(bets["UTG"])
    assert (op["street"], op["kind"], op["spot"], op["bucket"], op["betsize_ok"]) == (0, 2, 1, 16, True)
    assert (op["ratio"], op["prev_to_bb"], op["in_position"]) == (2.5, None, None)
    assert (op["pot_bb"], op["risk_bb"], op["required"]) == (1.5, 2.5, pytest.approx(2.5 / 4))
    # MP folds, CO raises: the answers stop at the raise; outcome raised
    assert (op["n_resp"], op["n_calls"], op["outcome"]) == (2, 0, 2)
    assert only(answers["MP"], bet_hp_id="UTG")["answer"] == 0
    assert only(answers["CO"], bet_hp_id="UTG")["answer"] == 2
    tb = only(bets["CO"])
    # 3-bet to 8 over 2.5: 3.2x; CO acts after UTG postflop
    assert (tb["spot"], tb["bucket"], tb["betsize_ok"], tb["prev_to_bb"], tb["in_position"]) == (
        4, 101, False, 2.5, True)
    assert (tb["n_resp"], tb["outcome"]) == (4, 0)
    ans = only(answers["UTG"], bet_hp_id="CO")
    assert (ans["answer"], ans["was_raiser"], ans["acted_before"], ans["after_call"]) == (
        0, True, True, False)
    # the blinds' posts are not acting
    assert only(answers["BB"], bet_hp_id="CO")["acted_before"] is False


@pytest.mark.parametrize("script, order, opener, pos, bucket", [
    ("UTG F, MP F, CO R2.5, BTN F, SB F, BB F", SIX, "CO", "CO", 16),
    ("UTG F, MP F, CO F, BTN R2.2, SB F, BB F", SIX, "BTN", "BTN", 16),
    ("UTG F, MP F, CO F, BTN F, SB R3, BB F", SIX, "SB", "SB", 17),
    ("Hero R2.5, V F", ["Hero", "V"], "Hero", "SB", 16),
])
def test_steal_folded_to(script, order, opener, pos, bucket):
    kw = {"max_seats": 2} if len(order) == 2 else {}
    bets, answers, stats = facts(script, order, **kw)
    assert stats[opener]["h2n_pos"] == pos
    st = only(bets[opener])
    assert (st["spot"], st["bucket"], st["betsize_ok"], st["outcome"], st["n_calls"]) == (
        2, bucket, True, 0, 0)
    assert st["heads_up"] is (len(order) == 2)
    assert st["n_resp"] == sum(1 for n in order if n in answers)
    assert all(r["answer"] == 0 for rows in answers.values() for r in rows)


def test_iso_over_a_limp():
    bets, answers, _ = facts("UTG C, MP F, CO R5, BTN F, SB F, BB F, UTG C")
    iso = only(bets["CO"])
    assert (iso["spot"], iso["bucket"], iso["outcome"], iso["n_calls"], iso["n_resp"]) == (
        3, 18, 1, 1, 4)
    limper = only(answers["UTG"])
    assert (limper["answer"], limper["acted_before"], limper["was_raiser"]) == (1, True, False)
    assert "UTG" not in bets   # a limp is no bet


def test_small_blind_completion_is_a_limp():
    bets, answers, _ = facts("UTG F, MP F, CO F, BTN F, SB C, BB R4, SB F")
    iso = only(bets["BB"])
    assert (iso["spot"], iso["bucket"], iso["ratio"]) == (3, 18, 4.0)
    assert only(answers["SB"])["acted_before"] is True


def test_squeeze():
    bets, answers, _ = facts("UTG R2.5, MP C, CO R11, BTN F, SB F, BB F, UTG F, MP F")
    assert only(bets["UTG"])["outcome"] == 2
    sq = only(bets["CO"])
    # 11 over 2.5: 4.4x; five players answer, all fold
    assert (sq["spot"], sq["bucket"], sq["prev_to_bb"], sq["n_resp"], sq["outcome"]) == (
        5, 103, 2.5, 5, 0)
    assert only(answers["CO"], bet_hp_id="UTG")["after_call"] is True   # MP called first
    opener = only(answers["UTG"], bet_hp_id="CO")
    caller = only(answers["MP"], bet_hp_id="CO")
    assert (opener["was_raiser"], opener["acted_before"]) == (True, True)
    assert (caller["was_raiser"], caller["acted_before"]) == (False, True)


def test_four_bet():
    bets, answers, _ = facts("UTG F, MP F, CO R2.5, BTN R8, SB F, BB F, CO R20, BTN F")
    three = only(bets["BTN"])
    assert (three["spot"], three["bucket"], three["prev_to_bb"], three["in_position"]) == (
        4, 101, 2.5, True)
    four = only(bets["CO"], spot=6)
    # 20 over 8: 2.5x; CO acts before the button postflop
    assert (four["bucket"], four["prev_to_bb"], four["in_position"], four["betsize_ok"]) == (
        100, 8.0, False, False)
    assert (four["n_resp"], four["outcome"]) == (1, 0)
    ans = only(answers["BTN"], spot=6)
    assert (ans["answer"], ans["was_raiser"]) == (0, True)


def test_heads_up_three_bet_is_out_of_position():
    bets, _, _ = facts("Hero R3, V R9, Hero F", ["Hero", "V"], max_seats=2)
    tb = only(bets["V"])
    assert (tb["spot"], tb["bucket"], tb["in_position"], tb["heads_up"]) == (4, 100, False, True)


# ── Postflop ────────────────────────────────────────────────────────────


def test_flop_cbet_everyone_folds():
    bets, answers, _ = facts(CO_VS_BB + " | BB X, CO B2, BB F")
    cb = only(bets["CO"], street=1)
    assert (cb["kind"], cb["spot"], cb["outcome"], cb["n_resp"]) == (1, 10, 0, 1)
    assert cb["allin_behind"] is False      # nobody all-in: the fold won the pot at once
    # 2 into 5.5: 0.364 pot
    assert (cb["bucket"], cb["betsize_ok"], cb["allin"]) == (4, True, False)
    assert cb["pot_bb"] == pytest.approx(5.5) and cb["risk_bb"] == pytest.approx(2.0)
    assert cb["required"] == pytest.approx(cb["risk_bb"] / (cb["pot_bb"] + cb["risk_bb"]))
    assert only(answers["BB"], street=1)["checked_first"] is True


def test_check_raise():
    bets, answers, _ = facts(CO_VS_BB + " | BB X, CO B3, BB R10, CO F")
    assert only(bets["CO"], street=1)["outcome"] == 2
    cr = only(bets["BB"])
    # raise increment 7 over pot 8.5 + call 3: 0.61 pot, never the betsize step's
    assert (cr["kind"], cr["spot"], cr["checked_first"], cr["bucket"], cr["betsize_ok"]) == (
        2, 40, True, 3, False)
    assert cr["ratio"] == pytest.approx(7 / 11.5, abs=1e-6)
    ans = only(answers["CO"], spot=40)
    assert (ans["answer"], ans["was_raiser"], ans["acted_before"]) == (0, True, True)


def test_turn_barrel_after_a_non_reopening_all_in():
    # BB calls the flop bet all-in for less: the betting is not reopened, CO's last flop action
    # stays his bet, so his turn bet is RC02's case and a barrel
    bets, answers, stats = facts(
        "UTG F, MP F, CO R2.5, BTN C, SB F, BB C | BB X, CO B4, BTN C, BB C | CO B10, BTN F",
        stacks={"BB": 5})
    assert h2n_rows.has_bit(stats["CO"]["h2n_post_case"], "RC02")
    barrel = only(bets["CO"], street=2)
    assert (barrel["spot"], barrel["n_resp"], barrel["outcome"]) == (20, 1, 0)  # BB is all-in
    # BTN folds, but BB's all-in is still in: the bet did not win the pot at once (§6.4)
    assert barrel["allin_behind"] is True
    # BB went all-in calling CO's flop bet: CO's flop bet itself was made with nobody all-in
    assert only(bets["CO"], street=1)["allin_behind"] is False
    assert only(answers["BTN"], street=2)["answer"] == 0


def test_incomplete_all_in_raise_follows_rc02():
    # BB's all-in for less is a raise CO has to call: his last flop action is a call, so the turn
    # bet is no RC02 case and no barrel; he called the flop's last raise: a lead (23)
    bets, _, stats = facts(
        "UTG F, MP F, CO R2.5, BTN C, SB F, BB C | BB X, CO B4, BTN C, BB R5, CO C, BTN C "
        "| CO B10, BTN F", stacks={"BB": 7.5})
    assert not h2n_rows.has_bit(stats["CO"]["h2n_post_case"], "RC02")
    assert only(bets["CO"], street=2)["spot"] == 23
    shove = only(bets["BB"])
    assert (shove["spot"], shove["allin"], shove["bucket"], shove["n_calls"]) == (40, True, NO_ROOM, 2)


def test_delayed_cbet_and_probe():
    bets, _, _ = facts(CO_VS_BB + " | BB X, CO X | BB X, CO B3, BB F")
    assert only(bets["CO"], street=2)["spot"] == 21
    bets, _, _ = facts(CO_VS_BB + " | BB X, CO X | BB B3, CO F")
    assert only(bets["BB"], street=2)["spot"] == 22


def test_flop_donk_bet_vs_check_and_limped_pot():
    bets, _, _ = facts("UTG F, MP F, CO R2.5, BTN C, SB F, BB C | BB B3, CO F, BTN F")
    assert only(bets["BB"], street=1)["spot"] == 11
    bets, _, _ = facts("UTG F, MP F, CO R2.5, BTN C, SB F, BB C | BB X, CO X, BTN B3, BB F, CO F")
    assert only(bets["BTN"], street=1)["spot"] == 12
    bets, _, _ = facts("UTG F, MP F, CO F, BTN F, SB C, BB X | SB B1, BB F")
    assert only(bets["SB"])["spot"] == 13


def test_river_barrel_lead_and_after_check():
    bets, _, _ = facts(CO_VS_BB + " | BB X, CO B3, BB C | BB X, CO B6, BB C | BB X, CO B10, BB F")
    assert only(bets["CO"], street=3)["spot"] == 30
    bets, _, _ = facts(CO_VS_BB + " | BB X, CO B3, BB C | BB X, CO B6, BB C | BB B10, CO F")
    assert only(bets["BB"], street=3)["spot"] == 32
    bets, _, _ = facts(CO_VS_BB + " | BB X, CO B3, BB C | BB X, CO X | BB B4, CO F")
    assert only(bets["BB"], street=3)["spot"] == 31


def _river_bet_row(script: str, stacks: dict) -> tuple[dict, tuple]:
    """(the CO's river bet row, the betsize step's buckets that select it) of one built hand."""
    parsed = parse_hand_history(hh(SIX, script, stacks=stacks))
    stats, seq = compute_stat_flags_and_seq(parsed)
    bets, _ = bet_facts(seq, {u: s["h2n_pos"] for u, s in stats.items()})
    row = dict(zip(BET_COLUMNS, [r for r in bets["CO"] if r[0] == 3][0]))
    step = tuple(k for k, case in _size_hits(seq, (3, row["idx"]), buckets_for(False, (BET,)))
                 if case)
    return row, step


def test_river_all_in_with_room_is_sized_as_the_betsize_step_sizes_it():
    # All-in for 14.5 into 11.5 belongs in the smaller overbet band.
    shove, step = _river_bet_row(
        CO_VS_BB + " | BB X, CO B3, BB C | BB X, CO X | BB X, CO B14.5, BB F", {"CO": 20})
    assert (shove["allin"], shove["bucket"], shove["betsize_ok"], shove["spot"]) == (
        True, 1, True, 31)
    assert bucket_id(shove["bucket"]) == "bet_100_150" and step == ("bet_100_150",)
    assert shove["ratio"] == pytest.approx(14.5 / 11.5, abs=1e-6)
    # its needed share is kept: 14.5 / (11.5 + 14.5)
    assert shove["required"] == pytest.approx(14.5 / 26, abs=1e-6)


@pytest.mark.parametrize("stack,amount,bucket,shoved", [
    (19, 13.5, "bet_100_150", True),
    (17.5, 5, "bet_35_50", False),
    (8, 2.5, "bet_le_35", True),
])
def test_short_stacks_share_the_popup_bands(stack, amount, bucket, shoved):
    row, step = _river_bet_row(
        CO_VS_BB + f" | BB X, CO B3, BB C | BB X, CO X | BB X, CO B{amount}, BB F",
        {"CO": stack})
    assert (row["allin"], bucket_id(row["bucket"]), row["betsize_ok"]) == (shoved, bucket, True)
    assert step == (bucket,)


def test_all_in_raises_have_no_room():
    # The betsize step never sizes an (almost) all-in raise: an all-in check-raise on the river
    # with room behind it is no_room
    bets, _, _ = facts(
        CO_VS_BB + " | BB X, CO B3, BB C | BB X, CO X | BB X, CO B4, BB R34.5, CO F",
        stacks={"BB": 40})
    cr = only(bets["BB"], street=3)
    assert (cr["kind"], cr["allin"], cr["bucket"], cr["betsize_ok"]) == (2, True, NO_ROOM, False)
    # an open shove (the bb buckets are raise buckets): no_room
    bets, _, _ = facts("UTG F, MP F, CO R20, BTN F, SB F, BB F", stacks={"CO": 20})
    assert only(bets["CO"])["bucket"] == NO_ROOM


@pytest.mark.parametrize("street,stack", [(0, 4), (1, 9)])
@pytest.mark.parametrize("extra,near", [("", True), (".000001", False)])
def test_effective_stack_at_the_decision(street, stack, extra, near):
    """FIELD.md §6.2 and H2N-COMPATIBLE-STATS.md §§6.6, 10.2. Deep SB faces the BB's
    shorter stack. Both have 1.5 or 1.500001 effective bb left after putting chips in."""
    script = "SB R2.5, BB C" + (" | BB X, SB B5, BB C" if street else "")
    text = hh(["SB", "BB"], script, stacks={"BB": stack})
    # The hand builder normally writes only cents.
    text = text.replace(f"BB (${stack} in chips)", f"BB (${stack}{extra} in chips)")
    stats, seq = compute_stat_flags_and_seq(parse_hand_history(text))
    for name in ("SB", "BB"):
        assert stats[name]["h2n_allin_street"] == (street if near else None)
    bets, _ = bet_facts(seq, {})
    row = only([dict(zip(BET_COLUMNS, r)) for r in bets["SB"]], street=street)
    assert row["allin"] is near
    # A bet with enough room stays sized. A near-all-in raise only keeps its opportunity.
    sized = street == 1 or not near
    bucket = 2 if street else 16
    assert row["bucket"] == (bucket if sized else NO_ROOM)
    assert row["betsize_ok"] is sized
    hit = (street, row["idx"])
    assert dict(hit_sizes(seq, hit, street == 0))[bucket_id(bucket)] is sized
    for action in seq.streets[street][-2:]:  # raise or bet, then the call
        assert describe(seq, (street, action.idx)).all_in is near
        assert not action.is_all_in and not action.flags & ALLIN


def test_fractional_size_agrees_with_betsize_step():
    text = hh(SIX, "UTG F, MP F, CO R12, BTN F, SB F, BB C | BB X, CO B9.78, BB F")
    parsed = parse_hand_history(text)
    stats, seq = compute_stat_flags_and_seq(parsed)
    bets, _ = bet_facts(seq, {u: s["h2n_pos"] for u, s in stats.items()})
    cb = dict(zip(BET_COLUMNS, [r for r in bets["CO"] if r[0] == 1][0]))
    # 9.78 into 24.5 = 0.3992 pot: just below 40%
    assert 0.399 < cb["ratio"] < 0.4
    assert (cb["bucket"], cb["betsize_ok"]) == (4, True)
    assert _BUCKETS[4].id == "bet_35_50"
    hits = _size_hits(seq, (1, cb["idx"]), buckets_for(False, (BET,)))
    assert [k for k, case in hits if case] == ["bet_35_50"]


def test_multiway_bet_called_by_one_folded_by_another():
    bets, answers, _ = facts("UTG F, MP R2.5, CO C, BTN F, SB F, BB C | BB X, MP B4, CO C, BB F")
    b = only(bets["MP"], street=1)
    assert (b["spot"], b["outcome"], b["n_calls"], b["n_resp"]) == (10, 1, 1, 2)
    call = only(answers["CO"], street=1)
    fold = only(answers["BB"], street=1)
    assert (call["answer"], call["after_call"]) == (1, False)
    assert (fold["answer"], fold["after_call"], fold["checked_first"]) == (0, True, True)


def test_no_bet_no_rows():
    bets, answers, _ = facts(CO_VS_BB.replace("CO R2.5", "CO C").replace("BB C", "BB X")
                             + " | BB X, CO X | BB X, CO X | BB X, CO X")
    assert bets == {} and answers == {}


@needs_fixture
def test_built_and_decoded_sequences_give_the_same_rows():
    n = 0
    for text in _first_hands(1500):
        parsed = parse_hand_history(text)
        stats, seq = compute_stat_flags_and_seq(parsed)
        if seq is None:
            continue
        pos = {u: s["h2n_pos"] for u, s in stats.items()}
        got = bet_facts(seq, pos)
        assert bet_facts(decode_sequence(encode_sequence(seq)), pos) == got, parsed.hand_id
        # sizes as the Bet Sizing reads them: pot parts, and the betsize step's bucket
        for rows in got[0].values():
            for r in rows:
                b = dict(zip(BET_COLUMNS, r))
                hit = (b["street"], b["idx"])
                assert (b["pot_bb"], b["risk_bb"]) == pytest.approx(pot_parts_bb(seq, hit))
                if b["street"] > 0 and b["kind"] == 1 or b["spot"] in (1, 2, 3):
                    pre = b["street"] == 0
                    table = (tuple(x for x in _BUCKETS if x.preflop and x.units == "bb") if pre
                             else buckets_for(False, (BET,)))
                    # exactly what the step selects, all-ins included (FIELD.md §6.2)
                    cases = [k for k, case in _size_hits(seq, hit, table) if case]
                    assert ([_BUCKETS[b["bucket"]].id] if b["betsize_ok"] else []) == cases
                    if b["bucket"] == NO_ROOM:
                        assert not cases
                n += 1
    assert n > 1500


# ── Database: import, single hand, fill ─────────────────────────────────


@pytest.fixture
def bdb(db):
    ensure_schema(db)   # app/db.py's init calls it too; idempotent
    return db


def _snap(conn) -> dict:
    """Every bet fact keyed by (hand, player) instead of row ids (a rebuild renumbers them)."""
    return {
        "bets": sorted(conn.execute(
            "SELECT h.hand_id, p.username, b.* EXCLUDE (hp_id) FROM hp_bets b "
            "JOIN hand_players h ON h.id = b.hp_id JOIN players p ON p.id = h.player_id"
        ).fetchall(), key=repr),
        "answers": sorted(conn.execute(
            "SELECT h.hand_id, p.username, bp.username, a.* EXCLUDE (hp_id, bet_hp_id) "
            "FROM hp_bet_answers a JOIN hand_players h ON h.id = a.hp_id "
            "JOIN players p ON p.id = h.player_id JOIN hand_players bh ON bh.id = a.bet_hp_id "
            "JOIN players bp ON bp.id = bh.player_id"
        ).fetchall(), key=repr),
        "counts": sorted(conn.execute(
            "SELECT h.hand_id, p.username, h.h2n_bets FROM hand_players h "
            "JOIN players p ON p.id = h.player_id").fetchall(), key=repr),
    }


def _orphans(conn) -> int:
    return conn.execute(
        "SELECT (SELECT COUNT(*) FROM hp_bets b LEFT JOIN hand_players h ON h.id = b.hp_id "
        "WHERE h.id IS NULL) + (SELECT COUNT(*) FROM hp_bet_answers a "
        "LEFT JOIN hand_players h ON h.id = a.hp_id WHERE h.id IS NULL)").fetchone()[0]


def _cases(n0: int = 1) -> list[str]:
    scripts = [
        "UTG R2.5, MP F, CO R8, BTN F, SB F, BB F, UTG F",
        "UTG C, MP F, CO R5, BTN F, SB F, BB F, UTG C",
        CO_VS_BB + " | BB X, CO B3, BB R10, CO F",
        "UTG F, MP R2.5, CO C, BTN F, SB F, BB C | BB X, MP B4, CO C, BB F",
    ]
    return [hh(SIX, s, hand_no=n0 + i) for i, s in enumerate(scripts)]


def test_h2n_bets_per_seat(bdb):
    hid = ih.insert_parsed_hand(bdb, parse_hand_history(_cases()[2]))
    counts = dict(bdb.execute(
        "SELECT p.username, h.h2n_bets FROM hand_players h JOIN players p ON p.id = h.player_id "
        "WHERE h.hand_id = ?", [hid]).fetchall())
    # CO: the open and the c-bet; BB: the check-raise
    assert counts == {"CO": 2, "BB": 1, "UTG": 0, "MP": 0, "BTN": 0, "SB": 0}
    assert bdb.execute("SELECT COUNT(*) FROM hp_bets").fetchone()[0] == 3
    # every answer points at a bet row of the same hand
    assert bdb.execute(
        "SELECT COUNT(*) FROM hp_bet_answers a LEFT JOIN hp_bets b ON b.hp_id = a.bet_hp_id "
        "AND b.street = a.street AND b.idx = a.idx WHERE b.hp_id IS NULL").fetchone()[0] == 0
    assert bdb.execute("SELECT DISTINCT workspace_id FROM hp_bet_answers").fetchall() == [(1,)]


def test_failed_sequence_writes_minus_one(bdb, monkeypatch):
    import app.h2n as h2n_pkg

    def boom(_parsed, use_cache=True):
        raise RuntimeError("x")

    monkeypatch.setattr(h2n_pkg, "_compute_h2n", boom)
    hid = ih.insert_parsed_hand(bdb, parse_hand_history(_cases()[0]))
    assert bdb.execute("SELECT DISTINCT h2n_bets FROM hand_players WHERE hand_id = ?",
                       [hid]).fetchall() == [(-1,)]
    assert bdb.execute("SELECT COUNT(*) FROM hp_bets").fetchone()[0] == 0


def _import(conn, texts: list[str], ws: int = 1):
    with patch("app.api.import_hands._calc_equity", None):
        return ih._process_hands(conn, ["\n\n\n".join(texts)], workspace_id=ws)


def _texts(n: int) -> list[str]:
    return (_first_hands(n) if FIXTURE_20K.exists() else []) + _cases(900_000_001)


def test_fill_writes_what_the_import_wrote(bdb):
    _import(bdb, _texts(800))
    imported = _snap(bdb)
    assert imported["bets"] and imported["answers"]
    assert bf.pending_hands(bdb, 1) == 0
    bdb.execute("DELETE FROM hp_bets")
    bdb.execute("DELETE FROM hp_bet_answers")
    bdb.execute("UPDATE hand_players SET h2n_bets = NULL")
    hands = bdb.execute("SELECT COUNT(*) FROM hands").fetchone()[0]
    assert bf.pending_hands(bdb, 1) == hands
    assert bf.run_pass(bdb) == hands
    assert _snap(bdb) == imported
    assert bf.pending_hands(bdb, 1) == 0
    assert bf.run_pass(bdb) == 0     # nothing left


def test_tables_without_a_new_column_are_filled_again(bdb):
    # A database whose hp_bets predates a column (allin_behind): the tables are recreated with
    # it and every hand goes back to the fill, which writes what an import writes
    _import(bdb, _cases())
    imported = _snap(bdb)
    bdb.execute("ALTER TABLE hp_bets DROP COLUMN allin_behind")
    ensure_schema(bdb)
    assert bdb.execute("SELECT COUNT(*) FROM hp_bets").fetchone()[0] == 0
    assert bdb.execute("SELECT COUNT(*) FROM hp_bet_answers").fetchone()[0] == 0
    hands = bdb.execute("SELECT COUNT(*) FROM hands").fetchone()[0]
    assert bf.pending_hands(bdb, 1) == hands
    assert bf.run_pass(bdb) == hands
    assert _snap(bdb) == imported
    ensure_schema(bdb)      # the column is there now: nothing is reset
    assert bf.pending_hands(bdb, 1) == 0


def _set_version(conn, v: str | None) -> None:
    conn.execute("DELETE FROM settings WHERE key = 'bet_facts_version'")
    if v is not None:
        conn.execute("INSERT INTO settings VALUES ('bet_facts_version', ?)", [v])


def test_new_tables_record_the_version(bdb):
    assert BET_FACTS_VERSION >= 4
    assert stored_version(bdb) == BET_FACTS_VERSION and bf.version_current(bdb)
    assert bf.reset_stale(bdb) == 0          # nothing to clear


def test_version_mismatch_clears_the_facts_and_the_fill_writes_them_again(bdb, monkeypatch):
    # Rows written under another BET_FACTS_VERSION (FIELD.md §6.6): cleared chunk by chunk,
    # every h2n_bets back to NULL, the version recorded; then the fill writes what an import
    # of the current code writes
    _import(bdb, _cases())
    imported = _snap(bdb)
    hands = bdb.execute("SELECT COUNT(*) FROM hands").fetchone()[0]
    bdb.execute("UPDATE hp_bets SET bucket = 7")         # an older version's sizes
    bdb.execute("UPDATE hp_bet_answers SET bucket = 7")
    for old in (None, "1", "2"):                          # not recorded = version 1
        _set_version(bdb, old)
        assert stored_version(bdb) == int(old or 1) and not bf.version_current(bdb)
    monkeypatch.setattr(bf, "RESET_CHUNK_HANDS", 3)       # 4 hands: two chunks
    assert bf.reset_stale(bdb) == hands
    assert bdb.execute("SELECT COUNT(*) FROM hp_bets").fetchone()[0] == 0
    assert bdb.execute("SELECT COUNT(*) FROM hp_bet_answers").fetchone()[0] == 0
    assert bf.pending_hands(bdb, 1) == hands
    assert bf.version_current(bdb)
    assert bf.reset_stale(bdb) == 0
    assert bf.run_pass(bdb) == hands
    assert _snap(bdb) == imported


def test_version_reset_stops_for_a_rebuild_which_records_the_version(bdb, monkeypatch):
    _import(bdb, _cases())
    imported = _snap(bdb)
    _set_version(bdb, "1")
    monkeypatch.setitem(app_db._rebuild_status, "active", True)
    assert bf.reset_stale(bdb) == 0
    assert not bf.version_current(bdb) and bf.pending_hands(bdb, 1) == 0
    assert bf.reset_stale(bdb, should_stop=lambda: True) == 0
    monkeypatch.setitem(app_db._rebuild_status, "active", False)
    # the rebuild writes every row with the current code and records the version
    ih._run_rebuild_sync(bdb)
    assert bf.version_current(bdb) and _snap(bdb) == imported
    assert bf.reset_stale(bdb) == 0


def test_fill_without_a_sequence_writes_minus_one(bdb):
    _import(bdb, _cases())
    hid = bdb.execute("SELECT MIN(hand_id) FROM hand_players").fetchone()[0]
    bdb.execute("UPDATE hand_players SET h2n_seq = NULL, h2n_bets = NULL WHERE hand_id = ?", [hid])
    bdb.execute("DELETE FROM hp_bet_answers WHERE hp_id IN "
                "(SELECT id FROM hand_players WHERE hand_id = ?)", [hid])
    bdb.execute("DELETE FROM hp_bets WHERE hp_id IN "
                "(SELECT id FROM hand_players WHERE hand_id = ?)", [hid])
    assert bf.run_pass(bdb) == 1
    assert bdb.execute("SELECT DISTINCT h2n_bets FROM hand_players WHERE hand_id = ?",
                       [hid]).fetchall() == [(-1,)]


def test_fill_skips_hands_written_since_it_read_them(bdb):
    _import(bdb, _cases())
    bdb.execute("DELETE FROM hp_bets")
    bdb.execute("DELETE FROM hp_bet_answers")
    bdb.execute("UPDATE hand_players SET h2n_bets = NULL")
    ids = [r[0] for r in bdb.execute(
        "SELECT hand_id FROM hand_players GROUP BY hand_id ORDER BY MIN(id)").fetchall()]
    rows = bf._read(bdb, lambda cur: bf._chunk_rows(cur, 1, ids))
    bets, answers, counts = bf.chunk_facts(1, rows)
    # meanwhile one hand was written by someone else (an import replacing it, a rebuild)
    bdb.execute("UPDATE hand_players SET h2n_bets = 0 WHERE hand_id = ?", [ids[0]])
    assert bf._write(bdb, bdb, 1, bets, answers, counts, lambda: False) == len(ids) - 1
    assert bdb.execute(
        "SELECT COUNT(*) FROM hp_bets b JOIN hand_players h ON h.id = b.hp_id "
        "WHERE h.hand_id = ?", [ids[0]]).fetchone()[0] == 0
    assert bf.pending_hands(bdb, 1) == 0


def _unfilled_chunk(bdb):
    bdb.execute("DELETE FROM hp_bets")
    bdb.execute("DELETE FROM hp_bet_answers")
    bdb.execute("UPDATE hand_players SET h2n_bets = NULL")
    ids = [r[0] for r in bdb.execute(
        "SELECT hand_id FROM hand_players GROUP BY hand_id ORDER BY MIN(id)").fetchall()]
    rows = bf._read(bdb, lambda cur: bf._chunk_rows(cur, 1, ids))
    return ids, *bf.chunk_facts(1, rows)


def test_fill_writes_nothing_read_on_another_connection(bdb):
    # The database file was restored between the read and the write: the chunk's ids may name
    # other hands in the new file, so nothing is written and every hand stays to be filled.
    _import(bdb, _cases())
    ids, bets, answers, counts = _unfilled_chunk(bdb)
    old_connection = object()
    assert bf._write(bdb, old_connection, 1, bets, answers, counts, lambda: False) == 0
    assert bdb.execute("SELECT COUNT(*) FROM hp_bets").fetchone()[0] == 0
    assert bf.pending_hands(bdb, 1) == len(ids)
    assert bf.run_pass(bdb) == len(ids)


def test_fill_writes_a_row_only_onto_the_hand_it_was_read_from(bdb):
    # Two hands' rows read under each other's hand ids (an id that now names a row of another
    # hand): both are skipped, the rest is written.
    _import(bdb, _cases())
    ids, bets, answers, counts = _unfilled_chunk(bdb)
    counts = {**counts, ids[0]: counts[ids[1]], ids[1]: counts[ids[0]]}
    assert bf._write(bdb, bdb, 1, bets, answers, counts, lambda: False) == len(ids) - 2
    assert bf.pending_hands(bdb, 1) == 2


def test_fill_stops_for_a_rebuild(bdb, monkeypatch):
    _import(bdb, _cases())
    bdb.execute("UPDATE hand_players SET h2n_bets = NULL")
    bdb.execute("DELETE FROM hp_bets")
    bdb.execute("DELETE FROM hp_bet_answers")
    monkeypatch.setitem(app_db._rebuild_status, "active", True)
    assert ih.rebuild_running()
    assert bf.run_pass(bdb) == 0
    assert bf.pending_hands(bdb, 1) == 4
    monkeypatch.setitem(app_db._rebuild_status, "active", False)
    assert bf.run_pass(bdb, should_stop=lambda: True) == 0
    assert bf.run_pass(bdb) == 4


class _CountingConn:
    """The connection with every cursor the fill opens counted (each read opens one)."""

    def __init__(self, conn):
        self._c = conn
        self.cursors = 0

    def cursor(self):
        self.cursors += 1
        return self._c.cursor()

    def __getattr__(self, name):
        return getattr(self._c, name)


def _unfill(conn) -> None:
    conn.execute("UPDATE hand_players SET h2n_bets = NULL")
    conn.execute("DELETE FROM hp_bets")
    conn.execute("DELETE FROM hp_bet_answers")


def test_fill_and_reset_read_nothing_while_stopped_or_rebuilding(bdb, monkeypatch):
    # The startup rebuild of a STAT_VERSION bump: every wake-up of the fill used to read the
    # workspace list and every pending hand id before it noticed the rebuild and stopped
    _import(bdb, _cases())
    _unfill(bdb)
    proxy = _CountingConn(bdb)
    monkeypatch.setitem(app_db._rebuild_status, "active", True)
    assert bf.run_pass(proxy) == 0
    assert bf.reset_stale(proxy) == 0
    assert proxy.cursors == 0
    monkeypatch.setitem(app_db._rebuild_status, "active", False)
    assert bf.run_pass(proxy, should_stop=lambda: True) == 0
    _set_version(bdb, "1")
    assert bf.reset_stale(proxy, should_stop=lambda: True) == 0
    assert proxy.cursors == 0
    assert bf.pending_hands(bdb, 1) == 4


def test_fill_and_reset_read_the_pending_hands_window_by_window(bdb, monkeypatch):
    # Never one list of every pending hand: each read covers one window of hand_players ids,
    # each chunk at most BACKFILL_CHUNK_HANDS / RESET_CHUNK_HANDS hands
    _import(bdb, _cases())
    imported = _snap(bdb)
    _unfill(bdb)
    windows, chunks = [], []
    real_window, real_rows = bf._window_hands, bf._chunk_rows
    monkeypatch.setattr(bf, "_window_hands", lambda cur, ws, cond, lo, hi: (
        windows.append(hi - lo) or real_window(cur, ws, cond, lo, hi)))
    monkeypatch.setattr(bf, "_chunk_rows", lambda cur, ws, ids: (
        chunks.append(len(ids)) or real_rows(cur, ws, ids)))
    monkeypatch.setattr(bf, "BACKFILL_CHUNK_HANDS", 1)
    assert bf.run_pass(bdb) == 4
    assert _snap(bdb) == imported
    assert len(windows) >= 2 and set(windows) == {bf._ROWS_PER_HAND}
    assert chunks and max(chunks) == 1
    # the reset: windows of RESET_CHUNK_HANDS * _ROWS_PER_HAND ids
    windows.clear()
    _set_version(bdb, "1")
    monkeypatch.setattr(bf, "RESET_CHUNK_HANDS", 1)
    assert bf.reset_stale(bdb) == 4
    assert len(windows) >= 2 and set(windows) == {bf._ROWS_PER_HAND}
    assert bf.pending_hands(bdb, 1) == 4 and bf.version_current(bdb)


def test_fill_decodes_in_a_heavy_slot_and_backs_off_when_screens_hold_them(bdb, monkeypatch):
    import threading

    from app import concurrency
    _import(bdb, _cases())
    imported = _snap(bdb)
    _unfill(bdb)
    monkeypatch.setattr(bf, "_SLOT_WAIT", 0.01)
    # every slot held by screens: the fill waits without taking one, and stops when asked
    release = threading.Event()
    held = threading.Semaphore(0)

    def screen():
        with concurrency.heavy_slot():
            held.release()
            release.wait(10)

    threads = [threading.Thread(target=screen) for _ in range(concurrency.MAX_HEAVY)]
    for t in threads:
        t.start()
    for _ in threads:
        assert held.acquire(timeout=5)
    asks = []
    try:
        assert bf.run_pass(bdb, should_stop=lambda: asks.append(1) or len(asks) > 20) == 0
        assert bf.pending_hands(bdb, 1) == 4
    finally:
        release.set()
        for t in threads:
            t.join(5)
    # free slots: the decode runs inside one
    seen = []
    real = bf.chunk_facts
    monkeypatch.setattr(bf, "chunk_facts", lambda ws, rows: (
        seen.append(concurrency.heavy_stats()["running"]) or real(ws, rows)))
    assert bf.run_pass(bdb) == 4
    assert seen and all(n == 1 for n in seen)
    assert concurrency.heavy_stats()["running"] == 0
    assert _snap(bdb) == imported


def test_try_heavy_slot_never_waits():
    import threading

    from app import concurrency
    with concurrency.try_heavy_slot() as ok:
        assert ok and concurrency.heavy_stats()["running"] == 1
        with concurrency.try_heavy_slot() as again:     # re-entrant
            assert again and concurrency.heavy_stats()["running"] == 1
    assert concurrency.heavy_stats()["running"] == 0
    release = threading.Event()
    held = threading.Semaphore(0)

    def screen():
        with concurrency.heavy_slot():
            held.release()
            release.wait(10)

    threads = [threading.Thread(target=screen) for _ in range(concurrency.MAX_HEAVY)]
    for t in threads:
        t.start()
    try:
        for _ in threads:
            assert held.acquire(timeout=5)
        with concurrency.try_heavy_slot() as ok:
            assert not ok
    finally:
        release.set()
        for t in threads:
            t.join(5)
    assert concurrency.heavy_stats() == {"max": concurrency.MAX_HEAVY, "running": 0,
                                         "waiting": 0}


def test_fill_refreshes_the_field_caches_and_bumps_once_per_pass(bdb, monkeypatch):
    # Mid-pass: only the Field caches that count bet facts are dropped (Reports, the graph and
    # the Extras keep theirs); the pass ends with one data change, so a Field answer cached
    # while it ran is dropped too
    from app import data_generation, data_version, field_bets
    _import(bdb, _cases())
    _unfill(bdb)
    monkeypatch.setattr(bf, "BACKFILL_CHUNK_HANDS", 1)
    monkeypatch.setattr(bf, "BACKFILL_BUMP_HANDS", 1)
    field_clears = []
    real_clear = field_bets.clear_cache
    monkeypatch.setattr(field_bets, "clear_cache", lambda: field_clears.append(1) or real_clear())
    notes = []
    real_note = data_version.note_change
    monkeypatch.setattr(data_version, "note_change", lambda: notes.append(1) or real_note())
    gen = data_generation.current()
    assert bf.run_pass(bdb) == 4
    assert data_generation.current() == gen + 1
    assert len(field_clears) >= 4          # each mid-pass refresh
    assert len(notes) >= 4
    # nothing to fill: no data change
    assert bf.run_pass(bdb) == 0
    assert data_generation.current() == gen + 1


def test_start_and_stop_the_thread(monkeypatch):
    calls = []
    monkeypatch.setattr(bf, "_run", lambda: calls.append(1) or bf._stop.wait(5))
    bf.start()
    bf.start()      # already running: no second thread
    bf.stop()
    assert calls == [1]
    assert not bf._thread.is_alive()


# ── Deletes ─────────────────────────────────────────────────────────────


def test_rebuild_rewrites_the_rows(bdb):
    _import(bdb, _texts(300))
    before = _snap(bdb)
    ih._run_rebuild_sync(bdb)
    assert _snap(bdb) == before
    assert _orphans(bdb) == 0


def test_replaced_hand_loses_its_rows(bdb):
    texts = _cases()
    _import(bdb, texts)
    hid = parse_hand_history(texts[0]).hand_id
    ih._delete_hand_rows(bdb, {hid}, 1)
    assert _orphans(bdb) == 0
    assert bdb.execute("SELECT COUNT(*) FROM hp_bets").fetchone()[0] > 0


def test_clear_and_workspace_delete_remove_the_rows(bdb, monkeypatch):
    from fastapi.testclient import TestClient
    from app.main import app
    monkeypatch.setattr(app_db, "_conn", bdb)
    client = TestClient(app)
    bdb.execute("INSERT INTO workspaces (id, name) VALUES (2, 'Two'), (3, 'Three')")
    for ws in (1, 2, 3):
        _import(bdb, _cases(), ws)
    assert client.post("/api/import/clear", params={"workspace_id": 1}).status_code == 200
    assert client.delete("/api/workspaces/2").status_code == 200
    for table in ("hp_bets", "hp_bet_answers"):
        assert bdb.execute(f"SELECT DISTINCT workspace_id FROM {table}").fetchall() == [(3,)]
    assert _orphans(bdb) == 0


# ── Pool and the 20k fixture ────────────────────────────────────────────


@needs_fixture
@pytest.mark.slow
def test_pool_writes_the_rows_of_the_in_process_import(monkeypatch):
    monkeypatch.setattr(ih, "BATCH_SIZE", 300)
    texts = _texts(1500)

    def run(workers: int) -> dict:
        monkeypatch.setenv("OHM_IMPORT_WORKERS", str(workers))
        monkeypatch.setenv("OHM_IMPORT_POOL_MIN_HANDS", "0")
        ih.reset_import_cache()
        invalidate_hero_cache()
        conn = duckdb.connect(":memory:")
        init_schema(conn)
        ensure_schema(conn)
        _import(conn, texts)
        out = _snap(conn)
        out["ids"] = conn.execute("SELECT hp_id, street, idx FROM hp_bets ORDER BY ALL").fetchall()
        conn.close()
        return out

    ref = run(0)
    assert ref["bets"]
    assert run(2) == ref


def test_spot_10_and_20_select_rows_rc01_and_rc02(bench_db_copy):
    conn = bench_db_copy("processed_20k")
    assert bf.pending_hands(conn, 1) == 0
    for row, spot, street in (("RC01", 10, 1), ("RC02", 20, 2)):
        cases = {r[0] for r in conn.execute(
            f"SELECT id FROM hand_players hp WHERE {h2n_rows.sql_case(row, 'hp')} = 1").fetchall()}
        spots = {r[0] for r in conn.execute(
            "SELECT hp_id FROM hp_bets WHERE spot = ?", [spot]).fetchall()}
        assert spots and spots <= cases, row
        # a case without a row: the bet had nobody to answer it (everyone else all-in)
        for hp_id in cases - spots:
            hid, name = conn.execute(
                "SELECT h.hand_id, p.username FROM hand_players h JOIN players p "
                "ON p.id = h.player_id WHERE h.id = ?", [hp_id]).fetchone()
            blob = conn.execute("SELECT h2n_seq FROM hand_players WHERE hand_id = ? "
                                "AND h2n_seq IS NOT NULL", [hid]).fetchone()[0]
            seq = decode_sequence(blob)
            p = seq.index[name]
            acts = seq.streets[street]
            j = next(i for i in seq.own[p][street] if acts[i].eff == BET)
            assert all(a.actor == p for a in acts[j + 1:]), (row, hid)
