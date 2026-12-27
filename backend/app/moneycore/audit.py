"""Offline checks on compute_hand_money results, in chips or the hand's currency.

Share the action reader, but derive limits without the pot builder, its eligibility
sets or its refund calculation. These are accounting checks, not checked against
Hand2Note's output. They do not verify the cards or the equity percentages.
"""
from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal
from math import fsum, isfinite

from app.parsers import PARSER_BY_SITE_ID, ParsedHand, partypoker, poker888, wpn

from .collected import cashout_amounts
from .handtext import SITE_GG, SITE_PS, summary_totals
from .ledger import Ledger, build_ledger
from .types import HandMoney

Z = Decimal(0)


@dataclass(frozen=True)
class Issue:
    code: str
    actual: Decimal | float
    expected: Decimal | float  # bound for a range violation
    seat: int | None = None
    pot: int | None = None


@dataclass(frozen=True)
class Audit:
    issues: tuple[Issue, ...] = ()
    ev_players: int = 0
    skipped: str | None = None


def _limits(ledger: Ledger, drop: Decimal) -> tuple[dict[str, Decimal], dict[str, Decimal]]:
    """For each round each opponent can supply at most the player's own stake.
    Folded contributions remain available. Table antes and dead blinds are common
    money. Individual tournament antes have their own matching round when a
    smaller ante exhausts a stack.
    """
    rounds = [bets for bets in ledger.bets if bets]
    common = drop + sum(ledger.dead.values(), Z)
    antes = ledger.tournament_antes
    if antes:
        largest = max(antes.values())
        short = [n for n in antes if antes[n] < largest]
        if short and all(antes[n] == ledger.stack_of[n] and n not in ledger.folded for n in short):
            rounds.append(antes)
            common -= sum(antes.values(), Z)

    refunds = dict.fromkeys(ledger.names, Z)
    caps = dict.fromkeys(ledger.names, common)
    for bets in rounds:
        for n, stake in bets.items():
            opponents = [amount for other, amount in bets.items() if other != n]
            matched = min(stake, max(opponents, default=Z))
            refunds[n] += stake - matched
            caps[n] += matched + sum((min(amount, matched) for amount in opponents), Z)
    for n in ledger.folded:
        caps[n] = Z
    return refunds, caps


