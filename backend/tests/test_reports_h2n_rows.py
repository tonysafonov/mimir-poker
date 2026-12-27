"""The Reports rows of Hand2Note's report stats and quick filters, and the Reports' Action Profit
(side-by-side 2026-11-02).

Hand2Note 4.1.261 (the report stats Cbet Flop / 2BTurn / 3BRiver and the quick filters of the
same names) counts, by hero's actions:
- Continuation Bet Flop: hero's last preflop action a raise; a flop bet (3-bet pots count)
- 2nd Barrel Turn: hero's last flop action a bet or a raise; a turn bet (no preflop condition;
  on one page of the side-by-side 386/646 = 60)
- 3rd Barrel: the same flop; the turn bet hero's last turn action; a river bet
- Missed Continuation Bet Flop: last preflop action a raise; a flop check
- Call / Raise Continuation Bet Flop: last preflop action a call; the villain's flop bet a
  continuation bet (made by the hand's last bettor or raiser), hero calls / raises
A continuation bet is a bet by the hand's last aggressor, the last action that is a bet or a
raise. General's C01-C08 / M01 (hero the first raiser) stay what the General screen counts.

Action Profit: Hand2Note names the stat "Action Profit, bbs" and captions it "Action Profit, bb".
The code rounds an action's profit to whole cents (whole chips in a tournament; round half to
even) and divides it by the main blind; the values match what Hand2Note shows in the
side-by-side.
"""

from __future__ import annotations

import struct

import duckdb
import pytest

from app.h2n.definitions import DEFINITIONS
from app.h2n.rows import ROWS
from app.h2n.sequence import BET, CB, build_sequence
from app.hand_facts import FACT_ROWS, ROW_ID
from app.parsers.ggpoker import parse_hand_history
from app.reports import spots, stat_sets, views
from app.reports.chain import h2n_ap_bb
from tests.test_h2n_matcher import SIX, check, hh, run

REPORT_ROWS = ("RC01", "RC02", "RC03", "RM01", "RC07", "RC08")


def test_report_rows_are_appended_and_general_rows_unchanged():
    # appended after the E rows (bits 40-45) and after the popup rows' fact ids (55-60)
    assert [ROWS[k].bit for k in REPORT_ROWS] == list(range(40, 46))
    assert all(ROWS[k].mask == "post" for k in REPORT_ROWS)
    assert [ROW_ID[k] for k in REPORT_ROWS] == list(range(55, 61))
    assert FACT_ROWS[:55][-1] == "N04"
    # General's rows keep the first-raise condition
    assert DEFINITIONS["C01"] == "builtin:C01"
    assert DEFINITIONS["C02"] == "builtin:C02"


def test_cbet_flop_of_a_3bettor():
    """Hero 3-bets (not the first raiser) and bets the flop: Hand2Note's Continuation Bet Flop,
    not General's C01."""
    _, c = run(hh(SIX, "UTG R3, MP F, CO F, BTN R9, SB F, BB F, UTG C | UTG X, BTN B6, UTG F"))
    check(c, "BTN", RC01="oc", RM01="o", C01="-", M01="-")
    # the opener called the 3-bet: his last preflop action is no raise
    check(c, "UTG", RC01="-", RM01="-")


def test_missed_cbet_flop_of_a_3bettor():
    _, c = run(hh(SIX, "UTG R3, MP F, CO F, BTN R9, SB F, BB F, UTG C | UTG X, BTN X | "
                       "UTG X, BTN X | UTG X, BTN X"))
    check(c, "BTN", RM01="oc", RC01="o", M01="-")


