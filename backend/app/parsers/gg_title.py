"""Reading the title of a GGPoker tournament header.

The GG parser cuts the text between "Tournament #<id>," and " - Level" out of a tournament
hand's first line and passes it here. This module finds three things in it:

- where the No Limit Hold'em game words are (no such words = not a hand we read),
- the printed price (a currency sign directly followed by an amount),
- whether the game words carry the "Bounty" marker,

and what remains is the tournament name, kept as the title prints it. Two small helpers read
the speed and the knockout mark from words of the name.

Matching rules chosen here (not checked against Hand2Note's output): every keyword (game
words, speed words, knockout words) is matched as a whole word, ignoring letter case.
"""
from __future__ import annotations

import re
from decimal import Decimal
from typing import NamedTuple

from app.parsers.common import AMT_NUM as _AMT_NUM
from app.parsers.common import CURRENCY_BY_SYMBOL as _CURRENCY_BY_SYMBOL
from app.parsers.common import chip_amount as _chip_amount


class Price(NamedTuple):
    """A price token as printed: its span in the string read, value, currency code and sign."""

    start: int
    end: int
    amount: Decimal
    currency: str
    sign: str


class TitleReading(NamedTuple):
    """A title split into the printed name, the price (or None) and the game's bounty marker."""

    name: str
    price: Price | None
    bounty_marker: bool


# --- price tokens -------------------------------------------------------------------------

# Longest signs first, so "T$" and "C$" win over a bare "$".
_SIGNS = sorted(_CURRENCY_BY_SYMBOL, key=len, reverse=True)

# A sign, then an amount taken whole (atomic: "$1.5M" may not shrink to "$1"), then no letter or
# digit right after it: "$100K" / "$1M" are guarantees printed in a name, not prices.
_PRICE_TOKEN = re.compile(
    "(?P<sign>" + "|".join(re.escape(s) for s in _SIGNS) + ")"
    "(?P<amount>(?>" + _AMT_NUM + "))"
    r"(?!\w)"
)


def find_price(title: str) -> Price | None:
    """The first price token printed anywhere in `title` (positions in `title` as given).

    A dollar figure with a letter suffix is a guarantee and is passed over, so in
    "Mega $1.5M Special $20" the price is "$20". None when no token is printed.
    """
    for m in _PRICE_TOKEN.finditer(title):
        sign = m.group("sign")
        return Price(m.start(), m.end(), _normal(_chip_amount(m.group("amount"))),
                     _CURRENCY_BY_SYMBOL[sign], sign)
    return None


def _normal(amount: Decimal) -> Decimal:
    """The amount without trailing zeros and without an exponent ("10.00" -> 10, "1000")."""
    value = amount.normalize()
    return value.quantize(Decimal(1)) if value == value.to_integral_value() else value


# --- game words ---------------------------------------------------------------------------

# Words that may sit between "Hold'em" and "No Limit": the bounty marker, bracket groups and a
# repeated "Hold'em", in any order and number. Only "Bounty" means something; the rest is dropped
# with the game words.
_BOUNTY_WORD = "bounty"
_HOLDEM = r"hold['\u2019]em"
_DECORATION = r"(?:" + _BOUNTY_WORD + "|" + _HOLDEM + r"|\[[^\[\]]*\])"

# The spellings of No Limit Hold'em read as game words (own choice beyond GG's printed
# "Hold'em No Limit": the "(No Limit)" form and the "NLH" abbreviation).
_GAME_SPELLINGS = (
    _HOLDEM + r"(?P<decor>(?:\s+" + _DECORATION + r")*)\s+(?:no\s+limit|\(no\s+limit\))(?!\w)",
    r"(?<!\w)nlh(?!\w)",
)
_GAME_WORDS = re.compile("|".join(f"(?:{s})" for s in _GAME_SPELLINGS), re.IGNORECASE)
_BOUNTY_IN_DECOR = re.compile(r"(?<!\w)" + _BOUNTY_WORD + r"(?!\w)", re.IGNORECASE)

# Words naming another game when they stand right before the game words ("Short Deck Hold'em").
_OTHER_GAME_BEFORE = re.compile(r"(?<!\w)(?:short\s*deck|omaha|plo\w*)\s*$", re.IGNORECASE)

# Punctuation that may be left dangling where game words or a price were cut out.
_JOINT_MARKS = ",;:|/-\u2013\u2014"


def _is_space(ch: str) -> bool:
    return ch.isspace()


def _is_joint(ch: str) -> bool:
    return ch.isspace() or ch in _JOINT_MARKS


class _Span(NamedTuple):
    start: int
    end: int


class _Layout(NamedTuple):
    """Where a title's game words are: the name pieces around them and the bounty marker."""

    pieces: tuple[_Span, ...]
    games: tuple[_Span, ...]
    bounty_marker: bool