def audit_hand(parsed: ParsedHand, money: HandMoney) -> Audit:
    """Audit a parsed settlement. Missing cards may leave EV unadjusted.
    Unknown cards permit accounting checks, but cannot establish who won.
    A cash-out replaces a player's result, never the pot's own receipt.
    """
    if parsed.site_id not in PARSER_BY_SITE_ID:
        return Audit(skipped="unsupported_room")
    if not (parsed.collected or parsed.site_collected or parsed.collected_pots):
        return Audit(skipped="missing_awards")
    ledger = build_ledger(parsed)
    if len(ledger.names) < 2 or set(ledger.names) != set(ledger.seat_of):
        return Audit(skipped="incomplete_seats")
    players = money.players
    if players.keys() != ledger.seat_of.keys():
        return Audit((Issue("player_set", len(players), len(ledger.names)),))
    cashouts = cashout_amounts(parsed)
    if (parsed.is_cashout and not cashouts) or cashouts.keys() - players.keys():
        return Audit(skipped="unknown_cashout")

    issues = []

    def check(code, actual, expected, seat=None, pot=None):
        if actual != expected:
            issues.append(Issue(code, actual, expected, seat, pot))

    # Some rooms omit a dead small blind from out-of-turn posts. Count the
    # recovered blind as common money, never as a matched bet.
    for name in set(ledger.oot_posters) - ledger.dead_sb:
        if players[name].invested - ledger.invested(name) == parsed.sb_amount:
            ledger.dead[name] += parsed.sb_amount
    drop = parsed.cash_drop_received
    refunds, caps = _limits(ledger, drop)
    gross = ledger.total_invested() - sum(refunds.values(), Z) + drop
    check("pot_size", sum(p.size for p in money.pots), gross)
    # A player reaching a side pot must cover every earlier layer as well.
    # Check each pot even when offsetting errors preserve every player's total.
    depth = Z
    for pot in money.pots:
        depth += pot.size
        funds = sum(pot.paid_in.values(), Z) + (drop if pot.num == 1 else Z)
        check("pot_funding", funds, pot.size, pot=pot.num)
        due = pot.size if parsed.is_tournament else pot.size - pot.rake
        check("pot_payout", sum(pot.collected.values(), Z), due, pot=pot.num)
        check("pot_after", pot.after, due, pot=pot.num)
        for name, amount in pot.collected.items():
            if amount < 0:
                issues.append(Issue("negative_payout", amount, Z, ledger.seat_of.get(name), pot.num))
            elif amount > 0 and (name not in pot.eligible or caps.get(name, Z) < depth):
                issues.append(Issue("ineligible_payee", amount, Z, ledger.seat_of.get(name), pot.num))
    if parsed.site_id in (SITE_GG, SITE_PS):
        printed, _ = summary_totals(parsed)
        if printed is not None:
            check("summary_pot", gross, printed)

    # 888 and partypoker infer fees from payouts including implicit returns.
    # Their derived fee is not an independent receipt.
    fees = Z if parsed.is_tournament else parsed.fees
    if not parsed.is_tournament and parsed.site_id in (poker888.SITE_ID, partypoker.SITE_ID):
        fees = money.total_rake
    else:
        check("fees", money.total_rake, fees)
    if parsed.site_id == wpn.SITE_ID:
        # WPN's parsed fees can be derived from the payouts. The printed
        # rake is an independent minimum because it may omit the jackpot.
        line = wpn.RE_POT_RAKE.search(parsed.raw_text or "")
        if line and money.total_rake < (minimum := Decimal(line.group(2))):
            issues.append(Issue("rake_minimum", money.total_rake, minimum))
    check("awards", sum(pm.collected for pm in players.values()), gross - fees)
    adjustment = sum((amount - players[n].collected for n, amount in cashouts.items()), Z)
    check("balance", sum(pm.won for pm in players.values()), drop - fees + adjustment)

    ev_players = 0
    # EV is a floating result. Remove the cents carry applied to a sub-cent
    # outcome before comparing it to an unrounded chip limit.
    tolerance = max(1e-7, float(gross) * 1e-10)
    ev_total = []
    for name, pm in players.items():
        seat = ledger.seat_of[name]
        risk = ledger.invested(name) - refunds[name]
        check("invested", pm.invested, ledger.invested(name), seat)
        check("return", pm.returned, refunds[name], seat)
        check("paid_in", sum(p.paid_in.get(name, Z) for p in money.pots), risk, seat)
        check("payout", sum(p.collected.get(name, Z) for p in money.pots), pm.collected, seat)
        check("cashout", pm.cashout, cashouts.get(name, Z), seat)
        check("result", pm.won, cashouts.get(name, pm.collected) - risk, seat)
        if not Z <= pm.collected <= caps[name]:
            bound = Z if pm.collected < 0 else caps[name]
            issues.append(Issue("award_limit", pm.collected, bound, seat))

        if not pm.ev_results:
            fallback = 0.0 if name in cashouts and money.ev_state == "done" else float(pm.won)
            check("ev_fallback", pm.won_ev, fallback, seat)
            ev_total.append(float(pm.collected - risk))
            continue
        ev_players += 1
        ev = pm.won_ev - float(round(pm.won, 2) - pm.won)
        ev_total.append(ev)
        # No player can collect more than their independently matched pool
        # or more than their actual pots paid after fees.
        after = sum((p.after for p in money.pots if name in p.eligible), Z)
        upper = min(caps[name], after) - risk
        if not isfinite(ev) or ev > float(upper) + tolerance:
            issues.append(Issue("ev_limit", ev, upper, seat))
        elif ev < -float(risk) - tolerance:
            issues.append(Issue("ev_loss", ev, -risk, seat))

    if ev_players and all(map(isfinite, ev_total)):
        total = fsum(ev_total)
        if abs(total - float(drop - fees)) > tolerance:
            issues.append(Issue("ev_balance", total, drop - fees))
    return Audit(tuple(issues), ev_players)
