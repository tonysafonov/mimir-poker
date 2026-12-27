"""Mimir Poker continuation bets. The index is the player's actual decision on the street."""

import pytest

from app.h2n.continuation import called_raise, checked_through, evaluate, preflop_aggressor
from app.h2n.replay import match_row
from app.h2n.seqcodec import decode_sequence, encode_sequence
from app.h2n.sequence import P_RAISE, build_sequence
from app.parsers.ggpoker import parse_hand_history
from tests.test_h2n_matcher import hh


def hand(script, order=("BTN", "SB", "BB"), stacks=None):
    seq = build_sequence(parse_hand_history(hh(list(order), script, stacks=stacks)))
    assert seq.reject is None
    return seq


def expect(seq, name, hit=None, **codes):
    for key, code in codes.items():
        expected = (code, hit if code else None)
        assert evaluate(key, seq, seq.index[name]) == expected, key
        row = match_row(seq, key, name)
        assert (row.opp, row.case, row.hit) == (code != 0, code == 3, expected[1]), key


@pytest.mark.parametrize("action,fold,call,raise_", [
    ("F", 3, 1, 1), ("C", 1, 3, 1), ("R6", 1, 1, 3),
])
def test_big_blind_paid_one_blind_to_call(action, fold, call, raise_):
    seq = hand(f"BTN R2, SB F, BB C | BB X, BTN B2, BB {action}")
    expect(seq, "BB", (1, 2), C04=fold, C15=fold, C07=call, C08=raise_, C09=0)
    expect(seq, "BTN", (1, 1), C01=3, M01=1, M02=1, M03=0)


def test_limped_pot_has_no_aggressor():
    seq = hand("BTN C, SB F, BB X | BB B2, BTN F")
    assert preflop_aggressor(seq) is None
    assert not called_raise(seq, seq.index["BTN"])
    expect(seq, "BTN", C04=0, C07=0, C08=0)


def test_general_single_raised_pot_and_reports_rc01_have_different_scope():
    seq = hand("BTN R2, SB R8, BB C, BTN C | SB B8, BB C, BTN R24, SB F, BB F")
    assert preflop_aggressor(seq) == seq.index["SB"]
    assert called_raise(seq, seq.index["BTN"]) and called_raise(seq, seq.index["BB"])
    assert not called_raise(seq, seq.index["SB"])
    expect(seq, "SB", C01=0, M01=0, M03=0)
    assert match_row(seq, "RC01", "SB").case
    # The cold caller and the original opener both answer the 3-bettor.
    expect(seq, "BB", (1, 1), C04=1, C15=0, C07=0, C08=0, C09=1, C10=3, C11=1)
    expect(seq, "BTN", (1, 2), C04=1, C15=0, C07=0, C08=0, C09=1, C10=1, C11=3)


def test_four_bet_is_in_fold_to_cbet_only():
    seq = hand("BTN R2, SB R8, BB F, BTN R20, SB C | SB X, BTN B10, SB F")
    expect(seq, "SB", (1, 2), C04=3, C15=0, C07=0, C08=0, C09=0, C10=0, C11=0)


def test_raise_share_includes_heads_up_replies_to_a_shove():
    seq = hand("BTN R2, SB F, BB C | BB X, BTN B8, BB F", stacks={"BTN": 10})
    assert not seq.streets[1][2].flags & P_RAISE
    expect(seq, "BB", (1, 2), C04=3, C15=3, C07=1, C08=1)
    assert not match_row(seq, "RC08", "BB").opp

    seq = hand("BTN R2, SB R8, BB F, BTN C | SB B8, BTN C", stacks={"SB": 16})
    assert not seq.streets[1][1].flags & P_RAISE
    expect(seq, "BTN", (1, 1), C04=1, C15=0, C09=1, C10=3, C11=1)


