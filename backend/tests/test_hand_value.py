"""Street strength, runouts, mask encoding and board textures."""

from datetime import datetime
from decimal import Decimal

import pytest

from app.hand_value import (
    BOARD_CATEGORIES,
    MADE_FULL_HOUSE,
    MADE_TRIPS,
    OTHER,
    OTHER_BIT,
    PAIR_OVER,
    STREET_CATEGORIES,
    board_categories,
    category,
    category_info,
    classify_boards_for_player,
    classify_for_player,
    hand_facts,
    parse_card,
    apply_hand_values,
    category_bit,
    hv_mask,
    mask_categories,
)
from app.parsers.common import ParsedHand


def _idx(street: str, label: str) -> int:
    if label == "Other":
        return OTHER
    labels = [c.label for c in STREET_CATEGORIES[street]]
    return labels.index(label)


def _cards(s: str) -> list[str]:
    s = s.replace(" ", "")
    return [s[i:i + 2] for i in range(0, len(s), 2)]


def _cat(hole: str, board: str) -> str:
    b = _cards(board)
    street = {3: "flop", 4: "turn", 5: "river"}[len(b)]
    return category_info(street, category(_cards(hole), b))["label"]


def test_parse_card():
    assert parse_card("Ah") == (14, "h")
    assert parse_card("10d") == (10, "d")
    assert parse_card("tS") == (10, "s")
    with pytest.raises(ValueError):
        parse_card("1x")


def _facts(hole: str, board: str):
    return hand_facts(_cards(hole), _cards(board))


def test_kicker_index_examples():
    assert _facts("AhKd", "Kc7s2d").kicker == 1
    assert _facts("AhQd", "Ac7s2d").kicker == 2
    assert _facts("Kh9d", "Kc7s2d").kicker >= 3


def test_flush_draw_with_one_hole_card():
    # 5h Ac on Kh 7h 2h: four hearts with the 5h, a flush draw
    assert _facts("5hAc", "Kh7h2h").has_flush_draw


@pytest.mark.parametrize("hole,board", [
    ("As5s", "Ks8d2c7h"),   # turn, three spades
    ("Ks5s", "Qs8d2c7h"),
    ("Ac9d", "Kh7h2c"),     # hearts not one of hero's suits
    ("9hAc", "Kh7h2c"),     # three hearts with the 9h
    ("Ts9s", "5s8hKd"),     # flop, three spades
])
def test_three_to_a_suit_is_no_draw(hole, board):
    f = _facts(hole, board)
    assert not f.has_flush_draw and not f.any_draw


def test_no_draws_on_river():
    f = _facts("9h8h", "Kh4h2c3d7s")
    assert not f.any_draw and not f.has_flush_draw


def test_overpair_on_trips_board_is_not_full_house():
    f = _facts("AhAd", "7c7d7s")
    assert f.pair == PAIR_OVER and f.made is None
    assert _cat("AhAd", "7c7d7s") == "Overpair"
    assert _facts("KhTd", "KcKs7d").made == MADE_TRIPS


def test_full_house_with_both_hole_cards():
    assert _facts("Kh7d", "KcKs7c").made == MADE_FULL_HOUSE
    assert _cat("Kh7d", "KcKs7c") == "Full house or better"


def _boards(street: str, board: str) -> set[str]:
    return {BOARD_CATEGORIES[street][i].label for i in board_categories(_cards(board), street)}


@pytest.mark.parametrize("board,expected", [
    ("Kh7d2c", {"Rainbow"}),
    ("Kh7h2h", {"Suited"}),
    ("Kh7h2c", set()),                   # two-tone: neither
    ("AhKd2c", {"Rainbow", "Ace High"}),
    ("KhKd7c", {"Rainbow", "Paired"}),
    ("7h7d7c", {"Rainbow"}),             # trips are not "Paired"
    ("AhAd7h", {"Ace High", "Paired"}),
])
def test_flop_board_categories(board, expected):
    assert _boards("flop", board) == expected


