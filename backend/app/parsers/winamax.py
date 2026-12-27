"""
Winamax hand history parser.

Parses a single hand history text block into structured data.
Returns a ParsedHand dataclass — does NOT write to DB or compute stat flags.

Tournament hands: the head is read by `_read_tournament_head` into a `_Head` (the header
by `_parse_tour_header`, the table line by `_parse_tour_table`, the seat lines), the result
lines by `_result_fields`; the action lines go through the same body loop as cash hands,
with chip amounts.
"""

import re
from dataclasses import dataclass
from decimal import Decimal
from datetime import datetime
from typing import Callable

from app import clock
from types import SimpleNamespace

from app.parsers.common import (
    AMT_NUM, HandTournamentResult, ParsedHand, TournamentInfo, _ZERO, _assign_positions,
    chip_amount, compute_uncalled_returns, drop_sitting_out, finish_tournament_hand, fmt_chips,
)

SITE_ID = 5
SITE_CODE = "WMX"
SITE_NAME = "Winamax"
CLOCK = clock.UTC  # "... 2013/11/07 11:01:28 UTC"

# Streets in order for investment/uncalled computation

# ── Regex patterns ──

RE_HEADER = re.compile(
    r"Winamax Poker - CashGame - HandId: #([0-9-]+) - "
    r"Holdem no limit \(([0-9.]+)€/([0-9.]+)€\) - "
    r"(\d{4}/\d{2}/\d{2} \d{2}:\d{2}:\d{2}) UTC"
)
RE_TABLE = re.compile(
    r"Table: '([^']+)' (\d+)-max \(real money\) Seat #(\d+) is the button"
)
RE_SEAT = re.compile(
    r"Seat (\d+): (.+?) \(([0-9.]+)€\)"
)
RE_DEALT = re.compile(
    r"Dealt to (.+?) \[(\w{2}) (\w{2})\]"
)
RE_FLOP = re.compile(r"\*\*\* FLOP \*\*\* \[(.+?)\]")
RE_TURN = re.compile(r"\*\*\* TURN \*\*\* \[.+?\] ?\[(\w{2})\]")
RE_RIVER = re.compile(r"\*\*\* RIVER \*\*\* \[.+?\] ?\[(\w{2})\]")
RE_SHOWDOWN = re.compile(r"\*\*\* SHOW DOWN \*\*\*")
RE_SUMMARY = re.compile(r"\*\*\* SUMMARY \*\*\*")

# Actions — no colon before action keyword
RE_FOLD = re.compile(r"^(.+?) folds$")
RE_CHECK = re.compile(r"^(.+?) checks$")
RE_ALLIN_MARKER = re.compile(r"and is all-in")


# Shows hand
RE_SHOWS = re.compile(r"^(.+?) shows \[(\w{2}) (\w{2})\]")

# Summary section
RE_BOARD = re.compile(r"Board: \[(.+?)\]")
RE_SUMMARY_SEAT = re.compile(r"Seat (\d+): ")
RE_SUMMARY_SHOWED = re.compile(r" showed \[(\w{2}) (\w{2})\]")


def _body_regexes(c: str, n: str) -> SimpleNamespace:
    """The amount-bearing body regexes with currency suffix `c` and amount capture `n`
    (cash: "1.25€"; tournaments: chips "1500", a "€" accepted)."""
    return SimpleNamespace(
        SMALL_BLIND=re.compile(r"^(.+?) posts small blind " + n + c + r"( and is all-in)?$"),
        BIG_BLIND=re.compile(r"^(.+?) posts big blind " + n + c + r"( and is all-in)?$"),
        CALL=re.compile(r"^(.+?) calls " + n + c + r"(?:\s+and is all-in)?$"),
        BET=re.compile(r"^(.+?) bets " + n + c + r"(?:\s+and is all-in)?$"),
        RAISE=re.compile(r"^(.+?) raises " + n + c + r" to " + n + c + r"(?:\s+and is all-in)?$"),
        COLLECTED=re.compile(r"^(.+?) collected " + n + c + r" from pot$"),
        SUMMARY_POT_RAKE=re.compile(r"Total pot " + n + c + r" \| Rake " + n + c),
        SUMMARY_WON=re.compile(r" won " + n + c),
        # Tournaments post antes (the cash reader keeps none)
        ANTE=re.compile(r"^(.+?) posts ante " + n + c + r"( and is all-in)?$"),
    )


