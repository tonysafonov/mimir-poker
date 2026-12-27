"""Reading the head of a partypoker hand history.

The head is the first few lines of a hand: the "Hand History for Game" line, the game line,
the table line, the button line, the player count and the first seat. A tournament hand's game
line names the game, the buy-in and a `Trny:<number>` token; its table line names the
tournament, its id in parentheses and the table number after `Table #`.

Everything here is pure text work: no database, no I/O, no state between calls. The tournament
rules are our own reading of the partypoker format; none of them is checked against
Hand2Note's output.
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from decimal import Decimal

from app.parsers.common import AMT_NUM, CURRENCY_BY_SYMBOL, TournamentInfo, chip_amount

# How many non-blank lines make up a hand's head.
HEAD_WINDOW = 6

_BOM = "\ufeff"
_NUL = "\x00"
_ZERO = Decimal(0)

# Export lines some partypoker tools put above a hand; they are not part of the head.
_EXPORT_LINE = re.compile(r"#Game No\s*:", re.IGNORECASE)


# --------------------------------------------------------------------------- text and head


def normalise(text: str) -> str:
    """The hand text without a leading byte-order mark and without NUL characters (download
    corruption, never part of a hand); line ends, spaces and blank lines are kept as they are."""
    if text.startswith(_BOM):
        text = text[1:]
    return text.replace(_NUL, "") if _NUL in text else text


def head_lines(text: str) -> list[str]:
    """The first HEAD_WINDOW non-blank lines of the hand, trimmed, in text order.

    The text is normalised first (BOM and NULs dropped), and `#Game No : <n>` export lines are
    skipped without counting against the window. Fewer lines in the text give fewer items.
    """
    head: list[str] = []
    for raw in normalise(text).split("\n"):
        line = raw.strip()
        if not line or _EXPORT_LINE.match(line):
            continue
        head.append(line)
        if len(head) == HEAD_WINDOW:
            break
    return head


# --------------------------------------------------------------------------- game line

# Betting-limit words a partypoker game line opens with (as lower-case word tuples), mapped to
# one spelling.
_LIMIT_WORDS: dict[tuple[str, ...], str] = {
    ("nl",): "NL",
    ("no", "limit"): "NL",
    ("pl",): "PL",
    ("pot", "limit"): "PL",
    ("fl",): "FL",
    ("fixed", "limit"): "FL",
    ("limit",): "FL",
}
_LONGEST_LIMIT = max(len(k) for k in _LIMIT_WORDS)

# The (limit, game) pairs this module reads a buy-in for.
_READABLE_GAMES = {("NL", "texas hold'em")}

# A word of a game's name: letters, then letters, apostrophes, slashes or hyphens.
_GAME_WORD = re.compile(r"[A-Za-z][A-Za-z'/\-]*")
_TRNY_TOKEN = re.compile(r"Trny:[0-9]+")
_FREEROLL_WORD = "freeroll"

_SYMBOL_ALT = "|".join(re.escape(s) for s in sorted(CURRENCY_BY_SYMBOL, key=len, reverse=True))

# "<symbol><amount> [<code>] [Buy-in]" in the price position.
_PRICE = re.compile(
    rf"(?P<symbol>{_SYMBOL_ALT})(?P<amount>{AMT_NUM})(?: (?P<code>[A-Z]{{3}}))?(?: Buy-in)?"
)


@dataclass(frozen=True)
class _GameLine:
    """A tournament game line cut into its parts."""
    limit: str        # one spelling: "NL", "PL", "FL"
    game: str         # the game's name as printed, single-spaced
    price_text: str   # the tokens between the game and `Trny:`, single-spaced ("" = none)


def _split_game_line(game_line: str) -> _GameLine | None:
    """The parts of a tournament game line (limit, game name, price position, `Trny:<n>`),
    or None for any other line."""
    tokens = game_line.split()
    limit = None
    for size in range(_LONGEST_LIMIT, 0, -1):
        limit = _LIMIT_WORDS.get(tuple(t.lower() for t in tokens[:size]))
        if limit:
            break
    if not limit:
        return None
    rest = tokens[size:]
    game_size = 0
    while (game_size < len(rest) and _GAME_WORD.fullmatch(rest[game_size])
           and rest[game_size].lower() != _FREEROLL_WORD):
        game_size += 1
    if game_size == 0:
        return None
    for at in range(game_size, len(rest)):
        if _TRNY_TOKEN.fullmatch(rest[at]):
            return _GameLine(limit, " ".join(rest[:game_size]), " ".join(rest[game_size:at]))
    return None


def marks_tournament(game_line: str) -> bool:
    """True for a partypoker tournament game line: a limit and a game name at the start and a
    `Trny:<number>` token later on the line. Any game counts, readable or not."""
    return _split_game_line(game_line) is not None


@dataclass(frozen=True)
class Price:
    amount: Decimal | None
    currency: str | None
    freeroll: bool


def read_price(game_line: str) -> Price:
    """The buy-in printed on a No Limit Hold'em tournament game line.

    An empty price position leaves the cost unknown. FREEROLL means zero cost.
    A priced line gives the amount without thousands commas and the printed currency code, or
    the code of the symbol when none is printed. Raises ValueError for a line that is not a
    tournament game line, for another game, and for a price without a currency symbol or with
    more than one amount.
    """
    parts = _split_game_line(game_line)
    if parts is None:
        raise ValueError(f"not a partypoker tournament game line: {game_line!r}")
    if (parts.limit, parts.game.lower()) not in _READABLE_GAMES:
        raise ValueError(f"tournament game not read: {parts.limit} {parts.game}")
    if not parts.price_text:
        return Price(None, None, False)
    if parts.price_text.lower() == _FREEROLL_WORD:
        return Price(_ZERO, None, True)
    price = _PRICE.fullmatch(parts.price_text)
    if price is None:
        raise ValueError(f"buy-in not readable: {parts.price_text!r}")
    currency = price["code"] or CURRENCY_BY_SYMBOL[price["symbol"]]
    return Price(chip_amount(price["amount"]), currency, False)


# --------------------------------------------------------------------------- table line

# "Table <name> (<id digits>)", an optional dash, then "Table #<number>". The lazy name makes
# the id the last all-digit group standing right before "Table #".
_TOURNAMENT_TABLE_LINE = re.compile(
    r"""Table\s+
    (?P<name>.*?)\s*
    \((?P<id>[0-9]+)\)
    \s*(?:-\s*)?
    Table\ \#(?P<number>[0-9]+)(?![0-9A-Za-z])
    """,
    re.VERBOSE,
)


@dataclass(frozen=True)
class TableLine:
    name: str
    id_text: str
    number: str

    @property
    def label(self) -> str:
        """The table's display name: "<name> (<id>) #<number>"."""
        return f"{self.name} ({self.id_text}) #{self.number}"


