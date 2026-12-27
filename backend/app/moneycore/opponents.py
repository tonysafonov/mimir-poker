"""Money each player won from (or lost to) each other player in one cash hand.

Feeds the "Won From User" column: the caller adds these per-pair amounts over many hands.

How a hand is read:

* Every pot is settled on its own and yields a list of transfers ``(gainer, payer, amount)``.
  Only players who collected nothing from a pot ever pay in it: people who shared a pot
  never move money between each other.
* What a collector receives from each payer is his *claim* on the payers' stakes:

  - the whole stake, when he is the only collector of the pot (he won it outright; the
    rake does not reduce what the losers lost);
  - nothing, when the pot was shared and what he got back does not exceed his own stake
    (his take plus his rake share, the share rounded to the cent half to even);
  - otherwise his part of the pot, ``take / pot after rake``, applied to each stake.

* Transfers are netted per pair over all pots. A player who cashed out an all-in keeps an
  empty row (his result came from the cash-out, not from the pot); the other rows still
  show what they lost to or took from him.

Amounts are plain unrounded ``Decimal`` values in the default context.
"""
from __future__ import annotations

from collections.abc import Iterator
from decimal import Decimal

from .rounding import half_even
from .types import HandMoney, Pot

ZERO = Decimal(0)

# A collector's claim on each payer's stake: WHOLE (the full stake, no arithmetic) or a
# Decimal fraction applied to the stake. A collector with no claim is skipped.
WHOLE = "whole"

Transfer = tuple[str, str, Decimal]  # (gainer, payer, amount)


def _collectors(pot: Pot) -> dict[str, Decimal]:
    """The players who took money out of the pot, with their take, in `collected` order."""
    return {name: take for name, take in pot.collected.items() if take > 0}


def _came_out_ahead(pot: Pot, take: Decimal, stake: Decimal) -> bool:
    """True when a sharer's take plus his cent-rounded rake share is more than his stake."""
    rake_share = half_even(pot.rake * take / pot.after)
    return take + rake_share > stake


def _claim(pot: Pot, name: str, take: Decimal, sharers: int) -> Decimal | str | None:
    """What part of each payer's stake the collector `name` receives (None: nothing)."""
    if sharers == 1:
        return WHOLE
    if pot.after <= 0:
        return None
    if not _came_out_ahead(pot, take, pot.paid_in.get(name, ZERO)):
        return None
    return take / pot.after


def _pot_transfers(pot: Pot) -> Iterator[Transfer]:
    """The transfers of one pot: collectors in `collected` order, payers in `paid_in` order."""
    takers = _collectors(pot)
    payers = [(name, stake) for name, stake in pot.paid_in.items()
              if name not in takers and stake > 0]
    for gainer, take in takers.items():
        claim = _claim(pot, gainer, take, len(takers))
        if claim is None:
            continue
        for payer, stake in payers:
            yield gainer, payer, stake if claim is WHOLE else stake * claim


def _add(row: dict[str, Decimal], other: str, amount: Decimal) -> None:
    row[other] = row[other] + amount if other in row else amount


def winnings_by_opponent(money: HandMoney) -> dict[str, dict[str, Decimal]]:
    """Per player, the net amount won from each opponent he exchanged pot money with.

    Keys are exactly ``money.players``; a row lists only opponents with a transfer (negative =
    lost to that opponent). Players who cashed out get an empty row. ``money`` is not changed.
    """
    ledger: dict[str, dict[str, Decimal]] = {}
    for pot in money.pots:
        for gainer, payer, amount in _pot_transfers(pot):
            _add(ledger.setdefault(gainer, {}), payer, amount)
            _add(ledger.setdefault(payer, {}), gainer, -amount)

    return {
        name: {} if player.cashout != 0 else ledger.get(name, {})
        for name, player in money.players.items()
    }