_CASH = _body_regexes("€", r"([0-9.]+)")
_TOUR = _body_regexes("€?", "(" + AMT_NUM + ")")

# ── Text normalisation ──

# BOM and NUL vanish; a Windows-1252 euro decoded badly (\x80 or U+FFFD) is a euro again.
_CHAR_FIXES = str.maketrans({"\ufeff": None, "\x00": None, "\x80": "€", "\ufffd": "€"})


def _normalise(text: str) -> str:
    """The text with BOM / NUL removed and broken euro signs restored."""
    return text.translate(_CHAR_FIXES)


def _lines(text: str) -> list[str]:
    """Normalised non-blank lines, each trimmed."""
    return [s for s in (raw.strip() for raw in _normalise(text).split("\n")) if s]


_TOURNAMENT_HEAD = "Winamax Poker - Tournament"
_SUMMARY_FILE_HEAD = "Winamax Poker - Tournament summary"
_UTF8_BOM = b"\xef\xbb\xbf"


def _is_tournament_lines(lines: list[str]) -> bool:
    return bool(lines) and lines[0].startswith(_TOURNAMENT_HEAD)


# ── Tournament head ──

_TIME_FORMAT = "%Y/%m/%d %H:%M:%S"
_TIME = r"\d{4}/\d{2}/\d{2} \d{2}:\d{2}:\d{2}"
_LEVEL_MAX = 32767          # the stored level column is a 16-bit integer


@dataclass
class _Head:
    """What a tournament hand's header, table line and seat lines say."""
    hand_id: str
    played_at_utc: datetime
    sb: Decimal
    bb: Decimal
    stakes: str
    table_name: str
    table_size: int
    button_seat: int
    seats: list[dict]
    body: list[str]
    tournament: TournamentInfo
    level: int | None = None
    header_ante: Decimal | None = None


def _split_seats(lines: list[str], pattern: re.Pattern) -> tuple[list[re.Match], list[str]]:
    """The seat-line matches at the start of `lines` and the lines after them."""
    found: list[re.Match] = []
    for i, line in enumerate(lines):
        m = pattern.fullmatch(line)
        if not m:
            return found, lines[i:]
        found.append(m)
    return found, []


def _seat_dicts(matches: list[re.Match], value: Callable[[str], Decimal]) -> list[dict]:
    return [{"seat": int(m["seat"]), "username": m["name"], "stack": value(m["stack"])}
            for m in matches]


# The header is read left to right with a cursor, one small pattern per step:
#
#   prefix | ["name"] | label ":" | price [level: N] | - HandId: #id | - game (blinds) - time
#
# Label forms. Observed in the fixtures: `"Freezeout 5€" buyIn: 4.50€ + 0.50€ level: 5 - ...`
# (tournament_basic). Also read, not checked against Hand2Note's output: no quoted name
# (`buyIn: 4.50€ ...`) and any other label without digits, quotes or colons before the
# colon, including none (`"X" : 4.50€ ...`). A price with no colon before it
# (`"X" 4.50€ + 0.50€ level: 5`) has digits where the label would be, so it is a header error.

_NAME_AND_LABEL = re.compile(r'\s*(?:"(?P<name>[^"]*)")?[^0-9":]*:')
_HAND_ID_MARK = re.compile(r"\s*-\s*HandId: #(?P<hand_id>[0-9-]+)")
_HEADER_TAIL = re.compile(rf" - (?P<game>.*?) \((?P<blinds>[^)]*)\) - (?P<time>{_TIME})")
_TRAILING_LEVEL = re.compile(r"level:\s*(?P<level>\d+)$")


@dataclass(frozen=True)
class _TourHeader:
    """The fields of a tournament header line, still as printed."""
    name: str
    price: str
    level: str | None
    hand_id: str
    game: str
    blinds: str
    time: str