def test_second_barrel_after_a_flop_raise_without_preflop_raise():
    """The big blind calls preflop, check-raises the flop and bets the turn: 2nd Barrel Turn
    (a flop raise as the flop's last action, no preflop condition); General's C02 needs the
    preflop first raise."""
    _, c = run(hh(SIX, "UTG F, MP F, CO F, BTN R3, SB F, BB C | BB X, BTN B2, BB R6, BTN C | "
                       "BB B10, BTN F"))
    check(c, "BB", RC02="oc", C02="-")
    # the button c-bet, but his last flop action is a call: no 2nd barrel opportunity
    check(c, "BTN", C01="oc", RC01="oc", RC02="-", C02="-")


def test_second_barrel_opportunity_when_checking_the_turn():
    _, c = run(hh(SIX, "UTG F, MP F, CO F, BTN R3, SB F, BB C | BB X, BTN B2, BB R6, BTN C | "
                       "BB X, BTN X | BB X, BTN X"))
    check(c, "BB", RC02="o")


def test_third_barrel_without_preflop_raise():
    _, c = run(hh(SIX, "UTG F, MP F, CO F, BTN R3, SB F, BB C | BB X, BTN B2, BB R6, BTN C | "
                       "BB B10, BTN C | BB B20, BTN F"))
    check(c, "BB", RC02="oc", RC03="oc", C03="-")


def test_third_barrel_needs_the_turn_bet_to_be_the_last_turn_action():
    _, c = run(hh(SIX, "UTG F, MP F, CO F, BTN R3, SB F, BB C | BB X, BTN B2, BB R6, BTN C | "
                       "BB B10, BTN R30, BB C | BB B20, BTN F"))
    check(c, "BB", RC02="oc", RC03="-")


def test_call_and_raise_a_continuation_bet_after_calling_a_3bet():
    """The opener calls a 3-bet (his last preflop action is a call) and the 3-bettor, the last
    aggressor, bets the flop: Hand2Note's Call / Raise Continuation Bet Flop; General's C07 /
    C08 need a call of the first raise."""
    _, c = run(hh(SIX, "UTG R3, MP F, CO F, BTN R9, SB F, BB F, UTG C | UTG X, BTN B6, UTG C | "
                       "UTG X, BTN X | UTG X, BTN X"))
    check(c, "UTG", RC07="oc", RC08="o", C07="-", C08="-")
    _, c = run(hh(SIX, "UTG R3, MP F, CO F, BTN R9, SB F, BB F, UTG C | UTG X, BTN B6, UTG R20, "
                       "BTN F"))
    check(c, "UTG", RC08="oc", RC07="o")


def test_a_bet_by_a_non_aggressor_is_no_continuation_bet():
    """The big blind (a caller preflop) leads into the opener: no continuation bet, so calling it
    is no Call Continuation Bet Flop for either screen."""
    text = hh(SIX, "UTG R3, MP F, CO F, BTN C, SB F, BB C | BB B5, UTG F, BTN C | "
                   "BB X, BTN X | BB X, BTN X")
    _, c = run(text)
    check(c, "BTN", RC07="-", RC08="-", C07="-")
    seq = build_sequence(parse_hand_history(text))
    flop = seq.streets[1]
    assert flop[0].eff == BET and not flop[0].flags & CB


def test_continuation_bet_flag_follows_the_last_aggressor_across_streets():
    """No raise preflop (a limped pot): the first flop bet is no continuation bet; the flop
    bettor's turn bet is one (he is the hand's last aggressor), a later street included."""
    text = hh(SIX, "UTG C, MP F, CO F, BTN F, SB F, BB X | BB B2, UTG C | BB B4, UTG C | "
                   "BB X, UTG B6, BB F")
    seq = build_sequence(parse_hand_history(text))
    bets = [a for s in (1, 2, 3) for a in seq.streets[s] if a.eff == BET]
    assert [(a.street, a.name, bool(a.flags & CB)) for a in bets] == [
        (1, "BB", False), (2, "BB", True), (3, "UTG", False)]