@pytest.mark.parametrize("board,expected", [
    ("Kh7d2c3s", {"Rainbow"}),
    ("Kh7h2c3h", {"Third Card to Flush"}),
    ("Kh7h2h3h", set()),                 # 4-flush: turn suit was 3 times on the flop
    ("Ah7d2c3d", {"Ace High"}),
])
def test_turn_board_categories(board, expected):
    assert _boards("turn", board) == expected


@pytest.mark.parametrize("board,expected", [
    ("Kh7d2cQsAd", {"Ace High", "Over Card"}),
    ("Kh7d2cQsKd", set()),               # equal to the top card is not an over card
    ("Kh7d2cQhJh", {"Third Card to Flush"}),
    ("Kh7h2cQhJh", set()),               # river suit already three times
    ("9h7d2s3s4s", {"Third Card to Flush"}),
    ("9h7d2c3sTc", {"Over Card"}),
    # Busted Flush Draw (Hand2Note 4.1.261): two-tone flop, no flush completed
    ("Kh7h2cQsJd", {"Busted Flush Draw"}),
    ("Kh7h2cQdAs", {"Ace High", "Over Card", "Busted Flush Draw"}),
    ("Kh7h2cQhJs", set()),               # turn is the third heart: draw hit on the turn
    ("Kh7h2cQsJh", {"Third Card to Flush"}),   # river is the third heart
    ("Kh7d2cQhJs", {"Busted Flush Draw"}),   # backdoor: rainbow flop, turn pairs a flop suit
    ("Kh7d2cQhJh", {"Third Card to Flush"}),   # backdoor completed by the river
    ("Kh7h2hQsJd", set()),               # one-suit flop is not "exactly two of one suit"
])
def test_river_board_categories(board, expected):
    assert _boards("river", board) == expected


def test_board_categories_default_street_and_short_board():
    assert board_categories(_cards("Kh7d2c")) == [0]
    assert board_categories(_cards("Kh7d2c"), "turn") == []


# --- classify_for_player ----------------------------------------------------

def _hand(actions: dict[str, list[tuple[str, str]]], board: dict, cards: dict,
          extra_boards=None) -> ParsedHand:
    abs_ = {s: [{"username": u, "action": a, "amount": Decimal("0"), "is_all_in": False,
                 "order": i} for i, (u, a) in enumerate(actions.get(s, []))]
            for s in ("preflop", "flop", "turn", "river")}
    names = list(dict.fromkeys([u for acts in actions.values() for u, _ in acts] + list(cards)))
    return ParsedHand(
        hand_id="T1", site_id=1, played_at=datetime(2026, 1, 1), game_type="NLHE",
        game_mode="", stakes="0.05/0.10", sb_amount=Decimal("0.05"),
        bb_amount=Decimal("0.10"), table_name="t", table_size=6, button_seat=1,
        seats=[{"username": u, "seat": i + 1} for i, u in enumerate(names)],
        actions_by_street=abs_, board_cards=board, hero_cards=cards,
        uncalled_returns={}, collected={}, total_rake=Decimal("0"),
        total_jackpot=Decimal("0"), went_to_showdown_players=set(), in_showdown=False,
        sb_player=None, bb_player=None, raw_text="", extra_boards=extra_boards or [],
        rit_boards=1 + len(extra_boards or []),
    )


FULL_BOARD = {"flop": ["Kc", "7c", "2s"], "turn": ["3d"], "river": ["Jh"]}


def test_classify_player_who_saw_every_street():
    p = _hand({"preflop": [("Hero", "raise"), ("V", "call")],
               "flop": [("V", "check"), ("Hero", "bet"), ("V", "call")],
               "turn": [("V", "check"), ("Hero", "check")],
               "river": [("V", "check"), ("Hero", "check")]},
              FULL_BOARD, {"Hero": ("Kh", "Ad"), "V": ("9h", "8h")})
    assert classify_for_player(p, "Hero") == {
        "hv_flop": _idx("flop", "Top pair"), "hv_turn": _idx("turn", "Top pair"),
        "hv_river": _idx("river", "Top pair")}
    assert classify_for_player(p, "V") == {
        "hv_flop": _idx("flop", "High card"), "hv_turn": _idx("turn", "High card"),
        "hv_river": _idx("river", "High card")}


