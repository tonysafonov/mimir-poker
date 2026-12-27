"""GGPoker tournament summary files -> TournamentSummary (app/parsers/common.py).

A GG summary is a short sheet written per tournament:

    Tournament #<id>, <title>          title line
    Buy-in: $1.5+$0.2+$1.5             facts, in any order, until the first "You" line
    1,250 Players
    Total Prize Pool: $3,750
    [1st : Hero, $4 ...]               prize lines (Spin & Gold style)
    You finished the tournament in 15th place.     finish line
    You received a total of $12.50.                result line (optional)

The text is cut into a `_Sheet` (title id, fact lines, finish line, result line); each output
field is then read by one small function. Pure text in, dataclass out: no DuckDB / FastAPI.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from decimal import Decimal

from app.parsers.common import SummaryPlayer, TournamentSummary

from app.parsers.ggpoker import SITE_ID

__all__ = ["is_summary", "parse_summary"]

ZERO = Decimal(0)

# --- text -------------------------------------------------------------------------------------

DETECTION_CHARS = 4000            # how much of the text start is_summary looks at
MESSAGE_WIDTH = 80                # first-line excerpt in the "not a summary" message
_IGNORED_CHARS = {0x0000: None, 0xFEFF: None}   # NUL and BOM carry no meaning anywhere
_LINE_BREAK = re.compile(r"\r\n|\r|\n")

_NUM = r"[0-9]+(?:,[0-9]{3})*(?:\.[0-9]+)?"     # 1,250 / 13,692.36 / 0.001
_INT = r"[0-9]+(?:,[0-9]{3})*"                  # a whole number with thousands separators


def _visible(text: str) -> str:
    """`text` without NUL and BOM characters."""
    return text.translate(_IGNORED_CHARS)


def _lines(visible_text: str) -> list[str]:
    """Non-empty lines, trimmed of Unicode whitespace; `\\n`, `\\r\\n` and `\\r` end a line."""
    return [s for s in (raw.strip() for raw in _LINE_BREAK.split(visible_text)) if s]


def _amount(digits: str) -> Decimal:
    """Decimal of an amount, thousands separators dropped, full precision kept."""
    return Decimal(digits.replace(",", ""))


# --- line forms -------------------------------------------------------------------------------

_TITLE = re.compile(r"Tournament #([0-9]+),")
_BUY_IN_LABEL = re.compile(r"buy-?in(?!\w)\s*:?", re.IGNORECASE)
_PRICE_PART = re.compile(rf"([^\d\s]*)\s*({_NUM})")
_ENTRANTS = re.compile(rf"({_INT})\s+(?i:players)(?!\w)")
_PRIZE_POOL = re.compile(rf"Total Prize Pool:[^0-9]*({_NUM})")
_PRIZE_LINE = re.compile(rf"([0-9]+)(?:st|nd|rd|th)\s*:\s*.*?,[^0-9]*({_NUM})")
_FINISHED = re.compile(r"You finished(?!\w)(?: the tournament)?(?: in ([0-9]+)(?:st|nd|rd|th)?)?")
_RECEIVED = re.compile(rf"You received a total of[^0-9]*({_NUM})")
_REENTERED = re.compile(rf"You made ([0-9]+) re-entries and received a total of[^0-9]*({_NUM})")
_HAND_HEADER = "Poker Hand #"
_YOU = "You"

# Buy-in symbol -> stored currency code.
_CURRENCIES: dict[str, str | None] = {"$": "USD", "T$": "T$", "¥": "CNY", "": None}


# --- the sheet --------------------------------------------------------------------------------

@dataclass(frozen=True)
class _Sheet:
    """A summary text cut into its parts (lines already cleaned)."""

    tournament_id: int
    facts: list[str]            # lines after the title, before the first "You" line
    finish: str | None          # the first "You" line
    result: str | None          # the line right after it

    @classmethod
    def read(cls, text: str) -> "_Sheet":
        lines = _lines(_visible(text))
        head = _TITLE.match(lines[0]) if lines else None
        if head is None:
            excerpt = lines[0][:MESSAGE_WIDTH] if lines else ""
            raise ValueError(f"Not a GGPoker tournament summary: {excerpt}")
        body = lines[1:]
        cut = next((i for i, line in enumerate(body) if line.startswith(_YOU)), len(body))
        after = body[cut:]
        return cls(int(head.group(1)), body[:cut],
                   after[0] if after else None, after[1] if len(after) > 1 else None)

    def first_fact(self, pattern: re.Pattern[str]) -> re.Match[str] | None:
        """`pattern`'s match on the first fact line that begins with it."""
        return next((m for m in map(pattern.match, self.facts) if m), None)


# --- fields -----------------------------------------------------------------------------------

@dataclass(frozen=True)
class _Price:
    currency: str | None
    buy_in: Decimal
    rake: Decimal | None


_NO_PRICE = _Price(None, ZERO, None)


