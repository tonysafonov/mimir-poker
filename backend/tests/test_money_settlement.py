"""Settling the pots, the EV adjusted result, a GG raise nobody can call, and the PokerStars
rake tables, by example.

Settlement (`app.moneycore.settlement`): each pot's paid-out amount and rake on its own
figures, money moved between pots, and the rake charged to collectors and cash-out players,
on built pots. The rest goes through `compute_hand_money` / `rake_rules` on fixture hands.
"""

from __future__ import annotations

import re
from datetime import datetime
from decimal import Decimal as D
from functools import lru_cache
from pathlib import Path

import pytest

from app import rake_rules
from app.money import (
    Pot,
    big_blind_unit,
    cashout_amounts,
    compute_hand_money,
    round_half_even,
    winnings_by_opponent,
)
from app.moneycore import settlement
from app.parsers import ggpoker, pokerstars

FIXTURES = Path(__file__).parent / "fixtures"


def pot(num, size, paid=None, collected=None, eligible=None) -> Pot:
    return Pot(num, D(size), {k: D(v) for k, v in (paid or {}).items()},
               set(eligible or ()), collected={k: D(v) for k, v in (collected or {}).items()})


@lru_cache(maxsize=None)
def _texts(site: str, name: str) -> dict[str, str]:
    mod = ggpoker if site == "gg" else pokerstars
    text = (FIXTURES / name).read_text(encoding="utf-8-sig")
    out = {}
    for h in mod.split_hands(text):
        h = h.strip()
        if h:
            out[re.search(r"(?:Hand|Game) #(\w+)", h).group(1)] = h
    return out


def gg(name: str, hand_id: str):
    return ggpoker.parse_hand_history(_texts("gg", name)[hand_id])


def ps(name: str, hand_id: str):
    return pokerstars.parse_hand_history(_texts("ps", name)[hand_id])


# ── each pot on its own figures ──

def test_each_pot_keeps_its_own_shortfall():
    pots = [pot(1, "10", collected={"A": "9.5"}), pot(2, "4", collected={"B": "3.9"})]
    s = settlement.settle(pots, {}, tournament=False)
    assert [p.after for p in pots] == [D("9.5"), D("3.9")]
    assert [p.rake for p in pots] == [D("0.5"), D("0.1")]
    assert s.total_rake == D("0.6")
    assert s.rake_by_player == {"A": D("0.5"), "B": D("0.1")}


def test_overpaid_pot_alone_keeps_nothing():
    pots = [pot(1, "3", collected={"A": "3.02"}), pot(2, "2", collected={"A": "2"})]
    s = settlement.settle(pots, {}, tournament=False)
    assert [p.rake for p in pots] == [0, 0] and s.total_rake == 0


def test_uncollected_pot_is_paid_out_whole():
    pots = [pot(1, "0.10", paid={"BBp": "0.10"})]
    s = settlement.settle(pots, {}, tournament=False)
    assert pots[0].after == D("0.10") and pots[0].rake == 0 and s.total_rake == 0


def test_tournament_pots_pay_out_whole():
    pots = [pot(1, "300", collected={"A": "250"})]
    s = settlement.settle(pots, {}, tournament=True)
    assert pots[0].after == D("300") and pots[0].rake == 0 and s.total_rake == 0


# ── money moved between pots ──

def test_moved_money_that_balances_is_not_rake():
    pots = [pot(1, "10", collected={"A": "8"}), pot(2, "10", collected={"B": "12"})]
    s = settlement.settle(pots, {}, tournament=False)
    assert [p.rake for p in pots] == [0, 0] and s.total_rake == 0
    assert s.rake_by_player == {}


def test_partly_moved_money_leaves_the_pots_figures():
    pots = [pot(1, "10", collected={"A": "8"}), pot(2, "10", collected={"B": "11"})]
    s = settlement.settle(pots, {}, tournament=False)
    assert [p.rake for p in pots] == [D("2"), 0] and s.total_rake == D("2")


@pytest.mark.parametrize("paid, balanced", [("5.02", False), ("5.03", True), ("5.04", False)])
def test_overpayment_must_cover_all_shortfalls_exactly(paid, balanced):
    """Synthetic allocations pin the current treatment of ambiguous cross-pot payouts."""
    pots = [
        pot(1, "15", collected={"A": "14.99"}),
        pot(2, "10", collected={"B": "9.98"}),
        pot(3, "5", collected={"C": paid}),
    ]
    result = settlement.settle(pots, {}, tournament=False)
    assert [p.after for p in pots] == [D("14.99"), D("9.98"), D(paid)]
    assert [p.rake for p in pots] == ([0, 0, 0] if balanced else [D("0.01"), D("0.02"), 0])
    assert result.total_rake == (0 if balanced else D("0.03"))
    assert result.rake_by_player == ({} if balanced else {"A": D("0.01"), "B": D("0.02")})


