"""Behaviour of the money rules in app/money.py, by example.

Covers the rake-share rounding, the hand's big blind unit (header blinds overridden by the
regular blind posts), the Pot record, the reconciliation of printed collected amounts with
the money put in (seen through compute_hand_money), and what each player won from each
opponent. Expected values are worked by hand from the rules; hands are synthetic.
"""

from __future__ import annotations

import dataclasses
from datetime import datetime
from decimal import Decimal

import pytest

from app.money import (
    HandMoney,
    PlayerMoney,
    Pot,
    big_blind_unit,
    cashout_amounts,
    compute_hand_money,
    round_rake_share,
    winnings_by_opponent,
)
from app.parsers import ggpoker, pokerstars
from app.parsers.common import ParsedHand

D = Decimal


# ── helpers ───────────────────────────────────────────────────────────────


def _gg_head(header: str = "$0.05/$0.1") -> str:
    return (f"Poker Hand #RC70008: Hold'em No Limit ({header}) - 2024/03/08 12:00:00\n"
            "Table 'T' 6-max Seat #1 is the button\n")


def _gg_blinds_hand(header: str, posts: list[str], stacks=("10", "10", "10")) -> ParsedHand:
    """A GGPoker hand where everyone folds to the big blind; only the posts vary."""
    btn, sb, bb = stacks
    text = (_gg_head(header)
            + f"Seat 1: BTNp (${btn} in chips)\nSeat 2: SBp (${sb} in chips)\n"
            + f"Seat 3: BBp (${bb} in chips)\n"
            + "".join(p + "\n" for p in posts)
            + "*** HOLE CARDS ***\nBTNp: folds\nSBp: folds\n*** SUMMARY ***\n")
    return ggpoker.parse_hand_history(text)


def _other_room_hand(site_id: int, preflop, sb="0.05", bb="0.1", seats=None) -> ParsedHand:
    seats = seats or [(1, "BTNp", "10"), (2, "SBp", "10"), (3, "BBp", "10")]
    return ParsedHand(
        hand_id="T1", site_id=site_id, played_at=datetime(2020, 1, 1), game_type="NLH",
        game_mode="", stakes=f"{sb}/{bb}", sb_amount=D(sb), bb_amount=D(bb), table_name="T",
        table_size=6, button_seat=1,
        seats=[{"seat": s, "username": n, "stack": D(st), "position": ""} for s, n, st in seats],
        actions_by_street={"preflop": [{"username": u, "action": k, "amount": D(a)}
                                       for u, k, a in preflop]},
        board_cards={}, hero_cards={}, uncalled_returns={}, collected={}, total_rake=D(0),
        total_jackpot=D(0), went_to_showdown_players=set(), in_showdown=False,
        sb_player=None, bb_player=None, raw_text="",
    )


def _money(pots: list[Pot], players, cashout=None) -> HandMoney:
    cashout = cashout or {}
    return HandMoney({u: PlayerMoney(cashout=D(cashout.get(u, "0"))) for u in players}, pots, D(0))


def _pot(num, paid_in, collected, rake="0", after=None) -> Pot:
    paid = {u: D(v) for u, v in paid_in.items()}
    coll = {u: D(v) for u, v in collected.items()}
    aft = D(after) if after is not None else sum(coll.values(), D(0))
    return Pot(num, sum(paid.values(), D(0)), paid, set(paid), aft, D(rake), coll)


# ── rake-share rounding ──────────────────────────────────────────────────


@pytest.mark.parametrize("x, expected", [
    ("0.0168421", "0.02"),
    ("0.025", "0.02"),        # half to even at cents
    ("0.035", "0.04"),
    ("0.0149999", "0.01"),
    ("0.01499995", "0.01"),   # below the half cent: down, in one step
    ("0.00505", "0.01"),
    ("-0.0168421", "-0.02"),
    ("-0.00004", "0"),
])
def test_rake_share_rounding(x, expected):
    """A rake share is rounded once, half to even to cents."""
    assert round_rake_share(D(x)) == D(expected)


