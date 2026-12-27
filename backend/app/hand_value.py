"""Hold'em hand strength, relative board value and per-street reporting."""
from __future__ import annotations

from collections import Counter
from dataclasses import dataclass
from functools import lru_cache
from typing import Callable, Mapping, Sequence

from app.parsers.common import ParsedHand

Card = tuple[int, str]
CardLike = str | Card
_Cards = tuple[Card, ...]

PAIR_OVER = "over"
PAIR_TOP = "top"
PAIR_MIDDLE = "middle"
PAIR_LOW = "low"
MADE_TWO_PAIR = "two_pair"
MADE_TRIPS = "trips"
MADE_SET = "set"
MADE_STRAIGHT = "straight"
MADE_FLUSH = "flush"
MADE_FULL_HOUSE = "full_house"
MADE_QUADS = "quads"
MADE_STRAIGHT_FLUSH = "straight_flush"

OTHER = -1
OTHER_BIT = 15
OTHER_LABEL = "Other"
OTHER_COLOR = "#ABABAB"
OTHER_DESCRIPTION = "Hands that match no other category"

_LENGTHS = {"flop": 3, "turn": 4, "river": 5}
_STREETS = {v: k for k, v in _LENGTHS.items()}
_RANKS = dict(zip("23456789TJQKA", range(2, 15)))
_RANKS["10"] = 10


def parse_card(card: str) -> Card:
    if isinstance(card, str):
        token = card.strip()
        rank = _RANKS.get(token[:-1].upper())
        if rank and token[-1].lower() in "cdhs":
            return rank, token[-1].lower()
    raise ValueError(f"bad card: {card!r}")


def _cards(seq: Sequence[CardLike]) -> _Cards:
    return tuple(c if isinstance(c, tuple) else parse_card(c) for c in seq)


@dataclass(frozen=True)
class HandFacts:
    air: bool = False
    pair: str | None = None
    pocket_pair: bool = False
    kicker: int = 0
    made: str | None = None
    straight_draw: int = 0
    ace_high: bool = False
    two_overcards: bool = False
    has_flush_draw: bool = False
    board_plays: bool = False

    @property
    def gutshot(self) -> bool:
        return self.straight_draw == 1

    @property
    def open_straight_draw(self) -> bool:
        return self.straight_draw == 2

    @property
    def strong_draw(self) -> bool:
        return self.has_flush_draw or self.open_straight_draw

    @property
    def any_draw(self) -> bool:
        return self.has_flush_draw or self.straight_draw > 0

    @property
    def two_pair_plus(self) -> bool:
        return self.made is not None

    @property
    def top_pair(self) -> bool:
        return self.pair == PAIR_TOP

    @property
    def low_pair(self) -> bool:
        return self.pair == PAIR_LOW


# A score compares lexicographically, with the five selected ranks in tiebreak
# order. Equal ranks are adjacent, and the ace in a wheel comes last.
_HIGH, _PAIR, _TWO, _THREE, _RUN, _FLUSH, _HOUSE, _FOUR, _SF = range(9)
_RUNS = tuple(tuple(range(top, top - 5, -1)) for top in range(14, 5, -1)) + ((5, 4, 3, 2, 14),)
_WINDOWS = tuple(frozenset(run) for run in _RUNS)


def _straight(ranks: set[int]) -> tuple[int, ...]:
    if len(ranks) >= 5:
        for run, window in zip(_RUNS, _WINDOWS):
            if window <= ranks:
                return run
    return ()


def _score(cards: _Cards) -> tuple[int, tuple[int, ...]]:
    """Rank five to seven cards directly by their suit and rank groups."""
    suits = Counter(s for _, s in cards)
    for suit, count in suits.items():
        if count >= 5:
            suited = sorted((r for r, s in cards if s == suit), reverse=True)
            run = _straight(set(suited))
            # Five suited cards leave too few others for quads or a full house.
            return (_SF, run) if run else (_FLUSH, tuple(suited[:5]))

    counts = Counter(r for r, _ in cards)
    groups = sorted(counts, key=lambda r: (counts[r], r), reverse=True)
    first, second = groups[:2]
    if counts[first] == 4:
        return _FOUR, (first,) * 4 + (max(groups[1:]),)
    if counts[first] == 3 and counts[second] >= 2:
        return _HOUSE, (first,) * 3 + (second,) * 2
    run = _straight(set(counts))
    if run:
        return _RUN, run
    if counts[second] == 2:
        return _TWO, (first, first, second, second, max(groups[2:]))
    kind = {3: _THREE, 2: _PAIR, 1: _HIGH}[counts[first]]
    ranks = (first,) * counts[first] + tuple(groups[1:])
    return kind, ranks[:5]