# ── charging a pot's rake ──

def test_whole_pot_collector_pays_the_whole_rake():
    p = pot(1, "20", collected={"A": "19"})
    settlement.settle([p], {}, tournament=False)
    assert settlement.collectors_rake(p, set()) == {"A": D("1")}


def test_two_way_chop_rounds_each_half():
    # rake 0.45 over two equal halves: 0.225 each -> 0.22 each (the shares add up to 0.44)
    p = pot(1, "20.99", collected={"Hero": "10.27", "V": "10.27"})
    settlement.settle([p], {}, tournament=False)
    assert p.rake == D("0.45")
    assert settlement.collectors_rake(p, set()) == {"Hero": D("0.22"), "V": D("0.22")}


def test_three_way_chop_on_a_hand():
    # GG RC9000000006: rake 0.05, collected 0.64 / 0.63 / 0.63 -> 0.02 each
    hm = compute_hand_money(gg("money/gg_vectors.txt", "RC9000000006"), with_ev=False)
    assert {u: hm.players[u].rake for u in ("Hero", "Vil", "BBp")} == \
        {"Hero": D("0.02"), "Vil": D("0.02"), "BBp": D("0.02")}


def test_uneven_split_pot_rounds_each_share():
    p = pot(1, "10.07", collected={"A": "6.70", "B": "3.30"})
    settlement.settle([p], {}, tournament=False)
    # 0.07 x 6.70 / 10 = 0.0469 -> 0.05; 0.07 x 3.30 / 10 = 0.0231 -> 0.02
    assert settlement.collectors_rake(p, set()) == {"A": D("0.05"), "B": D("0.02")}


def test_skipped_players_are_not_charged():
    p = pot(1, "10.07", collected={"A": "6.70", "B": "3.30"})
    settlement.settle([p], {}, tournament=False)
    assert settlement.collectors_rake(p, {"A"}) == {"B": D("0.02")}


# ── cash-out player's rake ──

def test_cashout_rake_built():
    pots = [pot(1, "2.57", eligible={"A", "B"}, collected={"B": "2.45"})]
    settlement.settle(pots, {"A": D("2.3")}, tournament=False)
    assert settlement.cashout_rake("A", D("2.3"), pots) == D("0.11")     # 0.11265
    assert settlement.cashout_rake("A", D("-0.4"), pots) == 0
    assert settlement.cashout_rake("C", D("1"), pots) == 0               # in no pot


def test_cashout_receipts_and_risk_payments():
    """Check the exact player amounts before pot settlement or EV calculations."""
    assert cashout_amounts(gg("money/gg_vectors.txt", "HD9200000003")) == {}
    assert cashout_amounts(gg("money/gg_vectors.txt", "RC9400000101")) == {"Hedge": D("9.25")}
    assert cashout_amounts(gg("money/gg_vectors.txt", "RC9400000103")) == {"Cover": D("-0.45")}


@pytest.mark.parametrize("risk, balance, won, rake", [
    ("0", "10.75", "5.75", "0.25"),
    ("10.74", "0.01", "-4.99", "0"),
    ("10.75", "0", "5.75", "0.25"),
    ("10.76", "-0.01", "-5.01", "0"),
])
def test_gg_cashout_uses_the_balance_after_both_pots(risk, balance, won, rake):
    # Mid collected 2.90 + 7.85 and invested 5. Only a zero balance leaves
    # Mid with the regular collector's rake and winnings against both opponents.
    text = _texts("gg", "money/gg_vectors.txt")["RC9300000001"]
    parsed = ggpoker.parse_hand_history(text.replace("Risk ($0.5)", f"Risk (${risk})"))
    money = compute_hand_money(parsed, with_ev=False)
    mid = money.players["Mid"]
    cashed = D(balance) != 0
    assert parsed.is_cashout is money.is_cashout is cashed
    assert cashout_amounts(parsed) == ({"Mid": D(balance)} if cashed else {})
    assert (mid.cashout, mid.won, mid.rake) == (D(balance), D(won), D(rake))
    assert money.total_rake == D("0.25")
    assert winnings_by_opponent(money)["Mid"] == ({} if cashed else {"Big": D(5), "Short": D(1)})