def _parse_tour_header(header: str) -> _TourHeader | None:
    """The header's parts, or None when the line is not a tournament header."""
    if not header.startswith(_TOURNAMENT_HEAD):
        return None
    pos = len(_TOURNAMENT_HEAD)
    opening = _NAME_AND_LABEL.match(header, pos)
    if opening is None:
        return None
    pos = opening.end()
    for mark in _HAND_ID_MARK.finditer(header, pos):
        tail = _HEADER_TAIL.match(header, mark.end())
        if tail is None:
            continue
        money = header[pos:mark.start()]
        level = _TRAILING_LEVEL.search(money)
        if level is not None:
            money = money[:level.start()]
        return _TourHeader(
            name=opening["name"] or "",
            price=money.strip(),
            level=level["level"] if level else None,
            hand_id=mark["hand_id"],
            game=tail["game"],
            blinds=tail["blinds"],
            time=tail["time"],
        )
    return None


# The table line is read with the one spacing every fixture table line shows:
# `... 6-max (real money) Seat #1 is the button` (tournament_basic), a single space on each
# side of the parenthesis.
_TOUR_TABLE = re.compile(
    r"Table: '(?P<quoted>[^']*)' (?P<size>\d+)-max \((?:real|play) money\) "
    r"Seat #(?P<button>\d+) is the button"
)

# The quoted table text of a tournament line: `<name><glued groups>[#<table no>]`. Every
# real line in the fixtures glues the tournament id to the name with no space between them:
# `'Freezeout 5€(456789123)#004'`, `'KO Hunter(556677889)#012'` (tournament_basic).
#
# Group label rule (not checked against Hand2Note's output: chosen). No real Winamax line in
# the fixtures shows a group between the name and the id; only synthetic cases do
# (`'Sat(A)(123456)#002'`). So no letter list is kept. Instead, one parenthesised group
# without digits, whitespace or parentheses inside, glued to the name the same way the id
# is (no space before it), is a group label: it is read apart from the name and not output.
# A group after a space (`'A (b)(123456)#2'`) is name text, and a name holding "(" is a
# table error.
_GLUED_GROUP = re.compile(r"(?<!\s)\((?P<inner>[^()]*)\)$")
_TABLE_NUMBER = re.compile(r"#(?P<no>\d+)$")


@dataclass(frozen=True)
class _TourTable:
    name: str
    number: str | None
    tournament_id: int
    size: int
    button: int


def _peel_glued_groups(text: str) -> tuple[str, list[str]]:
    """`text` without the parenthesised groups glued to its end, and their insides in
    reading order (`'Sat(A)(12)'` -> `('Sat', ['A', '12'])`)."""
    groups: list[str] = []
    while (g := _GLUED_GROUP.search(text)) is not None:
        groups.insert(0, g["inner"])
        text = text[:g.start()]
    return text, groups


def _is_group_label(inner: str) -> bool:
    """True for the inside of a group label: some text with no digit and no whitespace."""
    return bool(inner) and not any(ch.isdigit() or ch.isspace() for ch in inner)


def _parse_tour_table(line: str) -> _TourTable | None:
    """The table line's parts, or None when it is not in that form.

    The quoted text loses its `#<table no>` first; the groups glued to what is left must
    then be an optional group label followed by the all-digit tournament id. The rest is
    the table name, which must not contain "(".
    """
    m = _TOUR_TABLE.match(line)
    if m is None:
        return None
    quoted = m["quoted"]
    number = _TABLE_NUMBER.search(quoted)
    if number is not None:
        quoted = quoted[:number.start()]
    name, groups = _peel_glued_groups(quoted)
    *labels, tournament_id = groups or [""]
    if not tournament_id.isdecimal() or not all(map(_is_group_label, labels)):
        return None
    if len(labels) > 1 or "(" in name:
        return None
    return _TourTable(name=name, number=number["no"] if number else None,
                      tournament_id=int(tournament_id),
                      size=int(m["size"]), button=int(m["button"]))


