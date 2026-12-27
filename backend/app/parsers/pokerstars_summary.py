"""PokerStars tournament summary files -> TournamentSummary (app/parsers/common.py).

A PokerStars summary has a header block (price, entrants, prize pool, satellite target,
finish time), a standings list `<place>: <name> (<country>), <result>` and the user's own
`You …` lines. The header block is scanned once by pattern; the standings become entries;
the first `You` line says which entry is the user. Must stay free of DuckDB / FastAPI imports.
"""

from __future__ import annotations

import re
from datetime import datetime
from decimal import Decimal

from app.parsers.common import SummaryPlayer, TournamentSummary
from app.parsers.pokerstars import SITE_ID, header_utc
from app.parsers.summary_text import (
    AMOUNT, FREE, UNKNOWN_PRICE, ZERO, Price, clean_lines, detects, first_line, head_lines, scan,
    standard_price, to_amount,
)

HEADER_PREFIX = "PokerStars Tournament"
HEADER_RE = re.compile(r"PokerStars Tournament #(\d+),")

SYMBOL = r"(C\$|\$|€|£)?"
# A trailing currency code: three uppercase letters (USD, CAD, FPP, ...) or SC (points).
CODE = r"(?:\s+(?P<code>[A-Z]{3}|SC))?"
CURRENCY_OF_SYMBOL = {"$": "USD", "C$": "CAD", "€": "EUR", "£": "GBP"}
POINT_CODES = {"FPP", "SC"}

PRICE_RE = re.compile(SYMBOL + AMOUNT + r"(?:/" + SYMBOL + AMOUNT + r"){0,2}" + CODE + r"$")
PRICE_AMOUNT_RE = re.compile(SYMBOL + AMOUNT)

HEADER_PATTERNS = {
    "freeroll": re.compile(r"Freeroll$", re.IGNORECASE),
    "buy_in": re.compile(r"Buy-In:\s*(.*)$"),
    "entrants": re.compile(AMOUNT + r"\s+players\b", re.IGNORECASE),
    "pool": re.compile(r"Total Prize Pool:\s*" + SYMBOL + AMOUNT + CODE),
    "target": re.compile(r"Target Tournament #\d+ Buy-In:\s*" + SYMBOL + AMOUNT),
    "finished_at": re.compile(r"Tournament finished (.+)$"),
}

STANDING_RE = re.compile(r"(\d+):\s+(.*)$")
# `<name> (<country>),<result>`; a line without the comma has no result.
NAME_AND_RESULT_RE = re.compile(r"(.+?)\s*\([^()]*\)\s*(?:,(.*))?$")
STILL_PLAYING_RE = re.compile(r"still playing\b", re.IGNORECASE)
# The satellite wording on a standings line
# (`1: Hero (Russia), (qualified for the target tournament)`).
QUALIFIED_RE = re.compile(r"\bqualified\b", re.IGNORECASE)

USER_FINISHED_RE = re.compile(r"You finished\b(?:.*?\bin (\d+)(?:st|nd|rd|th)?\b)?")
USER_PATTERNS = {
    "reentries": re.compile(r"You made (\d+) re-entries"),
    "received": re.compile(r"You (?:made \d+ re-entries and )?received a total of\s*"
                           + SYMBOL + AMOUNT),
    "bounties": re.compile(r"You collected (\d+) bounties for\s*" + SYMBOL + AMOUNT),
}


def is_summary(text: str, file_name: str = "") -> bool:
    """True when the detection window holds a `PokerStars Tournament` header line."""
    return detects(lambda: any(line.startswith(HEADER_PREFIX) for line in head_lines(text)))


def parse_summary(text: str, file_name: str = "") -> TournamentSummary:
    """Read a PokerStars summary; raises ValueError without a header or a readable buy-in."""
    header_m = next(filter(None, map(HEADER_RE.match, head_lines(text))), None)
    if header_m is None:
        raise ValueError(f"Not a PokerStars tournament summary: {first_line(text)}")
    tid = int(header_m.group(1))
    lines = clean_lines(text)
    facts = scan(lines, HEADER_PATTERNS)

    currency, price = _price(facts, tid)
    target = to_amount(facts["target"].group(2)) if "target" in facts else None
    standings = [s for s in (_standing(m, target) for m in map(STANDING_RE.match, lines) if m)
                 if s is not None]

    return TournamentSummary(
        site_id=SITE_ID, tournament_id=tid, players=tuple(_with_user(standings, lines)),
        currency=currency, buy_in=price.buy_in, rake=price.fee, knockout_bounty=price.bounty,
        total_players=int(to_amount(facts["entrants"].group(1))) if "entrants" in facts else None,
        prize_pool=to_amount(facts["pool"].group(2)) if "pool" in facts else None,
        target_buy_in=target, finished_at_utc=_finish_time(facts.get("finished_at")),
    )


