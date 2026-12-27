"""Mimir Poker Squeeze opportunities and the preflop decision used by the popup."""

import pytest

from app.h2n.seqcodec import decode_sequence, encode_sequence
from app.h2n.sequence import NO_REOPEN, build_sequence
from app.h2n.squeeze import evaluate
from app.parsers.ggpoker import parse_hand_history
from tests.test_h2n_matcher import SIX, hh


def hand(script, *, seats=SIX, stacks=None):
    text = hh(seats, script, stacks=stacks, max_seats=len(seats))
    seq = build_sequence(parse_hand_history(text))
    assert seq.reject is None
    return seq


def test_five_callers_and_a_squeeze_from_the_big_blind():
    seq = hand("UTG R3, A C, B C, CO C, BTN C, SB C, BB R20, "
               "UTG F, A F, B F, CO F, BTN F, SB F",
               seats=["BTN", "SB", "BB", "UTG", "A", "B", "CO"])
    for replay in (seq, decode_sequence(encode_sequence(seq))):
        assert evaluate("P24", replay, replay.index["A"]) == (0, None)
        assert evaluate("P24", replay, replay.index["B"]) == (1, (0, 2))
        assert evaluate("P24", replay, replay.index["BB"]) == (3, (0, 6))


@pytest.mark.parametrize("answer,code", [("F", 1), ("C", 1), ("R12", 3)])
def test_isolation_raise_with_a_caller_and_intervening_folds(answer, code):
    seq = hand(f"UTG C, MP R4, CO F, BTN C, SB F, BB {answer}")
    assert evaluate("P24", seq, seq.index["BB"]) == (code, (0, 5))


@pytest.mark.parametrize("script,player", [
    ("UTG C, MP R4, CO R12", "CO"),  # the only call preceded the raise
    ("UTG C, MP R4, CO C, BTN F, SB F, BB F, UTG R15", "UTG"),  # limp-reraise
    ("UTG R3, MP C, CO R12, BTN C, SB R28", "SB"),  # two raises already
    ("UTG R3, MP C", "BB"),  # missing decision
])
def test_no_squeeze(script, player):
    seq = hand(script)
    if player == "BB":
        assert not seq.own[seq.index[player]][0]
    assert evaluate("P24", seq, seq.index[player]) == (0, None)


def test_later_reraise_does_not_replace_the_initial_call():
    seq = hand("UTG R3, MP C, CO C, BTN R12, SB F, BB F, UTG F, MP F, CO R30")
    assert evaluate("P24", seq, seq.index["CO"]) == (1, (0, 2))


@pytest.mark.parametrize("stacks,expected", [
    ({"BB": 3}, (0, None)),  # only enough to call
    ({"BTN": 3, "SB": 3}, (0, None)),  # nobody can answer a raise
    ({"BTN": 3}, (1, (0, 2))),  # the caller can still answer
    ({"SB": 3}, (1, (0, 2))),  # the opener can still answer
])
def test_raise_availability(stacks, expected):
    seq = hand("BTN R3, SB C, BB C", seats=["BTN", "SB", "BB"], stacks=stacks)
    assert evaluate("P24", seq, seq.index["BB"]) == expected


def test_closed_action_excludes_a_raise_opportunity():
    seq = hand("UTG R3, MP C, CO F")
    # A normal first turn is open. Isolate the closed-action flag on the same turn.
    seq.streets[0][2].flags |= NO_REOPEN
    assert evaluate("P24", seq, seq.index["CO"]) == (0, None)
