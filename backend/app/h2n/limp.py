"""Mimir Poker's Limp-Fold rule, not checked against Hand2Note's output."""

from app.h2n.sequence import CALL, FOLD, LIMP, P_CALL, RAISE, HandSeq


def evaluate(key: str, seq: HandSeq, p: int) -> tuple[int, tuple[int, int] | None]:
    """Measure the limper's reply to the first effective preflop raise."""
    if key != "P23":
        raise KeyError(key)

    mine = seq.own[p][0]
    acts = seq.streets[0]
    # The same limp as P22, including overlimps and excluding blind completions.
    if len(mine) < 2 or not acts[mine[0]].flags & LIMP:
        return 0, None

    raises = seq.by_type[0][RAISE]
    reply = mine[1]
    if not raises or not mine[0] < raises[0] < reply:
        return 0, None
    # Calls can intervene. The limper's own reraise is a reply, as is a call
    # followed by a later reraise from another player.
    if len(raises) > 1 and raises[1] < reply:
        return 0, None

    act = acts[reply]
    if not act.flags & P_CALL or act.eff not in (FOLD, CALL, RAISE):
        return 0, None
    return (3 if act.eff == FOLD else 1), (0, reply)
