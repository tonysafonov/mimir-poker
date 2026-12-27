"""Main and side pots as contribution layers (SPEC §4.1.2)."""
from __future__ import annotations

from decimal import Decimal

from .ledger import Ledger, unmatched
from .types import Pot

Z = Decimal(0)


class _PotBuilder:
    """Collects layers into pots; `close()` makes the next layer start a new pot."""

    def __init__(self) -> None:
        self.pots: list[Pot] = []
        self.open = False

    def current(self) -> Pot:
        if not self.open:
            self.pots.append(Pot(num=len(self.pots) + 1))
            self.open = True
        return self.pots[-1]

    def close(self) -> None:
        self.open = False

    def add(self, name: str | None, amount: Decimal) -> None:
        if amount <= 0:
            return
        pot = self.current()
        pot.size += amount
        if name is not None:
            pot.paid_in[name] = pot.paid_in.get(name, Z) + amount


def _matched(bets: dict[str, Decimal]) -> dict[str, Decimal]:
    """Only amounts covered by at least one other player can enter a pot."""
    if len(bets) < 2:
        return {}
    top, excess = unmatched(bets)
    matched = {n: b for n, b in bets.items() if b > 0}
    if len(matched) < 2:
        return {}
    if top is not None:
        matched[top] -= excess
    return matched


def _is_capped(ledger: Ledger, pot: Pot, bets: dict[str, Decimal], street: int) -> bool:
    """The pot holds a contender who is already all-in and put nothing in on this street."""
    for name in pot.paid_in:
        if (name not in ledger.folded and name not in bets
                and ledger.allin_street.get(name, 99) <= street):
            return True
    return False


def _add_layers(builder: _PotBuilder, ledger: Ledger, bets: dict[str, Decimal], street: int) -> None:
    levels = sorted({b for n, b in bets.items()
                     if ledger.allin_street.get(n) == street and n not in ledger.folded}
                    | {max(bets.values())})
    prev = Z
    for i, level in enumerate(levels):
        if i:
            builder.close()
        for name in ledger.names:
            b = bets.get(name)
            if b:
                builder.add(name, min(b, level) - min(b, prev))
        prev = level


def build_pots(ledger: Ledger, cash_drop: Decimal) -> list[Pot]:
    builder = _PotBuilder()
    antes = ledger.layered_antes()
    for name in ledger.names:
        builder.add(name, ledger.dead.get(name, Z) - antes.get(name, Z))
    builder.add(None, cash_drop)
    if antes:
        _add_layers(builder, ledger, _matched(antes), 0)
    for street in range(4):
        bets = _matched(ledger.bets[street])
        if not bets:
            continue
        if builder.open and _is_capped(ledger, builder.pots[-1], bets, street):
            builder.close()
        _add_layers(builder, ledger, bets, street)
    pots = [p for p in builder.pots if p.size > 0]
    for i, pot in enumerate(pots, 1):
        pot.num = i
        pot.eligible = {n for n, a in pot.paid_in.items() if a > 0 and n not in ledger.folded}
    if pots and len(ledger.tournament_antes) == 1:
        # A table ante belongs to the whole field, even if it exhausted the
        # poster and all live bets went to a side pot or were returned.
        # This rule is not checked against Hand2Note's output.
        pots[0].eligible.update(n for n in ledger.names
                                if n not in ledger.folded and ledger.invested(n) > 0)
    return pots