def read_table_line(line: str) -> TableLine:
    """Name, tournament id and table number of a tournament table line.

    The id is the last parenthesised all-digit group before `Table #`, of any length; the
    name is everything between `Table ` and it, parentheses included, trimmed. Whatever follows
    the table number is ignored. Raises ValueError when there is no such group and number.
    """
    found = _TOURNAMENT_TABLE_LINE.match(line.strip())
    if found is None:
        raise ValueError(f"not a partypoker tournament table line: {line!r}")
    return TableLine(found["name"].strip(), found["id"], found["number"])


# --------------------------------------------------------------------------- name marks

# Each mark is a run of whole words; a name carries the mark when the run appears among its
# words (case-insensitive). Speed marks are listed fastest first: the first one present wins.
_SPEED_MARKS: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("hyper", ("hyper",)),
    ("turbo", ("turbo",)),
)
_SPIN_MARK = ("spins",)
_DOUBLE_OR_NOTHING_MARK = ("double", "or", "nothing")
_FREEROLL_MARK = ("freeroll",)

_NAME_WORD = re.compile(r"[^\W_]+")


def _name_words(name: str) -> list[str]:
    """The words of a tournament name: maximal runs of letters and digits, case-folded."""
    return [w.casefold() for w in _NAME_WORD.findall(name)]


def _has_run(words: list[str], run: tuple[str, ...]) -> bool:
    """True when `run` occurs in `words` as adjacent whole words."""
    size = len(run)
    return any(tuple(words[i:i + size]) == run for i in range(len(words) - size + 1))


def name_speed(name: str) -> str | None:
    """"hyper" when the name has the word Hyper, else "turbo" for the word Turbo, else None.
    Whole words only: Hyperturbo, Turbos or Fast mark nothing."""
    words = _name_words(name)
    for speed, run in _SPEED_MARKS:
        if _has_run(words, run):
            return speed
    return None


# --------------------------------------------------------------------------- tournament


def build_info(game_line: str, table_line: str) -> TournamentInfo:
    """The tournament a head describes: id and name from the table line, buy-in and currency
    from the game line, speed / spin / Double or Nothing / freeroll from the name's words (a
    missing price alone leaves the entry cost unknown). Raises ValueError from read_price or
    read_table_line."""
    price = read_price(game_line)
    table = read_table_line(table_line)
    words = _name_words(table.name)
    free = price.freeroll or _has_run(words, _FREEROLL_MARK)
    return TournamentInfo(
        tournament_id=int(table.id_text),
        name=table.name,
        buy_in=_ZERO if free and price.amount is None else price.amount,
        currency=price.currency,
        speed=name_speed(table.name),
        is_spin=_has_run(words, _SPIN_MARK),
        is_double_or_nothing=_has_run(words, _DOUBLE_OR_NOTHING_MARK),
        is_freeroll=free,
    )


# --------------------------------------------------------------------------- blinds


@dataclass(frozen=True)
class Blinds:
    sb: Decimal
    bb: Decimal
    ante: Decimal | None


# "Blinds-Antes(<sb>/<bb> -<ante>)" or "Blinds(<sb>/<bb>)"; the ante part is optional on both.
_BLIND_GROUP = re.compile(
    rf"(?<![A-Za-z])Blinds(?:-Antes)?\((?P<sb>{AMT_NUM})/(?P<bb>{AMT_NUM})"
    rf"(?: +-(?P<ante>{AMT_NUM}))?\)"
)


def read_blinds(text: str) -> Blinds | None:
    """The first blind group found anywhere in `text`, in chips; ante None when absent or 0.
    None when the text has no blind group (every cash hand)."""
    found = _BLIND_GROUP.search(text)
    if found is None:
        return None
    ante = chip_amount(found["ante"]) if found["ante"] else None
    return Blinds(chip_amount(found["sb"]), chip_amount(found["bb"]), ante or None)


def tournament_blinds(blinds: Blinds | None, preflop: list[dict]) -> tuple[Decimal, Decimal]:
    """The hand's small and big blind in chips: the head's blind group when there is one,
    else the first small-blind post and the first big-blind post (0 for one that is missing)."""
    if blinds is not None:
        return blinds.sb, blinds.bb
    first: dict[str, Decimal] = {}
    for act in preflop:
        kind = act.get("action")
        if kind in ("sb", "bb") and kind not in first:
            first[kind] = act["amount"]
    return first.get("sb", _ZERO), first.get("bb", _ZERO)