def test_rake_share_of_a_proportional_split():
    """The share is computed from rake x collected / pot after rake."""
    assert round_rake_share(D("0.49") * D("23.87") / D("35.73")) == D("0.33")
    assert round_rake_share(D("0.05") * D("1") / D("2")) == D("0.02")


# ── big blind unit ───────────────────────────────────────────────────────


def test_big_blind_is_the_header_when_posts_match():
    """Posts equal to the header's blinds leave the header's big blind."""
    parsed = _gg_blinds_hand("$0.05/$0.1", ["SBp: posts small blind $0.05",
                                            "BBp: posts big blind $0.1"])
    assert big_blind_unit(parsed) == D("0.1")


def test_big_blind_post_overrides_the_header():
    """A regular big blind post of another amount becomes the big blind."""
    parsed = _gg_blinds_hand("$0.05/$0.1", ["SBp: posts small blind $0.05",
                                            "BBp: posts big blind $0.2"])
    assert big_blind_unit(parsed) == D("0.2")


def test_small_blind_post_raises_the_big_blind_to_twice_it():
    """A regular small blind post of another amount lifts the big blind to twice it,
    never lowers it."""
    up = _gg_blinds_hand("$0.05/$0.1", ["SBp: posts small blind $0.08",
                                        "BBp: posts big blind $0.1"])
    assert big_blind_unit(up) == D("0.16")
    kept = _gg_blinds_hand("$0.05/$0.2", ["SBp: posts small blind $0.08",
                                          "BBp: posts big blind $0.2"])
    assert big_blind_unit(kept) == D("0.2")


def test_largest_poster_is_applied_first():
    """Posters are applied largest post first: the later one has the last word."""
    bb_first = _gg_blinds_hand("$0.05/$0.1", ["SBp: posts small blind $0.15",
                                              "BBp: posts big blind $0.2"])
    assert big_blind_unit(bb_first) == D("0.3")
    sb_first = _gg_blinds_hand("$0.05/$0.2", ["SBp: posts small blind $0.15",
                                              "BBp: posts big blind $0.1"])
    assert big_blind_unit(sb_first) == D("0.1")


def test_tied_posters_go_by_seat():
    """Equal amounts posted: the lower seat number is applied first."""
    parsed = _other_room_hand(2, [("SBp", "sb", "0.2"), ("BBp", "bb", "0.2")],
                              seats=[(1, "BTNp", "10"), (3, "SBp", "10"), (2, "BBp", "10")])
    # BBp (seat 2) first: BB = 0.2; then SBp: 0.2 < 2 x 0.2 -> 0.4
    assert big_blind_unit(parsed) == D("0.4")


def test_all_in_by_posting_does_not_override():
    """A poster whose whole stack went into the post does not change the big blind."""
    parsed = _gg_blinds_hand("$0.05/$0.1", ["SBp: posts small blind $0.05",
                                            "BBp: posts big blind $0.04"],
                             stacks=("10", "10", "0.04"))
    assert big_blind_unit(parsed) == D("0.1")


def test_only_the_first_big_blind_post_is_regular():
    """A second big blind post (out of turn) is dead money, not the table's big blind."""
    parsed = _other_room_hand(3, [("SBp", "sb", "0.05"), ("BBp", "bb", "0.1"),
                                  ("BTNp", "bb", "0.3")])
    assert big_blind_unit(parsed) == D("0.1")


def test_antes_count_in_the_order_of_posters():
    """Antes add to what a player posted before the deal, which decides the order."""
    parsed = _other_room_hand(4, [("SBp", "ante", "0.10"), ("BBp", "ante", "0.01"),
                                  ("SBp", "sb", "0.15"), ("BBp", "bb", "0.2")])
    # SBp posted 0.25 in all, BBp 0.21: SBp first (BB 0.3), then BBp sets 0.2
    assert big_blind_unit(parsed) == D("0.2")


def test_unseated_posts_are_ignored():
    """A post by a name without a seat counts for nothing."""
    parsed = _other_room_hand(5, [("Ghost", "bb", "0.5"), ("SBp", "sb", "0.05"),
                                  ("BBp", "bb", "0.2")])
    assert big_blind_unit(parsed) == D("0.2")