def _price(sheet: _Sheet) -> _Price:
    """Currency, buy-in and fee from the first buy-in line of the fact area.

    Parts `A[+B[+C]]` = prize-pool share, fee, bounty share (missing parts count 0).
    buy_in = A + C, so a bounty share stays inside the buy-in and knockout_bounty is always 0
    (app/tournament_results.py takes buy_in + rake as what an entry costs);
    rake = B exactly as printed, never derived from a price in the tournament title.
    Not checked against Hand2Note's output. The fee read from the buy-in line alone is a
    choice made now (an earlier version derived it from a price in the title).
    """
    label_line = next((line for line in sheet.facts if _BUY_IN_LABEL.match(line)), None)
    if label_line is None:
        return _NO_PRICE
    rest = label_line[_BUY_IN_LABEL.match(label_line).end():]
    parts = [_PRICE_PART.fullmatch(p.strip()) for p in rest.split("+")]
    if len(parts) > 3 or not all(parts):
        raise ValueError(f"Cannot read the buy-in of tournament {sheet.tournament_id}: {label_line}")
    symbol = parts[0].group(1)
    if symbol not in _CURRENCIES:
        raise ValueError(f"Unsupported currency {symbol!r} in tournament {sheet.tournament_id}")
    pool_share, fee, bounty_share = ([_amount(p.group(2)) for p in parts] + [ZERO, ZERO])[:3]
    return _Price(_CURRENCIES[symbol], pool_share + bounty_share, fee)


def _total_players(sheet: _Sheet) -> int | None:
    """`<whole number> Players` (any case) on a fact line; a fractional count is not read."""
    m = sheet.first_fact(_ENTRANTS)
    return int(_amount(m.group(1))) if m else None


def _prize_pool(sheet: _Sheet) -> Decimal | None:
    """The first amount after `Total Prize Pool:` on a fact line."""
    m = sheet.first_fact(_PRIZE_POOL)
    return _amount(m.group(1)) if m else None


def _place(finish: str) -> int:
    """Digits of `You finished [the tournament] in <n>[st|nd|rd|th]`; 0 (unknown) without them."""
    m = _FINISHED.match(finish)
    return int(m.group(1)) if m and m.group(1) else 0


def _prize_for_place(sheet: _Sheet, place: int) -> Decimal:
    """Amount of the first fact-area prize line `<n><suffix> : <name>, <amount>` for `place`.

    Read for every GG summary whatever the title; the name is not compared with Hero and
    the suffix is not checked against the number. 0 when no line has the place (or the place
    is unknown). Not checked against Hand2Note's output.
    """
    if place <= 0:
        return ZERO
    for line in sheet.facts:
        m = _PRIZE_LINE.fullmatch(line)
        if m and int(m.group(1)) == place:
            return _amount(m.group(2))
    return ZERO


def _won_and_reentries(sheet: _Sheet, place: int) -> tuple[Decimal, int | None]:
    """(won, reentries) from the result line, else the prize lines for Hero's place."""
    line = sheet.result or ""
    m = _RECEIVED.match(line)
    if m:
        return _amount(m.group(1)), None
    m = _REENTERED.match(line)
    if m:
        return _amount(m.group(2)), int(m.group(1))
    return _prize_for_place(sheet, place), None


def _hero(sheet: _Sheet) -> SummaryPlayer:
    """The user's result; the first "You" line must be a `You finished` line."""
    if sheet.finish is None or not _FINISHED.match(sheet.finish):
        raise ValueError(f'Tournament {sheet.tournament_id} summary has no "You finished" line')
    place = _place(sheet.finish)
    won, reentries = _won_and_reentries(sheet, place)
    return SummaryPlayer(username="Hero", place=place, won=won, bounty_won=None,
                         reentries=reentries or 0, reentries_stated=reentries is not None)


# --- public -----------------------------------------------------------------------------------

def is_summary(text: str, file_name: str = "") -> bool:
    """True when `text` is a GGPoker tournament summary (by content; `file_name` is ignored).

    Looks at the first 4000 characters only (NUL / BOM not counted): the first line is a
    title line, the second a buy-in line (readable or not), and no line there begins with
    `Poker Hand #` (a hand history). Never raises.
    """
    try:
        head = _lines(_visible(text)[:DETECTION_CHARS])
        return (len(head) >= 2
                and _TITLE.match(head[0]) is not None
                and _BUY_IN_LABEL.match(head[1]) is not None
                and not any(line.startswith(_HAND_HEADER) for line in head))
    except Exception:  # noqa: BLE001 - detection answers, it never fails
        return False


def parse_summary(text: str, file_name: str = "") -> TournamentSummary:
    """The TournamentSummary of a GGPoker summary text (`file_name` is ignored).

    Reads the whole text. `is_spin_title` is left False (a choice made now): the game kind is
    to be derived where a screen needs it. Raises ValueError for a text it cannot read: not a
    title line first, no "You finished" line, an unreadable buy-in line, an unsupported
    currency symbol.
    """
    sheet = _Sheet.read(text)
    hero = _hero(sheet)
    price = _price(sheet)
    return TournamentSummary(
        site_id=SITE_ID,
        tournament_id=sheet.tournament_id,
        players=(hero,),
        currency=price.currency,
        buy_in=price.buy_in,
        rake=price.rake,
        knockout_bounty=ZERO,
        total_players=_total_players(sheet),
        prize_pool=_prize_pool(sheet),
        is_spin_title=False,
    )
