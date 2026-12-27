"""Mimir Poker's Limp-Fold opportunities and the decisions shown on replay."""

import pytest

from app.h2n.limp import evaluate
from app.h2n.replay import match_row, replay
from app.h2n.seqcodec import decode_sequence, encode_sequence
from tests.test_h2n_matcher import hh


def expect(seq, player, code, reply=None):
    assert seq.reject is None
    hit = None if reply is None else (0, reply)
    assert evaluate("P23", seq, seq.index[player]) == (code, hit)
    row = match_row(seq, "P23", player)
    assert (row.opp, row.case, row.hit) == (code != 0, code == 3, hit)
    if code:
        assert match_row(seq, "P22", player).case


@pytest.mark.parametrize("action,code", [("F", 3), ("C", 1), ("R12", 1)])
def test_reply_to_first_raise(action, code):
    seq = replay(hh(["BTN", "SB", "BB"], f"BTN C, SB F, BB R4, BTN {action}"), "GG")
    expect(seq, "BTN", code, 3)


def test_limp_and_overlimp_with_callers_in_front():
    text = hh(["BTN", "SB", "BB", "CO"], "CO C, BTN C, SB R5, BB C, CO C, BTN F")
    seq = replay(text, "GG")
    for hand in (seq, decode_sequence(encode_sequence(seq))):
        expect(hand, "CO", 1, 4)
        expect(hand, "BTN", 3, 5)


def test_small_blind_completion_does_not_break_the_button_limp():
    seq = replay(hh(["BTN", "SB", "BB"], "BTN C, SB C, BB R4, BTN F, SB F"), "GG")
    assert not match_row(seq, "P22", "SB").opp
    expect(seq, "SB", 0)
    expect(seq, "BTN", 3, 3)


def test_calling_a_live_straddle_is_a_limp_above_one_blind():
    # Let hh size the call at $2, then move the $2 wager into the posts.
    text = hh(["BTN", "SB", "BB", "UTG"], "UTG R2, BTN C, SB F, BB F, UTG R6, BTN F")
    text = text.replace("*** HOLE CARDS ***\nUTG: raises $1 to $2",
                        "UTG: straddle $2\n*** HOLE CARDS ***")
    seq = replay(text, "GG")
    assert seq.streets[0][0].amt_bb == 2
    expect(seq, "BTN", 3, 4)


def test_reraise_before_the_limper_acts_removes_the_opportunity():
    seq = replay(hh(["BTN", "SB", "BB"], "BTN C, SB R4, BB R12, BTN F, SB F"), "GG")
    assert match_row(seq, "P22", "BTN").case
    expect(seq, "BTN", 0)


def test_later_fold_to_a_reraise_does_not_replace_the_first_call():
    text = hh(["BTN", "SB", "BB", "CO"], "CO C, BTN C, SB R5, BB F, CO C, BTN R18, SB F, CO F")
    seq = replay(text, "GG")
    expect(seq, "CO", 1, 4)
    expect(seq, "BTN", 1, 5)


@pytest.mark.parametrize("script", ["BTN C, SB F, BB X", "BTN C, SB F, BB R4"])
def test_no_reply_to_a_raise(script):
    seq = replay(hh(["BTN", "SB", "BB"], script), "GG")
    assert match_row(seq, "P22", "BTN").case
    expect(seq, "BTN", 0)
