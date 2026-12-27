"""Allocate room payouts between pot winnings and unmatched stakes."""

from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal

from app.parsers import wpn

from . import handtext
from .hand_rank import best_score, is_card
from .ledger import Ledger
from .types import Pot

_ZERO = Decimal(0)
_GG = 1
_STARS = 2
_POKER_888 = 3
_WPN = 4
_WINAMAX = 5
_PARTY = 7
# Room inference and strict excess are not checked against Hand2Note's output.
_IMPLICIT_REFUNDS = {_GG, _POKER_888, _WPN, _WINAMAX, _PARTY}


@dataclass
class Collected:
    totals: dict[str, Decimal]
    per_pot: dict[str, dict[int, Decimal]]
    printed_returns: dict[str, Decimal]
    returned_money: Decimal

    def total(self) -> Decimal:
        return sum(self.totals.values(), _ZERO)


def gg_collected(parsed) -> dict[str, Decimal]:
    if parsed.site_id == _GG:
        awards = handtext.body_collected(handtext.text_of(parsed))
        if awards:
            return awards
    return parsed.collected.copy()


def collected_total(parsed) -> Decimal:
    return sum(gg_collected(parsed).values(), _ZERO)


def cashout_amounts(parsed) -> dict[str, Decimal]:
    """Only nonzero balances identify cash-out players, including negative balances.

    The parser, pot allocation and rake calculation all use membership in this map.
    """
    if parsed.site_id == _STARS:
        amounts = handtext.ps_cashout_lines(handtext.text_of(parsed))
    elif parsed.site_id == _GG:
        amounts = _gg_cashout_balances(handtext.text_of(parsed))
    else:
        return {}
    return {name: amount for name, amount in amounts.items() if amount != 0}


def _gg_cashout_balances(text: str) -> dict[str, Decimal]:
    received, premiums = handtext.gg_cashout_lines(text)
    if not received and not premiums:
        return {}
    # A summary seat payout may already include the cash-out receipt.
    awards = handtext.body_collected(text)
    # A risk payment replaces any receipt for the same player.
    adjustments = {name: -cost for name, cost in premiums.items()}
    for name, amount in received.items():
        if amount:
            adjustments.setdefault(name, amount)
    return {name: awards.get(name, _ZERO) + delta for name, delta in adjustments.items()}


@dataclass(frozen=True)
class _Summary:
    """Amounts observed independently of individual refund receipts."""

    funds: Decimal
    awards: Decimal
    pot: Decimal | None
    rake: Decimal | None
    boards: int

    @property
    def rounding(self) -> Decimal:
        # The per-board limit and seat priority are not checked against Hand2Note's output.
        difference = self.awards - (self.pot or self.awards)
        return difference if 0 < difference <= Decimal("0.01") * self.boards else _ZERO

    def includes(self, stake: Decimal) -> bool:
        """A reported pot requires exact coverage. Otherwise bound the matched pool."""
        remainder = self.funds - (self.awards - self.rounding) - (self.rake or _ZERO)
        return remainder == 0 if self.pot else remainder < stake


@dataclass(frozen=True)
class _Refund:
    returned: Decimal
    # Positive moves matched money into awards, negative removes a duplicate.
    award_delta: Decimal = _ZERO


def _lost_every_pot(parsed, pots: list[Pot], owner: str) -> bool:
    """A shown losing hand can only have collected its uncalled bet.

    888 ordinarily excludes refunds (see poker888/refund.txt). A
    marginal fee alone cannot distinguish a refund from a genuine award.
    Require a complete single board and a strictly better hand in every
    pot the bettor contested. Not checked against Hand2Note's output.
    """
    contested = [pot for pot in pots if owner in pot.eligible]
    if not contested or parsed.extra_boards or parsed.rit_boards > 1:
        return False
    board = [c for s in ("flop", "turn", "river") for c in parsed.board_cards.get(s, ())]
    if len(board) != 5:
        return False
    players = set().union(*(pot.eligible for pot in contested))
    hands = {name: parsed.hero_cards.get(name, ()) for name in players}
    if any(len(cards) != 2 for cards in hands.values()):
        return False
    known = board + [c for cards in hands.values() for c in cards]
    if not all(map(is_card, known)) or len(set(known)) != len(known):
        return False
    scores = {name: best_score(board + list(cards)) for name, cards in hands.items()}
    return all(any(scores[n] > scores[owner] for n in pot.eligible) for pot in contested)


