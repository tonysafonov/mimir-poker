"""Mimir Poker's blind response shares, not checked against Hand2Note's output."""

from app.h2n.sequence import ACTION_POSSIBLE, CALL, CHECK, FOLD, P_CALL, P_RAISE, RAISE, HandSeq

_OPENERS = {"P25": ("BTN",), "P26": ("BTN", "SB")}
_ANSWERS = {"F": FOLD, "C": CALL, "R": RAISE}


def evaluate(key: str, seq: HandSeq, p: int) -> tuple[int, tuple[int, int] | None]:
    """Measure one direct reply. The General cell filters the defender's position."""
    i = seq.open_idx[0]
    if i < 0 or not seq.has_seq[p][0]:
        return 0, None
    acts = seq.streets[0]
    opener = acts[i]
    if (opener.actor == p or opener.eff != RAISE or not opener.flags & P_RAISE
            or opener.pos not in _OPENERS[key[:3]]):
        return 0, None

    for act in acts[i + 1:]:
        if act.actor != p:
            if act.eff in (FOLD, CHECK):
                continue
            break  # a cold call or reraise ends the spot
        # A reply to a covering shove belongs to all three samples. Only
        # an actual reraise requires raise rights, unlike standalone 3-Bet.
        if (act.eff in (FOLD, CALL, RAISE) and act.flags & P_CALL
                and act.flags & ACTION_POSSIBLE[act.eff]):
            return (3 if act.eff == _ANSWERS[key[-1]] else 1), (0, act.idx)
        break
    return 0, None
