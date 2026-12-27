"""Hand strength rules from docs/specs/HAND-STRENGTH.md and synthetic deals.

The examples exercise which cards play in the best five. Expected values for
the synthetic deals follow from the rules and have not been checked against
Hand2Note's output.
"""
from __future__ import annotations

import itertools
import random

import pytest

from app import hand_value as hv

DECK = [(r, s) for r in range(2, 15) for s in "cdhs"]


def facts(hole: str, board: str) -> hv.HandFacts:
    return hv.hand_facts(hole.split(), board.split())


def every_suit_assignment(hole_ranks: tuple[int, ...], board_ranks: tuple[int, ...]):
    """Every distinct-card suit assignment of a rank pattern."""
    ranks = list(hole_ranks) + list(board_ranks)
    for suits in itertools.product("cdhs", repeat=len(ranks)):
        cards = list(zip(ranks, suits))
        if len(set(cards)) == len(cards):
            yield cards[:2], cards[2:]


def as_tuple(f: hv.HandFacts) -> tuple:
    return tuple(getattr(f, k) for k in hv.HandFacts.__dataclass_fields__)


# ── The pair part of a full house taken from three cards of one rank ─────────────────────────

def test_two_trips_hole_card_of_the_pair_rank_does_not_play():
    # Nines full of fours. Both fours come from the board.
    f = facts("9h 4d", "4c As 9s 9d 4h")
    assert (f.air, f.pair, f.made) == (False, None, hv.MADE_FULL_HOUSE)


def test_trips_plus_pocket_pair_one_hole_card_plays():
    # Tens full of fives. The board supplies one five and the pocket supplies the other.
    f = facts("5c 5s", "2d Td 5h Ts Th")
    assert (f.pair, f.pocket_pair, f.made, f.kicker) == (hv.PAIR_LOW, True, None, 0)


@pytest.mark.parametrize("hole_ranks, board_ranks", [
    ((7, 9), (9, 9, 7, 7)),            # built: two trips on the turn
    ((7, 9), (9, 9, 7, 7, 13)),        # built: two trips on the river
    ((7, 7), (9, 9, 9, 7)),            # built: trips board + pocket pair matching its kicker
    ((7, 7), (9, 9, 9, 7, 13)),
    ((7, 2), (9, 9, 9, 7, 7)),         # built: the board's full house plays
    ((5, 5), (2, 10, 5, 10, 10)),      # tens full of fives
    ((9, 4), (4, 14, 9, 9, 4)),        # nines full of fours
])
def test_full_house_from_three_of_a_rank_ignores_suits(hole_ranks, board_ranks):
    results = {as_tuple(hv.hand_facts(h, b)) for h, b in every_suit_assignment(hole_ranks, board_ranks)}
    assert len(results) == 1
    cats = {hv.category(h, b) for h, b in every_suit_assignment(hole_ranks, board_ranks)}
    assert len(cats) == 1


# ── Which hole cards play ────────────────────────────────────────────────────────────────────

@pytest.mark.parametrize("hole, board, expect", [
    # a kicker rank shared with the board: the board card plays, the hole card does not
    ("Tc 3s", "3d Ad Ts Ac", dict(pair=hv.PAIR_MIDDLE, kicker=0)),       # aces and tens, board three
    ("Kd 4d", "4s 7h Ks 7c", dict(pair=hv.PAIR_TOP, kicker=0)),          # kings and sevens, board four
    ("Ks 2s", "Kc Jd 8h 6c", dict(pair=hv.PAIR_TOP, kicker=0)),           # spec: kickers J, 8, 6
    # a deuce in a kicker place the board leaves empty plays
    ("Kh 2s", "Kc 7d 3h", dict(pair=hv.PAIR_TOP, kicker=10)),             # spec
    ("2d Qh", "3s 9d Qc", dict(pair=hv.PAIR_TOP, kicker=10)),            # the deuce still plays
    # a straight rank shared with the board: the straight goes through the other hole card
    ("4s 7s", "3h 6d 4c Kh 5s", dict(made=hv.MADE_STRAIGHT, board_plays=False)),  # seven plays
    ("Qd 6h", "6c 8s 9h Td 7d", dict(air=True, made=None, pair=None, board_plays=True)),
    ("2s 3h", "4c 5c 6c 7c 9d", dict(made=hv.MADE_STRAIGHT)),             # spec: the 3 plays
    # An ace cannot improve the board's seven-high straight or play as a kicker.
    ("Ac Qc", "3h 7s 6h 5d 4h", dict(air=True, made=None, ace_high=False, board_plays=True)),
    ("Kh 2s", "5s 7s 9s Ts Js", dict(air=True, made=None)),               # spec: the board's flush
    # a pocket pair in a kicker place: one of the two plays
    ("8h 8s", "Qc 3c Th Qs Td", dict(air=True, pair=None, two_overcards=False, board_plays=False)),
])
def test_playing_cards(hole, board, expect):
    f = facts(hole, board)
    assert {k: getattr(f, k) for k in expect} == expect


