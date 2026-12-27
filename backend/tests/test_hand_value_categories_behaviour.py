"""Behaviour of the hand-value categories and board categories (app.hand_value).

Example-based: every test feeds hole cards and a board to the public functions and checks the
category, the board textures or the draw facts a user sees in the stat popup's Range and
Boards tabs and in the Reports' hand-value splits. Names, order, keys and weak flags are part
of the behaviour (the indexes are stored per hand); colours and tooltip texts are not tested.
"""

import pytest

from app.hand_value import (
    BOARD_CATEGORIES,
    OTHER,
    STREET_CATEGORIES,
    board_categories,
    category_bit,
    mask_categories,
    categories,
    category,
    category_info,
    hand_facts,
    is_weak,
    weak_pct,
)

STREET_BY_LEN = {3: "flop", 4: "turn", 5: "river"}


def _cards(s: str) -> list[str]:
    s = s.replace(" ", "")
    return [s[i:i + 2] for i in range(0, len(s), 2)]


def _label(hole: str, board: str) -> str:
    b = _cards(board)
    street = STREET_BY_LEN[len(b)]
    return category_info(street, category(_cards(hole), b))["label"]


def _textures(board: str, street: str | None = None) -> set[str]:
    b = _cards(board)
    st = street or STREET_BY_LEN[len(b)]
    return {BOARD_CATEGORIES[st][i].label for i in board_categories(b, street)}


# --- the lists themselves -----------------------------------------------------------------

def test_strength_keys_and_order_fit_each_street_mask():
    made = ["full_house_plus", "flush", "straight", "three_kind", "two_pair", "overpair",
            "top_pair", "middle_pair", "lower_pair"]
    draws = ["combo_draw", "flush_draw", "open_draw", "inside_draw"]
    high = ["unpaired_ace", "high_card"]
    assert STREET_CATEGORIES["flop"] == STREET_CATEGORIES["turn"]
    assert [r.key for r in STREET_CATEGORIES["flop"]] == made + draws + high
    assert [r.key for r in STREET_CATEGORIES["river"]] == (
        made + ["nut_flush_blocker", "busted_draw"] + high + ["board_plays"])
    for st, rows in STREET_CATEGORIES.items():
        assert [c.key for c in rows if not c.weak] == made[:-1] + (["board_plays"] if st == "river" else [])
        mask = (1 << len(rows)) - 1
        assert mask_categories(mask | category_bit(OTHER)) == [*range(len(rows)), OTHER]
        assert all(c.description and c.description != c.label for c in rows)


@pytest.mark.parametrize("street,old,new", [
    ("river", ["low_pair"], ["lower_pair"]),
    ("turn", ["draw_pair", "low_pair"], ["lower_pair"]),
    ("flop", ["tpwk", "tpgk"], ["top_pair"]),
    ("river", ["tpwk", "tptk"], ["top_pair"]),
    ("turn", ["set", "two_pairs_plus"],
     ["full_house_plus", "flush", "straight", "three_kind", "two_pair"]),
    ("turn", ["trash", "kq_kj_qj"], ["high_card"]),
    ("flop", ["low_pair", "low_pockets", "draw", "gutshot"],
     ["lower_pair", "combo_draw", "flush_draw", "open_draw", "inside_draw"]),
])
def test_exact_legacy_filters(street, old, new):
    from app.api.saved_spots import _situation_steps
    from app.reports.chain import CHAIN

    step = {"k": "hv", "street": street, "cats": old, "label": "Stale"}
    assert CHAIN.validate_python([step])[0].cats == new
    migrated = _situation_steps([step])
    assert migrated == [{"k": "hv", "street": street, "cats": new}]
    assert _situation_steps(migrated) == migrated


@pytest.mark.parametrize("key", ["set", "two_pairs_plus", "tpwk", "draw", "trash", "ace_high", "low_pair"])
def test_legacy_filter_cannot_silently_expand(key):
    from app.reports.chain import CHAIN

    with pytest.raises(ValueError, match="Reselect flop hand strength"):
        CHAIN.validate_python([{"k": "hv", "street": "flop", "cats": [key]}])


def test_board_texture_lists():
    """Each street has its own board texture rows, in a fixed order."""
    assert {st: [(c.key, c.label) for c in cats] for st, cats in BOARD_CATEGORIES.items()} == {
        "flop": [("rainbow", "Rainbow"), ("suited", "Suited"), ("ace_high", "Ace High"),
                 ("paired", "Paired")],
        "turn": [("rainbow", "Rainbow"), ("ace_high", "Ace High"),
                 ("third_card_to_flush", "Third Card to Flush")],
        "river": [("ace_high", "Ace High"), ("over_card", "Over Card"),
                  ("third_card_to_flush", "Third Card to Flush"),
                  ("busted_flush_draw", "Busted Flush Draw")],
    }


