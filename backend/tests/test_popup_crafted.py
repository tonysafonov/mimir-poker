"""Stat popup Next Actions rows and hand pots on small hand-written GGPoker hands.

The scripts isolate calls across streets, responses to all-ins and the size
of the pot when a player leaves the hand.

Blinds 0.5 / 1, so dollars are big blinds.
"""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from app import popup_next_actions as na
from app import popup_records as pr
from app.h2n.replay import replay_parsed
from app.parsers.ggpoker import parse_hand_history

_HEAD = ("Poker Hand #RC1: Hold'em No Limit ($0.5/$1) - 2026/01/01 12:00:00\n"
         "Table 'T' 6-max Seat #1 is the button\n")
_BOARD = ("Kd", "7s", "2c", "9h", "3d")


def _text(seats, posts, streets, cards) -> str:
    t = _HEAD
    for i, (name, stack) in enumerate(seats, 1):
        t += f"Seat {i}: {name} (${stack} in chips)\n"
    for name, kind, amount in posts:
        t += f"{name}: posts {kind} ${amount}\n"
    t += "*** HOLE CARDS ***\n"
    for name, _ in seats:
        t += f"Dealt to {name} [{cards[name]}]\n" if name in cards else f"Dealt to {name} \n"
    heads = (None, f"*** FLOP *** [{' '.join(_BOARD[:3])}]",
             f"*** TURN *** [{' '.join(_BOARD[:3])}] [{_BOARD[3]}]",
             f"*** RIVER *** [{' '.join(_BOARD[:4])}] [{_BOARD[4]}]")
    for s, lines in enumerate(streets):
        if heads[s]:
            t += heads[s] + "\n"
        t += "".join(line + "\n" for line in lines)
    return t + ("*** SHOWDOWN ***\n*** SUMMARY ***\n"
                "Total pot $0 | Rake $0 | Jackpot $0 | Bingo $0 | Fortune $0 | Tax $0\n")


def _seq(seats, posts, streets, cards=None):
    seq = replay_parsed(parse_hand_history(_text(seats, posts, streets, cards or {"Hero": "Ah Kh"})))
    assert seq.reject is None
    return seq


HU_HERO_SB = ([("Hero", 100), ("Vil", 100)], [("Hero", "small blind", "0.5"), ("Vil", "big blind", "1")])
HU_HERO_BB = ([("Vil", 100), ("Hero", 100)], [("Vil", "small blind", "0.5"), ("Hero", "big blind", "1")])
THREE = ([("Hero", 100), ("V1", 100), ("V2", 100)], [("V1", "small blind", "0.5"), ("V2", "big blind", "1")])
CHECKS_HB = ["Hero: checks", "Vil: checks"]
CHECKS_VB = ["Vil: checks", "Hero: checks"]
CALL_HB = ["Vil: raises $2.5 to $3", "Hero: calls $2"]            # the player calls in the BB
CALL_SB = ["Hero: raises $2.5 to $3", "Vil: raises $6 to $9", "Hero: calls $6"]
THREE_PRE = ["Hero: raises $3 to $3", "V1: calls $2.5", "V2: calls $2"]
THREE_FLOP = ["V1: bets $3", "V2: calls $3", "Hero: calls $3"]

