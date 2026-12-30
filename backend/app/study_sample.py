"""Fictional PokerStars-format hands for the local two-period study.

Only the dedicated import path generates these hands. No files, site access or
user parameters go into the generator. Keep the IDs stable for saved decisions.
"""

from datetime import datetime, timedelta
from functools import lru_cache

HERO = "SampleHero"
SITE_ID = 2
STAKES = "$0.50/$1"
PERIODS = {
    "A": {"date_from": "2025-01-01", "date_to": "2025-01-31"},
    "B": {"date_from": "2025-02-01", "date_to": "2025-02-28"},
}

_CARDS = ("Ah Kd", "8c 8d", "Qc Jc", "Ks 6s", "Ad 3c", "5c 4c", "Ts 9s",
          "8d 6h", "As Qd", "Jh Th", "3s 3d", "Ac 8c", "Kh Qh", "9d 5s")


def _hand(month: int, day: int, n: int, hero: str, opener: str, reply: str,
          check_back: bool = False) -> tuple[str, str]:
    # Seat numbers run clockwise from the button.
    seats = {"BTN": "Button", "SB": "Small", "BB": "Big", "UTG": "Early",
             "MP": "Middle", "CO": "Cutoff"}
    seats[hero] = HERO
    hid = f"MIMIR{month}{day}{n:03}"
    t = datetime(2025, month, day, 12) + timedelta(seconds=30 * n)
    lines = [
        f"PokerStars Hand #{hid}:  Hold'em No Limit ($0.50/$1 USD) - {t:%Y/%m/%d %H:%M:%S} UTC",
        "Table 'Mimir Study' 6-max Seat #1 is the button",
        *(f"Seat {i}: {name} ($100 in chips)" for i, name in enumerate(seats.values(), 1)),
        f"{seats['SB']}: posts small blind $0.50",
        f"{seats['BB']}: posts big blind $1",
        "*** HOLE CARDS ***",
        f"Dealt to {HERO} [{_CARDS[(n + day + month) % len(_CARDS)]}]",
        *(f"{seats[pos]}: folds" for pos in ("UTG", "MP", "CO")),
    ]
    btn = opener == "BTN"
    aggr, bb = seats[opener], seats["BB"]
    if not btn:
        lines.append(f"{seats['BTN']}: folds")
    lines.append(f"{aggr}: raises $1.50 to $2.50")
    if btn:
        lines.append(f"{seats['SB']}: folds")

    board = ""
    folded = "before Flop"
    if reply == "fold":
        winner, pot = aggr, "$2.50" if btn else "$2"
        lines.extend([f"{bb}: folds", f"Uncalled bet ($1.50) returned to {aggr}"])
    elif reply == "reraise":
        winner, pot = bb, "$5.50" if btn else "$5"
        lines.extend([f"{bb}: raises $7.50 to $10", f"{aggr}: folds",
                      f"Uncalled bet ($7.50) returned to {bb}"])
    else:
        pot = "$5.50" if btn else "$5"
        board = "7h 2c 9h"
        lines += [f"{bb}: calls $1.50", f"*** FLOP *** [{board}]"]
        first, last = (bb, aggr) if btn else (aggr, bb)
        lines.append(f"{first}: checks")
        if check_back:
            lines += [f"{last}: checks", f"*** TURN *** [{board}] [4d]"]
            board += " 4d"
            first, last = last, first
        winner = last
        folded = "on the Turn" if check_back else "on the Flop"
        lines += [f"{last}: bets $2", f"{first}: folds", f"Uncalled bet ($2) returned to {last}"]
    lines += [f"{winner} collected {pot} from pot", "*** SUMMARY ***",
              f"Total pot {pot} | Rake $0"]
    if board:
        lines.append(f"Board [{board}]")
    for i, (pos, name) in enumerate(seats.items(), 1):
        suffix = {"BTN": " (button)", "SB": " (small blind)", "BB": " (big blind)"}.get(pos, "")
        street = folded if name in (aggr, bb) else "before Flop"
        result = f"collected ({pot})" if name == winner else f"folded {street}"
        lines.append(f"Seat {i}: {name}{suffix} {result}")
    return hid, "\n".join(lines)


@lru_cache(maxsize=1)
def sample_hands() -> tuple[tuple[str, str], ...]:
    """Two months, three sessions each. The last two sessions exercise other reports."""
    hands = []
    for month, buttons in ((1, 50), (2, 150)):
        for i in range(200):
            btn = i < buttons
            folds = 6 if btn else 4
            reply = "fold" if i % 10 < folds else ("call" if i % 2 else "reraise")
            hands.append(_hand(month, 10, i, "BB", "BTN" if btn else "SB", reply))
        for i in range(90):
            hands.append(_hand(month, 14, i, "BTN", "BTN", "fold" if i % 3 == 0 else "call",
                               check_back=i % 3 == 2))
        for i in range(60):
            hands.append(_hand(month, 18, i, "UTG", "BTN", ("fold", "call", "reraise")[i % 3]))
    return tuple(hands)