def _trimmed(title: str, start: int, end: int, left, right) -> _Span:
    """The span `start:end` with characters passing `left` / `right` taken off each side."""
    while start < end and left(title[start]):
        start += 1
    while end > start and right(title[end - 1]):
        end -= 1
    return _Span(start, end)


def _bracketed(title: str, span: _Span) -> _Span:
    """`span` widened to the bracket pair around it when the brackets hold nothing else."""
    inner = _trimmed(title, 0, span.start, lambda ch: False, _is_space).end
    outer = _trimmed(title, span.end, len(title), _is_space, lambda ch: False).start
    if inner > 0 and title[inner - 1] == "[" and outer < len(title) and title[outer] == "]":
        return _Span(inner - 1, outer + 1)
    return span


def _layout(title: str) -> _Layout | None:
    """Every No Limit Hold'em game-words run of `title` and the text pieces between them.

    A run alone in a bracket group takes the brackets with it. None when the title has no such
    run, or when another game's name stands right before one.
    """
    found = list(_GAME_WORDS.finditer(title))
    if not found or any(_OTHER_GAME_BEFORE.search(title, 0, m.start()) for m in found):
        return None
    games = tuple(_bracketed(title, _Span(m.start(), m.end())) for m in found)
    pieces = []
    cursor = 0
    for i, game in enumerate(games + (None,)):
        stop = len(title) if game is None else game.start
        left = _is_space if i == 0 else _is_joint
        right = _is_space if game is None else _is_joint
        pieces.append(_trimmed(title, cursor, stop, left, right))
        if game is not None:
            cursor = game.end
    marker = any(_BOUNTY_IN_DECOR.search(m.group("decor") or "") for m in found)
    return _Layout(tuple(pieces), games, marker)


def _piece_text(title: str, piece: _Span, price: Price | None) -> str:
    """The text of `piece`, minus the price when the price is printed at one of its ends.

    A price between name words stays where it is, so the name keeps the title's wording.
    """
    if price is not None and piece.start <= price.start and price.end <= piece.end:
        if price.start == piece.start:
            rest = _trimmed(title, price.end, piece.end, _is_joint, _is_space)
        elif price.end == piece.end:
            rest = _trimmed(title, piece.start, price.start, _is_space, _is_joint)
        else:
            rest = piece
        return title[rest.start:rest.end]
    return title[piece.start:piece.end]


def _price_fits(title: str, price: Price, games: tuple[_Span, ...]) -> bool:
    """Whether `price` points at a sign printed in `title`, outside the game words."""
    return (0 <= price.start < price.end <= len(title)
            and title.startswith(price.sign, price.start)
            and not any(price.start < g.end and g.start < price.end for g in games))


# --- readings -----------------------------------------------------------------------------

def read_regular(title: str, price: Price | None) -> TitleReading | None:
    """The reading of `title` given its price (or None to keep every amount in the name).

    The name is the title without its game words: the text in front of them, then any text
    after them. A price printed at either end of such a piece is taken out of it; a price
    between name words stays. Joints lose their spaces and dangling separators and are joined
    by one space. None when the title has no No Limit Hold'em game words, or when `price` does
    not point at a sign printed in `title` outside them.
    """
    layout = _layout(title)
    if layout is None:
        return None
    if price is not None and not _price_fits(title, price, layout.games):
        return None
    texts = (_piece_text(title, piece, price) for piece in layout.pieces)
    name = " ".join(t for t in texts if t).strip()
    return TitleReading(name, price, layout.bounty_marker)


def read_title(title: str) -> TitleReading | None:
    """Name, price and bounty marker of a GG tournament title; None if it is not No Limit Hold'em.

    Spaces at the ends do not count; the price's positions refer to the trimmed title.
    """
    text = title.strip()
    return read_regular(text, find_price(text))


# --- marks stated by the name ---------------------------------------------------------------

# Fastest speed first: a name with words of several speeds gets the fastest one.
_SPEED_WORDS: tuple[tuple[str, frozenset[str]], ...] = (
    ("hyper", frozenset({"hyper", "hyperturbo"})),
    ("turbo", frozenset({"turbo"})),
)

_KNOCKOUT_WORDS = frozenset({"bounty", "bounties", "knockout", "knockouts", "pko"})


def _words(name: str) -> set[str]:
    """The lower-case letter runs of `name` ("Hyper-Turbo [x]" -> {"hyper", "turbo", "x"})."""
    return {w.casefold() for w in re.findall(r"[^\W\d_]+", name)}


def speed_of(name: str) -> str | None:
    """"hyper" or "turbo" when a word of the name says so (hyper wins), else None."""
    words = _words(name)
    for speed, keywords in _SPEED_WORDS:
        if words & keywords:
            return speed
    return None


def is_knockout(name: str, bounty_marker: bool) -> bool:
    """True for the game's bounty marker or a knockout word in the name ("Bounty", "PKO")."""
    return bounty_marker or bool(_words(name) & _KNOCKOUT_WORDS)