def _refund(parsed, ledger, pots, printed, owner, stake, available, summary: _Summary) -> _Refund:
    explicit = sum(printed.values(), _ZERO)
    infer = not printed and parsed.site_id in _IMPLICIT_REFUNDS
    receipt = printed.get(owner, _ZERO)
    if not owner or not stake or (not infer and receipt < stake):
        return _Refund(explicit)

    # WPN may combine a matched payout and the uncalled stake in one receipt.
    # A complete summary already accounts for it. Never create an overpaid
    # pot from a conflicting receipt (not checked against Hand2Note's output).
    if receipt > stake:
        if parsed.site_id == _WPN:
            limit = summary.funds - stake
            printed_pot = wpn.RE_POT_RAKE.search(handtext.text_of(parsed))
            if printed_pot:
                limit = min(limit - Decimal(printed_pot[2]), Decimal(printed_pot[1]))
            extra = receipt - stake
            return _Refund(stake, extra if summary.awards + extra <= limit else _ZERO)
        return _Refund(explicit)

    # A walk or forced showdown can pay exactly the same amount as the
    # separate return. Keep both when all funds are accounted for.
    duplicate = (
        receipt == stake == summary.awards - summary.rounding
        and not ledger.non_fold_voluntary
        and summary.funds != stake + summary.awards - summary.rounding
        and not cashout_amounts(parsed)
    )
    overlap = available >= stake and (duplicate or summary.includes(stake))
    if not overlap and parsed.site_id == _POKER_888 and available == stake:
        overlap = _lost_every_pot(parsed, pots, owner)
    return _Refund(stake if infer else explicit, -stake if overlap else _ZERO)


@dataclass(frozen=True)
class _Claim:
    """One player's final allocation, with opposite ends reserved for deductions."""

    gross: Decimal
    rounding: Decimal
    adjustment: Decimal

    @property
    def net(self) -> Decimal:
        return self.gross - self.rounding + self.adjustment

    def shares(self, layers: dict[int, Decimal], existing: set[int]) -> dict[int, Decimal]:
        # Intersect each pot with the retained interval. A nonexistent side
        # pot already consumed by the refund cannot be deducted a second time.
        stop = sum(layers.values(), _ZERO) + min(self.adjustment, _ZERO)
        position = _ZERO
        awards = {}
        for number in sorted(layers):
            end = position + layers[number]
            share = min(end, stop) - max(position, self.rounding)
            if number in existing and share > 0:
                awards[number] = share
            position = end
        return awards


@dataclass(frozen=True)
class _Funding:
    posters: tuple[str, ...]
    blind: Decimal

    def post(self, ledger: Ledger, pots: list[Pot]) -> None:
        """Commit the balanced contributions to both accounting views."""
        if not self.posters:
            return
        if not pots:
            eligible = set(ledger.oot_posters) - ledger.folded
            pots.append(Pot(num=1, size=_ZERO, eligible=eligible))
        main = pots[0]
        for player in self.posters:
            ledger.dead[player] = ledger.dead.get(player, _ZERO) + self.blind
            main.paid_in[player] = main.paid_in.get(player, _ZERO) + self.blind
        ledger.dead_sb.update(self.posters)
        main.size += self.blind * len(self.posters)


def _balance(parsed, ledger: Ledger, pots: list[Pot]) -> tuple[Collected, _Funding]:
    """Compute a complete settlement without changing the source ledger or pots."""
    printed = parsed.uncalled_returns.copy() if parsed.site_collected is None else {}
    awards = parsed.site_collected
    if awards is None or parsed.site_id == _GG:
        awards = gg_collected(parsed)

    invested = ledger.total_invested()
    summary = _Summary(
        invested + parsed.cash_drop_received,
        sum(awards.values(), _ZERO),
        *handtext.summary_totals(parsed),
        boards=max(1, parsed.rit_boards or 1),
    )
    owner, stake = ledger.top_bettor()
    winners = (player for player, amount in awards.items() if amount > 0)
    first = min(winners, default=None, key=lambda name: ledger.seat_of.get(name, float("inf")))
    available = awards.get(owner, _ZERO) - (summary.rounding if owner == first else _ZERO)
    refund = _refund(parsed, ledger, pots, printed, owner, stake, available, summary)

    # All posters count towards the test, only unpaid posters contribute. Exact matching
    # is not checked against Hand2Note's output.
    unpaid = tuple(name for name in dict.fromkeys(ledger.oot_posters) if name not in ledger.dead_sb)
    due = summary.awards - summary.rounding + refund.award_delta + refund.returned
    balanced = due - invested == parsed.sb_amount * len(ledger.oot_posters)
    funding = _Funding(unpaid if balanced else (), parsed.sb_amount)

    existing = {pot.num for pot in pots} | ({1} if funding.posters else set())
    participants = dict.fromkeys((*awards, *parsed.collected_pots))
    if refund.award_delta and owner is not None:
        participants[owner] = None
    totals = {}
    per_pot = {}
    for player in participants:
        layers = parsed.collected_pots.get(player, {})
        claim = _Claim(
            awards[player] if player in awards else sum(layers.values(), _ZERO),
            summary.rounding if player == first else _ZERO,
            refund.award_delta if player == owner else _ZERO,
        )
        if player in parsed.collected_pots:
            per_pot[player] = claim.shares(layers, existing)
        totals[player] = (
            sum(per_pot[player].values(), _ZERO) if layers.keys() - existing else claim.net
        )
    return Collected(totals, per_pot, printed, refund.returned), funding


def reconcile(parsed, ledger: Ledger, pots: list[Pot]) -> Collected:
    result, funding = _balance(parsed, ledger, pots)
    funding.post(ledger, pots)
    return result
