"""Generate the benchmark fixture and the smaller sample bundled with Mimir Poker.

Run backend/.venv/bin/python backend/tools/generate_sample.py from the repository root.
No input files or database. All deals, players, dates, betting and fees are fictional.
Betting probabilities are chosen for coverage of different decision paths.
"""

from collections.abc import Iterator
from datetime import datetime, timedelta
from pathlib import Path
from random import Random
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

import eval7

ROOT = Path(__file__).resolve().parents[2]
BENCH = ROOT / "backend/tests/fixtures/bench_sample_20k.txt"
SAMPLE = ROOT / "frontend/public/sample/ohm-sample-hands.zip"
SEED = 4242
START = datetime(2026, 1, 2, 17)
DECK = [eval7.Card(rank + suit) for rank in "23456789TJQKA" for suit in "cdhs"]
STREETS = ("Pre-Flop", "Flop", "Turn", "River")


def usd(cents: int) -> str:
    return f"${cents // 100}.{cents % 100:02d}"


def cards(hand: list) -> str:
    return "[" + " ".join(map(str, hand)) + "]"


def split(amount: int, count: int) -> list[int]:
    """Allocate odd cents to the first recipients in order."""
    share, extra = divmod(amount, count)
    return [share + (i < extra) for i in range(count)]


def lineup(rng: Random, index: int) -> list[str]:
    """A small pool of frequent players plus many one-time visitors."""
    size = rng.choices([6, 5, 4, 3, 2], weights=[93, 4, 1, 1, 1])[0]
    pool = rng.sample(range(1, 81), size - 1)
    return ["Hero"] + [
        f"Orbit{n:02d}" if rng.random() < 0.38 else f"Guest{index * 5 + j:05d}"
        for j, n in enumerate(pool)
    ]


def preflop(rng: Random, hole: list, loose: bool, position: int, raises: int,
            invested: bool, facing: bool) -> str:
    # position counts backwards from the BB, with 2 = button at a full table.
    hi, lo = sorted((card.rank for card in hole), reverse=True)
    quality = 2 * hi + lo + 13 * (hi == lo) + 4 * (hole[0].suit == hole[1].suit)
    quality += 2 * (hi - lo <= 2) + rng.uniform(-6, 6)
    if not raises:
        cutoff = (30, 24, 24, 27, 29, 30)[position]
        if quality >= cutoff and rng.random() > (0.28 if loose else 0.04):
            return "raise"
        if not facing:
            return "check"
        return "call" if rng.random() < (0.24 if loose else 0.035) else "fold"
    if quality > 32 + raises * 2 or rng.random() < 0.026:
        return "raise"
    cutoff = 28 if position == 0 or invested else 31
    if quality >= cutoff + raises or rng.random() < (0.15 if loose else 0.03):
        return "call"
    return "fold"


def postflop(rng: Random, hole: list, board: list, raises: int, initiative: bool) -> str:
    made = eval7.handtype(eval7.evaluate(hole + board))
    strength = {"High Card": 0, "Pair": 1}.get(made, 2)
    if not raises:
        freq = (0.42 if initiative else 0.15) + 0.16 * strength
        return "raise" if rng.random() < freq else "check"
    if rng.random() < (0.05, 0.11, 0.24)[strength] / raises:
        return "raise"
    return "call" if rng.random() < (0.24, 0.65, 0.9)[strength] / raises**0.5 else "fold"


def raise_to(rng: Random, street: int, price: int, minimum: int, raises: int,
             pot: int, remaining: int) -> int:
    """Return a legal bet or raise total in cents, including short all-ins."""
    if not street:
        target = price * rng.choice([20, 25, 30, 35]) // 10
    elif price:
        target = price * rng.choice([2, 3, 4])
    else:
        target = pot * rng.choice([25, 33, 50, 66, 75, 100, 125]) // 100
    if rng.random() < (0.025 if raises < 2 else 0.24):
        return remaining
    return min(remaining, max(target, price + minimum))


def payouts(live: list[str], holes: dict, boards: list, amount: int) -> Iterator[tuple[str, int]]:
    """Split between boards first, then ties clockwise from the button."""
    if len(live) == 1:
        yield live[0], amount
        return
    for board, subtotal in zip(boards, split(amount, len(boards))):
        scores = {p: eval7.evaluate(holes[p] + board) for p in live}
        best = max(scores.values())
        winners = [p for p in live if scores[p] == best]
        yield from zip(winners, split(subtotal, len(winners)))


