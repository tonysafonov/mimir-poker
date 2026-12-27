"""The stat popup's first answer and the player's following decision.

Use the choices available at each turn. Completing the blind leaves the big
blind an option even if the flop is later checked through. See
docs/specs/ACTION-CONTINUATIONS.md. These rules have not been checked
against Hand2Note's output.
"""

from __future__ import annotations

from app.h2n.first import POSTFLOP_ALTERNATIVES, PREFLOP_ALTERNATIVES, possible_mask as _possible
from app.h2n.sequence import (BET, CALL, CHECK, FOLD, P_BET, P_CALL, P_RAISE, RAISE,
                              Act, HandSeq)

# Facing a wager offers fold/call. Without one there must be a bet or
# raise available. A recorded forced check cannot answer or open a decision.
_CHOICE = P_CALL | P_BET | P_RAISE


def alternatives(typ: int, street: int) -> tuple[int, ...]:
    """The other choices of the spots an effective type belongs to, on that street's stage."""
    table = PREFLOP_ALTERNATIVES if street == 0 else POSTFLOP_ALTERNATIVES
    return table.get(typ, ())


def _count_mask(h: Act) -> tuple[int, int]:
    """(effective type, mask of that type plus its alternatives that were open at `h`)."""
    open_ = _possible(h)
    m = 1 << h.eff
    for alt in alternatives(h.eff, h.street):
        m |= open_ & (1 << alt)
    return h.eff, m


class _Flat:
    """Index decisions once per replay. Positions still refer to the original actions."""

    __slots__ = ("acts", "gidx", "live_after", "next_after")

    def __init__(self, seq: HandSeq):
        self.acts: list[Act] = [a for street in seq.streets for a in street]
        self.gidx: dict[tuple[int, int], int] = {
            (a.street, a.idx): g for g, a in enumerate(self.acts)}
        n = len(self.acts)
        self.next_after: list[int | None] = [None] * n
        self.live_after: list[int | None] = [None] * n
        decision = live = None
        for g in range(n - 1, -1, -1):
            self.next_after[g] = decision
            self.live_after[g] = live
            a = self.acts[g]
            if a.flags & _CHOICE:
                decision = g
                if a.eff != FOLD:
                    live = g

    def _after_check(self, g: int) -> int | None:
        """A bet on this street answers the check. Otherwise keep the next turn."""
        i = self.live_after[g]
        while i is not None and self.acts[i].street == self.acts[g].street:
            if self.acts[i].eff != CHECK:
                return i
            i = self.live_after[i]
        return self.next_after[g]

    def answer(self, g: int, hero: int) -> int | None:
        """First response to the measured action, in hand order."""
        a = self.acts[g]
        if a.eff == FOLD or not a.flags & _CHOICE:
            return None
        if a.eff == CHECK:
            return self._after_check(g)
        live = self.live_after[g]
        if live is not None and self.acts[live].street == a.street:
            return live
        first = self.next_after[g]
        if a.eff in (BET, RAISE) or live is None:
            # All folded, or the history ends without a reply to this wager.
            return first if first is not None and self.acts[first].street == a.street else None

        # A call closed the round. Keep the player's own opening decision
        # after an opponent called. Otherwise look through an opening check.
        opener = self.acts[live]
        if opener.eff == CHECK and (a.actor == hero or opener.actor != hero):
            return self._after_check(live)
        return live

    def next_own(self, g: int, hero: int) -> int | None:
        """The player's first real choice after this point, including a fold."""
        i = self.next_after[g]
        while i is not None and self.acts[i].actor != hero:
            i = self.next_after[i]
        return i

    def direct_decision(self, m: int, hero: int) -> tuple[int, int] | None:
        """The player's very next action after `m` as a decision."""
        if self.acts[m].eff == FOLD:
            return None
        h = self.next_own(m, hero)
        return None if h is None else _count_mask(self.acts[h])

    def after_answer(self, r: int, hero: int) -> tuple[int, int] | None:
        """Only a response with a possible written type can lead to another choice."""
        a = self.acts[r]
        if not _possible(a) & (1 << a.raw):
            return None
        return self.direct_decision(r, hero)


def _hero_next(f: _Flat, g: int, hero: int) -> tuple[int, int] | None:
    """The decision stored with the measured action in the popup summary."""
    r = f.answer(g, hero)
    return None if r is None else f.after_answer(r, hero)