def test_short_raise_into_a_side_pot_is_a_raise_and_ends_the_spot():
    seq = hand("BTN R2, SB R8, BB C, BTN C | SB B8, BB R12, BTN C",
               stacks={"SB": 16, "BB": 20})
    assert seq.streets[1][1].flags & P_RAISE
    expect(seq, "BB", (1, 1), C04=1, C09=1, C10=1, C11=3)
    expect(seq, "BTN", C04=0, C09=0, C10=0, C11=0)


def test_side_pot_bet_after_preflop_shove_is_not_a_cbet():
    seq = hand("BTN R8, SB C, BB C | SB B6, BB F", stacks={"BTN": 8})
    assert preflop_aggressor(seq) == seq.index["BTN"]
    expect(seq, "BB", C04=0, C07=0, C08=0)


def test_multiway_calls_allow_all_three_barrels():
    seq = hand("BTN R2, SB C, BB C | SB X, BB X, BTN B2, SB C, BB C"
               " | SB X, BB X, BTN B5, SB C, BB C | SB X, BB X, BTN B10, SB C, BB F")
    for replay in (seq, decode_sequence(encode_sequence(seq))):
        for street, bet, fold in [(1, "C01", "C04"), (2, "C02", "C05"), (3, "C03", "C06")]:
            expect(replay, "BTN", (street, 2), **{bet: 3})
            expect(replay, "BB", (street, 4), **{fold: 3 if street == 3 else 1})


def test_raise_before_decision_removes_opportunity():
    seq = hand("BTN R2, SB C, BB C | SB X, BB X, BTN B2, SB R6, BB F, BTN F")
    expect(seq, "SB", (1, 3), C04=1, C07=1, C08=3)
    expect(seq, "BB", C04=0, C07=0, C08=0)


def test_later_raise_keeps_the_first_decision_but_breaks_the_chain():
    seq = hand("BTN R2, SB C, BB C | SB X, BB X, BTN B2, SB C, BB R6, BTN C, SB C"
               " | SB X, BB X, BTN B8, SB F, BB C | BB X, BTN B10, BB F")
    expect(seq, "SB", (1, 3), C04=1, C07=3, C05=0)
    expect(seq, "BTN", (1, 2), C01=3, C02=0, C03=0)
    expect(seq, "BB", C06=0)


def test_raise_over_a_donk_bet_never_starts_a_barrel_chain():
    seq = hand("BTN R3, SB F, BB C | BB B3, BTN R9, BB C | BB X, BTN B8, BB F")
    expect(seq, "BTN", C01=0, C02=0, M01=0)
    expect(seq, "BB", C04=0, C05=0)


def test_other_player_bets_after_aggressor_checks_turn():
    seq = hand("BTN C, SB R4, BB C, BTN C | SB B5, BB C, BTN C | SB X, BB B8, BTN F, SB F")
    expect(seq, "SB", (2, 0), C02=1)
    expect(seq, "BTN", (1, 2), C04=1, C05=0)


def test_missed_oop_faces_a_bet_with_a_caller():
    seq = hand("BTN C, SB R4, BB C, BTN C | SB X, BB B4, BTN C, SB F")
    expect(seq, "SB", (1, 0), C01=1, M01=3, M02=0, M03=3)
    expect(seq, "SB", (1, 3), M05=3, M04=0)
    expect(seq, "BTN", C04=0, C07=0, C08=0)


def test_missed_ip_requires_every_live_player_to_have_checked():
    seq = hand("BTN R2, SB C, BB C | SB X, BB X, BTN X | SB B3, BB C, BTN F")
    assert checked_through(seq)
    expect(seq, "BTN", (1, 2), C01=1, M01=3, M02=3, M03=0)
    expect(seq, "BTN", (2, 2), M04=3, M05=0)
    missing = hand("BTN R2, SB C, BB C | SB X, BTN X | SB B3, BB C, BTN F")
    assert not checked_through(missing)
    expect(missing, "BTN", M04=0)