def _currency(symbol: str | None, code: str | None) -> str | None:
    """Currency of a price or prize pool: the trailing code when printed, else the symbol.

    `$4.40/$5/$0.60 USD` -> USD; `$30.00 CAD` -> CAD (the prize pool of a freeroll);
    `100 FPP` / `100 SC` -> FPP; `€5` -> EUR.
    """
    if code is not None:
        return "FPP" if code in POINT_CODES else code
    return CURRENCY_OF_SYMBOL.get(symbol or "")


def _price(facts: dict[str, re.Match[str]], tid: int) -> tuple[str | None, Price]:
    """(currency, price) from the Buy-In line; without one, take the currency of
    the prize pool line when one is printed.

    `Freeroll` and `Total Prize Pool: $30.00 CAD` -> CAD, buy-in 0, rake 0.
    A summary with neither a Buy-In line nor a Freeroll line reads its currency from the
    prize pool and leaves the entry cost unknown. With a Buy-In line the prize pool never
    sets the currency.
    """
    buy_in = facts.get("buy_in")
    if buy_in is None:
        pool = facts.get("pool")
        price = FREE if "freeroll" in facts else UNKNOWN_PRICE
        return (_currency(pool.group(1), pool.group("code")) if pool else None), price

    value = buy_in.group(1).strip()
    whole = PRICE_RE.match(value)
    if whole is None:
        raise ValueError(f"Cannot read the buy-in of tournament {tid}: {buy_in.group(0)}")
    amounts = list(PRICE_AMOUNT_RE.finditer(value))
    price = standard_price([to_amount(m.group(2)) for m in amounts])
    return _currency(amounts[0].group(1), whole.group("code")), price


def _standing(m: re.Match[str], target: Decimal | None) -> SummaryPlayer | None:
    """One standings line as an entry; None for a player still playing."""
    place, rest = int(m.group(1)), m.group(2)
    parts = NAME_AND_RESULT_RE.match(rest)
    if parts is None:
        return SummaryPlayer(rest.rstrip(",").strip(), place=place)
    name, result = parts.group(1).strip(), (parts.group(2) or "").strip()
    if STILL_PLAYING_RE.match(result):
        return None
    return SummaryPlayer(name, place=place, won=_won(result, target))


def _won(result: str, target: Decimal | None) -> Decimal:
    """The prize on a standings line: a satellite seat is worth the target's buy-in
    (`(qualified for the target tournament)` with a $215.00 target -> 215), else the first
    amount, else 0."""
    if QUALIFIED_RE.search(result):
        return target if target is not None else ZERO
    m = PRICE_AMOUNT_RE.search(result)
    return to_amount(m.group(2)) if m else ZERO


def _with_user(standings: list[SummaryPlayer], lines: list[str]) -> list[SummaryPlayer]:
    """The standings with the user's entry given its re-entries and bounties.

    The first `You` line says who the user is; the `You …` lines after it give the counts.
    """
    at = next((i for i, line in enumerate(lines) if line.startswith("You ")), None)
    finished = USER_FINISHED_RE.match(lines[at]) if at is not None else None
    if finished is None:
        return standings
    found = scan(lines[at + 1:], USER_PATTERNS)
    idx = _user_entry(standings, finished, found.get("received"))
    if idx is None:
        return standings

    bounties = found.get("bounties")
    user = standings[idx]
    marked = SummaryPlayer(
        user.username, place=user.place, won=user.won,
        bounty_won=to_amount(bounties.group(3)) if bounties else None,
        reentries=int(found["reentries"].group(1)) if "reentries" in found else 0,
        reentries_stated="reentries" in found, addons=0,
        bounty_count=int(bounties.group(1)) if bounties else None,
    )
    return [*standings[:idx], marked, *standings[idx + 1:]]


def _user_entry(standings: list[SummaryPlayer], finished: re.Match[str],
                received: re.Match[str] | None) -> int | None:
    """Index of the user's entry in the standings, or None when the lines do not say.

    `You finished in 1st place.` -> the first entry at that place.
    `You finished the tournament.` names no place: the user is the one entry whose prize is
    the total the user's `received a total of` line states (received $50.00, and only Hero's
    line shows $50.00). No such line, no entry with that prize, or several -> no entry is the
    user's. Not checked against Hand2Note's output: chosen now (the earlier reader took the
    first entry not still playing; no real summary with a place-less "You finished" line is
    in the repo).
    """
    if finished.group(1) is not None:
        place = int(finished.group(1))
        return next((i for i, s in enumerate(standings) if s.place == place), None)
    if received is None:
        return None
    total = to_amount(received.group(2))
    matches = [i for i, s in enumerate(standings) if s.won == total]
    return matches[0] if len(matches) == 1 else None


def _finish_time(m: re.Match[str] | None) -> datetime | None:
    """Naive UTC finish time from `Tournament finished <time> <zone>`, or None."""
    if m is None:
        return None
    try:
        return header_utc(m.group(1))
    except (ValueError, KeyError, OverflowError):
        return None