def test_classify_player_who_folded_on_the_turn():
    p = _hand({"preflop": [("Hero", "raise"), ("V", "call")],
               "flop": [("V", "check"), ("Hero", "bet"), ("V", "call")],
               "turn": [("V", "bet"), ("Hero", "fold")]},
              {"flop": ["Kc", "7c", "2s"], "turn": ["3d"], "river": []},
              {"Hero": ("Kh", "9d")})
    assert classify_for_player(p, "Hero") == {
        "hv_flop": _idx("flop", "Top pair"), "hv_turn": _idx("turn", "Top pair"), "hv_river": None}


def test_classify_player_who_folded_on_the_flop():
    p = _hand({"preflop": [("Hero", "raise"), ("V", "call")],
               "flop": [("V", "bet"), ("Hero", "fold")]},
              {"flop": ["Kc", "7c", "2s"], "turn": [], "river": []},
              {"Hero": ("Jh", "9d")})
    assert classify_for_player(p, "Hero") == {
        "hv_flop": _idx("flop", "High card"), "hv_turn": None, "hv_river": None}


def test_classify_preflop_fold_and_unknown_cards():
    p = _hand({"preflop": [("Hero", "fold"), ("V", "raise")]}, FULL_BOARD,
              {"Hero": ("Kh", "Ad")})
    assert classify_for_player(p, "Hero") == {"hv_flop": None, "hv_turn": None, "hv_river": None}
    assert classify_for_player(p, "V") == {"hv_flop": None, "hv_turn": None, "hv_river": None}


def test_board_plays_even_without_river_action():
    board = {"flop": ["As", "Ah", "Ad"], "turn": ["Ac"], "river": ["Ks"]}
    allin = _hand({"preflop": [("Hero", "raise"), ("V", "call")]}, board,
                  {"Hero": ("Qh", "Qd")})
    assert classify_for_player(allin, "Hero")["hv_river"] == _idx("river", "Board plays")


def test_preflop_allin_run_out_is_classified_on_every_street():
    p = _hand({"preflop": [("Hero", "raise"), ("V", "call")]}, FULL_BOARD,
              {"Hero": ("Kh", "Ad"), "V": ("9h", "8h")})
    assert classify_for_player(p, "Hero") == {
        "hv_flop": _idx("flop", "Top pair"), "hv_turn": _idx("turn", "Top pair"),
        "hv_river": _idx("river", "Top pair")}
    assert classify_for_player(p, "V") == {
        "hv_flop": _idx("flop", "High card"), "hv_turn": _idx("turn", "High card"),
        "hv_river": _idx("river", "High card")}


def test_flop_allin_run_out_is_classified_on_turn_and_river():
    p = _hand({"preflop": [("Hero", "raise"), ("V", "call")],
               "flop": [("V", "check"), ("Hero", "bet"), ("V", "call")]},
              FULL_BOARD, {"Hero": ("Kh", "Ad")})
    assert classify_for_player(p, "Hero") == {
        "hv_flop": _idx("flop", "Top pair"), "hv_turn": _idx("turn", "Top pair"),
        "hv_river": _idx("river", "Top pair")}


def test_turn_allin_run_out_is_classified_on_the_river():
    p = _hand({"preflop": [("Hero", "raise"), ("V", "call")],
               "flop": [("V", "check"), ("Hero", "check")],
               "turn": [("V", "bet"), ("Hero", "call")]},
              FULL_BOARD, {"Hero": ("Kh", "9d")})
    assert classify_for_player(p, "Hero") == {
        "hv_flop": _idx("flop", "Top pair"), "hv_turn": _idx("turn", "Top pair"),
        "hv_river": _idx("river", "Top pair")}


