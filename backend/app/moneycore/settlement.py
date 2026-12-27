"""Settling the pots: what each pot paid out, what the site kept from it, and the rake each
player is charged (SPEC §4.3). One step, returning the per-pot figures (written on the pots)
and the per-player figures together.

The order inside the step:

1. every pot on its own figures: `after` = what its collectors took, `rake` = what it kept;
2. one hand-level reconciliation, `reconcile_moved_money`, for money a collector's total put
   into the wrong pot;
3. each pot's rake charged to its collectors in one pass; a cash-out player is charged one
   share of the rake of the pots he could win instead (he collected nothing real).
"""
from __future__ import annotations

from dataclasses import dataclass, field
from decimal import Decimal

from .rounding import half_even
from .types import Pot

Z = Decimal(0)


@dataclass
class Settlement:
    """The settled hand: each player's rake (players charged nothing are absent) and the
    hand's total rake. The pots themselves carry `after` and `rake`."""
    rake_by_player: dict[str, Decimal] = field(default_factory=dict)
    total_rake: Decimal = Z


# ── 1. one pot on its own figures ──

def paid_out(pot: Pot, tournament: bool) -> Decimal:
    """What the pot paid out. Tournament pots pay out whole (chips, no rake). A pot with no
    collector at all is also taken as paid out whole: the hand says nothing about what the
    site kept from it, so none is charged (not checked against Hand2Note's output; e.g. a
    GG walk whose 0.10 pot nobody collected: after 0.10, rake 0)."""
    if tournament or not pot.collected:
        return pot.size
    return sum(pot.collected.values(), Z)


def kept(pot: Pot, tournament: bool) -> Decimal:
    """What the site kept from the pot: its size minus what it paid out, never below 0
    (a pot that paid out more than it held kept nothing)."""
    if tournament:
        return Z
    return max(Z, pot.size - pot.after)


# ── 2. reconciliation ──

def reconcile_moved_money(pots: list[Pot]) -> None:
    """Money moved between pots is not rake.

    A collector's total is divided over the pots he won by the winner rules, an estimate;
    a pot that paid out more than it held is the sign that part of another pot's money was
    put there. When those overpayments account for every shortfall exactly (the pots as a
    whole paid out what they held), every shortfall is moved money and no pot kept
    anything. When they account for only part of it, nothing tells which shortfall is the
    moved money, so each pot keeps its own figure (SPEC §4.3).

    No recorded hand has an overpaid pot together with a shortfall elsewhere; not checked
    against Hand2Note's output. `tests/test_money_settlement.py` pins the rule on built pots.
    """
    over = sum((p.after - p.size for p in pots if p.after > p.size), Z)
    short = sum((p.size - p.after for p in pots if p.size > p.after), Z)
    if over > 0 and over == short:
        for p in pots:
            p.rake = Z


# ── 3. charging the rake ──

def collectors_rake(pot: Pot, skip: set[str]) -> dict[str, Decimal]:
    """The pot's rake charged to its collectors (those not in `skip`): each pays the rake in
    proportion to his part of what the pot paid out, half to even to cents.

    Each share is rounded by itself, so the shares of a chop may add up to a cent more or
    less than the pot's rake. A three-way chop with rake 0.05 charges 0.02 each.
    A two-way chop with rake 0.45 charges 0.22 each. A largest-remainder split
    would change these results."""
    if pot.rake <= 0 or pot.after <= 0:
        return {}
    return {name: half_even(pot.rake * got / pot.after)
            for name, got in pot.collected.items() if got > 0 and name not in skip}


def cashout_rake(name: str, cashout: Decimal, pots: list[Pot]) -> Decimal:
    """The rake charged to a cash-out player: the pots he could win are taken as one, and he
    pays their rake in the proportion his cash-out bears to what they paid out, rounded half
    to even to cents once.

    One pot gives 0.12 x 2.3 / 2.45 = 0.1127 -> 0.11.
    Two pots give (0.07 + 0.18) x 10.25 / (2.93 + 7.82) = 0.2384 -> 0.24.
    A player who paid more risk than he received is charged nothing. Whole cents here
    have not been checked against Hand2Note's output, which carries four decimals."""
    his_pots = [p for p in pots if name in p.eligible]
    paid = sum((p.after for p in his_pots), Z)
    if cashout <= 0 or paid == 0:
        return Z
    return half_even(sum((p.rake for p in his_pots), Z) * cashout / paid)


def settle(pots: list[Pot], cashouts: dict[str, Decimal], tournament: bool) -> Settlement:
    """Close every pot (`after`, `rake`) and charge every player his rake."""
    for pot in pots:
        pot.after = paid_out(pot, tournament)
        pot.rake = kept(pot, tournament)
    reconcile_moved_money(pots)

    charged: dict[str, Decimal] = {}
    skip = set(cashouts)
    for pot in pots:
        for name, share in collectors_rake(pot, skip).items():
            charged[name] = charged.get(name, Z) + share
    for name, amount in cashouts.items():
        charged[name] = cashout_rake(name, amount, pots)
    return Settlement(rake_by_player=charged, total_rake=sum((p.rake for p in pots), Z))