# ── The paired rank ──────────────────────────────────────────────────────────────────────────

@pytest.mark.parametrize("hole, board, pair, made", [   # spec examples of pair kind and made hand
    ("Kh 9d", "Kc 7c 2s", hv.PAIR_TOP, None),
    ("Ah 7c", "Kc Ks 7d", hv.PAIR_MIDDLE, None),
    ("Kh Td", "Kc Ks 7d", None, hv.MADE_TRIPS),
    ("Ah Td", "Kc Kd 7s 7h As", hv.PAIR_TOP, None),
    ("Qh Td", "Qc 7d 7s Kh Kd", hv.PAIR_MIDDLE, None),
    ("Qh Td", "Qc 2d 2s Kh Kd", hv.PAIR_MIDDLE, None),
    ("5h 4d", "5c 2d 2s Kh Kd", hv.PAIR_MIDDLE, None),
    ("9h 9d", "Kc Kd 2s 2h", hv.PAIR_MIDDLE, None),
    ("Ah Ad", "7c 7d 7s", hv.PAIR_OVER, None),
    ("Kh Qd", "7c 7d 7s Ks", hv.PAIR_TOP, None),
    ("Ah Ad", "7c 7d 7s Kh Kd", hv.PAIR_OVER, None),
    ("Ks Qd", "7c 7d 7s Kh Kd", None, hv.MADE_FULL_HOUSE),
    ("Kh 7d", "Kc 7c 2s", None, hv.MADE_TWO_PAIR),
    ("Kh 7d", "Kc Ks 7c", None, hv.MADE_FULL_HOUSE),
    ("Th Tc", "2h Td 5d 5c", None, hv.MADE_FULL_HOUSE),  # set plus a pair on the turn
])
def test_paired_rank(hole, board, pair, made):
    f = facts(hole, board)
    assert (f.pair, f.made) == (pair, made)


# ── Pair kind by place among distinct board ranks ──────────────────────────────────────────

@pytest.mark.parametrize("hole, board, pair", [
    ("6d 5c", "5s 9d 4d", hv.PAIR_MIDDLE),
    ("5h 8d", "5c 3d Kh", hv.PAIR_MIDDLE),
    ("Ad 2c", "Kh Ks 2d", hv.PAIR_MIDDLE),
    ("Ad 2c", "Kh 3s 2d", hv.PAIR_LOW),
    ("7c Kc", "Qd Qs 7s", hv.PAIR_MIDDLE),    # both queens count as one rank
    ("Ad 8s", "4h 8c Ks", hv.PAIR_MIDDLE),    # one higher card
    ("5c 5d", "8s 2d 4c", hv.PAIR_MIDDLE),
    ("5d 5c", "2h 4h Kc", hv.PAIR_MIDDLE),
    ("3h 3c", "Kh 2d 2s", hv.PAIR_MIDDLE),
    ("3h 3c", "Kh 4d 2s", hv.PAIR_LOW),
    ("5d 5s", "9h 2h 9c", hv.PAIR_MIDDLE),    # pocket below a paired rank
    ("7s 7c", "Kd 3s 4d", hv.PAIR_MIDDLE),    # pocket above two singletons
    # other places
    ("Jh Js", "Qc 5d Ts", hv.PAIR_MIDDLE),    # pocket just below the top card
    ("9h 9d", "Kc Kd 2s 2h Qc", hv.PAIR_LOW),  # spec (third place)
    ("2h 2d", "7c 7d 7s", hv.PAIR_MIDDLE),    # one distinct board rank
    ("6h 6d", "7c 7d 7s", hv.PAIR_MIDDLE),    # built: one distinct board rank, sixes
])
def test_pair_kind(hole, board, pair):
    assert facts(hole, board).pair == pair


# ── Plays as high card: ace high and two overcards ─────────────────────────────────────────
# A playing hole card is an overcard when it is above every board rank that is on the board
# once; on a board with no such rank (trips, quads, two pair) every playing hole card counts.
# A quads board leaves room for just one kicker.

@pytest.mark.parametrize("hole, board, ace_high, two_over", [
    ("4c Jd", "8s 8d 8c 8h", False, False),     # only the jack plays
    ("4c Jd", "8s 8d 8c", False, True),         # trips leave two kicker slots
    ("4c Jd", "8s 8d 8c 8h Qh", False, False),  # the queen replaces the jack
    ("2d 5c", "3s 3d 3h", False, True),      # built: trips flop, both play
    ("4d 2c", "6s 6c 6h", False, True),      # built: trips flop, both play
    ("Th Qh", "3s 3c 6h 9s 9d", False, False),  # only the queen plays
    ("5c Ad", "Td Tc 4s Ks 4h", True, False),   # ace kicker improves the board
    ("2c 3d", "Kh Ks 7c 7d", False, False),  # spec: only the 3 plays
    ("Ah Kd", "Qs 7c 2h", True, True),       # built
    ("Ah 5d", "Ks 7c 2h", True, False),      # built: the 5 is under the king
])
def test_plays_as_high_card(hole, board, ace_high, two_over):
    f = facts(hole, board)
    assert f.air and (f.ace_high, f.two_overcards) == (ace_high, two_over)