def test_uncontested_pot_with_a_full_board_stops_at_the_last_action():
    # The villain folds the flop: no run-out (one player left), so the turn and river cards a
    # history might list get no category (Hand2Note: no all-in, the hand value stops at the
    # last street of the hand progress)
    p = _hand({"preflop": [("Hero", "raise"), ("V", "call")],
               "flop": [("V", "check"), ("Hero", "bet"), ("V", "fold")]},
              FULL_BOARD, {"Hero": ("Kh", "Ad")})
    assert classify_for_player(p, "Hero") == {
        "hv_flop": _idx("flop", "Top pair"), "hv_turn": None, "hv_river": None}


def test_run_out_that_stops_before_the_river_is_not_classified():
    # A board that stops at the turn (a cash-out): the player's hand value only reaches the last
    # street of the hand progress (Hand2Note shows none without a river card), so the turn has none
    p = _hand({"preflop": [("Hero", "raise"), ("V", "call")],
               "flop": [("V", "check"), ("Hero", "bet"), ("V", "call")]},
              {"flop": ["Kc", "7c", "2s"], "turn": ["3d"], "river": []}, {"Hero": ("Kh", "Ad")})
    assert classify_for_player(p, "Hero") == {
        "hv_flop": _idx("flop", "Top pair"), "hv_turn": None, "hv_river": None}


def test_folded_player_gets_nothing_after_the_fold_street_of_a_run_out():
    # V folds the flop, Hero and W run it out: V's last seen street stays the flop
    p = _hand({"preflop": [("Hero", "raise"), ("V", "call"), ("W", "call")],
               "flop": [("Hero", "bet"), ("V", "fold"), ("W", "call")]},
              FULL_BOARD, {"Hero": ("Kh", "Ad"), "V": ("Jd", "Td"), "W": ("7h", "7s")})
    assert classify_for_player(p, "V") == {
        "hv_flop": _idx("flop", "High card"), "hv_turn": None, "hv_river": None}
    assert classify_for_player(p, "W")["hv_river"] == _idx("river", "Three of a kind")
    # a preflop fold: no value at all, the run-out of the others included
    q = _hand({"preflop": [("V", "fold"), ("Hero", "raise"), ("W", "call")]},
              FULL_BOARD, {"V": ("Kh", "Ad")})
    assert classify_for_player(q, "V") == {"hv_flop": None, "hv_turn": None, "hv_river": None}


def test_side_pot_street_without_the_all_in_player_is_classified():
    # Hero all-in preflop, V and W keep betting on the flop and run the rest out: every street
    side = _hand({"preflop": [("Hero", "raise"), ("V", "call"), ("W", "call")],
                  "flop": [("V", "bet"), ("W", "call")]},
                 {"flop": ["Ks", "7h", "2d"], "turn": ["4c"], "river": ["9s"]},
                 {"Hero": ("Qh", "Qd")})
    hv = classify_for_player(side, "Hero")
    assert None not in hv.values()


def test_classify_run_it_twice_boards():
    board = {"flop": ["Kc", "7c", "2s"], "turn": ["3d"], "river": ["Jh"]}
    p = _hand({"preflop": [("Hero", "raise"), ("V", "call")],
               "flop": [("V", "bet"), ("Hero", "raise"), ("V", "call")]},
              board, {"Hero": ("Kh", "Ad")},
              extra_boards=[{"flop": [], "turn": ["Ah"], "river": ["9c"]}])
    first, second = classify_boards_for_player(p, "Hero")
    assert first == classify_for_player(p, "Hero")
    assert first["hv_flop"] == _idx("flop", "Top pair")
    assert second["hv_flop"] == first["hv_flop"]       # shared flop
    # Each board is classified on its own run-out (Hand2Note shows one category set per board)
    assert first["hv_turn"] == _idx("turn", "Top pair") and first["hv_river"] == _idx("river", "Top pair")
    assert second["hv_turn"] == _idx("turn", "Two pair")
    assert second["hv_river"] == _idx("river", "Two pair")


