"""Mimir Poker's Squeeze rule, not checked against Hand2Note's output."""

from app.h2n.sequence import CALL, FOLD, NO_REOPEN, P_CALL, P_RAISE, RAISE, HandSeq


def evaluate(key: str, seq: HandSeq, p: int) -> tuple[int, tuple[int, int] | None]:
    """Measure a reraise on the player's first turn after a raise and one or more calls."""
    if key != "P24":
        raise KeyError(key)
    mine = seq.own[p][0]
    raises = seq.by_type[0][RAISE]
    if not mine or not raises:
        return 0, None

    # Only raises strictly before this turn count. The second can be our squeeze.
    i = mine[0]
    if raises[0] >= i or (len(raises) > 1 and raises[1] < i):
        return 0, None
    act = seq.streets[0][i]
    if not act.flags & P_CALL or not act.flags & P_RAISE or act.flags & NO_REOPEN:
        return 0, None
    if act.eff not in (FOLD, CALL, RAISE):
        return 0, None
    if not any(raises[0] < call < i for call in seq.by_type[0][CALL]):
        return 0, None
    return (3 if act.eff == RAISE else 1), (0, i)
