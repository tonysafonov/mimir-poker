"""Caller decisions after the last preflop raiser checks the flop."""

import pytest

from app.h2n.missed import evaluate
from app.h2n.replay import match_row
from app.h2n.seqcodec import decode_sequence, encode_sequence
from app.h2n.sequence import build_sequence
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


def test_checks_before_and_after_the_raiser_allow_a_bet_by_the_last_player():
    seq = hand("UTG R2, CO C, BTN C, SB F, BB C | BB X, UTG X, CO X, BTN B3",
               ("BTN", "SB", "BB", "UTG", "CO"))
    expect(seq, "BTN", (1, 3), N01=3, N05=3, N02=0, N03=0, N06=0)
    expect(seq, "CO", N01=0, N05=0)
    expect(seq, "BB", N03=0, N06=0)
    expect(seq, "UTG", N01=0, N05=0)


def test_bet_before_the_raiser_prevents_a_miss():
    seq = hand("CO R2, BTN C, SB F, BB C | BB B3, CO C, BTN F",
               ("BTN", "SB", "BB", "CO"))
    expect(seq, "BTN", N01=0, N05=0)


@pytest.mark.parametrize("action,code", [("F", 3), ("C", 1), ("R8", 1)])
def test_in_position_reply_is_exclusive_to_n02(action, code):
    seq = hand(f"CO R2, BTN C, SB F, BB C | BB X, CO X, BTN X | BB X, CO B3, BTN {action}",
               ("BTN", "SB", "BB", "CO"))
    for replay in (seq, decode_sequence(encode_sequence(seq))):
        expect(replay, "BTN", (1, 2), N01=1, N05=1)
        expect(replay, "BTN", (2, 2), N02=code, N04=0, N03=0, N06=0)


def test_caller_before_the_raiser_can_probe_after_another_check():
    seq = hand("BTN R2, SB C, BB C | SB X, BB X, BTN X | SB X, BB B3, BTN F, SB F")
    expect(seq, "SB", (2, 0), N03=1, N06=1, N04=0)
    expect(seq, "BB", (2, 1), N03=3, N06=3, N04=0, N05=0)


def test_caller_between_the_raiser_and_the_button_has_neither_position():
    seq = hand("BTN C, SB R4, BB C, BTN C | SB X, BB X, BTN X | SB B5, BB F, BTN F")
    expect(seq, "BB", N01=0, N02=0, N03=0, N04=0, N05=0, N06=0)
    expect(seq, "BTN", (2, 2), N02=3, N04=0)


def test_out_of_position_reply_is_exclusive_to_n04_even_with_an_intervening_call():
    seq = hand("BTN R2, SB C, BB C | SB X, BB X, BTN X | SB X, BB X, BTN B3, SB C, BB F")
    expect(seq, "SB", (2, 0), N03=1, N06=1)
    expect(seq, "SB", (2, 3), N04=1, N02=0)
    expect(seq, "BB", (2, 4), N04=3, N02=0)


def test_raise_before_the_reply_ends_the_opportunity():
    seq = hand("BTN R2, SB C, BB C | SB X, BB X, BTN X | SB X, BB X, BTN B3, SB R8, BB F")
    expect(seq, "SB", (2, 3), N04=1)
    expect(seq, "BB", N04=0)


def test_other_turn_bettor_does_not_count_in_position():
    seq = hand("CO R2, BTN C, SB F, BB C | BB X, CO X, BTN X | BB B3, CO F, BTN F",
               ("BTN", "SB", "BB", "CO"))
    expect(seq, "BTN", N02=0, N04=0)


def test_incomplete_flop_is_not_checked_through():
    seq = hand("BTN R2, SB C, BB C | SB X, BTN X | SB B3, BB F, BTN C")
    expect(seq, "SB", N03=0, N06=0)


def test_three_bettor_is_the_raiser_even_when_the_opener_folds():
    seq = hand("UTG R2, CO R7, BTN C, SB F, BB F, UTG F | CO X, BTN B5, CO F",
               ("BTN", "SB", "BB", "UTG", "CO"))
    expect(seq, "BTN", (1, 1), N01=0, N05=3)


def test_opener_can_probe_against_the_three_bettor():
    seq = hand("CO R2, BTN R7, SB F, BB F, CO C | CO X, BTN X | CO B5, BTN F",
               ("BTN", "SB", "BB", "CO"))
    expect(seq, "CO", (2, 0), N03=0, N06=3)


def test_four_bet_pot_counts_only_in_legacy_mixed_pot_rows():
    seq = hand("BTN R2, SB R8, BB F, BTN R20, SB C | SB X, BTN X | SB X, BTN B10, SB F")
    expect(seq, "SB", (2, 0), N03=0, N04=0, N06=1)


def test_no_miss_in_a_limped_pot_or_when_the_raiser_is_all_in():
    for seq in (hand("BTN C, SB C, BB X | SB X, BB X, BTN B3"),
                hand("BTN R8, SB C, BB C | SB X, BB B3", stacks={"BTN": 8})):
        for name in seq.names:
            expect(seq, name, N01=0, N02=0, N03=0, N04=0, N05=0, N06=0)