def _playing(hole: _Cards, board: _Cards, kind: int, ranks: tuple[int, ...]) -> list[int]:
    """Use board copies first, leaving just the ranks supplied by the player."""
    if kind in (_FLUSH, _SF):
        suit = Counter(s for _, s in board + hole).most_common(1)[0][0]
        return [r for r, s in hole if s == suit and r in ranks]
    needed = list(ranks)
    for r, _ in board:
        if r in needed:
            needed.remove(r)
    return needed


def _relative(kind: int, ranks: tuple[int, ...], playing: list[int]) -> tuple[str | None, int]:
    """Return a made hand or the rank of the player's own pair."""
    if not playing:
        return None, 0
    main = ranks[0]
    if kind == _THREE and main in playing:
        return (MADE_SET if playing.count(main) == 2 else MADE_TRIPS), 0
    if kind == _FOUR and main in playing:
        return MADE_QUADS, 0
    if kind == _HOUSE:
        if main in playing:
            return MADE_FULL_HOUSE, 0
        return None, ranks[-1] if ranks[-1] in playing else 0
    if kind == _TWO:
        other = ranks[2]
        if main in playing and other in playing:
            return MADE_TWO_PAIR, 0
        if other in playing:
            return None, other
    if kind in (_PAIR, _TWO) and main in playing:
        return None, main
    return {_RUN: MADE_STRAIGHT, _FLUSH: MADE_FLUSH, _SF: MADE_STRAIGHT_FLUSH}.get(kind), 0


def _straight_draw(ranks: set[int], board: set[int]) -> int:
    # Visit potential straights from highest to lowest. If the best one is
    # shared with the board, lower private completions don't count.
    outs = set()
    shared = set()
    for window in _WINDOWS:
        missing = window - ranks
        if len(missing) != 1:
            continue
        rank = next(iter(missing))
        if len(window - board) == 1:
            if not outs:
                return 0
            shared.add(rank)
        elif rank not in shared:
            outs.add(rank)
            if len(outs) == 2:
                break
    return len(outs)


@lru_cache(maxsize=2048)
def _facts(hole: _Cards, board: _Cards) -> HandFacts:
    cards = board + hole
    kind, ranks = _score(cards)
    playing = _playing(hole, board, kind, ranks)
    made, paired = _relative(kind, ranks, playing)
    public = Counter(r for r, _ in board)
    air = not made and not paired
    pair = None
    pocket = False
    kicker = 0
    if paired:
        pocket = hole[0][0] == hole[1][0]
        # Middle pairs sit below exactly one distinct board rank. For
        # pockets, a tie with a board rank also counts against them.
        above = sum(r > paired for r in public) + int(pocket and paired in public)
        if not above:
            pair = PAIR_OVER if pocket else PAIR_TOP
        elif above == 1:
            pair = PAIR_MIDDLE
        else:
            pair = PAIR_LOW
        if not pocket:
            for rank in playing:
                if rank != paired:
                    kicker = 1 + sum(r not in public for r in range(rank + 1, 15))

    ceiling = max((r for r, n in public.items() if n == 1), default=0)
    draw = 0
    flush_draw = False
    if len(board) < 5:
        suits = Counter(s for _, s in cards)
        flush_draw = any(suits[s] == 4 for _, s in hole)
        if kind < _RUN:
            draw = _straight_draw({r for r, _ in cards}, set(public))
    return HandFacts(
        air=air, pair=pair, pocket_pair=pocket, kicker=kicker, made=made,
        straight_draw=draw, ace_high=air and 14 in playing,
        two_overcards=air and len(playing) == 2 and min(playing) > ceiling,
        has_flush_draw=flush_draw, board_plays=not playing,
    )


def hand_facts(hole: Sequence[CardLike], board: Sequence[CardLike]) -> HandFacts:
    if len(hole) != 2 or len(board) not in _STREETS:
        raise ValueError("need 2 hole cards and a 3-5 card board")
    return _facts(_cards(hole), _cards(board))