def test_board_plays_when_no_five_card_selection_beats_the_board():
    # An independent rank check against every five-card choice also catches
    # ties where a hole card can substitute for a board card.
    rng = random.Random(3)
    for _ in range(500):
        cards = rng.sample(DECK, 7)
        hole, board = cards[:2], cards[2:]
        best = max(hv._score(five) for five in itertools.combinations(cards, 5))
        shared = best == hv._score(tuple(board))
        assert hv.hand_facts(hole, board).board_plays is shared
        assert (hv.category_info("river", hv.category(hole, board))["key"] == "board_plays") is shared


# ── Straight draw: the ranks that give a higher straight than the board's ───────────────────
# Every rank whose card gives the player a higher straight than it gives the board alone
# counts; a draw whose best straight is under the board's one-card straight is no draw. Not
# checked against Hand2Note's output beyond the spec's examples.

@pytest.mark.parametrize("hole, board, outs", [
    ("Qd 6h", "6c 8s 9h Td", 1),    # a jack makes a private straight, a seven plays on the board
    ("2s 9h", "4h 3s 5h 7h", 0),    # built: the ace's wheel is under the board's 7-high with a 6
    # A deuce makes a six-high straight with our three. The draw rule excludes
    # that lower run because a seven would give the board an eight-high straight.
    ("3c Qd", "4d 5h 6c 8s", 0),
    ("Js 2h", "6h 7h 9c Td", 1),    # an eight gives the player a jack-high straight
    ("2c 3d", "7h 8s 9d Tc", 0),    # spec
    ("9c 8d", "Th 7s 2d", 2),       # spec
])
def test_straight_draw(hole, board, outs):
    assert facts(hole, board).straight_draw == outs


def test_no_straight_draw_when_every_hole_rank_is_a_board_rank():
    """Built: every turn rank pattern whose hole ranks are all board ranks has no straight
    draw (no completing rank can make the hole cards play in a straight)."""
    for board in itertools.combinations(range(2, 15), 4):
        b = list(zip(board, "shsh"))  # clubs and diamonds are free for either hole rank
        for hole in itertools.combinations_with_replacement(board, 2):
            h = [(hole[0], "c"), (hole[1], "d")]
            assert hv.hand_facts(h, b).straight_draw == 0, (h, b)


# ── Short boards compared by their real cards: a deuce in an empty place plays ──────────────

def test_a_deuce_in_an_empty_place_plays():
    # Two pair or quads leave one empty kicker slot on the turn. One deuce plays
    # there, which rules out both a pair and two overcards.
    f = facts("2c 2d", "Kh Ks 7c 7d")
    assert (f.air, f.two_overcards, f.pair, f.made) == (True, False, None, None)
    assert hv.category("2c 2d".split(), "Kh Ks 7c 7d".split()) == 14
    f = facts("2c 3d", "Kh Ks 7c 7d")                                   # spec
    assert (f.air, f.two_overcards) == (True, False)
    f = facts("2c 2d", "6c 6h 6d 6s")                                   # built, quads board
    assert (f.air, f.two_overcards) == (True, False)
    assert hv.category("2c 2d".split(), "6c 6h 6d 6s".split()) == 14


# ── Top pair whose kicker does not play ──────────────────────────────────────────────────────

def test_top_pair_kicker_zero_rows():
    for board in ("3s 9d Qc 7c", "3s 9d Qc 7c Js"):
        assert facts("2d Qh", board).kicker == 0
        assert hv.category("2d Qh".split(), board.split()) == 6


def test_flop_top_pair_always_has_a_playing_kicker():
    """Every flop rank pattern (suits spread so no flush): a top pair has kicker > 0, so the
    flop's 'top pair, kicker 0' case is never reached with distinct cards."""
    suits = "cdhs"
    for hole in itertools.combinations_with_replacement(range(2, 15), 2):
        for board in itertools.combinations_with_replacement(range(2, 15), 3):
            ranks = list(hole) + list(board)
            if max(ranks.count(r) for r in ranks) > 4:
                continue
            group = {r: g for g, r in enumerate(dict.fromkeys(ranks))}
            seen: dict[int, int] = {}
            cards = []
            for r in ranks:
                cards.append((r, suits[(group[r] + seen.get(r, 0)) % 4]))
                seen[r] = seen.get(r, 0) + 1
            f = hv.hand_facts(cards[:2], cards[2:])
            if f.pair == hv.PAIR_TOP:
                assert f.kicker > 0, cards