def test_quick_filters_and_clickable_stats_use_the_report_rows():
    quick = views.quick_filters()
    post = [q for q in quick if q["h2n"] and q["group"] != "preflop"]
    assert [(q["key"], q["label"], q["group"]) for q in post] == [
        ("RC01", "Continuation Bet Flop", "flop"),
        ("RC02", "2nd Barrel Turn", "turn"),
        ("RC03", "3rd Barrel", "river"),
        ("RM01", "Missed Continuation Bet Flop", "flop"),
        ("RC07", "Call Continuation Bet Flop", "flop"),
        ("RC08", "Raise Continuation Bet Flop", "flop"),
    ]
    assert {k for k in REPORT_ROWS} <= set(spots.ROW_SPOTS)
    assert {s: views._ROW_FILTERS[s][0] for s in ("cbet_flop", "barrel2_turn", "barrel3")} == {
        "cbet_flop": "RC01", "barrel2_turn": "RC02", "barrel3": "RC03"}
    # Our bet level of each of these Reports quick filters (H2N-COMPATIBLE-STATS.md 10.1)
    levels = {k: (spots.row_ctx(k).plevel or 0) for k in REPORT_ROWS}
    assert levels == {"RC01": 1, "RC02": 1, "RC03": 1, "RM01": 0, "RC07": 1, "RC08": 2}


def test_action_profit_caption():
    d = stat_sets.REGISTRY["ap_bbs"]
    assert (d.name, d.caption) == ("Action Profit, bbs", "Action Profit, bb")
    assert stat_sets.REGISTRY["ap_bbh"].caption == "Action Profit, bb/hand"


def _f32(x: float) -> float:
    return struct.unpack("<f", struct.pack("<f", x))[0]


def test_report_action_profit_is_kept_to_the_cent():
    # half a cent goes to the even cent
    assert spots.report_ap(0.125, 0.0, 0.1) == 0.12 / _f32(0.1)
    assert spots.report_ap(0.135, 0.0, 0.1) == 0.14 / _f32(0.1)
    # chips put in before the action are added in money first
    assert spots.report_ap(-0.5, 5.0, 0.1) == 0.0
    assert spots.report_ap(0.2, 1.5, 0.1) == pytest.approx(0.35 / _f32(0.1), abs=0)
    # a tournament keeps whole chips
    assert spots.report_ap(12.5, 0.0, 20.0, chips=True) == 12.0 / 20.0
    assert spots.report_ap(13.5, 0.0, 20.0, chips=True) == 14.0 / 20.0
    # the main blind is a 32-bit float: 1 cent at $0.02 is not exactly 0.5 bb
    assert spots.report_ap(0.01, 0.0, 0.02) == 0.01 / _f32(0.02) != 0.5
    # no main blind: the bb amounts are 0, only the chips put in remain
    assert spots.report_ap(1.0, 2.0, 0.0) == 2.0


@pytest.mark.parametrize("ev_bb,put,bb,tour", [
    (1.25, 0.0, 0.1, False), (1.35, 0.0, 0.1, False), (-3.0, 3.0, 0.02, False),
    (7.123456, 2.5, 0.05, False), (0.625, 0.0, 20.0, True), (0.675, 0.5, 20.0, True),
    (2.0, 1.0, 0.0, False),
])
def test_sql_action_profit_equals_python(ev_bb, put, bb, tour):
    db = duckdb.connect()
    db.execute("CREATE TABLE hp AS SELECT ?::DOUBLE AS all_in_ev_bb, NULL::DOUBLE AS won_bb, "
               "?::BOOLEAN AS is_tournament, ?::DOUBLE AS put", [ev_bb, tour, put])
    db.execute("CREATE TABLE h AS SELECT ?::DOUBLE AS bb_amount", [bb])
    got = db.execute(f"SELECT {h2n_ap_bb('hp.put')} FROM hp, h").fetchone()[0]
    ev = db.execute("SELECT CAST(all_in_ev_bb * bb_amount AS DOUBLE) FROM hp, h").fetchone()[0]
    assert got == spots.report_ap(ev, put, bb, chips=tour)