def test_gg_header_with_an_ante_uses_the_parsed_stakes():
    """A GG header with an ante part is not read; the parsed stakes are the start."""
    text = (_gg_head("$0.02/$0.05($0.01)")
            + "Seat 1: BTNp ($10 in chips)\nSeat 2: SBp ($10 in chips)\n"
            + "Seat 3: BBp ($10 in chips)\nSBp: posts small blind $0.02\n"
            + "BBp: posts big blind $0.10\n*** HOLE CARDS ***\nBTNp: folds\nSBp: folds\n"
            + "*** SUMMARY ***\n")
    parsed = ggpoker.parse_hand_history(text)
    assert big_blind_unit(parsed) == D("0.10")


def test_gg_posts_after_the_deal_are_ignored():
    """Only GG post lines before '*** HOLE CARDS ***' count."""
    parsed = _gg_blinds_hand("$0.05/$0.1", ["SBp: posts small blind $0.05",
                                            "BBp: posts big blind $0.1"])
    parsed = dataclasses.replace(parsed, raw_text=parsed.raw_text.replace(
        "BTNp: folds", "BBp: posts big blind $0.3\nBTNp: folds"))
    assert big_blind_unit(parsed) == D("0.1")


def test_gg_without_text_falls_back_to_the_parsed_big_blind():
    """A GG hand with no text gives the parsed big blind."""
    parsed = _gg_blinds_hand("$0.05/$0.1", ["BBp: posts big blind $0.3"])
    assert big_blind_unit(dataclasses.replace(parsed, raw_text="", bb_amount=D("0.25"))) == D("0.25")


def test_zero_header_big_blind_falls_back_to_the_parsed_big_blind():
    """A header big blind of zero is not used."""
    parsed = _other_room_hand(7, [("SBp", "sb", "0.05"), ("BBp", "bb", "0.2")], bb="0")
    assert big_blind_unit(parsed) == D("0")


def test_main_blind_of_the_hand_money_is_the_big_blind_unit():
    """compute_hand_money stores the big blind unit as the hand's main blind."""
    parsed = _gg_blinds_hand("$0.05/$0.1", ["SBp: posts small blind $0.05",
                                            "BBp: posts big blind $0.2"])
    assert compute_hand_money(parsed, with_ev=False).main_blind == D("0.2")


# ── Pot record ───────────────────────────────────────────────────────────


def test_pot_defaults_and_field_order():
    """A pot needs only its number; containers are fresh per pot."""
    a, b = Pot(1), Pot(1)
    assert [f.name for f in dataclasses.fields(Pot)] == [
        "num", "size", "paid_in", "eligible", "after", "rake", "collected"]
    assert (a.size, a.paid_in, a.eligible, a.after, a.rake, a.collected) == (0, {}, set(), 0, 0, {})
    a.paid_in["x"] = D(1)
    assert b.paid_in == {} and a != b and Pot(2) == Pot(2)


# ── collected amounts reconciled with the money put in ───────────────────

GG_WALK = _gg_head() + """Seat 1: BTNp ($10 in chips)
Seat 2: SBp ($10 in chips)
Seat 3: BBp ($10 in chips)
SBp: posts small blind $0.05
BBp: posts big blind $0.1
*** HOLE CARDS ***
BTNp: folds
SBp: folds
Uncalled bet ($0.05) returned to BBp
*** SHOWDOWN ***
BBp collected ${coll} from pot
*** SUMMARY ***
Total pot $0.1 | Rake $0 | Jackpot $0 | Bingo $0 | Fortune $0 | Tax $0
Seat 3: BBp (big blind) collected (${coll})
"""


def test_walk_collected_equal_to_the_uncalled_bet_is_taken_out():
    """Everyone folds and the printed collected equals the uncalled bet: it is the
    returned bet, not a win."""
    m = compute_hand_money(ggpoker.parse_hand_history(GG_WALK.format(coll="0.05")))
    bb = m.players["BBp"]
    assert (bb.collected, bb.returned, bb.won) == (D("0"), D("0.05"), D("-0.05"))