# name: (table, streets, measured hit (street, index), rows as "<row name> case|opp")
NEXT_ACTIONS = {
    # the player calls preflop, checks the flop, the villain bets
    "call_check_bet": (HU_HERO_BB, [CALL_HB, ["Hero: checks", "Vil: bets $3", "Hero: calls $3"],
                                    CHECKS_HB, CHECKS_HB], (0, 1),
                       ["Villain Bet case", "Hero Bet opp",
                        "All Villains Check opp"]),
    # same hand, the flop check measured: plain rows
    "check_bet": (HU_HERO_BB, [CALL_HB, ["Hero: checks", "Vil: bets $3", "Hero: calls $3"],
                               CHECKS_HB, CHECKS_HB], (1, 0),
                  ["Villain Bet case", "All Villains Check opp"]),
    # every later street checked
    "call_checked_through": (HU_HERO_BB, [CALL_HB, CHECKS_HB, CHECKS_HB, CHECKS_HB], (0, 1),
                             ["Villain Bet opp", "Hero Bet opp",
                              "All Villains Check case"]),
    "check_checked_through": (HU_HERO_BB, [CALL_HB, CHECKS_HB, CHECKS_HB, CHECKS_HB], (1, 0),
                              ["Villain Bet opp", "All Villains Check case"]),
    # the villain leads the next street
    "call_villain_leads": (HU_HERO_SB, [CALL_SB, ["Vil: bets $6", "Hero: folds"]], (0, 2),
                           ["Villain Bet case", "All Villains Check opp"]),
    # three-way: one villain checks, the other bets
    "three_way_check_bet": (THREE, [THREE_PRE, THREE_FLOP,
                                    ["V1: checks", "V2: bets $9", "Hero: folds", "V1: folds"]], (1, 2),
                            ["Villain Bet case", "All Villains Check opp"]),
    "three_way_checked": (THREE, [THREE_PRE, THREE_FLOP, ["V1: checks", "V2: checks", "Hero: checks"],
                                  ["V1: checks", "V2: checks", "Hero: checks"]], (1, 2),
                          ["Villain Bet opp", "All Villains Check case"]),
    # the player leads the next street himself
    "call_hero_leads": (HU_HERO_BB, [CALL_HB, ["Hero: bets $3", "Vil: folds"]], (0, 1), ["Hero Bet case"]),
    # control: a check measured instead of a call
    "check_hero_leads": (HU_HERO_BB, [["Vil: calls $0.5", "Hero: checks"], ["Hero: bets $1", "Vil: folds"]],
                         (0, 1), ["Hero Bet case", "Hero Check opp"]),
    # the villain checks, the player bets: no fold row
    "call_check_hero_bets": (HU_HERO_SB, [CALL_SB, ["Vil: checks", "Hero: bets $9", "Vil: folds"]], (0, 2),
                             ["Hero Bet case", "Hero Check opp"]),
    "villain_check_hero_bets": (HU_HERO_SB, [CALL_SB, ["Vil: checks", "Hero: bets $9", "Vil: folds"]],
                                (1, 0), ["Hero Bet case", "Hero Check opp"]),
    # Checking behind and betting both start with a free check available.
    "call_checked_behind": (HU_HERO_SB, [CALL_SB, CHECKS_VB, CHECKS_VB, CHECKS_VB], (0, 2),
                            ["Hero Bet opp", "Hero Check case"]),
    "villain_check_checked_behind": (HU_HERO_SB, [CALL_SB, CHECKS_VB, CHECKS_VB, CHECKS_VB], (1, 0),
                                     ["Hero Bet opp", "Hero Check case"]),
    # a villain's call measured: plain rows
    "villain_call_hero_bets": (HU_HERO_SB, [["Hero: raises $2.5 to $3", "Vil: calls $2"],
                                            ["Vil: checks", "Hero: bets $3", "Vil: folds"]], (0, 1),
                               ["Hero Bet case", "Hero Check opp"]),
    "villain_call_villain_bets": (HU_HERO_BB, [["Vil: raises $2.5 to $3", "Hero: raises $6 to $9",
                                                "Vil: calls $6"],
                                               ["Hero: checks", "Vil: bets $6", "Hero: folds"]], (0, 2),
                                  ["Hero Bet opp", "Hero Check case"]),
    "villain_limp_checked": (HU_HERO_BB, [["Vil: calls $0.5", "Hero: checks"], CHECKS_HB, CHECKS_HB,
                                          CHECKS_HB], (0, 0),
                             ["Hero Check case", "Hero Raise opp"]),
    "villain_limp_hero_bets": (HU_HERO_BB, [["Vil: calls $0.5", "Hero: checks"],
                                            ["Hero: bets $1", "Vil: folds"]], (0, 0),
                               ["Hero Check case", "Hero Raise opp"]),
}


@pytest.mark.parametrize("name", list(NEXT_ACTIONS))
def test_next_actions_rows(name):
    (seats, posts), streets, hit, want = NEXT_ACTIONS[name]
    seq = _seq(seats, posts, streets)
    rows, _nxt = na.increments(seq, seq.index["Hero"], hit)
    got = [f"{na.row_label(rid).split(': ', 1)[1]} {'case' if c else 'opp'}" for rid, c in rows]
    assert got == want


