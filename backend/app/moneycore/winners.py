"""Who wins each pot, and how a player's collected money is spread over the pots.

`before_rake` gives each pot's gross winners (one contender takes it; several go to showdown,
run by run; use the awards when they determine a winner with hidden cards). `assign` fills every
`Pot.collected` with the after-rake money each winner took from that pot: the room's printed
per-pot parts when it prints them, whole tournament chips where possible, otherwise his
collected total spread over his pots in proportion to his gross shares.
"""
from __future__ import annotations

from decimal import Decimal

from .hand_rank import best_score, is_card
from .types import Pot

CENT = Decimal("0.01")
CHIP = Decimal(1)
ZERO = Decimal(0)
STREETS = ("flop", "turn", "river")
BOARD_SIZE = 5


def _unit(amount: Decimal, default: Decimal = CENT) -> Decimal:
    """Use cents or chips unless the room actually paid a smaller fraction."""
    return default if amount % default == 0 else CHIP.scaleb(amount.normalize().as_tuple().exponent)


# --- order of takers -------------------------------------------------------------------------

def _clockwise_from_button(parsed, seat_of: dict[str, int]):
    """Sort key: seats after the button first (ascending), then from the lowest seat up to the
    button; players without a seat last, by name. A button on an empty seat (a dead button)
    still counts by its number; a missing button counts as seat 0."""
    button = getattr(parsed, "button_seat", None)
    if not isinstance(button, int) or isinstance(button, bool):
        button = 0

    def key(player: str):
        seat = seat_of.get(player)
        if not isinstance(seat, int):
            return (2, 0, player)
        return (0 if seat > button else 1, seat, player)

    return key


def _split_equally(amount: Decimal, n: int, denomination: Decimal = CENT) -> list[Decimal]:
    """Split odd units in order, at most one per taker. Rounding all but the last
    independently could leave a negative last share in a small many-way chop."""
    if n <= 1:
        return [amount] * n
    unit = _unit(amount, denomination)
    part, extra = divmod(amount / unit, n)
    return [(part + 1 if i < extra else part) * unit for i in range(n)]


def _spread(total: Decimal, weights: list[Decimal]) -> list[Decimal]:
    """Keep a winner's receipt exact across pots (§7.5). Award remaining cents
    by largest remainder, earlier pot first on a tie. The odd-cent rules here
    and in equal splits are not checked against Hand2Note's output."""
    if len(weights) == 1:
        return [total]
    unit = _unit(total)
    count = total / unit
    whole = sum(weights, ZERO)
    parts, remainders = zip(*(divmod(count * w, whole) for w in weights))
    shares = [part * unit for part in parts]
    extra = int(count - sum(parts, ZERO))
    for i in sorted(range(len(parts)), key=remainders.__getitem__, reverse=True)[:extra]:
        shares[i] += unit
    return shares


# --- cards -----------------------------------------------------------------------------------

def _hole_cards(parsed, player: str) -> tuple[str, str] | None:
    """The player's two shown cards, or None when unknown or malformed."""
    cards = (getattr(parsed, "hero_cards", None) or {}).get(player)
    if not isinstance(cards, (tuple, list)) or len(cards) != 2:
        return None
    if not all(is_card(c) for c in cards) or cards[0] == cards[1]:
        return None
    return tuple(cards)


def _street_cards(board, street: str) -> list:
    if not isinstance(board, dict):
        return []
    return list(board.get(street) or [])


def _run_boards(parsed) -> list[list[str]] | None:
    """The five-card board of every run (run 1 = `board_cards`; a later run replaces the streets
    it gives), or None when some run's board is not complete."""
    first = getattr(parsed, "board_cards", None) or {}
    base = {s: _street_cards(first, s) for s in STREETS}
    runs = [base]
    for extra in getattr(parsed, "extra_boards", None) or []:
        runs.append({s: _street_cards(extra, s) or base[s] for s in STREETS})
    boards = []
    for run in runs:
        cards = [c for s in STREETS for c in run[s]]
        if len(cards) != BOARD_SIZE or not all(is_card(c) for c in cards) or len(set(cards)) != BOARD_SIZE:
            return None
        boards.append(cards)
    return boards


# --- one pot ---------------------------------------------------------------------------------

def _showdown_hands(parsed, players: list[str], boards) -> dict[str, tuple] | None:
    """Every player's shown cards when a showdown can be played on every run, else None."""
    if boards is None:
        return None
    hands = {}
    for player in players:
        cards = _hole_cards(parsed, player)
        if cards is None or any(set(cards) & set(board) for board in boards):
            return None
        hands[player] = cards
    return hands


def _share_pot(size: Decimal, players: list[str], parsed, boards, order) -> dict[str, Decimal]:
    """Gross shares of one pot among the players who can win it (already in seat order).
    A lone player takes it whole; players left with nothing (a zero-size pot, a lost
    showdown) are left out."""
    shares = dict.fromkeys(players, ZERO)
    hands = _showdown_hands(parsed, players, boards) if len(players) > 1 else None
    if hands is None:
        for player, part in zip(players, _split_equally(size, len(players))):
            shares[player] += part
        return {p: v for p, v in shares.items() if v != 0}
    for board, run_part in zip(boards, _split_equally(size, len(boards))):
        scores = {p: best_score(list(hands[p]) + board) for p in players}
        best = max(scores.values())
        winners = sorted((p for p in players if scores[p] == best), key=order)
        for player, part in zip(winners, _split_equally(run_part, len(winners))):
            shares[player] += part
    return {p: v for p, v in shares.items() if v != 0}


