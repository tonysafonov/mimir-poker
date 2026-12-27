"""Mimir Poker Donk Bet opportunities and the decision used by the popup."""

import pytest

from app.h2n.donk import evaluate
from app.h2n.seqcodec import decode_sequence, encode_sequence
from app.h2n.sequence import build_sequence
from app.parsers.ggpoker import parse_hand_history
from tests.test_h2n_matcher import hh


def hand(script, stacks=None):
    seq = build_sequence(parse_hand_history(hh(["BTN", "SB", "BB"], script, stacks=stacks)))
    assert seq.reject is None
    return seq


def test_minraise_defence_and_an_earlier_caller_check():
    seq = hand("BTN R2, SB C, BB C | SB X, BB B1, BTN F, SB R4, BB F")
    for replay in (seq, decode_sequence(encode_sequence(seq))):
        # SB had the first opportunity. His later raise doesn't replace his check.
        assert evaluate("C12", replay, replay.index["SB"]) == (1, (1, 0))
        assert evaluate("C12", replay, replay.index["BB"]) == (3, (1, 1))
        assert evaluate("C12", replay, replay.index["BTN"]) == (0, None)


def test_first_bet_prevents_a_second_opportunity_even_before_the_raiser_acts():
    seq = hand("BTN R2, SB C, BB C | SB B2, BB R6, BTN F, SB F")
    assert evaluate("C12", seq, seq.index["SB"]) == (3, (1, 0))
    assert evaluate("C12", seq, seq.index["BB"]) == (0, None)


def test_flop_uses_the_final_preflop_raiser():
    seq = hand("BTN R2, SB R6, BB F, BTN R15, SB C | SB B10, BTN F")
    assert evaluate("C12", seq, seq.index["SB"]) == (3, (1, 0))


@pytest.mark.parametrize("script", [
    "BTN C, SB C, BB X | SB B2, BB F, BTN F",  # limps only
    "BTN F, SB R3, BB C | SB X, BB B2, SB F",  # aggressor checked
    "BTN R3, SB F, BB C | BB F",  # fold with nothing to call
])
def test_no_flop_opportunity(script):
    seq = hand(script)
    for p in seq.index.values():
        assert evaluate("C12", seq, p) == (0, None)


def test_turn_and_river_follow_the_previous_bet_even_in_a_limped_pot():
    seq = hand("BTN C, SB C, BB X | SB X, BB X, BTN B1, SB C, BB C"
               " | SB X, BB B2, BTN C, SB C | SB B3, BB F, BTN F")
    assert evaluate("C13", seq, seq.index["SB"]) == (1, (2, 0))
    assert evaluate("C13", seq, seq.index["BB"]) == (3, (2, 1))
    assert evaluate("C14", seq, seq.index["SB"]) == (3, (3, 0))


def test_turn_lead_after_calling_a_raise_is_against_the_raiser():
    seq = hand("BTN C, SB R4, BB C, BTN C | SB B6, BB C, BTN R18, SB C, BB C"
               " | SB X, BB B10, BTN F, SB F")
    assert evaluate("C13", seq, seq.index["SB"]) == (1, (2, 0))
    assert evaluate("C13", seq, seq.index["BB"]) == (3, (2, 1))


def test_check_raise_transfers_initiative_and_checked_turn_resets_it():
    seq = hand("BTN R2, SB F, BB C | BB X, BTN B2, BB R6, BTN C"
               " | BB X, BTN X | BB B4, BTN F")
    for p in seq.index.values():
        assert evaluate("C13", seq, p) == (0, None)
        assert evaluate("C14", seq, p) == (0, None)


@pytest.mark.parametrize("key,script", [
    ("C12", "BTN R8, SB C, BB C | SB B4, BB F"),
    ("C13", "BTN R2, SB C, BB C | SB X, BB X, BTN B6, SB C, BB C | SB B4, BB F"),
    ("C14", "BTN R2, SB C, BB C | SB X, BB X, BTN X"
            " | SB X, BB X, BTN B6, SB C, BB C | SB B4, BB F"),
])
def test_side_pot_when_the_previous_aggressor_is_all_in(key, script):
    seq = hand(script, {"BTN": 8})
    assert evaluate(key, seq, seq.index["SB"]) == (0, None)