def test_other_row_and_weak_share():
    """'Other' is never weak; the weak share counts only the weak rows of the street."""
    assert category_info("turn", OTHER)["label"] == "Other"
    assert not is_weak("flop", OTHER)
    assert is_weak("river", 8) and not is_weak("river", 7)
    # 3 Low pair + 1 Overpair + 1 Other on the flop -> 60% weak
    assert weak_pct("flop", {8: 3, 5: 1, OTHER: 1}) == pytest.approx(60.0)
    assert weak_pct("flop", {}) is None


@pytest.mark.parametrize("hole, weak", [
    ("7h7d", True),    # under the second board rank
    ("Ac2c", True),    # bottom pair
    ("8h7s", False),   # middle pair
    ("ThTd", False),   # pocket middle pair
    ("Kd2d", False),   # two pair
])
def test_weak_cutoff_on_king_eight_deuce(hole, weak):
    index = category(_cards(hole), _cards("Kh8c2s"))
    assert is_weak("flop", index) is weak


@pytest.mark.parametrize("hole, weak", [
    ("QhJh", (True, True, False)),    # flush draw, then a flush
    ("Qh2h", (True, True, False)),    # same draw with bottom pair
    ("Qh8h", (False, False, False)),  # same draw with middle pair
])
def test_draw_does_not_change_the_weak_cutoff(hole, weak):
    values = categories(_cards(hole), _cards("Kh8s2d3h6h"))
    assert tuple(is_weak(st, values[st]) for st in ("flop", "turn", "river")) == weak


# Each example exercises a distinct way for the player's cards to matter.
# No river card can change the flop or turn classification.
@pytest.mark.parametrize("hole,board,label", [
    ("JsJh", "JdJc9d", "Full house or better"),
    ("JsJh", "Jd9c9d", "Full house or better"),
    ("JsTs", "KsQs9s", "Full house or better"),
    ("JsTs", "KsQs8s", "Flush"),
    ("JsTs", "KsQs9h", "Straight"),
    ("JsJh", "Jd8c9d", "Three of a kind"),
    ("JsTh", "JdJc9d", "Three of a kind"),
    ("JsTh", "JdTc9d", "Two pair"),
    ("JsJh", "Td9c8d", "Overpair"),
    ("JsTh", "Jd9c8d", "Top pair"),
    ("Js2h", "Jd9c8d", "Top pair"),
    ("JsTh", "KdJc9d", "Middle pair"),
    ("JsJh", "Kd9c8d", "Middle pair"),
    ("JsJh", "KdQc8d", "Low pair"),
    ("JsTs", "KsQsTc", "Low pair"),
    ("JsTs", "KsQs2d", "Combo draw"),
    ("AsTs", "KsQs2d", "Combo draw"),
    ("AsTs", "Ks7s2d", "Flush draw"),
    ("JsTh", "KsQs2d", "Two-way straight draw"),
    ("JsTh", "Kd9h7s", "Two-way straight draw"),  # 8 or Q
    ("AsTh", "KsQs2d", "Gutshot"),
    ("Ah2d", "3h4s9cKd", "Gutshot"),
    ("AsTh", "Ks7s2d", "Ace high"),
    ("JsTh", "Ks7s2d", "High card"),
    ("AsTd", "Ks7s2d4s9c", "Nut flush blocker"),
    ("KsTd", "As7s2d4s9c", "Nut flush blocker"),
    ("QsTd", "As7s2d4s9c", "Missed draw"),  # three spades on the turn plus Qs
    ("Ks7d", "As7s2d4s9c", "Low pair"),
    ("AsTd", "KsQs2d4s9c", "Nut flush blocker"),  # also missed a gutshot
    ("AsTd", "KsQs2d4c9c", "Missed draw"),
    ("AsTs", "Ks7s2d4c9c", "Missed draw"),
    ("AsTs", "Ks7s2d4cTc", "Middle pair"),
    ("AsTs", "Ks7s2d4c9s", "Flush"),
    ("AsTs", "Kd7h2d4c9c", "Ace high"),
    ("Ac4h", "5d5s7s7c2c", "Ace high"),
    ("Jh4h", "5d5s7s7c2c", "High card"),
    ("Jh4h", "5d5s7s7cKc", "Board plays"),
    ("AsTs", "KdKhQdQcQs", "Board plays"),
    ("As2s", "8d7d9hTdJs", "Board plays"),
    ("Qs2s", "8d7d9hTdJs", "Straight"),
])
def test_strength(hole, board, label):
    assert _label(hole, board) == label
    assert _label(hole[2:] + hole[:2], board) == label


def test_categories_for_every_dealt_street():
    assert categories(_cards("KhAd"), _cards("Kc7c2s3dJh")) == {"flop": 6, "turn": 6, "river": 6}
    assert categories(_cards("KhAd"), _cards("Kc7c2s")) == {"flop": 6}
    assert categories(_cards("KhAd"), []) == {}


