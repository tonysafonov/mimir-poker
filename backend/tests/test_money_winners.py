"""Who wins each pot and how a collected total is spread over the pots, on built pots
(`app.moneycore.winners`), and the hold'em hand score it ranks showdowns with
(`app.moneycore.hand_rank`).

These cases cover run it twice, unknown cards, dead buttons and printed pot shares.
The money parity tests exercise the same rules on complete hands.
"""

from __future__ import annotations

from decimal import Decimal as D
from types import SimpleNamespace

from app.money import Pot
from app.moneycore import winners
from app.moneycore.hand_rank import best_score, is_card


def hand(button=1, cards=None, flop=("2c", "7d", "9h"), turn=("Js",), river=("3c",),
         extra=()):
    board = {"flop": list(flop), "turn": list(turn), "river": list(river)}
    return SimpleNamespace(button_seat=button, hero_cards=dict(cards or {}),
                           board_cards=board, extra_boards=list(extra))


def pot(num, size, eligible):
    return Pot(num, D(size), eligible=set(eligible))


SEATS = {"Ann": 2, "Bob": 3, "Cy": 5}


def test_hand_score_orders_categories_and_kickers():
    assert best_score(["As", "Ks", "Qs", "Js", "Ts", "2c", "3d"]) > best_score(
        ["Ah", "Ad", "Ac", "Kd", "Kh", "2c", "3d"])
    assert best_score(["Ah", "2d", "3c", "4s", "5h", "9c", "Jd"]) < best_score(
        ["2h", "3d", "4c", "5s", "6h", "9c", "Jd"])          # the wheel is the lowest straight
    assert best_score(["Ah", "Ad", "Kc", "7s", "4h"]) > best_score(["Ah", "Ad", "Qc", "7s", "4h"])
    assert best_score(["Ah", "Kh", "9h", "7h", "4h"]) == best_score(["As", "Ks", "9s", "7s", "4s"])
    assert is_card("Qs") and not is_card("Qx") and not is_card("10s") and not is_card(None)


def test_lone_contender_takes_the_pot_whole():
    parsed = hand(cards={"Ann": ("Ah", "Ad"), "Bob": ("Kh", "Kd")})
    pots = [pot(1, "40", {"Ann", "Bob"}), pot(2, "10", {"Bob"})]
    got = winners.before_rake(parsed, pots, {"Bob": D("50")}, {}, SEATS)
    assert got == [{"Bob": D("40")}, {"Bob": D("10")}]


def test_shown_cards_on_a_full_board_play_a_showdown():
    parsed = hand(cards={"Ann": ("Ah", "Ad"), "Bob": ("Kh", "Kd")})
    got = winners.before_rake(parsed, [pot(1, "40", {"Ann", "Bob"})],
                              {"Ann": D("20"), "Bob": D("20")}, {}, SEATS)
    assert got == [{"Ann": D("40")}]


def test_tied_showdown_splits_clockwise_from_the_button_odd_cent_last():
    parsed = hand(button=3, cards={"Ann": ("Ah", "Kd"), "Bob": ("As", "Kc")})
    got = winners.before_rake(parsed, [pot(1, "40.01", {"Ann", "Bob"})],
                              {"Ann": D("20"), "Bob": D("20")}, {}, SEATS)
    # No seat is past the button (3), so the order wraps to the lowest seat: Ann (2), Bob (3).
    assert got == [{"Ann": D("20.01"), "Bob": D("20.00")}]


def test_dead_button_still_counts_by_its_number():
    parsed = hand(button=4, cards={})
    got = winners.before_rake(parsed, [pot(1, "60.01", {"Ann", "Cy"})],
                              {"Ann": D("30"), "Cy": D("30")}, {}, SEATS)
    assert got == [{"Cy": D("30.01"), "Ann": D("30.00")}]


def test_unknown_cards_or_unfinished_board_split_equally():
    unknown = hand(cards={"Ann": ("Ah", "Ad")})
    short_board = hand(cards={"Ann": ("Ah", "Ad"), "Bob": ("Kh", "Kd")}, river=())
    collectors = {"Ann": D("1"), "Bob": D("1")}
    for parsed in (unknown, short_board):
        got = winners.before_rake(parsed, [pot(1, "40", {"Ann", "Bob"})], collectors, {}, SEATS)
        assert got == [{"Ann": D("20"), "Bob": D("20")}]


def test_run_it_twice_halves_the_pot_by_run():
    # Run 1: Ann's aces hold; run 2 replaces turn and river, Bob makes a set.
    parsed = hand(cards={"Ann": ("Ah", "Ad"), "Bob": ("Kh", "Kd")},
                  extra=[{"turn": ["Ks"], "river": ["4d"]}])
    got = winners.before_rake(parsed, [pot(1, "40.02", {"Ann", "Bob"})],
                              {"Ann": D("20"), "Bob": D("20")}, {}, SEATS)
    assert got == [{"Ann": D("20.01"), "Bob": D("20.01")}]


def test_pot_with_no_contender_goes_to_its_eligible_players():
    parsed = hand(cards={})
    got = winners.before_rake(parsed, [pot(1, "30", {"Ann", "Bob", "Cy"})], {}, {}, SEATS)
    assert got == [{"Ann": D("10"), "Bob": D("10"), "Cy": D("10")}]


def test_assign_keeps_printed_parts_and_spreads_the_rest_by_gross_share():
    parsed = hand(cards={})
    pots = [pot(1, "30", {"Ann", "Bob"}), pot(2, "10", {"Ann"})]
    winners.assign(parsed, pots, {"Ann": D("38")}, {}, {}, SEATS)
    assert pots[0].collected == {"Ann": D("28.50")}
    assert pots[1].collected == {"Ann": D("9.50")}

    pots = [pot(1, "30", {"Ann", "Bob"}), pot(2, "10", {"Ann"})]
    winners.assign(parsed, pots, {"Ann": D("38")}, {"Ann": {1: D("29"), 2: D("9"), 7: D("1")}},
                   {}, SEATS)
    assert pots[0].collected == {"Ann": D("29")}
    assert pots[1].collected == {"Ann": D("9")}


def test_assign_total_without_a_gross_share_goes_to_his_first_eligible_pot():
    # Cy collected 5 but loses pot 2's showdown to Ann: no gross share anywhere.
    parsed = hand(cards={"Ann": ("Ah", "Ad"), "Cy": ("Kh", "Kd")})
    pots = [pot(1, "30", {"Ann", "Bob"}), pot(2, "20", {"Ann", "Cy"})]
    winners.assign(parsed, pots, {"Ann": D("45"), "Cy": D("5")}, {}, {}, SEATS)
    assert pots[0].collected == {"Ann": D("27")}
    assert pots[1].collected == {"Ann": D("18"), "Cy": D("5")}