def _claimants(collectors: dict[str, Decimal], cashouts: dict[str, Decimal]) -> set[str]:
    """Players who can win a pot: anyone who collected money, and anyone who cashed out."""
    return {p for p, amount in collectors.items() if amount > 0} | set(cashouts)


def _tournament_awards(
    pots: list[Pot], gross: list[dict[str, Decimal]], totals: dict[str, Decimal],
    per_pot: dict[str, dict[int, Decimal]],
) -> list[dict[str, Decimal]] | None:
    """Reconcile fully paid, single-board tournaments, deepest side pot first.

    Players tied in a side pot tie with each other in every earlier pot too.
    Give odd chips to those still owed the most, keeping clockwise seat order
    on equal balances. Accept the split only if every receipt matches.
    This rule is not checked against Hand2Note's output.
    """
    if sum(totals.values(), ZERO) != sum((p.size for p in pots), ZERO):
        return None
    left = totals.copy()
    awards: list[dict[str, Decimal]] = [{} for _ in pots]
    amounts = list(totals.values()) + [p.size for p in pots]
    unit = min(_unit(v, CHIP) for v in amounts)
    for i in reversed(range(len(pots))):
        pot = pots[i]
        paid = awards[i]
        for name, parts in per_pot.items():
            if pot.num in parts:
                paid[name] = parts[pot.num]
                left[name] = left.get(name, ZERO) - paid[name]
        budget = pot.size - sum(paid.values(), ZERO)
        if not budget:
            continue
        tied = [name for name in gross[i] if not per_pot.get(name) and left.get(name, ZERO) > 0]
        if not tied or budget < 0 or budget % unit:
            return None
        tied.sort(key=left.__getitem__, reverse=True)
        for name, amount in zip(tied, _split_equally(budget, len(tied), unit)):
            if amount > left[name]:
                return None
            if amount:
                paid[name] = amount
                left[name] -= amount
    return None if any(left.values()) else awards


# --- public ----------------------------------------------------------------------------------

def before_rake(parsed, pots: list[Pot], collectors: dict[str, Decimal], cashouts: dict[str, Decimal], seat_of: dict[str, int]) -> list[dict[str, Decimal]]:
    """Each pot's gross (before-rake) shares, in the order of `pots`: player -> amount.

    A pot goes to its contenders (claimants in its `eligible`); with none, to its `eligible`
    players. One taker gets it whole; several play a showdown on each run's board when every
    one's cards are shown and the board is complete. With hidden cards a short stack's
    payout can rule out a tie; otherwise split it equally. Equal parts follow
    `_split_equally`, ties in seat order clockwise from the button."""
    claimants = _claimants(collectors, cashouts)
    order = _clockwise_from_button(parsed, seat_of)
    boards = _run_boards(parsed)
    result = []
    for i, pot in enumerate(pots):
        contenders = [p for p in pot.eligible if p in claimants] or list(pot.eligible)
        # On a single board, an award larger than the biggest possible half
        # identifies an outright winner if this was their only possible pot.
        # Earlier pots may already have been awarded to shorter stacks.
        # This inference is not checked against Hand2Note's output.
        if (len(pots) > 1 and len(contenders) > 1 and not cashouts
                and boards and len(boards) == 1 and any(_hole_cards(parsed, p) is None for p in contenders)):
            unit = CHIP if getattr(parsed, "is_tournament", False) else CENT
            half = _split_equally(pot.size, 2, unit)[0]
            sole = [p for p in contenders if half < collectors.get(p, ZERO) <= pot.size
                    and not any(p in shares for shares in result)
                    and not any(p in later.eligible for later in pots[i + 1:])]
            if len(sole) == 1:
                contenders = sole
        result.append(_share_pot(pot.size, sorted(contenders, key=order), parsed, boards, order))
    return result


def assign(parsed, pots: list[Pot], totals: dict[str, Decimal], per_pot: dict[str, dict[int, Decimal]], cashouts: dict[str, Decimal], seat_of: dict[str, int]) -> None:
    """Fill `collected` of every pot with the after-rake money each player took from it.

    A player with printed per-pot parts gets exactly those (unknown pot numbers ignored).
    Fully paid tournament pots share whole chips when the receipts allow it.
    Anyone else with a positive total gets, in each pot he won a gross share g of, his total
    times g / (his gross shares over all pots), conserving the total across all pots. A total
    with no gross share anywhere goes to the first pot he is eligible for, else the first pot."""
    gross = before_rake(parsed, pots, totals, cashouts, seat_of)
    if (len(pots) > 1 and getattr(parsed, "is_tournament", False)
            and not cashouts and not getattr(parsed, "extra_boards", None)):
        awards = _tournament_awards(pots, gross, totals, per_pot)
        if awards is not None:
            for pot, award in zip(pots, awards):
                pot.collected = award
            return
    by_num = {pot.num: pot for pot in pots}
    collected: dict[int, dict[str, Decimal]] = {pot.num: {} for pot in pots}
    for player, total in totals.items():
        if not total > 0:
            continue
        printed = per_pot.get(player)
        if printed:
            for num, amount in printed.items():
                if num in by_num:
                    collected[num][player] = amount
            continue
        won = [(pot, shares[player]) for pot, shares in zip(pots, gross) if shares.get(player, ZERO) > 0]
        if not won:
            home = next((pot for pot in pots if player in pot.eligible), pots[0] if pots else None)
            if home is not None:
                collected[home.num][player] = total
            continue
        amounts = _spread(total, [g for _, g in won])
        for (pot, _), amount in zip(won, amounts):
            if amount != 0:
                collected[pot.num][player] = amount
    for pot in pots:
        pot.collected = collected[pot.num]
