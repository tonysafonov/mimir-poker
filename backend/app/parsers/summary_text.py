"""Text helpers shared by the four tournament summary readers (GG, PokerStars, 888, Winamax).

Pure functions over an already decoded summary text. No I/O, no DuckDB / FastAPI imports.

- cleaning: `clean_lines`, `head_lines` (the detection window, by characters), `first_line`
  (for messages);
- amounts: `AMOUNT` (a captured amount), `to_amount`, `first_amount`, `has_digits`;
- a one-pass scanner: `scan` keeps, per named pattern, the first line it matches;
- prices: `name_parts` gives each amount of a price its meaning from a per-room layout keyed
  by the number of amounts; `standard_price` applies the buy-in / bounty / fee layout that
  PokerStars, 888 and Winamax share, so each of those rooms only states its separator and
  how it reads a currency.
"""

from __future__ import annotations

import re
from decimal import Decimal
from typing import Callable, Mapping, NamedTuple

from app.parsers.common import AMT_NUM, chip_amount

ZERO = Decimal("0")

# Detection window, in characters only: a header within the first 4000 characters is
# recognised wherever it sits among the lines. In every summary text the tests use, the header
# is the first non-empty line, and the first ten non-empty lines of any of those texts (hand
# histories included) take under 450 characters, so no line count is kept on top.
WINDOW_CHARS = 4000

# One amount, captured: "1,250", "13,692.36", "0.98".
AMOUNT = f"({AMT_NUM})"
_AMOUNT_RE = re.compile(AMT_NUM)
_DIGIT_RE = re.compile(r"\d")

# NUL and the byte order mark may sit anywhere in a file; neither carries meaning.
_INVISIBLE = {0: None, 0xFEFF: None}


def clean_lines(text: str) -> list[str]:
    """The non-empty lines of `text`, trimmed, with NUL and BOM characters dropped."""
    stripped = (raw.strip() for raw in text.translate(_INVISIBLE).splitlines())
    return [line for line in stripped if line]


def head_lines(text: str) -> list[str]:
    """The detection window: the non-empty lines within the first WINDOW_CHARS characters."""
    return clean_lines(text.translate(_INVISIBLE)[:WINDOW_CHARS])


def first_line(text: str, width: int = 80) -> str:
    """The first non-empty line cut to `width` characters ("" for an empty text)."""
    lines = clean_lines(text)
    return lines[0][:width] if lines else ""


def to_amount(digits: str) -> Decimal:
    """Decimal of an amount with optional thousands separators ("1,250" -> 1250)."""
    return chip_amount(digits)


def first_amount(text: str) -> Decimal | None:
    """The first amount anywhere in `text`, or None."""
    m = _AMOUNT_RE.search(text)
    return to_amount(m.group(0)) if m else None


def has_digits(text: str) -> bool:
    """True when `text` holds at least one digit, i.e. could state an amount."""
    return _DIGIT_RE.search(text) is not None


def scan(lines: list[str], patterns: Mapping[str, re.Pattern[str]]) -> dict[str, re.Match[str]]:
    """One pass over `lines`: for each named pattern, its match on the first line it matches."""
    found: dict[str, re.Match[str]] = {}
    for line in lines:
        for key, pattern in patterns.items():
            if key not in found:
                m = pattern.match(line)
                if m:
                    found[key] = m
    return found


def detects(check: Callable[[], object]) -> bool:
    """Run a detection predicate; any error reads as "not a summary" (is_summary never raises)."""
    try:
        return bool(check())
    except Exception:  # noqa: BLE001
        return False


# --- prices -----------------------------------------------------------------------------------

# Meaning of each amount of a price by how many amounts it has. PokerStars `X/B/R`, 888
# `X + B + R` and Winamax `X€ + B€ + R€` read this way: a bounty, when there is one, sits
# between the buy-in and the fee.
STANDARD_LAYOUT: dict[int, tuple[str, ...]] = {
    1: ("buy_in",),
    2: ("buy_in", "fee"),
    3: ("buy_in", "bounty", "fee"),
}


def name_parts(amounts: list[Decimal],
               layout: Mapping[int, tuple[str, ...]]) -> dict[str, Decimal] | None:
    """{role: amount} for a price's amounts under `layout`; None for a count it cannot name."""
    roles = layout.get(len(amounts))
    return None if roles is None else dict(zip(roles, amounts))


class Price(NamedTuple):
    """A tournament price as TournamentSummary stores it."""

    buy_in: Decimal
    bounty: Decimal
    fee: Decimal | None    # None = the file prints no fee


UNKNOWN_PRICE = Price(ZERO, ZERO, None)
FREE = Price(ZERO, ZERO, ZERO)


def standard_price(amounts: list[Decimal]) -> Price | None:
    """Price of 1-3 amounts read with STANDARD_LAYOUT; None for any other count."""
    named = name_parts(amounts, STANDARD_LAYOUT)
    if named is None:
        return None
    if not any(amounts):
        return FREE
    return Price(named["buy_in"], named.get("bounty", ZERO), named.get("fee"))
