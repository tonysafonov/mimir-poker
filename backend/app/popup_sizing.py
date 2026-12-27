"""Bet-size categories of one decision, for the stat popup's Bet Sizes tab.

A category ("bet >35–50% pot", "pre-flop raise 2 bb", "call vs >70–100% pot", ...) counts
*cases* (the player did this, at this size) over *opportunities* (he could have). The work is
split in two pure steps:

* `describe(seq, hit)` measures one decision once: which types were open, which one was taken,
  at what size, what size the player was answering, how much room he had and which sizes a bet
  or a raise could have had. Every size is given in three units (pot, big blinds, multiples of
  the last bet or raise on the street).
* `verdict(bucket, view)` applies one category to that measurement: True (case), False
  (opportunity without a case) or None (the decision does not count for the category).

All sizes are exact rationals of the amounts written in the hand text.
"""
from __future__ import annotations

from dataclasses import dataclass
from fractions import Fraction
from functools import lru_cache
from typing import Any, Callable, Mapping

from app.h2n.first import almost_allin_after
from app.h2n.sequence import (
    BET, CALL, CHECK, FOLD, P_BET, P_CALL, P_CHECK, P_RAISE, RAISE, Act, HandSeq,
)

Interval = tuple[Fraction, Fraction]
Sizes = dict[str, "Fraction | None"]

UNITS = ("pot", "bb", "prev")

# Hand texts write amounts with at most six decimals (cents, chips); the sequence holds them as
# floats. Snapping a float to the nearest millionth gives back the decimal it was read from, so
# every size below is an exact ratio and the bucket edges (read as decimals too) are compared
# exactly, without any tolerance.
AMOUNT_GRID = 10 ** 6

MONEY_TYPES = frozenset((CALL, BET, RAISE))

# Which flag of Act.flags says that a type was open before the action.
POSSIBLE_FLAG = {CHECK: P_CHECK, CALL: P_CALL, BET: P_BET, RAISE: P_RAISE}


def _bits(*types: int) -> int:
    mask = 0
    for t in types:
        mask |= 1 << t
    return mask


# The situations an action can belong to: answering money, or acting with nothing to answer.
FACING_GROUP = _bits(FOLD, CALL, RAISE)
UNOPENED_POSTFLOP = _bits(CHECK, BET)
UNOPENED_PREFLOP = _bits(CHECK, RAISE)   # the big blind's option


def _competing(taken: int, preflop: bool) -> int:
    """The types that compete with the taken one (the situation it belongs to).

    A bet always competes with a check only, even preflop or when a room wrote an all-in answer
    to a bet as a bet; a preflop raise answers both the facing and the option situation."""
    if taken in (FOLD, CALL):
        return FACING_GROUP
    if taken == CHECK:
        return UNOPENED_PREFLOP if preflop else UNOPENED_POSTFLOP
    if taken == BET:
        return UNOPENED_POSTFLOP
    return FACING_GROUP | (UNOPENED_PREFLOP if preflop else 0)


# --------------------------------------------------------------------------- arithmetic

def _exact(amount: float) -> Fraction:
    """The decimal amount a float from the hand text stands for."""
    return Fraction(round(amount * AMOUNT_GRID), AMOUNT_GRID)


def _ratio(num: Fraction, den: Fraction | None) -> Fraction | None:
    if den is None or den == 0:
        return None
    return num / den


@lru_cache(maxsize=256)
def _edge(value: Any) -> Fraction | None:
    """A bucket edge read as the decimal it is written as; None for an infinite edge."""
    if isinstance(value, float):
        if value == float("inf"):
            return None
        return Fraction(repr(value))
    if isinstance(value, (int, Fraction)):
        return Fraction(value)
    return Fraction(value)  # ValueError / TypeError for anything that is not a number


# --------------------------------------------------------------------------- one street

