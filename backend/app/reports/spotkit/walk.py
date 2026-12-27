"""Walking a hand: locating actions, following one player, and reading runs of actions as letters.

Only attributes of `HandSeq` / `Act` are read (no methods), so the helpers work on any object with
the same fields.
"""
from __future__ import annotations

from collections.abc import Iterable, Iterator

from app.h2n.sequence import ALLIN, BET, CALL, CHECK, FOLD, LIMP, P_BET, P_CALL, P_CHECK, P_RAISE, RAISE

PREFLOP = 0

# One letter per effective action type; folds are written "F" and dropped from patterns.
LETTER = {FOLD: "F", CHECK: "X", CALL: "C", BET: "B", RAISE: "R"}

# The availability flag of each action type (fold is handled by the callers: its rule differs).
POSSIBLE_FLAG = {CHECK: P_CHECK, CALL: P_CALL, BET: P_BET, RAISE: P_RAISE}

AGGRESSIVE = (BET, RAISE)
MONEY_IN = (CALL, BET, RAISE)


def action_at(seq, hit) -> object | None:
    """The action at `hit = (street, idx)`, or None when the hand has no such action."""
    if hit is None:
        return None
    street, idx = hit
    if not (0 <= street < len(seq.streets)):
        return None
    acts = seq.streets[street]
    if not (0 <= idx < len(acts)):
        return None
    act = acts[idx]
    return act if (act.street, act.idx) == (street, idx) else None


def where(act) -> tuple[int, int]:
    """The hit `(street, idx)` of an action."""
    return (act.street, act.idx)


def after(seq, act) -> Iterator:
    """Every action that comes after `act` in hand order."""
    first_street = seq.streets[act.street]
    yield from first_street[act.idx + 1:]
    for street in seq.streets[act.street + 1:]:
        yield from street


def before_on_street(seq, act) -> list:
    """The actions of `act`'s street that precede it."""
    return list(seq.streets[act.street][:act.idx])


def first_own_action(seq, p: int, street: int = PREFLOP):
    """The player's first action on `street`, or None."""
    return next((a for a in seq.streets[street] if a.actor == p), None)


def next_own_action(seq, p: int, act):
    """The player's first action after `act`, or None."""
    return next((a for a in after(seq, act) if a.actor == p), None)


def window_after(seq, p: int, act) -> list:
    """Other players' actions after `act`, up to the player's next action (or the end of the hand)."""
    out = []
    for a in after(seq, act):
        if a.actor == p:
            break
        out.append(a)
    return out


def pattern(acts: Iterable) -> str:
    """The letters `X C B R` of the non-fold actions of a run."""
    return "".join(LETTER[a.eff] for a in acts if a.eff != FOLD)


def is_aggressive(act) -> bool:
    """A bet or raise by effective type (all-in raises marked BET included)."""
    return act.eff in AGGRESSIVE


def puts_money_in(act) -> bool:
    return act.eff in MONEY_IN


def can_raise(act) -> bool:
    return bool(act.flags & P_RAISE)


def can_bet(act) -> bool:
    return bool(act.flags & P_BET)


def owes(act) -> bool:
    """The actor had something to call at this decision (by the availability flag)."""
    return bool(act.flags & P_CALL)


def is_limp(act) -> bool:
    return bool(act.flags & LIMP)


def is_all_in_flagged(act) -> bool:
    return bool(act.flags & ALLIN)


def out_of_chips(act) -> bool:
    """The actor had no chips behind at this decision (his antes / blinds already took his stack)."""
    return act.stack_left <= 0


def had_blind_in(act) -> bool:
    """The call completes a posted blind: chips were already in before it (`inc < to`)."""
    return act.inc < act.to


def flagged_types(act) -> set[int]:
    """Action types available at a decision by its flags alone; fold counts when something was owed."""
    out = {t for t, flag in POSSIBLE_FLAG.items() if act.flags & flag}
    if owes(act):
        out.add(FOLD)
    return out


def offered_types(act) -> set[int]:
    """What the player could have done at a decision: the types its flags allowed, plus the type he
    actually took (a recorded action is possible by definition, whatever the flags say)."""
    return flagged_types(act) | {act.eff}


# ── the hand-start offer ───────────────────────────────────────────────────────────────────────

def _shove_typed_bet(act) -> bool:
    """A first-in shove recorded as a bet keeps only the bet and any allowed check."""
    return act.eff == BET


def opening_types(act) -> set[int]:
    """Types offered at a first preflop decision with no voluntary action in front."""
    offered = offered_types(act)
    if act.eff in (FOLD, CALL):
        offered.discard(CHECK)
    elif _shove_typed_bet(act):
        offered -= {FOLD, CALL, RAISE}
    return offered