def test_answer_written_as_an_impossible_raise_counts_no_case():
    """The answer is a raise line against an all-in that can only be a call: no row is its case."""
    seq = _seq([("Big", 100), ("Hero", 10), ("BBp", 100)],
               [("Hero", "small blind", "0.5"), ("BBp", "big blind", "1")],
               [["Big: raises $1.5 to $2.5", "Hero: raises $7.5 to $10 and is all-in", "BBp: folds",
                 "Big: raises $15 to $17.5"]], {"Hero": "7c 2d"})
    rows, nxt = na.increments(seq, seq.index["Hero"], (0, 1))
    assert [(na.row_label(i), c) for i, c in rows] == [
        ("Preflop: All Villains Fold", False), ("Preflop: Villain Call", False)]
    assert nxt is None
    # the hand's last action, measured, has nothing after it
    assert na.increments(seq, seq.index["Big"], (0, 3)) == ((), None)


def test_all_in_lead_answer_is_a_bet_case():
    seq = _seq([("Hero", 100), ("Vil", 20)], [("Hero", "small blind", "0.5"), ("Vil", "big blind", "1")],
               [CALL_SB, ["Vil: bets $11 and is all-in", "Hero: calls $11"]])
    rows, _ = na.increments(seq, seq.index["Hero"], (0, 2))
    assert [(na.row_label(i), c) for i, c in rows] == [
        ("Flop: Villain Bet", True),
        ("Flop: All Villains Check", False)]


# name: (table, streets, the player's final pot in bb)
POTS = {
    # folds first preflop: the blinds
    "fold_first": (THREE, [["Hero: folds", "V1: raises $2.5 to $3", "V2: calls $2"],
                           ["V1: bets $2", "V2: calls $2"]], 1.5),
    # folds to a turn bet: the pot up to his fold (the later call not counted)
    "turn_fold": (([("V1", 100), ("Hero", 100), ("V2", 100)],
                   [("Hero", "small blind", "0.5"), ("V2", "big blind", "1")]),
                  [["V1: raises $3 to $3", "Hero: calls $2.5", "V2: calls $2"],
                   ["Hero: checks", "V2: checks", "V1: bets $4", "Hero: calls $4", "V2: calls $4"],
                   ["Hero: checks", "V2: checks", "V1: bets $10", "Hero: folds", "V2: calls $10"],
                   ["V2: checks", "V1: checks"]], 31.0),
    # all in on the turn, the river is bet and called by the others: the turn pot to its end
    "turn_all_in": (([("V1", 100), ("Hero", 30), ("V2", 100)],
                     [("Hero", "small blind", "0.5"), ("V2", "big blind", "1")]),
                    [["V1: raises $3 to $3", "Hero: calls $2.5", "V2: calls $2"],
                     ["Hero: checks", "V2: checks", "V1: bets $4", "Hero: calls $4", "V2: calls $4"],
                     ["Hero: bets $23 and is all-in", "V2: calls $23", "V1: calls $23"],
                     ["V2: bets $20", "V1: calls $20"]], 90.0),
    # heads-up, all in on the flop and called
    "flop_all_in": (([("Hero", 20), ("Vil", 100)], [("Hero", "small blind", "0.5"), ("Vil", "big blind", "1")]),
                    [["Hero: raises $2 to $3", "Vil: calls $2"],
                     ["Vil: checks", "Hero: bets $17 and is all-in", "Vil: calls $17"]], 40.0),
}


@pytest.mark.parametrize("name", list(POTS))
def test_final_pot(name):
    (seats, posts), streets, want = POTS[name]
    seq = _seq(seats, posts, streets)
    assert pr.final_pot_bb(seq, seq.index["Hero"]) == want


def test_edge_float_inside_tolerance():
    """A faced bet of exactly 0.5 pot in chips can read 0.5000000000000002 as a float: it is on
    the edge."""
    b = pr._BUCKET_BY_ID["call_vs_35_50"]
    assert b.stored_range.holds(pr._rd(0.5000000000000002))
    assert not b.stored_range.holds(pr._rd(0.5 + 2e-6))


def test_raise_pot_share():
    """A raise as a share of the pot: (raise-to - call part) / (pot + call part); a raise to 20
    facing 8 into 20 is 12 / 28."""
    from app.h2n.sequence import RAISE
    a = SimpleNamespace(eff=RAISE, amt_bb=20.0, to_call_bb=8.0)
    st = SimpleNamespace(eff_pot=20.0, eff_stack=123.76)
    assert pr._amount_units(a, st, "pot", 8.0) == 12.0 / 28.0
