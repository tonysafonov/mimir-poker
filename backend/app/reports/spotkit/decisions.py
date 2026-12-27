"""Next rows: what the player did at his next decision, by the family of keys that decision is in."""
from __future__ import annotations

import re

from app.h2n.first import LIMP_KEYS
from app.h2n.matcher import CASE, OPP
from app.h2n.sequence import BET, CALL, CHECK, FOLD, RAISE

from .keys import NEXT_CAPTIONS, NEXT_FAMILY, next_key_action
from .situation import classify_start, start_family
from .walk import (PREFLOP, action_at, offered_types, flagged_types, is_limp, next_own_action,
                   opening_types, owes, pattern, where)

NOT_IN = (0, None)

# Patterns of runs of actions (letters of non-fold actions; see walk.pattern).
ONLY_CHECKS = re.compile(r"X*")
CHECKS_THEN_BET = re.compile(r"X*B")
CHECKS_THEN_RAISE = re.compile(r"X*R")
CHECKS_THEN_BETS = re.compile(r"X*B+")
ONE_CALL_AMONG_CHECKS = re.compile(r"X*CX*")


def _result(action: int, taken: int | None, at) -> tuple[int, tuple[int, int]]:
    return (OPP | CASE if action == taken else OPP), at


def _start_row(seq, p: int, street: int, key: str):
    """Hand-start Next row: the player's first preflop decision.

    The family (plain / vs_limp / vs_raise) says which keys apply; the action types offered come
    from the decision itself (`walk.opening_types` with nobody in front, `walk.offered_types`
    behind one limp or raise), so a row depends on the flags and the action taken only.
    """
    if street != PREFLOP:
        return NOT_IN
    found = start_family(seq, p)
    if found is None:
        return NOT_IN
    first, family = found
    if key in LIMP_KEYS:
        if family != "vs_limp":
            return NOT_IN
        offered = flagged_types(first)
        if CALL in offered and first.eff in (FOLD, CALL, RAISE):
            group = "paid"
        elif (seq.pos[p] in ("BB", "BBHU") and CHECK in offered and RAISE in offered
              and first.eff in (CHECK, RAISE)):
            faced = classify_start(seq, p)
            group = {"one_limp": "bb", "open_complete": "sb"}.get(faced[0]) if faced else None
        else:
            return NOT_IN
        if group != LIMP_KEYS[key]:
            return NOT_IN
        return _result(next_key_action(key), first.eff, where(first))
    offered = opening_types(first) if family == "plain" else offered_types(first)
    action = next_key_action(key)
    if key not in NEXT_FAMILY[family] or action not in offered:
        return NOT_IN
    return _result(action, first.eff, where(first))


def _same_street_groups(seq, p: int, hit_act, decision) -> list[tuple[str, bool]]:
    """Return (family, filter by possibility) pairs for decisions on the hit street.

    After an opponent acts, only intervening checks and folds allow plain keys."""
    between = pattern(seq.streets[hit_act.street][hit_act.idx + 1:decision.idx])
    if hit_act.actor != p:
        return [("plain", True)] if ONLY_CHECKS.fullmatch(between) else []
    groups = []
    if hit_act.street == PREFLOP and is_limp(hit_act):
        groups.append(("limp", False))
    if CHECKS_THEN_BET.fullmatch(between):
        groups.append(("vs_bet", True))
    elif CHECKS_THEN_RAISE.fullmatch(between):
        groups.append(("vs_raise", True))
    return groups


def _later_kind(p: int, hit_act, rest_of_street: str) -> str | None:
    """Determine whether the next street starts plain or against a caller.

    After an opponent's action, only checks and folds may finish the street."""
    if hit_act.actor != p:
        return "plain" if ONLY_CHECKS.fullmatch(rest_of_street) else None
    if hit_act.eff in (BET, RAISE):
        return "vs_called" if rest_of_street == "C" else None
    if hit_act.eff == CHECK:
        if ONLY_CHECKS.fullmatch(rest_of_street):
            return "plain"
        return "vs_called" if ONE_CALL_AMONG_CHECKS.fullmatch(rest_of_street) else None
    if hit_act.eff == CALL:
        return "plain" if ONLY_CHECKS.fullmatch(rest_of_street) else None
    return None


def _bettor_follows_hit(seq, p: int, hit_act, decision) -> bool:
    """After an opponent's action, only a bet by that same opponent counts as vs. Bet."""
    if hit_act.actor == p:
        return True
    bet = next(a for a in seq.streets[decision.street][:decision.idx] if a.eff == BET)
    return bet.actor == hit_act.actor


def _later_street_groups(seq, p: int, hit_act, decision) -> list[tuple[str, bool]]:
    """Families at a decision on a street after the hit's."""
    kind = _later_kind(p, hit_act, pattern(seq.streets[hit_act.street][hit_act.idx + 1:]))
    in_front = pattern(seq.streets[decision.street][:decision.idx])
    if kind == "vs_called" and ONLY_CHECKS.fullmatch(in_front):
        return [("vs_called", True)]
    if kind == "plain":
        if ONLY_CHECKS.fullmatch(in_front):
            return [("plain_unchecked", True)]
        if CHECKS_THEN_BETS.fullmatch(in_front) and _bettor_follows_hit(seq, p, hit_act, decision):
            return [("vs_bet", True)]
    return []


def _hit_row(seq, p: int, hit, street: int, key: str):
    """Next row at a hit: the player's first decision after the action at `hit`."""
    hit_act = action_at(seq, hit)
    if hit_act is None:
        return NOT_IN
    decision = next_own_action(seq, p, hit_act)
    if decision is None or decision.street != street:
        return NOT_IN
    if decision.street == hit_act.street:
        groups = _same_street_groups(seq, p, hit_act, decision)
    else:
        groups = _later_street_groups(seq, p, hit_act, decision)
    action = next_key_action(key)
    for family, by_possibility in groups:
        if key not in NEXT_FAMILY[family]:
            continue
        if by_possibility and action not in flagged_types(decision):
            return NOT_IN
        # a fold with nothing owed is not a fold in any of these rows
        taken = None if decision.eff == FOLD and not owes(decision) else decision.eff
        return _result(action, taken, where(decision))
    return NOT_IN


def next_row(seq, p: int, hit, street: int, key: str):
    """`(code, at)` of a Next row; `hit=None` asks at the hand start."""
    if key not in NEXT_CAPTIONS:
        return NOT_IN
    if hit is None:
        return _start_row(seq, p, street, key)
    return _hit_row(seq, p, hit, street, key)
