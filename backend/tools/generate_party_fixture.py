"""Build the 224-hand partypoker cash fixture from a grid of betting scenarios.

Run with backend/.venv/bin/python backend/tools/generate_party_fixture.py.
No external files or hand histories are read.
"""

from datetime import datetime, timedelta
from itertools import product
from pathlib import Path

OUTPUT = Path(__file__).resolve().parents[1] / "tests/fixtures/partypoker/9max.txt"


def hand(index: int, opener: int, callers: int, street: int) -> str:
    """Vary the opening seat and number of callers. The big blind always calls."""
    stamp = datetime(2022, 4, 5, 12) + timedelta(minutes=index)
    header = f"***** Hand History For Game {970000001000 + index} *****"
    lines = [
        header,
        f"$0.50/$1 USD NL Texas Hold'em - Tuesday, April 05, {stamp:%H:%M:%S} EDT 2022",
        "Table Test 9 Max (Real Money)",
        "Seat 7 is the button",
        "Total number of players : 9/9",
        *(f"Seat {i}: Seat{i} ( ${100 + i} USD )" for i in range(1, 10)),
        "Seat8 posts small blind [$0.50 USD].",
        "Seat9 posts big blind [$1 USD].",
        "** Dealing down cards **",
        "Dealt to Seat9 [  Ah Th  ]",
    ]
    # Earlier seats limp and fold to the raise. Later seats can cold-call.
    limpers = min(opener - 1, callers)
    lines.extend(f"Seat{i} calls [$1 USD]" if i <= limpers else f"Seat{i} folds"
                 for i in range(1, opener))
    amount = 3 + callers
    added = amount - 0.5 if opener == 8 else amount
    lines.append(f"Seat{opener} raises [${added} USD]")
    cold = list(range(opener + 1, min(8, opener + 1 + callers - limpers)))
    for i in range(opener + 1, 9):
        lines.append(f"Seat{i} calls [${amount} USD]" if i in cold else f"Seat{i} folds")
    lines.append(f"Seat9 calls [${amount - 1} USD]")
    lines.extend(f"Seat{i} folds" for i in range(1, limpers + 1))
    pot = amount * (2 + len(cold)) + limpers + (0 if opener == 8 else 0.50)

    # On each street either player can win with an uncalled bet. The final variant
    # goes to showdown. The winner's printed receipt includes any uncalled bet.
    first, last = (8, 9) if opener == 8 else (9, opener)
    for turn, board in enumerate(("Flop ** [ Td, 3c, 8h ]", "Turn ** [ 2s ]", "River ** [ 4c ]")):
        lines.append(f"** Dealing {board}")
        bet = 4 + 2 * turn
        if street == 2 * turn:
            winner = first
            lines.extend((f"Seat{first} bets [${bet} USD]", f"Seat{last} folds"))
        else:
            winner = last
            lines.extend((f"Seat{first} checks", f"Seat{last} bets [${bet} USD]"))
        if turn == 0:
            lines.extend(f"Seat{i} folds" for i in cold)
        if street // 2 == turn:
            if winner == last:
                lines.append(f"Seat{first} folds")
            pot += bet
            break
        lines.append(f"Seat{first} calls [${bet} USD]")
        pot += 2 * bet
    else:
        winner = 9
        lines.extend(("Seat9 shows [ Ah, Th ]", f"Seat{opener} doesn't show [ 8s, Qd ]"))
    lines.append(f"Seat{winner} wins ${pot - 0.25:.2f} USD from the main pot")
    if index % 2:
        lines.append(header)
    return "\n".join(lines)


if __name__ == "__main__":
    scenarios = product(range(1, 9), range(4), range(7))
    OUTPUT.write_text("\n\n".join(hand(i, *args) for i, args in enumerate(scenarios)) + "\n",
                      encoding="utf-8")
