"""Hold'em high-hand strength: a comparable score for the best five of a player's cards.

Scores are tuples `(category, ranks...)`; a larger tuple is a stronger hand. Suits only decide
whether a flush exists, never break a tie.
"""
from __future__ import annotations

from collections import Counter
from itertools import combinations

RANK_VALUES = {r: v for v, r in enumerate("23456789TJQKA", start=2)}
SUITS = frozenset("cdhs")

# Hand categories, weakest first.
HIGH_CARD, PAIR, TWO_PAIR, TRIPS, STRAIGHT, FLUSH, FULL_HOUSE, QUADS, STRAIGHT_FLUSH = range(9)

# Shape of the rank counts (largest group first) -> category, for hands that are neither
# straights nor flushes.
GROUP_SHAPES = {
    (4, 1): QUADS,
    (3, 2): FULL_HOUSE,
    (3, 1, 1): TRIPS,
    (2, 2, 1): TWO_PAIR,
    (2, 1, 1, 1): PAIR,
    (1, 1, 1, 1, 1): HIGH_CARD,
}


def is_card(text) -> bool:
    """True for a card text like 'Qs' (rank + suit)."""
    return (isinstance(text, str) and len(text) == 2
            and text[0] in RANK_VALUES and text[1] in SUITS)


def _straight_top(values: list[int]) -> int | None:
    """The top rank of a five-card straight (the wheel tops at 5), or None."""
    distinct = sorted(set(values), reverse=True)
    if len(distinct) != 5:
        return None
    if distinct[0] - distinct[4] == 4:
        return distinct[0]
    if distinct == [14, 5, 4, 3, 2]:
        return 5
    return None


def five_card_score(cards) -> tuple:
    """Score of exactly five cards."""
    values = [RANK_VALUES[c[0]] for c in cards]
    flush = len({c[1] for c in cards}) == 1
    top = _straight_top(values)
    if top is not None:
        return (STRAIGHT_FLUSH if flush else STRAIGHT, top)
    if flush:
        return (FLUSH, *sorted(values, reverse=True))
    # Order ranks by group size, then by rank: e.g. KKK77 -> (K, 7), 99Q52 -> (9, Q, 5, 2).
    groups = sorted(Counter(values).items(), key=lambda kv: (kv[1], kv[0]), reverse=True)
    shape = tuple(n for _, n in groups)
    return (GROUP_SHAPES[shape], *(v for v, _ in groups))


def best_score(cards) -> tuple:
    """Score of the best five-card hand among `cards` (five or more)."""
    return max(five_card_score(combo) for combo in combinations(cards, 5))