_TOUR_SEAT = re.compile(
    rf"Seat (?P<seat>\d+): (?P<name>.+?) \((?P<stack>{AMT_NUM})€?"
    rf"(?P<bounty>, {AMT_NUM}€ bounty)?\)"
)
_PRICE_PART = re.compile(rf"(?P<num>{AMT_NUM})(?P<euro>€?)")

# Price parts in print order, by how many parts the price has.
_PRICE_LAYOUT = {
    1: ("buy_in",),
    2: ("buy_in", "rake"),
    3: ("buy_in", "knockout_bounty", "rake"),
}
# Blind parts in print order, by count (2 parts = no header ante).
_BLINDS_LAYOUT = {
    2: ("sb", "bb"),
    3: ("ante", "sb", "bb"),
}


def _read_price(text: str, header: str) -> dict[str, Decimal]:
    """Buy-in parts of a price text; ValueError for a malformed or play-money price."""
    parts = [_PRICE_PART.fullmatch(p.strip()) for p in text.split("+")]
    if len(parts) not in _PRICE_LAYOUT or not all(parts):
        raise ValueError(f"Cannot parse tournament buy-in: {header}")
    if not parts[0]["euro"]:
        raise ValueError(f"Play-money tournaments are not imported: {header}")
    return {key: chip_amount(m["num"]) for key, m in zip(_PRICE_LAYOUT[len(parts)], parts)}


def _read_blinds(text: str, header: str) -> dict[str, Decimal]:
    """Header ante (when printed), small and big blind of a blinds group."""
    parts = [p.strip().removesuffix("€") for p in text.split("/")]
    layout = _BLINDS_LAYOUT.get(len(parts))
    if layout is None or not all(re.fullmatch(AMT_NUM, p) for p in parts):
        raise ValueError(f"Cannot parse tournament blinds: {header}")
    return {key: chip_amount(p) for key, p in zip(layout, parts)}


def _level(text: str | None) -> int | None:
    """The blind level, None when absent or outside the stored 16-bit range."""
    if text is None:
        return None
    n = int(text)
    return n if 0 <= n <= _LEVEL_MAX else None


# Name keywords: every flag a tournament name sets is read with this one table. A keyword
# is a phrase of whole name words; it matches when those words stand next to each other, in
# that order, anywhere in the name, case ignored (letters and digits make words, anything
# else separates them). Not checked against Hand2Note's output: chosen. The keywords are
# Winamax's public product names:
#   "Expresso"          Winamax's three-player sit & go with a drawn prize pool (its Spin
#                       format). Fixture: `"Expresso Nitro"` on a 3-max table
#                       (`'Expresso Nitro(778899001)#0' 3-max`, tournament_basic hand 2).
#   "Nitro"             the faster Expresso ("Expresso Nitro"): turbo speed. Fixtures:
#                       `Expresso Nitro`, `EXPRESSO NITRO` -> turbo; `Expresso` -> None.
#   "Double or Nothing" the sit & go where the top half of the field doubles its buy-in.
#                       Only a synthetic case carries it.
_NAME_KEYWORDS: tuple[tuple[str, str, object], ...] = (
    # (phrase, TournamentInfo field, value it sets)
    ("expresso", "is_spin", True),
    ("nitro", "speed", "turbo"),
    ("double or nothing", "is_double_or_nothing", True),
)
_WORD = re.compile(r"[^\W_]+")


def _name_flags(name: str) -> dict[str, object]:
    """The TournamentInfo fields the name's keywords set (fields not set keep defaults)."""
    padded = " " + " ".join(_WORD.findall(name.casefold())) + " "
    return {fld: value for phrase, fld, value in _NAME_KEYWORDS if f" {phrase} " in padded}


# Knockout signs. Either one makes the tournament a knockout. Hands that show each sign:
#   price bounty part  a three-part price. The one real-looking KO hand, "KO Hunter"
#                      (tournament_basic hand 1, `2€ + 2€ + 0.50€`), shows it together with
#                      seat bounties; a synthetic case shows the price alone.
#   seat bounty        `Seat 3: Hero (30000, 3€ bounty)` (the same KO Hunter hand); alone
#                      only in synthetic cases (with a two-part or a one-part price).

