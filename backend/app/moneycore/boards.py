"""Boards of a hand and showdown shares over them."""
from __future__ import annotations

_STREET_KEYS = ("flop", "turn", "river")


def first_board(parsed) -> list[str]:
    cards: list[str] = []
    for key in _STREET_KEYS:
        cards.extend(parsed.board_cards.get(key) or [])
    return cards


def all_boards(parsed) -> list[list[str]]:
    """The first board, then each Run It Twice / Three Times board (a street it does not
    list is shared with the first board)."""
    base = {k: list(parsed.board_cards.get(k) or []) for k in _STREET_KEYS}
    boards = [first_board(parsed)]
    for extra in parsed.extra_boards or []:
        cards: list[str] = []
        for key in _STREET_KEYS:
            cards.extend(extra.get(key) or base[key])
        boards.append(cards)
    return boards


def board_street(parsed) -> int:
    """The street the first board reaches: 0 preflop (no board), 1 flop, 2 turn, 3 river."""
    n = len(first_board(parsed))
    return 3 if n >= 5 else 2 if n == 4 else 1 if n >= 3 else 0


def showdown_shares(parsed, hands: list[tuple[str, str]]) -> list[float] | None:
    """Each hand's showdown result averaged over the boards; None when a board has fewer
    than 5 cards. Equity errors propagate."""
    boards = all_boards(parsed)
    if any(len(b) < 5 for b in boards):
        return None
    from app.equity import equities   # lazy: a missing equity module only turns EV off
    shares = [0.0] * len(hands)
    for board in boards:
        eq = equities(hands, board[:5])
        for i, s in enumerate(eq):
            shares[i] += s / len(boards)
    return shares