def test_walk_collected_above_the_uncalled_bet_is_kept():
    """A collected amount that is not the uncalled bet stays collected (rake follows)."""
    m = compute_hand_money(ggpoker.parse_hand_history(GG_WALK.format(coll="0.06")))
    bb = m.players["BBp"]
    assert (bb.collected, bb.won, m.total_rake) == (D("0.06"), D("0.01"), D("0.04"))


@pytest.mark.parametrize("award, collected, won, rake", [
    ("0.04", "0.04", "-0.01", "0.06"),
    ("0.05", "0.05", "0", "0.05"),
    ("0.06", "0.06", "0.01", "0.04"),
    ("0.10", "0.10", "0.05", "0"),
    ("0.15", "0.10", "0.05", "0"),
])
def test_walk_without_a_printed_return(award, collected, won, rake):
    """Keep the award even at the blind difference. An award covering both posts
    already includes the refund. These are regression examples for missing receipts.
    """
    text = GG_WALK.format(coll=award).replace("Uncalled bet ($0.05) returned to BBp\n", "")
    money = compute_hand_money(ggpoker.parse_hand_history(text), with_ev=False)
    bb = money.players["BBp"]
    assert (bb.collected, bb.returned, bb.won) == (D(collected), D("0.05"), D(won))
    assert bb.rake == money.total_rake == D(rake)


PS_HEAD = ("PokerStars Hand #200000000001:  Hold'em No Limit ($0.05/$0.10 USD) - "
           "2020/01/01 12:00:00 ET\nTable 'Test' 6-max Seat #1 is the button\n")

PS_LATE = PS_HEAD + """Seat 1: BTNp ($10 in chips)
Seat 2: SBp ($10 in chips)
Seat 3: BBp ($10 in chips)
Seat 4: Late ($10 in chips)
SBp: posts small blind $0.05
BBp: posts big blind $0.10
Late: posts big blind $0.10
*** HOLE CARDS ***
Late: raises $0.20 to $0.30
BTNp: folds
SBp: folds
BBp: folds
Uncalled bet ($0.20) returned to Late
Late collected ${coll} from pot
*** SUMMARY ***
Total pot ${coll} | Rake $0
Seat 4: Late collected (${coll})
"""


def test_out_of_turn_big_blind_gets_its_unprinted_dead_small_blind():
    """When the money is short by exactly one small blind per out-of-turn big blind
    poster, that poster also put in a dead small blind."""
    m = compute_hand_money(pokerstars.parse_hand_history(PS_LATE.format(coll="0.30")))
    late = m.players["Late"]
    assert (late.invested, late.won) == (D("0.35"), D("0.15"))
    assert m.pots[0].num == 1 and m.pots[0].paid_in["Late"] == D("0.15")
    assert "Late" in m.pots[0].eligible


def test_out_of_turn_big_blind_without_the_gap_is_left_alone():
    """No dead small blind is added when the money does not balance that way."""
    m = compute_hand_money(pokerstars.parse_hand_history(PS_LATE.format(coll="0.31")))
    assert m.players["Late"].invested == D("0.30")


PS_TWO_POTS = PS_HEAD + """Seat 1: Short ($1 in chips)
Seat 2: Big1 ($10 in chips)
Seat 3: Big2 ($10 in chips)
Big1: posts small blind $0.05
Big2: posts big blind $0.10
*** HOLE CARDS ***
Short: raises $0.90 to $1 and is all-in
Big1: raises $1.90 to $2
Big2: calls $1.90
*** FLOP *** [2c 7d 9h]
Big1: checks
Big2: checks
*** TURN *** [2c 7d 9h] [Ts]
Big1: checks
Big2: checks
*** RIVER *** [2c 7d 9h Ts] [Kd]
Big1: checks
Big2: checks
*** SHOW DOWN ***
Big1: shows [Ah Ad] (a pair of Aces)
Big2: shows [3c 4c] (high card King)
Short: shows [5s 6s] (high card King)
Big1 collected $2 from side pot
Big1 collected $3.01 from main pot
*** SUMMARY ***
Total pot $5 Main pot $3. Side pot $2. | Rake $0
Board [2c 7d 9h Ts Kd]
Seat 1: Short (button) showed [5s 6s] and lost with high card King
Seat 2: Big1 (small blind) showed [Ah Ad] and won ($5.01) with a pair of Aces
Seat 3: Big2 (big blind) showed [3c 4c] and lost with high card King
"""


