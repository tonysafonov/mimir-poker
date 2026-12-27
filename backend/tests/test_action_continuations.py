"""Decision points shared by the popup summary, Next Actions and Reports."""

import pytest

from app.h2n.seqcodec import decode_sequence, encode_sequence
from app.h2n.sequence import BET, CALL, CHECK, FOLD, RAISE
from app.popup_flow import _Flat, _hero_next
from app.popup_next_actions import next_action_rows, row_id
from app.reports.spots import eval_faced
from tests.spot_scenarios import scripted


@pytest.mark.parametrize("flop", ["SB X, BB X", "SB X, BB B1, SB F", "SB B1, BB F"])
def test_big_blind_option_does_not_depend_on_later_wagers(flop):
    seq = scripted("UTG F, MP F, CO F, BTN F, SB C, BB X | " + flop)
    p = seq.index["SB"]
    rows, decision = next_action_rows(seq, p, (0, 4))
    assert [rid for rid, case in rows if case] == [row_id(0, CHECK, True)]
    assert dict(rows)[row_id(0, RAISE, True)] is False
    assert row_id(0, FOLD, True) not in dict(rows)
    expected = BET if flop.startswith("SB B") else CHECK
    assert decision == (expected, (1 << BET) | (1 << CHECK))
    assert _hero_next(_Flat(seq), 4, p) == decision


def test_no_option_after_a_short_stack_calls_all_in():
    # The recorded check cannot represent a choice against the all-in small blind.
    seq = scripted("UTG F, MP F, CO F, BTN F, SB C, BB X", SB=1)
    p = seq.index["SB"]
    assert next_action_rows(seq, p, (0, 4)) == ((), None)
    assert _hero_next(_Flat(seq), 4, p) is None


def test_first_caller_squeeze_and_openers_fold_are_three_distinct_decisions():
    seq = scripted("UTG R3, MP C, CO R12, BTN R26, SB F, BB F, UTG F, MP C, CO F")
    for hand in (seq, decode_sequence(encode_sequence(seq))):
        opener = hand.index["UTG"]
        rows, decision = next_action_rows(hand, opener, (0, 0))
        assert [rid for rid, case in rows if case] == [row_id(0, CALL, True)]
        assert eval_faced(hand, opener, (0, 0), 0, "villain_squeeze") == (3, (0, 2))
        assert decision == (FOLD, (1 << FOLD) | (1 << CALL) | (1 << RAISE))
        assert _hero_next(_Flat(hand), 0, opener) == decision


def test_big_blind_raise_offers_a_check_and_the_small_blind_can_fold_to_it():
    seq = scripted("UTG F, MP F, CO F, BTN F, SB C, BB R4, SB F")
    rows, decision = next_action_rows(seq, seq.index["SB"], (0, 4))
    assert dict(rows) == {row_id(0, CHECK, True): False, row_id(0, RAISE, True): True}
    assert decision == (FOLD, (1 << FOLD) | (1 << CALL) | (1 << RAISE))
    rows, decision = next_action_rows(seq, seq.index["BB"], (0, 5))
    assert dict(rows)[row_id(0, FOLD, True)] is True
    assert decision is None


def test_recorded_fold_with_a_free_check_is_still_a_case():
    seq = scripted("UTG F, MP F, CO F, BTN F, SB C, BB F")
    rows, decision = next_action_rows(seq, seq.index["SB"], (0, 4))
    assert dict(rows)[row_id(0, FOLD, True)] is True
    assert decision is None