def test_cashout_rake_on_hands():
    hm = compute_hand_money(gg("money/gg_vectors.txt", "RC9400000101"))
    assert hm.players["Hedge"].rake == D("0.42")
    hm = compute_hand_money(gg("money/gg_vectors.txt", "RC9400000103"))
    assert hm.players["Cover"].rake == 0


def test_cashout_rake_is_one_share_of_his_pots():
    # GG prints $2.90 and $7.85 without pot numbers. Split the $10.75
    # total in proportion to Mid's gross shares of $3 and $8 (§7.5).
    hm = compute_hand_money(gg("money/gg_vectors.txt", "RC9300000001"))
    assert [p.collected for p in hm.pots] == [{"Mid": D("2.93")}, {"Mid": D("7.82")}]
    assert [p.rake for p in hm.pots] == [D("0.07"), D("0.18")]
    # Cash-out rake = $0.25 × 10.25 / 10.75 = $0.2383 rounded to cents.
    assert hm.players["Mid"].rake == D("0.24")
    # one rounding over the pots taken together: rakes 0.03 / 0.03, paid out 1 / 1,
    # cash-out 1 -> 0.06 x 1 / 2 = 0.03 (rounding per pot would give 0.02 + 0.02)
    pots = [pot(1, "1.03", eligible={"A", "B"}, collected={"B": "1"}),
            pot(2, "1.03", eligible={"A", "B"}, collected={"B": "1"})]
    settlement.settle(pots, {"A": D("1")}, tournament=False)
    assert [p.rake for p in pots] == [D("0.03"), D("0.03")]
    assert settlement.cashout_rake("A", D("1"), pots) == D("0.03")


# ── EV adjusted result ──

def test_cashout_without_ev_result_gets_zero():
    pm = compute_hand_money(gg("money/gg_vectors.txt", "HD9200000004")).players["Cover"]
    assert pm.ev_results == 0 and pm.won_ev == 0.0


def test_ev_adjusted_is_cents_result_minus_luck():
    hm = compute_hand_money(gg("ggpoker/h2n_parity_r4.txt", "HD9600000402"))
    adjusted = [pm for pm in hm.players.values() if pm.ev_results]
    assert adjusted
    for pm in adjusted:
        assert pm.won_ev == float(round_half_even(pm.won)) - (float(pm.won) - pm.ev_sum)


def test_without_ev_everyone_keeps_his_result():
    hm = compute_hand_money(gg("ggpoker/h2n_parity_r4.txt", "HD9600000402"), with_ev=False)
    assert all(pm.won_ev == float(pm.won) for pm in hm.players.values())


# ── GG raise nobody can call ──

def test_gg_raise_nobody_can_call_keeps_the_text():
    hm = compute_hand_money(gg("money/gg_vectors.txt", "RC9100000007"), with_ev=False)
    big = hm.players["Big"]
    assert (big.invested, big.returned, big.won) == (D("3"), D("2"), D("1.05"))


# ── PokerStars tables ──

@pytest.mark.parametrize("hand_id, gross, printed", [
    ("920000000100", 45.0, 2.02),   # 2.025 -> half to even
    ("920000000101", 65.0, 2.92),   # 2.925 -> half to even
])
def test_street_rake_half_to_even_on_printed_hands(hand_id, gross, printed):
    rule = rake_rules.street_rake_rule(ps("pokerstars/10_multiple_hands.txt", hand_id))
    assert rule == (0.045, 3.0)
    assert rake_rules.street_rake(rule, gross) == printed


def test_street_rake_without_rule_or_pot():
    assert rake_rules.street_rake(None, 10.0) == 0.0
    assert rake_rules.street_rake((0.05, 3.0), 0.0) == 0.0
    assert rake_rules.street_rake((0.05, 3.0), 1000.0) == 3.0


def test_street_rake_is_the_true_percentage():
    # the decimal product of the amounts as written, not the binary one: 0.1 x 0.05 = 0.005
    # -> 0.00 (the double is 0.005000000000000001); 10 x 0.0425 = 0.425 -> 0.42
    assert rake_rules.street_rake((0.05, 0.75), 0.1) == 0.0
    assert rake_rules.street_rake((0.0425, 1.5), 10.0) == 0.42
    assert rake_rules.street_rake((0.0415, 1.0), 0.35) == 0.01
    assert rake_rules.street_rake((0.0415, 1.0), 0.75) == 0.03
    assert rake_rules.street_rake((0.05, 0.75), -1.0) == 0.0


