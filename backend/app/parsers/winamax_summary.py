"""Winamax tournament summary files -> TournamentSummary (app/parsers/common.py).

A Winamax summary names its tournament id in parentheses at the end of the header, the user
on `Player : <name>`, the price and field on `<label> : <value>` lines, and the user's
result on `You finished in …` and the `You won …` line right after it. Must stay free of
DuckDB / FastAPI imports.
"""

from __future__ import annotations

import re
from decimal import Decimal

from app.parsers.common import SummaryPlayer, TournamentSummary
from app.parsers.summary_text import (
    AMOUNT, UNKNOWN_PRICE, ZERO, Price, clean_lines, detects, first_line, head_lines, scan,
    standard_price, to_amount,
)
from app.parsers.winamax import SITE_ID

HEADER_PREFIX = "Winamax Poker - Tournament summary"
ID_RE = re.compile(r"\((\d+)\)\s*$")

FACT_PATTERNS = {
    "player": re.compile(r"Player\s*:\s*(.+)$"),
    "buy_in": re.compile(r"Buy-In\s*:\s*(.*)$"),
    "entrants": re.compile(r"Registered players\s*:\s*" + AMOUNT),
    "pool": re.compile(r"Prizepool\s*:\s*€?\s*" + AMOUNT),
}
FINISHED_RE = re.compile(r"You finished in (\d+)(?:st|nd|rd|th)?\b")

# A price part: an amount, `€` after it for real money.
PART_RE = re.compile(r"€?\s*" + AMOUNT + r"\s*(€?)$")
# `You won 3€ + Bounty 4.50€`, `You won 3€`, `You won Bounty 1€`.
PRIZE_RE = re.compile(r"(?<![A-Za-z])" + AMOUNT + r"\s*€?")
BOUNTY_RE = re.compile(r"Bounty\s*€?\s*" + AMOUNT)


def is_summary(text: str, file_name: str = "") -> bool:
    """True when the detection window holds a `Winamax Poker - Tournament summary` header."""
    return detects(lambda: any(line.startswith(HEADER_PREFIX) for line in head_lines(text)))


def parse_summary(text: str, file_name: str = "") -> TournamentSummary:
    """Read a Winamax summary; raises ValueError for missing header, id, player or place."""
    header = next((line for line in head_lines(text) if line.startswith(HEADER_PREFIX)), None)
    if header is None:
        raise ValueError(f"Not a Winamax tournament summary: {first_line(text)}")
    id_m = ID_RE.search(header)
    if id_m is None:
        raise ValueError(f"No tournament id in: {header}")
    tid = int(id_m.group(1))
    lines = clean_lines(text)
    facts = scan(lines, FACT_PATTERNS)

    if "player" not in facts:
        raise ValueError(f'Tournament {tid} summary has no "Player :" line')
    at = next((i for i, line in enumerate(lines) if FINISHED_RE.match(line)), None)
    if at is None:
        raise ValueError(f'Tournament {tid} summary has no "You finished in" line')
    won, bounty_won = _winnings(lines[at + 1] if at + 1 < len(lines) else "")

    currency, price = _price(facts["buy_in"], tid) if "buy_in" in facts else (None, UNKNOWN_PRICE)
    user = SummaryPlayer(facts["player"].group(1).strip(),
                         place=int(FINISHED_RE.match(lines[at]).group(1)), won=won,
                         bounty_won=bounty_won, reentries=0, addons=0, bounty_count=None)
    return TournamentSummary(
        site_id=SITE_ID, tournament_id=tid, players=(user,), currency=currency,
        buy_in=price.buy_in, rake=price.fee, knockout_bounty=price.bounty,
        total_players=int(to_amount(facts["entrants"].group(1))) if "entrants" in facts else None,
        prize_pool=to_amount(facts["pool"].group(1)) if "pool" in facts else None,
    )


def _price(m: re.Match[str], tid: int) -> tuple[str | None, Price]:
    """(currency, price) of `X€ + R€` / `X€ + B€ + R€` / `X€`; EUR when `€` follows the first
    amount, else play money (None)."""
    parts = [PART_RE.match(raw.strip()) for raw in m.group(1).split("+")]
    price = standard_price([to_amount(p.group(1)) for p in parts if p])
    if price is None or None in parts:
        raise ValueError(f"Cannot read the buy-in of tournament {tid}: {m.group(0)}")
    return ("EUR" if parts[0].group(2) else None), price


def _winnings(line: str) -> tuple[Decimal, Decimal | None]:
    """(won, bounty_won) from the line after `You finished in`; (0, None) without `You won`.

    The prize is the amount before any `Bounty` part; a `You won` line without a bounty part
    has bounty_won 0.
    """
    if not line.startswith("You won"):
        return ZERO, None
    body = line[len("You won"):]
    bounty = BOUNTY_RE.search(body)
    prize_text = body[:bounty.start()] if bounty else body
    prize = PRIZE_RE.search(prize_text)
    return (to_amount(prize.group(1)) if prize else ZERO,
            to_amount(bounty.group(1)) if bounty else ZERO)