class _Street:
    """Money bookkeeping of one street, read action by action (exact amounts)."""

    def __init__(self, seq: HandSeq, street: int):
        self.acts = seq.streets[street]
        self.bb = _exact(seq.bb)
        self.preflop = street == 0

    # -- per action basics
    def already(self, a: Act) -> Fraction:
        """What the actor had in on this street before the action."""
        return _exact(a.to) - _exact(a.inc)

    def room(self, a: Act) -> Fraction:
        """The largest street total the actor can reach."""
        return _exact(a.stack_left) + self.already(a)

    def pot_for(self, j: int) -> Fraction:
        """The pot the actor of action j can win: the pot before the action with every other
        player's street total counted only up to the actor's room."""
        a = self.acts[j]
        cap = self.room(a)
        totals: dict[int, Fraction] = {}
        for b in self.acts[:j]:
            totals[b.actor] = _exact(b.to)
        excess = sum((t - cap for who, t in totals.items() if who != a.actor and t > cap),
                     Fraction(0))
        return _exact(a.pot) - excess

    def money_size(self, a: Act) -> Fraction:
        """A call's increment (never more than the amount there was to call: a raise nobody
        could call is a call of that amount); a bet's or raise's effective (capped) amount."""
        if a.eff == CALL:
            return min(_exact(a.inc), _exact(a.to_call))
        return _exact(a.amt_bb * a.bb)

    def last_money(self, j: int, legacy: bool) -> int | None:
        """A cold call does not change the price or raise-to. Old filters used the last payment."""
        for k in range(j - 1, -1, -1):
            if self.acts[k].eff in ((CALL, BET, RAISE) if legacy else (BET, RAISE)):
                return k
        return None

    def min_raise_to(self, j: int) -> Fraction:
        """The smallest legal raise-to total at action j: the total to match plus the larger of
        one big blind and the biggest raise increment of a voluntary bet or raise so far."""
        a = self.acts[j]
        step = Fraction(0)
        for b in self.acts[:j]:
            if b.eff in (BET, RAISE):
                level_before = self.already(b) + _exact(b.to_call)
                step = max(step, _exact(b.to) - level_before)
        return self.already(a) + _exact(a.to_call) + max(self.bb, step)

    # -- sizes in the three units
    def raise_pot_share(self, total: Fraction, a: Act, pot: Fraction) -> Fraction | None:
        """A raise to `total` in pot units: what goes in beyond the call, over the pot after
        the call (chips already in on the street count as part of the raise)."""
        call = _exact(a.to_call)
        return _ratio(max(Fraction(0), total - call), pot + call)

    def in_units(self, x: Fraction, kind: int, a: Act, pot: Fraction,
                 ref: Fraction | None) -> Sizes:
        """Amount x of an action of type `kind` (bet amount, raise-to total, call increment)."""
        pot_share = self.raise_pot_share(x, a, pot) if kind == RAISE else _ratio(x, pot)
        return {"pot": pot_share, "bb": _ratio(x, self.bb), "prev": _ratio(x, ref)}

    def chosen(self, j: int, legacy: bool) -> Sizes:
        """The size action j chose, measured at its own turn."""
        a = self.acts[j]
        k = self.last_money(j, legacy)
        ref = None if k is None else self.money_size(self.acts[k])
        if a.eff in (FOLD, CHECK):
            zero = Fraction(0)
            return {"pot": zero, "bb": zero, "prev": None if k is None else zero}
        return self.in_units(self.money_size(a), a.eff, a, self.pot_for(j), ref)


# --------------------------------------------------------------------------- view

@dataclass(frozen=True, slots=True)
class DecisionView:
    """One decision measured once (see the module docstring); every size map has the keys of
    UNITS, `reach` the keys (BET | RAISE, unit)."""

    preflop: bool
    taken: int
    open_types: int
    weighed: int
    all_in: bool
    faced: bool
    faced_size: Mapping[str, Fraction | None]
    chosen_size: Mapping[str, Fraction | None]
    room: Mapping[str, Fraction | None]
    reach: Mapping[tuple[int, str], Interval | None]


def _span(lo: Sizes, hi: Sizes) -> dict[str, Interval | None]:
    return {u: None if lo[u] is None or hi[u] is None else (lo[u], hi[u]) for u in UNITS}


def describe(seq: HandSeq, hit: tuple[int, int], legacy: bool = False) -> DecisionView:
    """Measure the decision `seq.streets[street][index]` for `hit = (street, index)`."""
    street, j = hit
    st = _Street(seq, street)
    a = st.acts[j]
    bb = st.bb

    prior = st.last_money(j, legacy)
    faced = prior is not None
    ref = None if prior is None else st.money_size(st.acts[prior])

    pot = st.pot_for(j)
    room_total = st.room(a)
    behind = _exact(a.stack_left)

    if faced:
        answered = st.chosen(prior, legacy)
        faced_size: Sizes = {"pot": answered["pot"], "bb": answered["bb"], "prev": None}
    else:
        faced_size = dict.fromkeys(UNITS)

    smallest_bet = min(bb, behind)
    smallest_raise = min(st.min_raise_to(j), room_total)
    reach: dict[tuple[int, str], Interval | None] = {}
    for kind, lo, hi in ((BET, smallest_bet, behind), (RAISE, smallest_raise, room_total)):
        if behind > 0:
            span = _span(st.in_units(lo, kind, a, pot, ref), st.in_units(hi, kind, a, pot, ref))
        else:  # nothing behind: no bet or raise of any size
            span = dict.fromkeys(UNITS)
        reach.update(((kind, u), iv) for u, iv in span.items())

    open_types = _bits(FOLD) | _bits(*(t for t, flag in POSSIBLE_FLAG.items() if a.flags & flag))

    return DecisionView(
        preflop=st.preflop,
        taken=a.eff,
        open_types=open_types,
        weighed=_competing(a.eff, st.preflop),
        all_in=a.eff in MONEY_TYPES and a.inc > 0 and almost_allin_after(a),
        faced=faced,
        faced_size=faced_size,
        chosen_size=st.chosen(j, legacy),
        room={"pot": _ratio(room_total, pot), "bb": _ratio(room_total, bb),
              "prev": _ratio(room_total, ref)},
        reach=reach,
    )