def _knockout_signs(price: dict[str, Decimal], seats: list[re.Match]) -> set[str]:
    """Which of the knockout signs the head shows."""
    signs = set()
    if "knockout_bounty" in price:
        signs.add("price bounty part")
    if any(s["bounty"] for s in seats):
        signs.add("seat bounty")
    return signs


def _tournament_info(name: str, table_id: int, price: dict[str, Decimal],
                     seats: list[re.Match]) -> TournamentInfo:
    """TournamentInfo from the head's name, table id, price parts and seat lines."""
    return TournamentInfo(
        tournament_id=table_id,
        name=name,
        buy_in=price["buy_in"],
        currency="EUR",
        is_knockout=bool(_knockout_signs(price, seats)),
        is_freeroll=price["buy_in"] == 0,
        rake=price.get("rake"),
        knockout_bounty=price.get("knockout_bounty"),
        **_name_flags(name),
    )


def _read_tournament_head(lines: list[str]) -> _Head:
    """The head of a tournament hand (normalised, trimmed lines); ValueError when it does
    not read, and on a game other than No Limit Hold'em."""
    header = lines[0]
    h = _parse_tour_header(header)
    if h is None:
        raise ValueError(f"Cannot parse Winamax tournament header: {header}")
    if h.game.strip().lower() != "holdem no limit":
        raise ValueError(f"Unsupported tournament game: {h.game}")
    price = _read_price(h.price, header)
    blinds = _read_blinds(h.blinds, header)
    table_line = lines[1] if len(lines) > 1 else ""
    t = _parse_tour_table(table_line)
    if t is None:
        raise ValueError(f"Cannot parse table line: {table_line}")
    seat_matches, body = _split_seats(lines[2:], _TOUR_SEAT)
    info = _tournament_info(h.name, t.tournament_id, price, seat_matches)
    sb, bb = blinds["sb"], blinds["bb"]
    return _Head(
        hand_id=h.hand_id,
        played_at_utc=datetime.strptime(h.time, _TIME_FORMAT),
        sb=sb, bb=bb,
        stakes=f"{fmt_chips(sb)}/{fmt_chips(bb)}",
        table_name=t.name + (f"#{t.number}" if t.number else ""),
        table_size=t.size,
        button_seat=t.button,
        seats=_seat_dicts(seat_matches, chip_amount),
        body=body,
        tournament=info,
        level=_level(h.level),
        header_ante=blinds.get("ante"),
    )


# ── Tournament result lines ──

def _won(m: re.Match) -> Decimal:
    return chip_amount(m["won"]) if m["won"] else _ZERO


# (phrase the rest of the line starts with, fields it sets)
_RESULT_PHRASES: tuple[tuple[re.Pattern, Callable[[re.Match], dict]], ...] = (
    (re.compile(rf"finished the tournament in (?P<place>\d+)[^\W\d_]+ +place"
                rf"(?: and received (?P<won>{AMT_NUM}))?"),
     lambda m: {"place": int(m["place"]), "won": _won(m)}),
    (re.compile(rf"wins the tournament and receives (?P<won>{AMT_NUM})"),
     lambda m: {"place": 1, "won": _won(m)}),
    (re.compile(rf"re-buys and receives .*? for (?P<rebuy>{AMT_NUM})"),
     lambda m: {"rebuy": chip_amount(m["rebuy"])}),
)


def _result_fields(line: str, names_longest_first: list[str]) -> tuple[str, dict] | None:
    """(player, fields) when `line` is a result line of a seated player, else None."""
    for name in names_longest_first:
        if line.startswith(name + " "):
            rest = line[len(name) + 1:]
            for pattern, fields in _RESULT_PHRASES:
                m = pattern.match(rest)
                if m:
                    return name, fields(m)
            return None
    return None


def tournament_info(hand_text: str) -> TournamentInfo | None:
    """What a tournament hand's head says about its tournament; None for a cash hand.

    Raises ValueError for a tournament head it cannot read.
    """
    lines = _lines(hand_text)
    if not _is_tournament_lines(lines):
        return None
    return _read_tournament_head(lines).tournament