@dataclass(frozen=True)
class Category:
    key: str
    label: str
    color: str
    group: str
    description: str

    @property
    def weak(self) -> bool:
        return self.group in ("draw", "nothing") or self.key == "lower_pair"


# Display order doubles as the dense storage order within one stat version.
# Filters use the keys, never these offsets. See docs/specs/HAND-STRENGTH.md.
_MADE = (
    Category("full_house_plus", "Full house or better", "#EB78BC", "two_pair_plus",
             "A full house, quads or a straight flush with a hole card in the main combination"),
    Category("flush", "Flush", "#E16999", "two_pair_plus",
             "Five cards of one suit with at least one hole card playing"),
    Category("straight", "Straight", "#DA5C7A", "two_pair_plus",
             "Five consecutive ranks with at least one hole card playing"),
    Category("three_kind", "Three of a kind", "#D9505A", "two_pair_plus",
             "A set with a pocket pair or trips with one hole card"),
    Category("two_pair", "Two pair", "#DE7453", "two_pair_plus",
             "Each hole card contributes to a different pair"),
    Category("overpair", "Overpair", "#61AE70", "top_pair",
             "A pocket pair above the highest board rank"),
    Category("top_pair", "Top pair", "#54C5AA", "top_pair",
             "A hole card pairs the highest board rank, with any kicker"),
    Category("middle_pair", "Middle pair", "#C295E3", "pair_below_top",
             "A pair below one distinct board rank, including a pocket pair between ranks"),
    Category("lower_pair", "Low pair", "#A275D1", "pair_below_top",
             "A pair below the second board rank, including pocket pairs and pairs with draws"),
)
_DRAWS = (
    Category("combo_draw", "Combo draw", "#ED9A38", "draw",
             "Both a flush draw and a straight draw, without a pair"),
    Category("flush_draw", "Flush draw", "#E3B45F", "draw",
             "Four cards of one suit, without a pair or straight draw"),
    Category("open_draw", "Two-way straight draw", "#D8C378", "draw",
             "Two different ranks complete a straight, including a double gutshot"),
    Category("inside_draw", "Gutshot", "#DED38D", "draw",
             "Only one rank completes a straight, including a run ending at an ace"),
)
_RIVER = (
    Category("nut_flush_blocker", "Nut flush blocker", "#77BFCC", "nothing",
             "On a three-flush board, holding the highest missing card of that suit without a pair"),
    Category("busted_draw", "Missed draw", "#AE966E", "nothing",
             "A turn straight or flush draw that ends without a pair or nut flush blocker"),
)
_HIGH_CARDS = (
    Category("unpaired_ace", "Ace high", "#99A4B1", "nothing",
             "An ace plays as a high card or kicker outside the draw and blocker rows"),
    Category("high_card", "High card", "#808992", "nothing",
             "Only a king or lower plays as a high card or kicker outside the draw and blocker rows"),
)
_BOARD = Category("board_plays", "Board plays", "#ABABAB", "other",
                  "The five community cards tie the best hand the player can make")

_EARLY = (*_MADE, *_DRAWS, *_HIGH_CARDS)
STREET_CATEGORIES = {
    "flop": _EARLY,
    "turn": _EARLY,
    "river": (*_MADE, *_RIVER, *_HIGH_CARDS, _BOARD),
}
CATEGORY_ROWS = {
    street: tuple((row.key, row.label, row.weak) for row in rows)
    for street, rows in STREET_CATEGORIES.items()
}
_INDEX = {
    street: {c.key: i for i, c in enumerate(rows)}
    for street, rows in STREET_CATEGORIES.items()
}
assert all(len(_INDEX[s]) == len(rows) <= OTHER_BIT for s, rows in STREET_CATEGORIES.items())

_MADE_KEYS = {
    MADE_STRAIGHT_FLUSH: "full_house_plus", MADE_QUADS: "full_house_plus",
    MADE_FULL_HOUSE: "full_house_plus", MADE_FLUSH: "flush", MADE_STRAIGHT: "straight",
    MADE_SET: "three_kind", MADE_TRIPS: "three_kind", MADE_TWO_PAIR: "two_pair",
}
_PAIR_KEYS = {
    PAIR_OVER: "overpair", PAIR_TOP: "top_pair", PAIR_MIDDLE: "middle_pair", PAIR_LOW: "lower_pair",
}