def test_bad_input_is_rejected():
    """A wrong number of cards raises ValueError."""
    with pytest.raises(ValueError):
        category(["Ah"], ["Kd", "7c", "2s"])
    with pytest.raises(ValueError):
        category(["Ah", "Kd"], ["7c", "2s"])


# --- draw facts -----------------------------------------------------------------------------

FLUSH_DRAW = [
    ("KsQs", "As7s2d", True),     # two suited hole cards, two of the suit on the board
    ("AhJh", "Th7h2c", True),
    ("9h8h", "Kh4h2c", True),     # a low flush draw is still a flush draw
    ("5hAc", "Kh7h2h", True),     # one heart in hand, three on the board
    ("Ac9d", "Kh7h2c", False),    # no heart in hand
    ("Ts9s", "5s8hKd", False),    # three to a suit (a backdoor draw) is no draw
    ("9hAc", "Kh7h2c", False),
]


def test_flush_draw():
    """A flush draw: four to a suit with a hole card among them."""
    wrong = [(hole, board, expected, got) for hole, board, expected in FLUSH_DRAW
             if (got := hand_facts(_cards(hole), _cards(board)).has_flush_draw) != expected]
    assert wrong == []


STRAIGHT_DRAW_RANKS = [
    ("9c8d", "Th7s2d", 2),     # open-ended: J or 6
    ("Tc6d", "9h7s2d", 1),     # gutshot: 8
    ("2c3d", "7h8s9dTc", 0),   # the best completing rank also completes the board's straight
    ("7c7d", "9h7s6d", 0),     # set: no straight draw counted
    ("9h9d", "Th8c2s7d", 2),
    ("2c3d", "4h5s6d", 0),     # already a straight
]


def test_straight_draw_ranks():
    """Number of ranks that complete a straight that beats the board's own straight."""
    wrong = [(hole, board, ranks, got) for hole, board, ranks in STRAIGHT_DRAW_RANKS
             if (got := hand_facts(_cards(hole), _cards(board)).straight_draw) != ranks]
    assert wrong == []


def test_no_draws_on_the_river():
    """The river has no draws."""
    f = hand_facts(_cards("9h8h"), _cards("Kh4h2c3d7s"))
    assert (f.has_flush_draw, f.straight_draw) == (False, 0)


def test_flush_and_straight_draw_together_are_a_draw():
    """A flush draw with an open-ended straight draw has both facts and is the Combo draw row."""
    f = hand_facts(_cards("2h3h"), _cards("4h5h9c"))
    assert f.has_flush_draw and f.open_straight_draw
    assert _label("2h3h", "4h5h9c") == "Combo draw"


# --- board textures -------------------------------------------------------------------------

FLOP_TEXTURES = [
    ("Kh7d2c", {"Rainbow"}),
    ("Kh7h2h", {"Suited"}),
    ("KhKd7c", {"Rainbow", "Paired"}),
    ("7h7d7c", {"Rainbow"}),                  # trips are not 'Paired'
    ("AhAd7h", {"Ace High", "Paired"}),
]


def test_flop_textures():
    """Flop textures are not exclusive."""
    wrong = [(board, expected, got) for board, expected in FLOP_TEXTURES
             if (got := _textures(board)) != expected]
    assert wrong == []


TURN_TEXTURES = [
    ("Kh7h2c3h", {"Third Card to Flush"}),
    ("Kh7h2h3h", set()),                      # the fourth heart is not the third
    ("Ah7d2c3s", {"Rainbow", "Ace High"}),
]


def test_turn_textures():
    """Turn textures."""
    wrong = [(board, expected, got) for board, expected in TURN_TEXTURES
             if (got := _textures(board)) != expected]
    assert wrong == []


RIVER_TEXTURES = [
    ("Kh7d2cQsAd", {"Ace High", "Over Card"}),
    ("Kh7d2cQsKd", set()),                          # equal to the top card is no over card
    ("Kh7h2cQsJd", {"Busted Flush Draw"}),          # two-tone flop, no third heart
    ("Kh7h2cQhJs", set()),                          # the turn completed three hearts
    ("Kh7d2cQhJs", {"Busted Flush Draw"}),          # rainbow flop, turn repeats a suit
    ("Kh7d2cQhJh", {"Third Card to Flush"}),
]


def test_river_textures():
    """River textures, including the busted flush draw."""
    wrong = [(board, expected, got) for board, expected in RIVER_TEXTURES
             if (got := _textures(board)) != expected]
    assert wrong == []


def test_texture_street_can_be_chosen():
    """An explicit street reads that street's cards; a too-short board has no textures."""
    assert _textures("Kh7d2cQsAd", "flop") == {"Rainbow"}
    assert board_categories(_cards("Kh7d2c"), "turn") == []