def is_tournament_head(head: bytes) -> bool:
    """True when a file's first bytes (leading BOMs allowed) start a Winamax tournament hand."""
    while head.startswith(_UTF8_BOM):
        head = head[len(_UTF8_BOM):]
    return (head.startswith(_TOURNAMENT_HEAD.encode() + b" ")
            and not head.startswith(_SUMMARY_FILE_HEAD.encode()))


def detect(sample: str) -> bool:
    """Check if this content is a Winamax hand history (a tournament summary is not
    one)."""
    s = sample[:500]
    return "Winamax Poker" in s and not s.lstrip("\ufeff \r\n").startswith(
        "Winamax Poker - Tournament summary")


def split_hands(content: str) -> list[str]:
    """Split a file with multiple Winamax hand histories into individual hands."""
    parts = re.split(r'\n(?=Winamax Poker)', content)
    return [p.strip() for p in parts if p.strip()]


def hand_complete(hand_text: str) -> bool:
    """The hand is fully written: its summary has seat lines (only some seats are listed)."""
    from app.parsers.common import summary_seats_complete
    return summary_seats_complete(hand_text, "*** SUMMARY ***", all_seats=False)


def extract_hand_id(hand_text: str) -> str | None:
    """Extract hand ID from the header line."""
    m = re.search(r'HandId: #([0-9-]+)', hand_text)
    return m.group(1) if m else None


