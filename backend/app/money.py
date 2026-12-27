"""Money of one parsed hand: investments, pots, collected amounts, rake, all-in EV, and the
hand's blinds as Hand2Note reads them (section numbers below refer to the spec).

`compute_hand_money` runs a fixed pipeline of small steps, each in `app.moneycore`:
ledger (who put what in) -> pots -> collected amounts and their corrections -> who collected
what from each pot -> settlement (each pot's after and rake, each player's rake, in one step)
-> each player's result -> all-in EV and the EV adjusted result.
"""
from __future__ import annotations

import logging
from decimal import Decimal

from app.parsers.common import ParsedHand

from app.moneycore import allin_ev, blinds, collected, settlement, winners
from app.moneycore.ledger import build_ledger
from app.moneycore.opponents import winnings_by_opponent as _winnings_by_opponent
from app.moneycore.pots import build_pots
from app.moneycore.rounding import cents_as_float, float_cents, half_even
from app.moneycore.types import HandMoney, PlayerMoney, Pot

log = logging.getLogger(__name__)

Z = Decimal(0)
CENT = Decimal("0.01")
STREETS = ("preflop", "flop", "turn", "river")

SITE_GG = 1
SITE_PS = 2
SITE_888 = 3
SITE_WPN = 4
SITE_WINAMAX = 5
SITE_PARTY = 7

__all__ = [
    "Z", "CENT", "STREETS", "SITE_GG", "SITE_PS", "SITE_888", "SITE_WPN", "SITE_WINAMAX",
    "SITE_PARTY", "PlayerMoney", "Pot", "HandMoney", "round_half_even", "round_rake_share",
    "round2_half_even", "stored_rake", "rake_columns", "big_blind_unit", "gg_plain_blinds",
    "h2n_blinds_rejection", "winamax_dead_sb", "collected_total", "cashout_amounts",
    "compute_hand_money", "winnings_by_opponent",
]


# ── rounding (§3) ──

def round_half_even(x: Decimal, q: Decimal = CENT) -> Decimal:
    """`x` quantized to `q`, ties to even."""
    return half_even(x, q)


def round_rake_share(x: Decimal) -> Decimal:
    """A player's share of a pot's rake: half to even to cents."""
    return half_even(x, CENT)


def round2_half_even(x: float) -> float:
    """A float rounded to 2 decimals the binary way (round(x * 100) / 100)."""
    return float_cents(x)


def stored_rake(rake: Decimal | float) -> float:
    """The rake as stored: half to even to cents, as a float."""
    return cents_as_float(rake)


def rake_columns(parsed: ParsedHand, pm: PlayerMoney) -> tuple[float, float]:
    """(rake, jackpot) of a player's stored row; the jackpot is his share of the fees."""
    total = stored_rake(pm.rake)
    jackpot = 0.0
    fees = parsed.fees
    if total != 0 and parsed.total_jackpot > 0 and fees > 0:
        t = Decimal(repr(total))
        jackpot = float(min(t, half_even(t * parsed.total_jackpot / fees))) + 0.0
    rake = float(half_even(Decimal(repr(total)) - Decimal(repr(jackpot)))) + 0.0
    return rake, jackpot


# ── blinds and readers (§7, §8) ──

def big_blind_unit(parsed: ParsedHand) -> Decimal:
    """The big blind every "in big blinds" number divides by (§8.1)."""
    return blinds.big_blind_unit(parsed)


def gg_plain_blinds(parsed: ParsedHand) -> tuple[str, str] | None:
    """GGPoker header blinds as written when every blind post equals them (§8.5)."""
    return blinds.gg_plain_blinds(parsed)


def h2n_blinds_rejection(parsed: ParsedHand) -> str | None:
    """Why Hand2Note refuses a GGPoker cash hand for its blinds, or None (§8.2)."""
    return blinds.h2n_blinds_rejection(parsed)


def winamax_dead_sb(parsed: ParsedHand) -> str | None:
    """The Winamax small blind poster who posted a dead small blind, or None (§8.6)."""
    return blinds.winamax_dead_sb(parsed)


