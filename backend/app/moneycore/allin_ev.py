"""All-in EV results per pot (SPEC §5)."""
from __future__ import annotations

from .boards import board_street, first_board, showdown_shares
from .hand_rank import is_card
from .ledger import Ledger
from .types import Pot

RIVER = 3


class NoShowdownBoard(Exception):
    """A showdown pot whose boards do not all have 5 cards."""


def is_allin_hand(parsed, ledger: Ledger) -> bool:
    """The hand ended with the board dealt past the betting (SPEC §5.2)."""
    reach = board_street(parsed)
    if ledger.voluntary_count == 0:
        return reach == RIVER
    if ledger.last_street < reach:
        return True
    acting = set()
    for acts in parsed.actions_by_street.values():
        acting.update(a["username"] for a in acts)
    still_in = {u for u in acting if u not in ledger.folded}
    if len(still_in) < 2:
        return False
    last_river: dict[str, str] = {}
    for a in parsed.actions_by_street.get("river") or []:
        last_river[a["username"]] = a["action"]
    river_live = {u for u, k in last_river.items() if k != "fold"}
    return still_in != river_live


def results(parsed, ledger: Ledger, pots: list[Pot]) -> list[tuple[str, float]]:
    """(player, EV result) in pot order then contender order; [] when the hand gets none.
    Raises NoShowdownBoard or the equity module's errors."""
    if not pots or not is_allin_hand(parsed, ledger):
        return []
    cards = parsed.hero_cards
    board = first_board(parsed)
    live = set(ledger.allin_street).difference(ledger.folded)
    for pot in pots:
        live.update(pot.eligible)
    seen = set(board)
    for name in live:
        pair = cards.get(name)
        if not pair or len(pair) != 2 or not all(is_card(c) for c in pair):
            return []
        if pair[0] == pair[1] or seen.intersection(pair):
            return []
        seen.update(pair)

    # Forced ante all-ins expose all live hands at once. Keep a short stack's
    # cards out of the side pots' runouts too (not checked against Hand2Note's output).
    fields = [sorted(p.eligible) for p in pots]
    forced = None
    if len(live) > 2 and ledger.forced_ante_allin():
        from app.equity import preflop_pot_equities
        index = {u: i for i, u in enumerate(sorted(live))}
        forced = preflop_pot_equities(
            tuple(tuple(cards[u]) for u in index),
            tuple(tuple(index[u] for u in field) for field in fields),
        )

    out: list[tuple[str, float]] = []
    for i, pot in enumerate(pots):
        if not pot.eligible or pot.after <= 0:
            continue
        contenders = fields[i]
        street = min((ledger.allin_street[u] for u in contenders if u in ledger.allin_street),
                     default=RIVER)
        showdown = len(contenders) == 1 or street == RIVER
        if showdown and len(pots) == 1:
            continue
        hands = [tuple(cards[u]) for u in contenders]
        if forced is not None:
            eqs = forced[i]
        elif len(contenders) == 1:
            eqs = [1.0]
        elif showdown:
            eqs = showdown_shares(parsed, hands)
            if eqs is None:
                raise NoShowdownBoard()
        else:
            from app.equity import equities
            eqs = equities(hands, board[:(0, 3, 4)[street]])
        after = float(pot.after)
        for u, eq in zip(contenders, eqs):
            out.append((u, eq * after - float(pot.paid_in.get(u) or 0)))
    return out