def test_stars_cashout_excludes_zero_receipts_per_player():
    text = PS_TWO_POTS.replace("*** SHOW DOWN ***", """Short cashed out the hand for $0.00
Big2 cashed out the hand for $1.25
*** SHOW DOWN ***""")
    parsed = pokerstars.parse_hand_history(text)
    assert cashout_amounts(parsed) == {"Big2": D("1.25")}


def test_a_cent_above_the_total_pot_comes_off_the_first_pot():
    """Collected a cent above the total pot: the cent is taken off the collector and
    off his lowest-numbered pot."""
    m = compute_hand_money(pokerstars.parse_hand_history(PS_TWO_POTS))
    big1 = m.players["Big1"]
    assert (big1.collected, big1.won) == (D("5"), D("3"))
    assert [(p.num, p.size, p.after, p.rake) for p in m.pots] == [
        (1, D("3"), D("3"), D("0")), (2, D("2"), D("2"), D("0"))]


@pytest.mark.parametrize("boards, expected", [(1, "5.02"), (2, "5.00"), (3, "5.00")])
def test_rounding_allowance_scales_with_board_count(boards, expected):
    """§7.3 of H2N-COMPATIBLE-STATS.md allows a cent per board across all pots."""
    text = PS_TWO_POTS.replace("$3.01 from main pot", "$3.02 from main pot").replace(
        "won ($5.01)", "won ($5.02)")
    parsed = pokerstars.parse_hand_history(text)
    parsed.rit_boards = boards
    money = compute_hand_money(parsed, with_ev=False)
    assert money.players["Big1"].collected == D(expected)
    assert money.pots[0].collected["Big1"] == D(expected) - D("2")
    assert money.pots[1].collected["Big1"] == D("2")


# ── won from each opponent ───────────────────────────────────────────────


def test_whole_pot_winner_wins_every_opponents_money():
    """Collecting a whole pot wins what each opponent put in it; they lose it to him."""
    m = _money([_pot(1, {"A": "10", "B": "10"}, {"A": "19"}, rake="1")], ["A", "B"])
    assert winnings_by_opponent(m) == {"A": {"B": D("10")}, "B": {"A": D("-10")}}


def test_split_pot_takes_a_share_of_the_losers():
    """Co-winners each take the losers' money in proportion to what they collected and
    take nothing from each other."""
    m = _money([_pot(1, {"A": "10", "B": "10", "C": "10"}, {"A": "15", "C": "15"})],
               ["A", "B", "C"])
    assert winnings_by_opponent(m) == {"A": {"B": D("5")}, "B": {"A": D("-5"), "C": D("-5")},
                                       "C": {"B": D("5")}}


def test_own_money_covering_the_amount_wins_nothing():
    """A partial winner whose own investment covers what he collected (plus his rake
    share) wins from nobody."""
    m = _money([_pot(1, {"A": "18", "B": "6", "C": "6"}, {"A": "12", "B": "18"})],
               ["A", "B", "C"])
    assert winnings_by_opponent(m) == {"A": {}, "B": {"C": D("3.6")}, "C": {"B": D("-3.6")}}


@pytest.mark.parametrize("stake, folded, share", [
    ("10.01", "0.03", "0.015"),
    ("10.02", "0.01", "0"),
])
def test_split_pot_compares_the_stake_after_rounding_each_rake_share(stake, folded, share):
    # Each collector gets 10 plus 0.025 of rake rounded half-even to 0.02.
    # At break-even neither claims any of C's stake. Pair amounts retain fractions of a cent.
    pot = _pot(1, {"A": stake, "B": stake, "C": folded}, {"A": "10", "B": "10"}, rake="0.05")
    rows = winnings_by_opponent(_money([pot], ["A", "B", "C"]))
    if D(share):
        assert rows == {"A": {"C": D(share)}, "B": {"C": D(share)},
                        "C": {"A": -D(share), "B": -D(share)}}
    else:
        assert rows == {"A": {}, "B": {}, "C": {}}


