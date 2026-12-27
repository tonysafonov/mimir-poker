"""Mimir Poker's replies to a missed continuation bet, not checked against Hand2Note's output.

N01–04 cover single-raised pots. N05 and N06 also include reraised pots.
In position the caller closes the flop action with a check or opens the betting.
Out of position the caller acts before the raiser, even with other players in between.
"""

from app.h2n.continuation import (
    _opening_decision, _reply, called_raise, checked_through, preflop_aggressor,
)
from app.h2n.sequence import BET, CHECK, FOLD, IPL, RAISE, HandSeq


def evaluate(key: str, seq: HandSeq, p: int) -> tuple[int, tuple[int, int] | None]:
    """Return the opportunity/case code and the caller's decision on the flop or turn."""
    if key not in ("N05", "N06") and len(seq.by_type[0][RAISE]) != 1:
        return 0, None
    raiser = preflop_aggressor(seq)
    if raiser is None or not called_raise(seq, p):
        return 0, None
    missed = _opening_decision(seq, 1, raiser)
    flop = _opening_decision(seq, 1, p)
    if missed is None or missed.eff != CHECK or flop is None:
        return 0, None

    closes_flop = flop.idx > missed.idx and flop.has(IPL)
    if key in ("N01", "N05"):
        if not closes_flop:
            return 0, None
        return (3 if flop.eff == BET else 1), (1, flop.idx)

    if not checked_through(seq):
        return 0, None
    if key == "N02":
        if not closes_flop:
            return 0, None
    else:
        if flop.idx >= missed.idx:
            return 0, None
        turn = _opening_decision(seq, 2, p)
        if turn is None:
            return 0, None
        if key in ("N03", "N06"):
            return (3 if turn.eff == BET else 1), (2, turn.idx)
        if turn.eff != CHECK:
            return 0, None

    # N02 and N04 both measure folding to the original raiser's delayed bet.
    answer = _reply(seq, 2, p, raiser)
    if answer is None:
        return 0, None
    return (3 if answer.eff == FOLD else 1), (2, answer.idx)