# --------------------------------------------------------------------------- verdict

@dataclass(frozen=True, slots=True)
class SizeRange:
    """Bucket limits for exact decisions or stored float ratios. None means no upper limit."""

    lo: Fraction | float
    hi: Fraction | float | None
    include_lo: bool = True
    include_hi: bool = True

    @classmethod
    def exact(cls, b: Any) -> SizeRange:
        lo = _edge(b.lo)
        if lo is None:
            raise ValueError("the lower edge of a size range must be finite")
        return cls(lo, _edge(b.hi), b.include_lo, b.include_hi)

    def stored(self, tolerance: float) -> SizeRange:
        """Move a shared float boundary toward the open side so only one bucket owns it."""
        lo = float(self.lo) + (-tolerance if self.include_lo else tolerance)
        hi = (None if self.hi is None else
              float(self.hi) + (tolerance if self.include_hi else -tolerance))
        return SizeRange(lo, hi, self.include_lo, self.include_hi)

    def holds(self, x: Fraction | float | None) -> bool:
        return x is not None and self.touches((x, x))

    def touches(self, iv: tuple[Fraction | float, Fraction | float] | None) -> bool:
        """Overlap with the closed interval of reachable sizes, including singletons."""
        if iv is None:
            return False
        lo, hi = iv
        if not (hi >= self.lo if self.include_lo else hi > self.lo):
            return False
        return self.hi is None or (lo <= self.hi if self.include_hi else lo < self.hi)

    def sql(self, ratio: str) -> str:
        """Equivalent predicate for stored float ratios in Field queries."""
        lower = ">=" if self.include_lo else ">"
        upper = "<=" if self.include_hi else "<"
        expr = f"{ratio} {lower} {float(self.lo)!r}"
        if self.hi is not None:
            expr += f" AND {ratio} {upper} {float(self.hi)!r}"
        return expr


def _choice_rule(b: Any, d: DecisionView, rng: SizeRange) -> bool | None:
    """Bet and raise categories: the range qualifies the size the player chose."""
    if d.taken == b.typ and rng.holds(d.chosen_size[b.units]) and not (b.not_allin and d.all_in):
        return True
    bit = 1 << b.typ
    if d.open_types & bit and d.weighed & bit and rng.touches(d.reach.get((b.typ, b.units))):
        return False
    return None


def _answer_rule(b: Any, d: DecisionView, rng: SizeRange) -> bool | None:
    """Fold and call categories: the range qualifies the size the player answered."""
    if rng.holds(d.faced_size[b.units]) and d.weighed & (1 << b.typ):
        return d.taken == b.typ
    return None


def _check_rule(b: Any, d: DecisionView, rng: SizeRange) -> bool | None:
    """Check categories (not in the default table; our own choice): a check has no size, so the
    range is ignored; a case when the player checked, an opportunity when checking was open and
    competed with what he did."""
    bit = 1 << CHECK
    if d.taken == CHECK:
        return True
    return False if d.open_types & bit and d.weighed & bit else None


RULES: dict[int, Callable[[Any, DecisionView, SizeRange], "bool | None"]] = {
    BET: _choice_rule, RAISE: _choice_rule, FOLD: _answer_rule, CALL: _answer_rule,
    CHECK: _check_rule,
}


def verdict(b: Any, d: DecisionView) -> bool | None:
    """Apply category `b` to decision `d`: True = case, False = opportunity, None = not counted.

    First raises (including isolation raises) use big blinds. A re-raise
    uses the live price. A short stack only limits the legal range of sizes."""
    if b.preflop != d.preflop:
        return None
    if b.units == "prev" and not d.faced:
        return None
    if b.preflop and b.units == "bb" and d.faced and not b.legacy:
        return None
    room = d.room[b.units]
    if room is None or (b.legacy and room < _edge(b.min_spr)):
        return None
    return RULES[b.typ](b, d, b.exact_range)