def test_underpaid_co_winner_leaves_a_share_unassigned_before_side_pot_netting():
    # A recovered less than the stake. B gets 75% of C's 10 from the main pot,
    # then loses 6 to C in the side pot. A's unused 25% stays unassigned.
    main = _pot(1, {"A": "10", "B": "10", "C": "10"}, {"A": "7.50", "B": "22.50"})
    side = _pot(2, {"B": "6", "C": "6"}, {"C": "12"})
    rows = winnings_by_opponent(_money([main, side], ["A", "B", "C"]))
    assert rows == {"A": {}, "B": {"C": D("1.50")}, "C": {"B": D("-1.50")}}


def test_won_and_lost_against_the_same_opponent_are_netted():
    """What a player won from an opponent in one pot and lost to him in another add up:
    A took 5 from B in pot 1 and B took 3 from A in pot 2."""
    m = _money([_pot(1, {"A": "5", "B": "5"}, {"A": "10"}),
                _pot(2, {"A": "3", "B": "3"}, {"B": "6"})], ["A", "B"])
    assert winnings_by_opponent(m) == {"A": {"B": D("2")}, "B": {"A": D("-2")}}


def test_cash_out_player_wins_from_nobody_but_others_lose_to_him():
    """A cash-out player's list is empty; the others still lose to his pots."""
    m = _money([_pot(1, {"A": "10", "B": "10"}, {"A": "20"})], ["A", "B"], cashout={"A": "7"})
    assert winnings_by_opponent(m) == {"A": {}, "B": {"A": D("-10")}}


def test_shared_pot_with_nothing_after_rake_gives_no_partial_shares():
    """Several collectors of a pot with nothing after rake take no share of anyone."""
    m = _money([_pot(1, {"A": "3", "B": "3", "C": "3"}, {"A": "4", "B": "4"}, after="0")],
               ["A", "B", "C"])
    assert winnings_by_opponent(m) == {"A": {}, "B": {}, "C": {}}


def test_lone_collector_wins_whole_stakes_whatever_the_pot_after_rake():
    """The only collector of a pot takes every other stake whole; the pot's amount after
    rake plays no part in that."""
    m = _money([_pot(1, {"A": "3", "B": "3"}, {"A": "6"}, after="0")], ["A", "B"])
    assert winnings_by_opponent(m) == {"A": {"B": D("3")}, "B": {"A": D("-3")}}


def test_cash_out_player_sharing_a_pot_stays_a_co_collector():
    """A cash-out player who collected part of a shared pot is still one of its collectors:
    the other collector takes nothing from him, only from the players who collected nothing."""
    m = _money([_pot(1, {"A": "10", "B": "10", "C": "10"}, {"A": "15", "C": "15"})],
               ["A", "B", "C"], cashout={"A": "7"})
    assert winnings_by_opponent(m) == {"A": {}, "B": {"A": D("-5"), "C": D("-5")},
                                       "C": {"B": D("5")}}


def test_players_outside_the_hand_money_are_opponents_only():
    """A collector who is not among the hand's players has no list of his own but is
    an opponent of the others."""
    m = _money([_pot(1, {"A": "4", "B": "4", "X": "4"}, {"X": "12"})], ["A", "B"])
    assert winnings_by_opponent(m) == {"A": {"X": D("-4")}, "B": {"X": D("-4")}}


def test_winnings_from_a_real_hand():
    """Through compute_hand_money: the side-pot winner wins each loser's money."""
    m = compute_hand_money(pokerstars.parse_hand_history(PS_TWO_POTS), with_ev=False)
    assert winnings_by_opponent(m) == {"Big1": {"Big2": D("2"), "Short": D("1")},
                                       "Big2": {"Big1": D("-2")}, "Short": {"Big1": D("-1")}}