def _blocks_nut_flush(hole: _Cards, board: _Cards) -> bool:
    # Only a three-flush board lets an unpaired player block the highest flush
    # with a single hole card without actually holding a flush.
    for rank, suit in hole:
        suited = {r for r, s in board if s == suit}
        if len(suited) == 3 and all(r in suited for r in range(rank + 1, 15)):
            return True
    return False


def _strength(hole: _Cards, board: _Cards) -> str:
    f = _facts(hole, board)
    if f.made:
        return _MADE_KEYS[f.made]
    if f.pair:
        return _PAIR_KEYS[f.pair]
    if len(board) == 5:
        if f.board_plays:
            return "board_plays"
        if _blocks_nut_flush(hole, board):
            return "nut_flush_blocker"
        if _facts(hole, board[:4]).any_draw:
            return "busted_draw"
    elif f.has_flush_draw:
        return "combo_draw" if f.straight_draw else "flush_draw"
    elif f.straight_draw:
        return "open_draw" if f.open_straight_draw else "inside_draw"
    return "unpaired_ace" if f.ace_high else "high_card"


def _index(hole: _Cards, board: _Cards) -> int:
    return _INDEX[_STREETS[len(board)]][_strength(hole, board)]


# A selection of retired keys is safe only when it is a union of whole
# current rows. A single old kicker band, for example, cannot become Top pair.
_LEGACY = {
    "tpwk", "tpgk", "tptk", "set", "two_pairs_plus", "low_pair", "low_pockets",
    "draw_pair", "trash", "kq_kj_qj", "ace_high", "overcards_akj", "gutshot", "draw",
    "missed_trash", "missed_overcards", "missed_draw",
}


def strength_filter(street: str, keys: list[str]) -> list[str]:
    """Upgrade exact selections in saved spots or report requests, leaving current steps alone."""
    pending = set(keys) & _LEGACY
    if not pending:
        return keys
    current = set(keys) - pending

    def replace(old: set[str], *new: str) -> None:
        if old <= pending:
            pending.difference_update(old)
            current.update(new)

    replace({"tpwk", "tptk" if street == "river" else "tpgk"}, "top_pair")
    replace({"two_pairs_plus", "set"}, *(c.key for c in _MADE if c.group == "two_pair_plus"))
    if street == "river":
        replace({"low_pair"}, "lower_pair")
    else:
        replace({"trash", "kq_kj_qj"}, "high_card")
        draws = [c.key for c in _DRAWS]
        if street == "flop":
            replace({"ace_high", "overcards_akj"}, "unpaired_ace")
            replace({"low_pair", "low_pockets", "draw", "gutshot"}, "lower_pair", *draws)
        else:
            replace({"low_pair", "draw_pair"}, "lower_pair")
            replace({"ace_high", "overcards_akj", "draw", "gutshot"}, "unpaired_ace", *draws)
    if pending:
        raise ValueError(f"Reselect {street} hand strength. These old filters have no exact match: "
                         f"{', '.join(sorted(pending))}")
    # Unknown keys must still reach the normal step validator.
    return sorted(current, key=lambda k: _INDEX[street].get(k, OTHER_BIT))


def category(hole: Sequence[CardLike], board: Sequence[CardLike]) -> int:
    if len(hole) != 2 or len(board) not in _STREETS:
        raise ValueError("need 2 hole cards and a 3-5 card board")
    return _index(_cards(hole), _cards(board))


def categories(hole: Sequence[CardLike], board: Sequence[CardLike]) -> dict[str, int]:
    if len(hole) != 2 or len(board) > 5:
        raise ValueError("need 2 hole cards and at most 5 board cards")
    private, public = _cards(hole), _cards(board)
    return {s: _index(private, public[:n]) for s, n in _LENGTHS.items() if len(public) >= n}


def category_info(street: str, index: int) -> dict:
    if index == OTHER:
        return dict(key="other", label=OTHER_LABEL, color=OTHER_COLOR,
                    weak=False, description=OTHER_DESCRIPTION)
    row = STREET_CATEGORIES[street][index]
    return dict(key=row.key, label=row.label, color=row.color,
                weak=row.weak, description=row.description)


def is_weak(street: str, index: int) -> bool:
    return index != OTHER and STREET_CATEGORIES[street][index].weak


def weak_pct(street: str, counts: Mapping[int, int]) -> float | None:
    total = sum(counts.values())
    if not total:
        return None
    return sum(n for i, n in counts.items() if is_weak(street, i)) / total * 100