def collected_total(parsed: ParsedHand) -> Decimal:
    """Everything collected from the pots, from the lines the money rules read (§8.7)."""
    return collected.collected_total(parsed)


def cashout_amounts(parsed: ParsedHand) -> dict[str, Decimal]:
    """Each seated player's non-zero cash-out amount (§7)."""
    return collected.cashout_amounts(parsed)


def winnings_by_opponent(money: HandMoney) -> dict[str, dict[str, Decimal]]:
    """Per player, what he won from (+) or lost to (-) each opponent, netted (§6)."""
    return _winnings_by_opponent(money)


# ── compute_hand_money (§4, §5) ──

def _won_ev(pm: PlayerMoney, ev_ran: bool) -> float:
    """A player's all-in EV adjusted winnings (SPEC §5.4), by three rules:

    1. Pots gave him EV results: his EV sum (expected share of each contested pot after
       rake, minus his part of it), carried onto his result in cents.
    2. A cash-out player with no EV result gets 0.0. For example, when the winner's
       cards are unknown, the cash-out price already settled the hand.
    3. Otherwise, and for everyone when EV did not run: his result, `float(won)`.

    Rule 1 is evaluated as `cents - (won - ev_sum)` on doubles: results are compared to the
    last bit, and the plain sum `ev_sum + (cents - won)` gives other bits on some hands, e.g.
    for winnings of 11.31, 2.9755263399994494 this way, 2.9755263399994503 as
    the plain sum.
    """
    if not ev_ran:
        return float(pm.won)
    if pm.ev_results > 0:
        return float(round_half_even(pm.won)) - (float(pm.won) - pm.ev_sum)
    if pm.cashout != 0:
        return 0.0
    return float(pm.won)


def _apply_ev(parsed: ParsedHand, ledger, pots: list[Pot],
              players: dict[str, PlayerMoney]) -> str:
    try:
        found = allin_ev.results(parsed, ledger, pots)
    except Exception as e:  # noqa: BLE001 - EV is optional: turn it off
        if not isinstance(e, allin_ev.NoShowdownBoard):
            log.warning("all-in EV failed for hand %s: %s", parsed.hand_id, e)
        return "off"
    for name, value in found:
        pm = players[name]
        pm.ev_results += 1
        pm.ev_sum += value
    return "done"


def compute_hand_money(parsed: ParsedHand, with_ev: bool = True) -> HandMoney:
    """Per-player money, pots and rake of one hand (§4), all-in EV when asked (§5)."""
    ledger = build_ledger(parsed)
    seat_of = ledger.seat_of
    cash_drop = parsed.cash_drop_received or Z
    pots = build_pots(ledger, cash_drop)

    cashouts = cashout_amounts(parsed)
    col = collected.reconcile(parsed, ledger, pots)

    winners.assign(parsed, pots, col.totals, col.per_pot, cashouts, seat_of)
    settled = settlement.settle(pots, cashouts, tournament=parsed.is_tournament)

    players: dict[str, PlayerMoney] = {}
    for name in ledger.names:
        pm = PlayerMoney(
            invested=ledger.invested(name),
            returned=ledger.returned.get(name, Z),
            collected=col.totals.get(name, Z),
            cashout=cashouts.get(name, Z),
            rake=settled.rake_by_player.get(name, Z),
        )
        pm.won = (pm.cashout if pm.cashout != 0 else pm.collected) + pm.returned - pm.invested
        players[name] = pm

    ev_state = _apply_ev(parsed, ledger, pots, players) if with_ev else "off"
    for pm in players.values():
        if ev_state == "off":
            pm.ev_results, pm.ev_sum = 0, 0.0
        pm.won_ev = _won_ev(pm, ev_state == "done")

    return HandMoney(players=players, pots=pots, total_rake=settled.total_rake, ev_state=ev_state,
                     main_blind=big_blind_unit(parsed), forced_ante_all_in=ledger.forced_ante_allin())