def deal(index: int, rng: Random) -> str:
    day, offset = divmod(index, 200)
    time = START + timedelta(days=day, seconds=offset * 21 + rng.randrange(10))
    fast = day % 5 != 2
    sb, bb = (2, 5) if day % 3 == 2 else (5, 10)
    table = ("RushAndCash" if fast else "Table") + f" Sample {day + 1}"
    hand_id = ("RC" if fast else "HD") + f"SIM{index + 1:05d}"
    players = lineup(rng, index)
    n = len(players)
    button = index % n
    small = button if n == 2 else (button + 1) % n
    big = (small + 1) % n
    # Equal starting stacks keep every live player eligible for the full pot.
    stack = bb * rng.choice([35, 65, 90, 100, 100, 100, 125, 160, 210])
    deck = rng.sample(DECK, n * 2 + 10)
    holes = {p: [deck.pop(), deck.pop()] for p in players}
    drop = bb * rng.choice([5, 10, 20]) if fast and rng.random() < 0.025 else 0
    lines = [
        f"Poker Hand #{hand_id}: Hold'em No Limit ({usd(sb)}/{usd(bb)}) - {time:%Y/%m/%d %H:%M:%S}",
        f"Table '{table}' 6-max Seat #{button + 1} is the button",
        *(f"Seat {i}: {p} ({usd(stack)} in chips)" for i, p in enumerate(players, 1)),
    ]
    if drop:
        lines.append(f"Cash Drop to Pot : total {usd(drop)}")
    lines.extend([
        f"{players[small]}: posts small blind {usd(sb)}",
        f"{players[big]}: posts big blind {usd(bb)}",
        "*** HOLE CARDS ***",
        f"Dealt to Hero {cards(holes['Hero'])}",
    ])
    paid = dict.fromkeys(players, 0)
    paid[players[small]], paid[players[big]] = sb, bb
    live = players[button + 1:] + players[:button + 1]
    folded = {}
    entered = set()
    aggressor = None
    board = []

    def reveal(street: int, prefix: str = "") -> None:
        prior = cards(board) + " " if board else ""
        new = [deck.pop() for _ in range(3 if street == 1 else 1)]
        lines.append(f"*** {prefix}{STREETS[street].upper()} *** {prior}{cards(new)}")
        board.extend(new)

    for street in range(4):
        if street:
            reveal(street)
        order = live.copy() if street else players[big + 1:] + players[:big + 1]
        start = paid[order[0]] if street else 0
        price = 0 if street else bb
        minimum, raises = bb, 0
        previous, aggressor = aggressor, None
        while order and len(live) > 1:
            p = order.pop(0)
            committed = paid[p] - start
            if street:
                action = postflop(rng, holes[p], board, raises, p == previous)
            else:
                loose = p != "Hero" and int(p[-2:]) % 4 == 0
                pos = (big - players.index(p)) % n
                action = preflop(rng, holes[p], loose, pos, raises, p in entered, committed < price)
            if action == "fold":
                folded[p] = STREETS[street]
                live.remove(p)
                lines.append(f"{p}: folds")
                continue
            if action == "check":
                lines.append(f"{p}: checks")
                continue
            if action == "raise" and price < stack - start:
                target = raise_to(rng, street, price, minimum, raises,
                                  sum(paid.values()) + drop, stack - start)
                minimum = target - price
                verb = f"raises {usd(minimum)} to {usd(target)}" if price else f"bets {usd(target)}"
                price = target
                aggressor = p
                raises += 1
                # Everyone else still in the pot gets a turn, clockwise from the raise.
                seat = live.index(p)
                order = live[seat + 1:] + live[:seat]
            else:
                verb = f"calls {usd(price - committed)}"
            paid[p] = start + price
            entered.add(p)
            suffix = " and is all-in" if paid[p] == stack else ""
            lines.append(f"{p}: {verb}{suffix}")
        if len(live) == 1:
            winner = live[0]
            excess = paid[winner] - max(v for p, v in paid.items() if p != winner)
            if excess:
                lines.append(f"Uncalled bet ({usd(excess)}) returned to {winner}")
                paid[winner] -= excess
            break
        if paid[live[0]] == stack:
            break

    boards = []
    twice = len(live) == 2 and street < 3 and rng.random() < 0.35
    shared = board.copy()
    for prefix in (["FIRST ", "SECOND "] if twice else [""]):
        board = shared.copy()
        if len(live) > 1:
            for remaining in range(street + 1, 4):
                reveal(remaining, prefix)
        boards.append(board)

    total = sum(paid.values()) + drop
    rake = min(bb * 3, total // 20) if board else 0
    jackpot = bb if total >= 60 * bb and board else 0
    lines.append("*** SHOWDOWN ***")
    if len(live) > 1:
        lines.extend(f"{p}: shows {cards(holes[p])}" for p in live)
    awards = {p: [] for p in live}
    for p, share in payouts(live, holes, boards, total - rake - jackpot):
        awards[p].append(share)
        lines.append(f"{p} collected {usd(share)} from pot")

    lines.extend(["*** SUMMARY ***", f"Total pot {usd(total)} | Rake {usd(rake)} | Jackpot {usd(jackpot)}"])
    for prefix, board in zip(["First ", "Second "] if twice else [""], boards):
        if board:
            lines.append(f"{prefix}Board {cards(board)}")
    for seat, p in enumerate(players):
        label = "".join(f" ({role})" for i, role in
                        [(button, "button"), (small, "small blind"), (big, "big blind")] if i == seat)
        if p in folded:
            result = f"folded on the {folded[p]}"
        elif len(live) == 1:
            result = f"collected ({usd(awards[p][0])})"
        else:
            result = f"showed {cards(holes[p])}"
            result += "".join(f" and won ({usd(share)})" for share in awards[p]) or " and lost"
        lines.append(f"Seat {seat + 1}: {p}{label} {result}")
    return "\n".join(lines)


def generate(count: int) -> list[str]:
    rng = Random(SEED)
    return [deal(i, rng) for i in range(count)]


def encode(hands: list[str]) -> bytes:
    return ("\n\n\n".join(hands) + "\n").encode("ascii")


def main() -> None:
    hands = generate(20_000)
    BENCH.write_bytes(encode(hands))
    with ZipFile(SAMPLE, "w") as archive:
        info = ZipInfo("mimir-poker-sample.txt")
        info.create_system = 3
        archive.writestr(info, encode(hands[:2_000]), compress_type=ZIP_DEFLATED)


if __name__ == "__main__":
    main()
