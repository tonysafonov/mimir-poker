"""Award conservation and repeated cash-out charges (§§7.4–7.5)."""
from decimal import Decimal as D
from pathlib import Path
from types import SimpleNamespace

import pytest

from app.money import Pot, cashout_amounts, compute_hand_money, rake_columns, winnings_by_opponent
from app.moneycore import settlement, winners
from app.parsers import ggpoker


def test_cash_drop_and_two_risk_charges_on_the_main_pot():
    text = (Path(__file__).parent / "fixtures/ggpoker/h2n_parity_r4.txt").read_text()
    parsed = ggpoker.parse_hand_history(next(
        h.strip() for h in ggpoker.split_hands(text) if "#RC9600000406:" in h
    ))
    money = compute_hand_money(parsed, with_ev=False)
    player = money.players["Short"]
    # Gross pot 3 × 6 + 0.15 folded blinds + 1 drop. The short
    # stack wins only this pot and pays 0.75 on the turn and 1.50 on the river.
    assert [p.size for p in money.pots] == [D("19.15"), D("6.00")]
    assert player.collected == D("18.75")
    assert player.cashout == D("16.50")
    assert player.won == D("10.50")
    assert player.rake == D("0.35")  # 0.40 × 16.50 / 18.75
    assert rake_columns(parsed, player) == (0.24, 0.11)
    assert money.total_rake == D("0.50")


def test_repeated_cashout_lines_are_independent_by_player_and_street():
    parsed = SimpleNamespace(site_id=1, raw_text="""*** HOLE CARDS ***
*** TURN *** [7d 6h Jc] [Kh]
A: Pays Cashout Risk ($0.01)
B: Receives Cashout ($1.20)
*** RIVER *** [7d 6h Jc Kh] [Ts]
A: Pays Cashout Risk ($0.01)
B: Receives All-in Insurance compensation ($0.50)
C: Pays Cashout Risk ($0.45)
C: Receives Cashout ($0.45)
*** SHOWDOWN ***
A collected $1 from pot
B collected $2 from pot
*** SUMMARY ***
A: Pays Cashout Risk ($0.02)""")
    # A risk charge takes priority over a receipt, as in RC9400000103.
    assert cashout_amounts(parsed) == {"A": D("0.98"), "B": D("3.70"), "C": D("-0.45")}


@pytest.mark.parametrize("sizes, paid, after", [
    (["3", "3"], "5.99", ["3", "2.99"]),
    (["3", "3", "3"], "8.98", ["3", "2.99", "2.99"]),
    (["3", "3", "3"], "8.99", ["3", "3", "2.99"]),
    (["3", "6", "9"], "17.99", ["3", "6", "8.99"]),
])
def test_multiple_pots_conserve_the_printed_award(sizes, paid, after):
    pots = [Pot(i, D(size), eligible={"A"}) for i, size in enumerate(sizes, 1)]
    winners.assign(SimpleNamespace(), pots, {"A": D(paid)}, {}, {}, {})
    result = settlement.settle(pots, {}, tournament=False)
    assert [p.after for p in pots] == list(map(D, after))
    assert sum(p.after for p in pots) == D(paid)
    assert result.total_rake == sum(map(D, sizes)) - D(paid)


def test_unknown_cards_with_a_short_stack_winning_over_half_the_main_pot():
    parsed = SimpleNamespace(board_cards={
        "flop": ["2h", "7s", "9c"], "turn": ["4d"], "river": ["3h"],
    })
    pots = [Pot(1, D(30), eligible={"Short", "Deep"}), Pot(2, D(10), eligible={"Deep"})]
    winners.assign(parsed, pots, {"Short": D(29), "Deep": D(9)}, {}, {}, {})
    result = settlement.settle(pots, {}, tournament=False)
    assert [p.collected for p in pots] == [{"Short": D(29)}, {"Deep": D(9)}]
    assert result.rake_by_player == {"Short": D(1), "Deep": D(1)}


def test_three_runs_with_a_four_way_tie_never_create_a_negative_share():
    # Four 1-cent stacks and two folded cents. Each run pays two cents.
    board = {"flop": ["Th", "Jh", "Qh"], "turn": ["Kh"], "river": ["Ah"]}
    cards = {"A": ("2c", "3c"), "B": ("4c", "5c"), "C": ("6c", "7c"), "D": ("8c", "9c")}
    parsed = SimpleNamespace(board_cards=board, hero_cards=cards, extra_boards=[
        {street: [c[0] + suit for c in group] for street, group in board.items()}
        for suit in ("s", "d")
    ])
    pot = Pot(1, D("0.06"), eligible=set(cards))
    shares, = winners.before_rake(parsed, [pot], {}, {}, {})
    assert all(share > 0 for share in shares.values())
    assert sum(shares.values()) == pot.size


@pytest.mark.parametrize("short, middle", [(2, 3), (1, 4)])
def test_forced_ante_tie_respects_the_rooms_odd_chip(short, middle):
    parsed = ggpoker.parse_hand_history(f"""Poker Hand #TM9000000040: Tournament #190000040, Daily $1 Hold'em No Limit - Level1(5/10(2)) - 2024/01/01 12:00:00
Table '1' 6-max Seat #3 is the button
Seat 1: Short (1 in chips)
Seat 2: Middle (2 in chips)
Seat 3: Deep (2 in chips)
Short: posts the ante 1
Middle: posts the ante 2
Deep: posts the ante 2
*** HOLE CARDS ***
Short: shows [Ah Ad]
Middle: shows [As Ac]
Deep: shows [Qh Qd]
*** FLOP *** [2c 7d 9s]
*** TURN *** [2c 7d 9s] [Jh]
*** RIVER *** [2c 7d 9s Jh] [3c]
*** SHOWDOWN ***
Short collected {short} from pot
Middle collected {middle} from pot
*** SUMMARY ***
Total pot 5 | Rake 0
Board [2c 7d 9s Jh 3c]
Seat 1: Short showed [Ah Ad] and won ({short}) with a pair of Aces
Seat 2: Middle showed [As Ac] and won ({middle}) with a pair of Aces
Seat 3: Deep (button) showed [Qh Qd] and lost with a pair of Queens""")
    money = compute_hand_money(parsed, with_ev=False)
    main, side = money.pots
    assert main.collected == {"Short": short, "Middle": middle - 2}
    assert side.collected == {"Middle": 2}
    assert all(sum(p.collected.values()) == p.size for p in money.pots)
    # Recovering exactly one chip in the main pot wins nothing there
    # against Deep. Middle always wins Deep's one-chip side-pot stake.
    if short == 2:
        assert winnings_by_opponent(money)["Middle"] == {"Deep": 1}


def test_tournament_explicit_pot_parts_override_seat_order():
    parsed = SimpleNamespace(is_tournament=True)
    pots = [Pot(i, D(3), eligible={"A", "B", "C"}) for i in (1, 2)]
    # With identical receipts the odd chips might otherwise go to either
    # player. The side pot explicitly awarded B two chips.
    winners.assign(parsed, pots, {"A": D(3), "B": D(3)}, {"B": {1: D(1), 2: D(2)}}, {}, {})
    assert [p.collected for p in pots] == [{"A": 2, "B": 1}, {"A": 1, "B": 2}]