def test_cap_column_by_players_dealt_in():
    # 920000000004 ($0.50/$1 2015): 2 dealt in, Total pot $14 -> printed Rake $0.50
    p = ps("pokerstars/bb_option_raise.txt", "920000000004")
    assert len(p.seats) == 2
    rule = rake_rules.street_rake_rule(p)
    assert rule == (0.045, 0.5) and rake_rules.street_rake(rule, 14.0) == 0.5
    # 920000000102 ($5/$10 2015): 7 dealt in, Total pot $360 -> printed Rake $3
    p = ps("pokerstars/10_multiple_hands.txt", "920000000102")
    assert len(p.seats) == 7
    rule = rake_rules.street_rake_rule(p)
    assert rule == (0.045, 3.0) and rake_rules.street_rake(rule, 360.0) == 3.0
    # the same hand with 4, then 3 players: the 3-4 column of row "10 to 20", $1.50
    for n in (4, 3):
        p.seats = p.seats[:n]
        assert rake_rules.street_rake_rule(p) == (0.045, 1.5)


def ps_stakes(sb: str, bb: str, sym: str = "$", code: str = "USD"):
    """PokerStars basic.txt (6 seats) at other stakes and currency."""
    text = _texts("ps", "pokerstars/basic.txt")["RC234567890"]
    text = (text.replace("($0.25/$0.50 USD)", f"(${sb}/${bb} {code})")
                .replace("small blind $0.25", f"small blind ${sb}")
                .replace("big blind $0.50", f"big blind ${bb}")
                .replace("$", sym))
    return pokerstars.parse_hand_history(text)


def test_range_rows_cover_every_big_blind_inside():
    # 2012-2016 USD row "1 to 6" (5+ cap $2.80) and EUR "1 to 6" (5+ cap EUR 2.15)
    p = ps_stakes("1.50", "3")
    p.played_at_utc = datetime(2015, 6, 1, 16, 0)
    assert big_blind_unit(p) == D("3") and rake_rules.street_rake_rule(p) == (0.045, 2.8)
    p = ps_stakes("2.50", "5", "€", "EUR")
    p.played_at_utc = datetime(2015, 6, 1, 16, 0)
    assert rake_rules.street_rake_rule(p) == (0.045, 2.15)
    # 2020 USD has no $3 row
    p = ps_stakes("1.50", "3")
    p.played_at_utc = datetime(2020, 1, 1, 17, 0)
    assert rake_rules.street_rake_rule(p) is None


def test_currency_above_its_table_has_no_rule():
    # £2/£4: above the GBP table's top row in 2020 (£1/£2) and in 2015 ("1 to 2"); the USD
    # table's $2/$4 row is not used
    p = ps_stakes("2", "4", "£", "GBP")
    assert big_blind_unit(p) == D("4")
    p.played_at_utc = datetime(2020, 1, 1, 17, 0)
    assert rake_rules.street_rake_rule(p) is None
    p.played_at_utc = datetime(2015, 6, 1, 16, 0)
    assert rake_rules.street_rake_rule(p) is None


def test_zoom_micro_rows_from_2024():
    p = ps_stakes("0.05", "0.10")
    p.played_at_utc = datetime(2024, 4, 1, 12, 0)
    assert rake_rules.street_rake_rule(p) == (0.045, 1.5)
    p.played_at_utc = datetime(2024, 4, 2, 12, 0)
    assert rake_rules.street_rake_rule(p) == (0.05, 1.0)
    p.game_mode = "Fast Fold"
    assert rake_rules.street_rake_rule(p) == (0.045, 1.5)


def test_period_boundary_2016():
    p = ps("pokerstars/basic.txt", "RC234567890")       # $0.25/$0.50 USD, 6 seats
    assert big_blind_unit(p) == D("0.50") and len(p.seats) == 6
    p.played_at_utc = datetime(2016, 3, 27, 23, 59, 59)
    assert rake_rules.street_rake_rule(p) == (0.045, 2.5)
    p.played_at_utc = datetime(2016, 3, 28, 0, 0)
    assert rake_rules.street_rake_rule(p) == (0.05, 2.0)


def test_no_rule_before_2012():
    p = ps("pokerstars/basic.txt", "RC234567890")
    p.played_at_utc = datetime(2012, 1, 31, 23, 0)
    assert rake_rules.street_rake_rule(p) is None
    p.played_at_utc = datetime(2012, 2, 1, 0, 0)
    assert rake_rules.street_rake_rule(p) == (0.045, 2.5)


def test_no_rule_for_tournaments():
    p = ps("pokerstars/tournament_basic.txt",
           next(iter(_texts("ps", "pokerstars/tournament_basic.txt"))))
    assert p.is_tournament
    assert rake_rules.street_rake_rule(p) is None
