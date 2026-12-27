"""The preflop situation a player faces at his first decision (the hand-start rows).

The voluntary actions in front of the player's first preflop action are written as letters
(`X` check, `C` call, `B` eff-BET, `R` raise; folds dropped) and matched against one pattern per
situation. Each situation also carries its *shape*: the canonical run of actions it stands for, from
which the `FACED_START` columns (end type, bet level) follow.
"""
from __future__ import annotations

import re
from collections.abc import Callable
from dataclasses import dataclass

from app.h2n.sequence import BET, CALL, FOLD, RAISE

from .keys import START_CAPTIONS
from .walk import PREFLOP, first_own_action, had_blind_in, is_all_in_flagged, out_of_chips, pattern

SHAPE_TYPE = {"C": CALL, "B": BET, "R": RAISE}   # voluntary letters; "X" (posted check) is not one


@dataclass(frozen=True)
class Situation:
    """One hand-start situation.

    `regex` is matched in full against the letters of the actions in front (checks included);
    its group 1 marks the action that made the situation (no group: the player's own first action).
    `accept(front, made, first)` adds a condition the letters cannot express.
    """
    key: str
    shape: str
    regex: re.Pattern
    accept: Callable | None = None

    @property
    def end_type(self) -> int | None:
        """Type of the last voluntary action of the shape (None when it has none)."""
        voluntary = [c for c in self.shape if c in SHAPE_TYPE]
        return SHAPE_TYPE[voluntary[-1]] if voluntary else None

    @property
    def level(self) -> int:
        """Bet level the player faces: raises in the shape plus one."""
        return self.shape.count("R") + 1


def _is_complete(front, made, first) -> bool:
    """The single call completes a blind and the player had nothing to call after it."""
    return had_blind_in(made) and first.to_call == 0


def _is_limp(front, made, first) -> bool:
    """A blind calling up to a larger forced bet is excluded from the limp count."""
    return not had_blind_in(made)


def _no_completes(front, made, first) -> bool:
    return not any(a.eff == CALL and had_blind_in(a) for a in front)


def _shove(front, made, first) -> bool:
    return is_all_in_flagged(made)


def _situation(key, shape, regex, accept=None) -> Situation:
    assert key in START_CAPTIONS, key
    return Situation(key, shape, re.compile(regex), accept)


# First match wins; the order only matters between situations sharing a pattern.
SITUATIONS: tuple[Situation, ...] = (
    _situation("unopened", "", r""),
    _situation("posted_blind", "X", r"X+"),
    _situation("open_complete", "C", r"X*(C)X*", _is_complete),
    _situation("one_limp", "C", r"X*(C)X*", _is_limp),
    # calls and eff-BET actions, two or more, ending with a call; group = the second one
    _situation("two_plus_limps", "CC", r"(?=[XCB]*CX*$)X*[CB]X*([CB])[XCB]*", _no_completes),
    _situation("open_raise_allin", "R", r"(R)X*", _shove),
    _situation("open_raise", "R", r"(R)X*"),
    _situation("open_raise_3bet", "RR", r"RX*(R)X*"),
    _situation("raise_and_call", "RC", r"RX*(C)X*"),
    _situation("raise_and_calls", "RCC", r"RX*CX*(C)(?:X*C)?X*"),
    _situation("limp_and_raise", "CR", r"X*CX*(R)X*"),
)
SITUATION_BY_KEY: dict[str, Situation] = {s.key: s for s in SITUATIONS}


def _front(seq, first) -> list:
    """Non-fold preflop actions before the player's first action."""
    return [a for a in seq.streets[PREFLOP][:first.idx] if a.eff != FOLD]


def _first_decision(seq, p: int):
    """No hand-start rows if the player never acts or forced bets took the whole stack."""
    first = first_own_action(seq, p, PREFLOP)
    if first is None or out_of_chips(first):
        return None
    return first


def classify_start(seq, p: int) -> tuple[str, int] | None:
    """`(situation key, idx of the action that made it)` at the player's first preflop decision.

    None when he has no preflop decision or the actions in front fit no situation.
    """
    first = _first_decision(seq, p)
    if first is None:
        return None
    front = _front(seq, first)
    text = pattern(front)
    for sit in SITUATIONS:
        m = sit.regex.fullmatch(text)
        if m is None:
            continue
        made = front[m.start(1)] if m.re.groups else first
        if sit.accept is None or sit.accept(front, made, first):
            return sit.key, made.idx
    return None


# The Next key family of a first preflop decision, by the voluntary actions in front of it (posted
# checks ignored); any other run in front has no hand-start Next rows.
FAMILY_BY_FRONT: dict[str, str] = {"": "plain", "C": "vs_limp", "R": "vs_raise"}


def start_family(seq, p: int):
    """`(first action, Next key family)` at the player's first preflop decision, or None."""
    first = _first_decision(seq, p)
    if first is None:
        return None
    family = FAMILY_BY_FRONT.get(pattern(_front(seq, first)).replace("X", ""))
    return None if family is None else (first, family)
