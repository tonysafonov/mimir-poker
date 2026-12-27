"""The betting situation in front of every action of one street.

`walk_street` runs over one street's actions with a caller-chosen number kind: `app.popup_records`
uses it with floats in big blinds (the contract's `ActionState` values, compared bit for bit).
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Callable, Sequence

from app.h2n.sequence import BET, CALL, RAISE, Act

_CHIPS_IN = frozenset((CALL, BET, RAISE))   # written types of a VPIP action


@dataclass(slots=True)
class ActionState:
    """The situation in front of one action.

    `own_bet` chips the actor already has in front on the street; `eff_pot` the pot less what
    he cannot cover; `eff_stack` his effective stack including `own_bet`; `level` the street
    total to match; `min_raise_to` the smallest full raise-to (capped at `eff_stack`); `prev`
    the index of the last earlier action on the street that put chips in (the faced action),
    or None.
    """

    own_bet: Any
    eff_pot: Any
    eff_stack: Any
    level: Any
    min_raise_to: Any
    prev: int | None


def walk_street(acts: Sequence[Act], preflop: bool, to_units: Callable[[float], Any],
                one: Any, zero: Any, tol: Any) -> list[ActionState]:
    """One state per action of `acts` (a street's actions in order).

    `to_units(money)` converts a money amount into the number kind used (big blinds);
    `one` / `zero` are that kind's 1 and 0; `tol` the slack of the full-raise test.
    """
    out: list[ActionState] = []
    street_totals: dict[int, Any] = {}      # actor -> latest street total, first-acted order
    highest = one if preflop else zero      # largest street total so far (the blind preflop)
    raise_step = None                       # increment of the last full bet / raise
    faced_idx: int | None = None            # last action that put chips in
    for i, a in enumerate(acts):
        own_bet = to_units(a.to - a.inc)
        eff_stack = own_bet + to_units(a.stack_left)
        uncovered = zero
        for actor, total in street_totals.items():
            if actor != a.actor and total > eff_stack:
                uncovered += total - eff_stack
        level = max(highest, own_bet + to_units(a.to_call))
        step = one if raise_step is None else raise_step
        out.append(ActionState(own_bet, to_units(a.pot) - uncovered, eff_stack, level,
                               min(level + step, eff_stack), faced_idx))
        total = to_units(a.to)
        if a.eff in (BET, RAISE) and total > level:
            rise = total - level
            if rise >= step - tol:
                raise_step = rise
        street_totals[a.actor] = total
        if total > highest:
            highest = total
        if a.raw in _CHIPS_IN:
            faced_idx = i
    return out
