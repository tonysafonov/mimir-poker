"""Short action scripts shared by the report row and placement tests."""

from app.h2n.sequence import build_sequence
from app.parsers.ggpoker import parse_hand_history
from tests.test_h2n_matcher import SIX, hh

FOUR_CALLS = "UTG R3, MP C, CO C, BTN C, SB C, BB F"
TWO_RAISES_AFTER_LIMP = "UTG C, MP R4, CO C, BTN R16, SB F, BB F, UTG F, MP F, CO F"


def scripted(script: str, **stacks: float):
    seq = build_sequence(parse_hand_history(hh(SIX, script, stacks=stacks)))
    assert seq.reject is None
    return seq