def test_classify_bad_cards_yield_none():
    p = _hand({"preflop": [("Hero", "call")]}, FULL_BOARD, {"Hero": ("Kh", "??")})
    assert classify_for_player(p, "Hero") == {"hv_flop": None, "hv_turn": None, "hv_river": None}
    dup = _hand({"preflop": [("Hero", "call")]}, FULL_BOARD, {"Hero": ("Kc", "Ad")})
    assert classify_for_player(dup, "Hero") == {"hv_flop": None, "hv_turn": None, "hv_river": None}


def test_apply_hand_values_fills_every_player():
    p = _hand({"preflop": [("Hero", "raise"), ("V", "call"), ("X", "fold")],
               "flop": [("V", "check"), ("Hero", "bet"), ("V", "fold")]},
              {"flop": ["Kc", "7c", "2s"], "turn": [], "river": []},
              {"Hero": ("Kh", "Ad")})
    stats = {"Hero": {"vpip": True}, "V": {}, "X": {}}
    apply_hand_values(p, stats)
    top = _idx("flop", "Top pair")
    assert stats["Hero"] == {"vpip": True, "hv_flop": top, "hv_turn": None, "hv_river": None,
                             "hvm_flop": 1 << top, "hvm_turn": None, "hvm_river": None}
    assert stats["V"] == stats["X"] == {"hv_flop": None, "hv_turn": None, "hv_river": None,
                                        "hvm_flop": None, "hvm_turn": None, "hvm_river": None}


def test_board_masks_hold_every_board_and_other():
    # A filter hits when any board has the requested category.
    assert category_bit(0) == 1 and category_bit(13) == 1 << 13
    assert category_bit(OTHER) == 1 << OTHER_BIT
    assert mask_categories(category_bit(OTHER) | category_bit(3) | 1) == [0, 3, OTHER]
    assert mask_categories(None) == [] and mask_categories(0) == []
    boards = [{"hv_river": 2}, {"hv_river": 2}, {"hv_river": OTHER}, {"hv_river": None}]
    assert hv_mask(boards, "river") == (1 << 2) | (1 << OTHER_BIT)
    assert hv_mask([{"hv_river": None}], "river") is None
    # run it twice from the flop: same flop category, each run-out its own
    board = {"flop": ["Kc", "7c", "2s"], "turn": ["3d"], "river": ["Jh"]}
    p = _hand({"preflop": [("Hero", "raise"), ("V", "call")],
               "flop": [("V", "bet"), ("Hero", "raise"), ("V", "call")]},
              board, {"Hero": ("Kh", "Ad")},
              extra_boards=[{"flop": [], "turn": ["Ah"], "river": ["9c"]}])
    stats = {"Hero": {}}
    apply_hand_values(p, stats)
    h = stats["Hero"]
    assert h["hv_river"] == _idx("river", "Top pair")              # first board
    assert h["hvm_flop"] == 1 << _idx("flop", "Top pair")
    assert h["hvm_river"] == (1 << _idx("river", "Top pair")) | (1 << _idx("river", "Two pair"))


def test_compute_stat_flags_writes_hv_columns():
    from pathlib import Path

    from app.parsers.ggpoker import parse_hand_history
    from app.stat_flags import compute_stat_flags

    text = (Path(__file__).parent / "fixtures" / "ggpoker" / "split_pot.txt").read_text()
    parsed = parse_hand_history(text.split("\n\n\n")[0])
    flags = compute_stat_flags(parsed)
    # Hero AhKd on Ac Kc 9h 2d 5s: two pair on every street
    assert flags["Hero"]["hv_flop"] == _idx("flop", "Two pair")
    assert flags["Hero"]["hv_turn"] == _idx("turn", "Two pair")
    assert flags["Hero"]["hv_river"] == _idx("river", "Two pair")
    assert flags["Player3"]["hv_flop"] is None  # folded preflop, cards unknown


def test_river_board_category_order():
    """Hand2Note 4.1.261's default river board categories: Ace High, Over Card, Third Card to Flush, Busted Flush Draw."""
    assert [c.label for c in BOARD_CATEGORIES["river"]] == [
        "Ace High", "Over Card", "Third Card to Flush", "Busted Flush Draw"]