@dataclass(frozen=True)
class BoardCategory:
    key: str
    label: str
    test: Callable[[list[Card]], bool]


def _busted(cards: list[Card]) -> bool:
    before = Counter(s for _, s in cards[:-1])
    return max(before.values()) == 2 and before[cards[-1][1]] < 2


_rainbow = BoardCategory("rainbow", "Rainbow", lambda b: len({s for _, s in b}) == len(b))
_ace = BoardCategory("ace_high", "Ace High", lambda b: any(r == 14 for r, _ in b))
_third = BoardCategory("third_card_to_flush", "Third Card to Flush",
                       lambda b: sum(s == b[-1][1] for _, s in b) == 3)
BOARD_CATEGORIES = {
    "flop": (
        _rainbow,
        BoardCategory("suited", "Suited", lambda b: len({s for _, s in b}) == 1),
        _ace,
        BoardCategory("paired", "Paired", lambda b: len({r for r, _ in b}) == 2),
    ),
    "turn": (_rainbow, _ace, _third),
    "river": (
        _ace,
        BoardCategory("over_card", "Over Card", lambda b: b[-1][0] > max(r for r, _ in b[:-1])),
        _third,
        BoardCategory("busted_flush_draw", "Busted Flush Draw", _busted),
    ),
}


def board_categories(board: Sequence[CardLike], street: str | None = None) -> list[int]:
    if street is None:
        street = _STREETS.get(len(board))
    if street is None or len(board) < _LENGTHS[street]:
        return []
    cards = list(_cards(board[:_LENGTHS[street]]))
    return [i for i, row in enumerate(BOARD_CATEGORIES[street]) if row.test(cards)]


def category_bit(idx: int) -> int:
    return 1 << (OTHER_BIT if idx == OTHER else idx)


def mask_categories(mask: int | None) -> list[int]:
    if not mask:
        return []
    return [i for i in (*range(OTHER_BIT), OTHER) if category_bit(i) & mask]


def hv_mask(boards: Sequence[Mapping[str, int | None]], street: str) -> int | None:
    mask = 0
    for board in boards:
        value = board.get(f"hv_{street}")
        if value is not None:
            mask |= category_bit(value)
    return mask or None


def player_boards(parsed: ParsedHand) -> list[list[str]]:
    main = parsed.board_cards
    return [
        [card for s in _LENGTHS for card in (run.get(s) or main.get(s) or ())]
        for run in (main, *parsed.extra_boards)
    ]


def classify_boards_for_player(parsed: ParsedHand, username: str) -> list[dict[str, int | None]]:
    raw = parsed.hero_cards.get(username)
    try:
        hole = _cards(raw) if raw and len(raw) == 2 else ()
    except ValueError:
        hole = ()

    last_action = 0
    folded = set()
    players = {seat["username"] for seat in getattr(parsed, "seats", ())}
    for street in ("preflop", *_LENGTHS):
        for action in parsed.actions_by_street.get(street, ()):
            actor = action["username"]
            players.add(actor)
            if actor == username:
                last_action = _LENGTHS.get(street, 0)
            if action["action"] == "fold":
                folded.add(actor)

    # Only a complete, contested runout supplies values after the last action.
    opponents = players - {username}
    can_run_out = username not in folded and (not opponents or bool(opponents - folded))
    result = []
    for board in player_boards(parsed):
        limit = 5 if can_run_out and len(board) == 5 else last_action
        # Validate the whole deal independently for each runout, even when
        # the player's action ended before the conflicting card appeared.
        try:
            public = _cards(board)
        except ValueError:
            result.append({f"hv_{s}": None for s in _LENGTHS})
            continue
        deal = hole + public
        valid = hole and len(public) <= 5 and len(set(deal)) == len(deal)
        values = categories(hole, public[:limit]) if valid and limit else {}
        result.append({f"hv_{s}": values.get(s) for s in _LENGTHS})
    return result


def classify_for_player(parsed: ParsedHand, username: str) -> dict[str, int | None]:
    return classify_boards_for_player(parsed, username)[0]


def apply_hand_values(parsed: ParsedHand, player_stats: dict[str, dict]) -> None:
    for username, stats in player_stats.items():
        boards = classify_boards_for_player(parsed, username)
        stats.update(boards[0])
        stats.update({f"hvm_{s}": hv_mask(boards, s) for s in _LENGTHS})