def parse_hand_history(hand_text: str) -> ParsedHand:
    """Parse a single Winamax hand history into structured data.

    Returns a ParsedHand dataclass. Does NOT write to DB or compute stats.
    """
    # Strip BOM and NUL, restore a Windows-1252 euro sign decoded as \x80 or U+FFFD
    hand_text = _normalise(hand_text)
    lines = _lines(hand_text)

    # ── Parse header ──
    tournament = None
    if _is_tournament_lines(lines):
        head = _read_tournament_head(lines)
        tournament, level, header_ante = head.tournament, head.level, head.header_ante
        hand_id, played_at_utc = head.hand_id, head.played_at_utc
        sb_amount, bb_amount, stakes = head.sb, head.bb, head.stakes
        table_name, table_size, button_seat = head.table_name, head.table_size, head.button_seat
        seats, body_lines = head.seats, head.body
        R, num = _TOUR, chip_amount
    else:
        m = RE_HEADER.search(lines[0])
        if not m:
            raise ValueError(f"Cannot parse Winamax header: {lines[0]}")

        hand_id = m.group(1)
        sb_amount = Decimal(m.group(2))
        bb_amount = Decimal(m.group(3))
        played_at_utc = datetime.strptime(m.group(4), "%Y/%m/%d %H:%M:%S")

        def _fmt_stake(d: Decimal) -> str:
            if d == d.to_integral_value():
                return f"\u20ac{int(d)}"
            return f"\u20ac{d:.2f}"
        stakes = f"{_fmt_stake(sb_amount)}/{_fmt_stake(bb_amount)}"

        # ── Parse table info ──
        m = RE_TABLE.search(lines[1])
        if not m:
            raise ValueError(f"Cannot parse table line: {lines[1]}")

        table_name = m.group(1)
        table_size = int(m.group(2))
        button_seat = int(m.group(3))
        R, num = _CASH, Decimal

        # ── Parse seats ──
        seats = []
        line_idx = 2
        while line_idx < len(lines):
            m = RE_SEAT.match(lines[line_idx])
            if not m:
                break
            seats.append({"seat": int(m.group(1)), "username": m.group(2),
                          "stack": Decimal(m.group(3))})
            line_idx += 1
        body_lines = lines[line_idx:]
    played_at = clock.to_local(played_at_utc)
    game_type = "NLH"
    game_mode = ""  # Winamax doesn't have fast-fold in these histories

    if not seats:
        raise ValueError("No seats found")

    _assign_positions(seats, button_seat, table_size)
    username_set = {s["username"] for s in seats}
    name_by_seat = {s["seat"]: s["username"] for s in seats}

    # ── Parse action lines ──
    hero_cards = {}
    actions_by_street = {"preflop": [], "flop": [], "turn": [], "river": []}
    current_street = "preflop"
    board_cards = {"flop": [], "turn": [], "river": []}
    collected = {}
    total_rake = _ZERO
    went_to_showdown_players = set()
    in_showdown = False
    in_summary = False

    sb_player = None
    bb_player = None

    action_order = 0
    # Tournament result lines (before the summary), by player
    t_res: dict[str, dict] = {}
    t_names = sorted(username_set, key=len, reverse=True) if tournament is not None else []

    for line in body_lines:
        if tournament is not None and not in_summary:
            result = _result_fields(line, t_names)
            if result:
                name, fields = result
                t_res.setdefault(name, {}).update(fields)
                continue

        # Street markers
        if line == "*** ANTE/BLINDS ***":
            current_street = "preflop"
            continue
        if line.startswith("*** PRE-FLOP ***"):
            current_street = "preflop"
            continue

        m = RE_FLOP.match(line)
        if m:
            current_street = "flop"
            board_cards["flop"] = m.group(1).split()
            continue
        m = RE_TURN.match(line)
        if m:
            current_street = "turn"
            board_cards["turn"] = [m.group(1)]
            continue
        m = RE_RIVER.match(line)
        if m:
            current_street = "river"
            board_cards["river"] = [m.group(1)]
            continue

        if RE_SHOWDOWN.match(line):
            in_showdown = True
            continue
        if RE_SUMMARY.match(line):
            in_summary = True
            continue

        # Summary section
        if in_summary:
            m = R.SUMMARY_POT_RAKE.search(line)
            if m:
                total_rake = num(m.group(2))
                continue

            m = RE_BOARD.search(line)
            if m:
                cards = m.group(1).split()
                if not board_cards["flop"] and len(cards) >= 3:
                    board_cards["flop"] = cards[:3]
                if not board_cards["turn"] and len(cards) >= 4:
                    board_cards["turn"] = [cards[3]]
                if not board_cards["river"] and len(cards) >= 5:
                    board_cards["river"] = [cards[4]]
                continue

            # Only parse the result after the complete name, which can
            # itself contain whitespace, a seat label or the word "won".
            seat = RE_SUMMARY_SEAT.match(line)
            uname = name_by_seat.get(int(seat.group(1))) if seat else None
            if uname is not None:
                result = line[seat.end():].removeprefix(uname)
                showed = RE_SUMMARY_SHOWED.search(result)
                if showed:
                    hero_cards[uname] = (showed.group(1), showed.group(2))
                won = R.SUMMARY_WON.search(result)
                if won:
                    collected[uname] = collected.get(uname, _ZERO) + num(won.group(1))
            continue

        # Dealt hole cards
        if line.startswith("Dealt to"):
            m = RE_DEALT.match(line)
            if m:
                hero_cards[m.group(1)] = (m.group(2), m.group(3))
            continue

        if tournament is not None:
            m = R.ANTE.match(line)
            if m:
                action_order += 1
                actions_by_street["preflop"].append({
                    "username": m.group(1), "action": "ante", "amount": num(m.group(2)),
                    "is_all_in": bool(m.group(3)), "order": action_order,
                })
                continue

        # Small blind
        m = R.SMALL_BLIND.match(line)
        if m:
            uname = m.group(1)
            amt = num(m.group(2))
            sb_player = uname
            action_order += 1
            actions_by_street["preflop"].append({
                "username": uname,
                "action": "sb",
                "amount": amt,
                "is_all_in": bool(m.group(3)),
                "order": action_order,
            })
            continue

        # Big blind
        m = R.BIG_BLIND.match(line)
        if m:
            uname = m.group(1)
            amt = num(m.group(2))
            bb_player = uname
            action_order += 1
            actions_by_street["preflop"].append({
                "username": uname,
                "action": "bb",
                "amount": amt,
                "is_all_in": bool(m.group(3)),
                "order": action_order,
            })
            continue

        # Collected during hand body — use summary as authoritative for won amounts,
        # but still parse these for the body
        if not in_summary:
            m = R.COLLECTED.match(line)
            if m:
                # Body collected — skip, summary is authoritative
                continue

        # Shows hand (during showdown)
        m = RE_SHOWS.match(line)
        if m:
            uname = m.group(1)
            if uname in username_set:
                hero_cards[uname] = (m.group(2), m.group(3))
                went_to_showdown_players.add(uname)
            continue

        # ── Voluntary actions ──
        is_all_in = bool(RE_ALLIN_MARKER.search(line))

        m = RE_FOLD.match(line)
        if m:
            uname = m.group(1)
            if uname in username_set:
                action_order += 1
                actions_by_street[current_street].append({
                    "username": uname,
                    "action": "fold",
                    "amount": _ZERO,
                    "is_all_in": False,
                    "order": action_order,
                })
            continue

        m = RE_CHECK.match(line)
        if m:
            uname = m.group(1)
            if uname in username_set:
                action_order += 1
                actions_by_street[current_street].append({
                    "username": uname,
                    "action": "check",
                    "amount": _ZERO,
                    "is_all_in": False,
                    "order": action_order,
                })
            continue

        m = R.CALL.match(line)
        if m:
            uname = m.group(1)
            amt = num(m.group(2))
            if uname in username_set:
                action_order += 1
                actions_by_street[current_street].append({
                    "username": uname,
                    "action": "call",
                    "amount": amt,
                    "is_all_in": is_all_in,
                    "order": action_order,
                })
            continue

        m = R.BET.match(line)
        if m:
            uname = m.group(1)
            amt = num(m.group(2))
            if uname in username_set:
                action_order += 1
                actions_by_street[current_street].append({
                    "username": uname,
                    "action": "bet",
                    "amount": amt,
                    "is_all_in": is_all_in,
                    "order": action_order,
                })
            continue

        m = R.RAISE.match(line)
        if m:
            uname = m.group(1)
            raise_to = num(m.group(3))  # Store the "to" amount
            if uname in username_set:
                action_order += 1
                actions_by_street[current_street].append({
                    "username": uname,
                    "action": "raise",
                    "amount": raise_to,
                    "is_all_in": is_all_in,
                    "order": action_order,
                })
            continue

    # ── Showdown detection ──
    if len(went_to_showdown_players) >= 2:
        in_showdown = True

    # ── Compute uncalled returns ──
    uncalled_returns = compute_uncalled_returns(actions_by_street)
    site_collected = dict(collected)

    # Winamax prints no "Uncalled bet returned" line: the uncalled amount is
    # folded into "won X€" (Total pot includes it too). Take it back out so
    # the winner isn't credited twice (collected + uncalled return).
    for uname, amt in uncalled_returns.items():
        if uname in collected:
            collected[uname] = max(collected[uname] - amt, _ZERO)

    parsed = drop_sitting_out(ParsedHand(
        hand_id=hand_id,
        site_id=SITE_ID,
        played_at=played_at,
        played_at_utc=played_at_utc,
        game_type=game_type,
        game_mode=game_mode,
        stakes=stakes,
        sb_amount=sb_amount,
        bb_amount=bb_amount,
        table_name=table_name,
        table_size=table_size,
        button_seat=button_seat,
        seats=seats,
        actions_by_street=actions_by_street,
        board_cards=board_cards,
        hero_cards=hero_cards,
        uncalled_returns=uncalled_returns,
        collected=collected,
        total_rake=total_rake,
        total_jackpot=_ZERO,
        went_to_showdown_players=went_to_showdown_players,
        in_showdown=in_showdown,
        sb_player=sb_player,
        bb_player=bb_player,
        raw_text=hand_text,
        site_collected=site_collected,
    ))
    if tournament is None:
        return parsed
    results = {name: HandTournamentResult(place=f.get("place", 0), won=f.get("won", _ZERO),
                                          rebuy=f.get("rebuy", _ZERO))
               for name, f in t_res.items()}
    return finish_tournament_hand(parsed, tournament, level, header_ante, results)
