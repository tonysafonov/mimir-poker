"""
PokerStars hand history parser.

Parses a single hand history text block into structured data.
Returns a ParsedHand dataclass — does NOT write to DB or compute stat flags.
"""

import re
from dataclasses import dataclass
from decimal import Decimal
from datetime import datetime
from typing import NamedTuple

from app import clock
from types import SimpleNamespace

from app.parsers.common import (
    AMT_NUM, HandTournamentResult, ParsedHand, TournamentInfo, _ZERO,
    _assign_positions, chip_amount, compute_uncalled_returns, drop_sitting_out,
    finish_tournament_hand, fmt_chips, parse_roman,
)

SITE_ID = 2
SITE_CODE = "PS"
SITE_NAME = "PokerStars"
# "time ZONE" or "time ZONE [time ET]": the zone is converted (clock.PS_ZONES), the bracketed
# time preferred when the line ends with "]" (the time Hand2Note shows).
CLOCK = clock.STATED

# Skip lines that are informational, not actions
RE_SKIP = re.compile(
    r"is disconnected|has timed out|is sitting out|is connected|"
    r"has returned|was removed from the table|said,|"
    r"leaves the table|joins the table|"
    r"doesn't show hand"
)

# Regex patterns
RE_HEADER = re.compile(
    r"PokerStars (?:Zoom )?(?:Hand|Game) #(\w+):\s+"
    r"Hold'em No Limit \((?:\$|€|£|EUR|GBP)([0-9.]+)/(?:\$|€|£|EUR|GBP)([0-9.]+)"
    r"(?:\s*(?:USD|EUR|GBP))?\)"
    r" - (\d{4}/\d{2}/\d{2} \d{1,2}:\d{2}(?::\d{2})?)"
)
# A header time and the zone after it ("2024/01/15 19:45:12 CET"); seconds are optional
RE_TIME_ZONE = re.compile(r"(\d{4})/(\d{2})/(\d{2}) (\d{1,2}):(\d{2})(?::(\d{2}))?\s*([A-Za-z]*)")
RE_ZOOM = re.compile(r"PokerStars Zoom (?:Hand|Game) #")
RE_TABLE = re.compile(
    r"Table '([^']+)' (\d+)-max Seat #(\d+) is the button"
)
# Currency prefix pattern: dollar, euro and pound tables (pound tables have a rake table
# of their own, app/rake_rules.py)
_C = r"(?:\$|€|£|EUR|GBP)"
RE_DEALT = re.compile(
    r"Dealt to (.+?) \[(\w{2}) (\w{2})\]"
)
RE_FOLD = re.compile(r"^(.+?): folds")
RE_CHECK = re.compile(r"^(.+?): checks")
RE_ALLIN_MARKER = re.compile(r"and is all-in")
RE_FLOP = re.compile(r"\*\*\* FLOP \*\*\* \[(.+?)\]")
RE_TURN = re.compile(r"\*\*\* TURN \*\*\* \[.+?\] \[(\w{2})\]")
RE_RIVER = re.compile(r"\*\*\* RIVER \*\*\* \[.+?\] \[(\w{2})\]")
RE_SHOWDOWN = re.compile(r"\*\*\* SHOW DOWN \*\*\*")
RE_SUMMARY = re.compile(r"\*\*\* SUMMARY \*\*\*")
RE_SHOWS = re.compile(r"^(.+?): shows \[(\w{2}) (\w{2})\]")
RE_BOARD = re.compile(r"Board \[(.+?)\]")
# Heads-up the button is also the small blind: "(button) (small blind)"
RE_SEAT_USERNAME = re.compile(
    r"Seat (?P<seat>\d+): (?P<name>.+?)(?:\s+\((?:button|small blind|big blind)\))*\s+(?:showed|mucked|folded|collected|won|received)"
)
RE_SUMMARY_SEAT = re.compile(r"Seat (\d+): ")
RE_SHOWED = re.compile(r" (?:showed|mucked) \[(\w{2}) (\w{2})\]")


def _body_regexes(c: str, n: str) -> SimpleNamespace:
    """The body's amount-bearing regexes with currency prefix `c` and amount capture `n`
    (cash: "$1.25"; tournaments: chips "1,500")."""
    return SimpleNamespace(
        SEAT=re.compile(r"Seat (\d+): (.+?) \(" + c + n + r" in chips\)\s*"),
        ANTE=re.compile(r"^(.+?): posts the ante " + c + n),
        SMALL_BLIND=re.compile(r"^(.+?): posts small blind " + c + n),
        BIG_BLIND=re.compile(r"^(.+?): posts big blind " + c + n),
        CALL=re.compile(r"^(.+?): calls " + c + n + r"(?:\s+and is all-in)?"),
        BET=re.compile(r"^(.+?): bets " + c + n + r"(?:\s+and is all-in)?"),
        RAISE=re.compile(r"^(.+?): raises " + c + n + r" to " + c + n + r"(?:\s+and is all-in)?"),
        UNCALLED=re.compile(r"Uncalled bet \(" + c + n + r"\) returned to (.+)"),
        COLLECTED_FROM_POT=re.compile(
            r"^(.+?) collected " + c + n + r" from (main pot|side pot(?:-(\d+))?|pot)"),
        SB_AND_BB=re.compile(r"^(.+?): posts small & big blinds " + c + n),
        STRADDLE=re.compile(r"^(.+?): (?:posts )?straddle " + c + n),
        SUMMARY_POT_RAKE=re.compile(r"Total pot " + c + n + r".*?\| Rake " + c + n),
        COLLECTED_WON_AMOUNT=re.compile(r"(?:collected|won) \(" + c + n + r"\)"),
    )


_CASH = _body_regexes(_C, r"([0-9.]+)")
# Tournament body amounts are chips ("1,500"); a currency sign is accepted and ignored
_TOUR = _body_regexes(r"(?:\$|€|£)?", "(" + AMT_NUM + ")")


# ── Tournament head, seats and result lines ──────────────────────────────────────────

@dataclass(frozen=True)
class TournamentHead:
    """What a tournament hand's header line and table line state."""
    hand_id: str
    small_blind: Decimal
    big_blind: Decimal
    ante: Decimal | None
    level: int
    time_text: str
    table_name: str
    table_size: int
    button_seat: int
    tournament: TournamentInfo


@dataclass(frozen=True)
class TournamentSeat:
    """One tournament seat line: seat, name, chips and the bounty it states (None: none)."""
    seat: int
    username: str
    stack: Decimal
    bounty: Decimal | None


def is_tournament_head(head: bytes) -> bool:
    """True when the bytes start with a tournament header's opening (auto-import rescan)."""
    return isinstance(head, (bytes, bytearray)) and _OPENING_B.match(head) is not None


def is_tournament_header(line: str) -> bool:
    """True when the line starts with a tournament header's opening."""
    return isinstance(line, str) and _OPENING.match(line) is not None


def parse_tournament_header(line: str) -> tuple[
        str, dict, int, bool, int, Decimal, Decimal, Decimal | None, str]:
    """(hand_id, price, tournament_id, is_shootout, level, small_blind, big_blind, ante or
    None, time_text) of one header line, as given (not stripped). `price` holds buy_in /
    rake / knockout_bounty / currency / is_freeroll. Raises ValueError on a form it does not
    know, on play money and on a game other than No Limit Hold'em (not imported, as for
    cash).

    The checks run in this order, so the first problem found is the one reported: header
    form, game, price, level part, blinds."""
    parts = _header_parts(line)
    if parts.game != _PLAYABLE_GAME:
        raise ValueError(f"Unsupported tournament game: {parts.game}")
    price = _price(parts.price, parts.prefix, line)
    level = _level_part(parts.level_part, line)
    small_blind, big_blind, ante = _blinds(level.blinds, line)
    return (parts.hand_id, price, int(parts.tournament_id), level.shootout, level.number,
            small_blind, big_blind, ante, level.time_text)


def read_tournament_head(header_line: str, table_line: str) -> TournamentHead:
    """The header's fields, the table line's name / size / button and the tournament they
    describe. Raises ValueError; header errors come before table-line errors.

    Only an explicit Spin & Go label identifies that product."""
    (hand_id, price, tournament_id, shootout, level, small_blind, big_blind, ante,
     time_text) = parse_tournament_header(header_line)
    table_name, table_size, button_seat = _table(table_line)
    tournament = TournamentInfo(
        tournament_id=tournament_id,
        name="",
        buy_in=price["buy_in"],
        currency=price["currency"],
        is_knockout=price["knockout_bounty"] is not None,
        speed=None,
        is_spin=bool(re.search(r"\bSpin\s*&\s*Go\b", table_name, re.IGNORECASE)),
        is_freeroll=price["is_freeroll"],
        is_shootout=shootout,
        rake=price["rake"],
        knockout_bounty=price["knockout_bounty"],
        is_double_or_nothing=False,
        is_blast=False,
        spin_multiplier=None,
    )
    return TournamentHead(hand_id, small_blind, big_blind, ante, level, time_text,
                          table_name, table_size, button_seat, tournament)


def tournament_info(hand_text: str) -> TournamentInfo | None:
    """The tournament the first two lines describe; None when the first line is not a
    tournament header; raises ValueError when the head cannot be read. BOM / NUL characters
    and surrounding whitespace are ignored."""
    text = hand_text.replace("\ufeff", "").replace("\x00", "").strip()
    first, *more = text.split("\n", 2)
    first = first.strip()
    if not is_tournament_header(first):
        return None
    second = more[0].strip() if more else ""
    return read_tournament_head(first, second).tournament


def read_tournament_seat(line: str) -> TournamentSeat | None:
    """Seat number, name, stack and stated bounty of a seat line; None for any other line."""
    m = _SEAT_LINE.match(line)
    if m is None:
        return None
    seat, name, stack, bounty = m.groups()
    return TournamentSeat(int(seat), name, chip_amount(stack),
                          None if bounty is None else chip_amount(bounty))


# ── result lines ─────────────────────────────────────────────────────────────────────
#
# A result line (the text after a seated player's name) is one of a closed set of forms:
# placing, tournament win, knockout, ticket, entry, re-buy, add-on. Each form is a row of
# `_RESULT_FORMS`: a recogniser that returns a match object (or None) and a writer that turns
# the match into the record fields it sets. A text that no row recognises is not a result
# line; there is no fallback row. The knockout, ticket and entry forms are whole-line
# patterns. None of these forms has been checked against Hand2Note's output on a real
# PokerStars file.

# Money slots: an amount is taken whole (atomic group, so a shorter prefix of it is never
# tried), a sign may be followed by whitespace.
_R_AMT = "(?>" + AMT_NUM + ")"
_R_SIGNED = r"(?:C\$|\$|€|£)\s*(" + _R_AMT + ")"
_R_MONEY = r"(?:(?:C\$|\$|€|£)\s*)?(" + _R_AMT + ")"

_PLACING = re.compile(r" finished the tournament in ([0-9]+)\w*\s+place")
_PLACING_PRIZE = re.compile(r" and received " + _R_MONEY)
_TITLE = re.compile(r" wins the tournament")
_TITLE_PRIZE = re.compile(r" and receives " + _R_MONEY)
_KNOCKOUT = re.compile(
    r" wins " + _R_MONEY + r" for (?:eliminating|splitting the elimination of) .+", re.DOTALL)
_TICKET = re.compile(
    r" wins (?:a " + _R_SIGNED + r" ticket|a ticket worth " + _R_SIGNED + r")\.?")
_ENTRY = re.compile(r" wins an entry to tournament #[0-9]+(?: \(" + _R_SIGNED + r"\))?\.?")
_REBUY = re.compile(r" re-buys and receives")
_ADDON = re.compile(r" takes the add-on and receives")
# Price cues of a re-buy / add-on. Every match of `_PRICE_CUE` in the text after the opening
# words is a place that can state the price, and it has a rank:
#   rank 0 (group 1): "for " directly followed by a money, signed or bare;
#   rank 1 (group 2): a signed amount standing anywhere.
# The two kinds never begin at the same character ("f" against a sign), so one scan finds
# every cue of both kinds.
_PRICE_CUE = re.compile(r"for " + _R_MONEY + "|" + _R_SIGNED)


def _first_group(m: re.Match) -> Decimal | None:
    """The amount of the first slot of `m` that captured text (None when none did)."""
    for text in m.groups():
        if text is not None:
            return chip_amount(text)
    return None


def _prize_after(m: re.Match, follow: re.Pattern) -> Decimal | None:
    """The money read by `follow` directly where `m` ended, or None."""
    after = follow.match(m.string, m.end())
    return chip_amount(after.group(1)) if after else None


def _cue_rank(cue: re.Match) -> tuple[int, int]:
    """Sort key of a price cue: its rank (0 = after "for ", 1 = a lone signed amount), then
    where it begins."""
    return (0 if cue.group(1) is not None else 1, cue.start())


def _stated_price(tail: str) -> Decimal | None:
    """The price a re-buy / add-on states in `tail` (the text after its opening words): the
    amount of the cue with the lowest (rank, position); None when `tail` holds no cue.

    Not checked against Hand2Note's output. Examples: "3000 chips for $2.00" -> 2.00,
    "3000 chips for 2 FPP" -> 2, "chips ($2.00)" -> 2.00, "$5 for $6" -> 6,
    "1500 chips for $5 for $6" -> 5, "2000 chips forfeit $3" -> 3 (no "for " in it),
    "for T$2" -> 2 (the lone "$2"), "for free" / "for -5" / "3000 chips" -> None. A tail
    without a cue still leaves the line a result line that writes nothing."""
    cues = list(_PRICE_CUE.finditer(tail))
    if not cues:
        return None
    best = min(cues, key=_cue_rank)
    return chip_amount(best.group(1) if best.group(1) is not None else best.group(2))


def _placing_fields(m: re.Match, res: dict) -> dict:
    """Placing: the place, and the prize after "place" (0 when none is stated)."""
    prize = _prize_after(m, _PLACING_PRIZE)
    return {"place": int(m.group(1)), "won": Decimal("0") if prize is None else prize}


def _title_fields(m: re.Match, res: dict) -> dict:
    """Tournament win: place 1, and the prize when "and receives <money>" follows."""
    prize = _prize_after(m, _TITLE_PRIZE)
    return {"place": 1} if prize is None else {"place": 1, "won": prize}


def _knockout_fields(m: re.Match, res: dict) -> dict:
    """Knockout: the amount added to the bounties already recorded for the player."""
    amount = _first_group(m)
    earlier = res.get("bounty_won")
    return {"bounty_won": amount if earlier is None else earlier + amount}


def _prize_fields(m: re.Match, res: dict) -> dict:
    """Ticket / Entry: the stated value as the prize (nothing when no value is stated)."""
    prize = _first_group(m)
    return {} if prize is None else {"won": prize}


def _price_fields(key: str):
    """Re-buy / Add-on: the price paid, under `key` (nothing when no price is stated)."""
    def fields(m: re.Match, res: dict) -> dict:
        price = _stated_price(m.string[m.end():])
        return {} if price is None else {key: price}
    return fields


# (recogniser, writer). Recognisers take the rest of the line; `match` = the text begins
# with the form, `fullmatch` = the text is exactly the form.
_RESULT_FORMS = (
    (_PLACING.match, _placing_fields),
    (_TITLE.match, _title_fields),
    (_KNOCKOUT.fullmatch, _knockout_fields),
    (_TICKET.fullmatch, _prize_fields),
    (_ENTRY.fullmatch, _prize_fields),
    (_REBUY.match, _price_fields("rebuy")),
    (_ADDON.match, _price_fields("addon")),
)


def _read_result(rest: str, res: dict, *, has_bounty: bool, seat_bounty: dict) -> bool:
    """Read the text of one hand line after a player's name into that player's record `res`
    (keys place / won / bounty_won / rebuy / addon); True for a result line, even when it
    states nothing readable; False (and `res` untouched) otherwise.

    `has_bounty` and `seat_bounty` are accepted for the callers and change nothing: a
    player's bounty is only what the knockout lines state for that player. In particular the
    winner of a knockout gets no bounty from the other seats' stated bounties (not checked
    against Hand2Note's output)."""
    for recognise, fields in _RESULT_FORMS:
        m = recognise(rest)
        if m is not None:
            res.update(fields(m, res))
            return True
    return False


def _line_owner(line: str, names) -> str | None:
    """The longest of `names` that the line begins with, followed by one space."""
    owners = [n for n in names if line.startswith(n + " ")]
    return max(owners, key=len) if owners else None


def record_result_line(line: str, names, results: dict, *, has_bounty: bool,
                       seat_bounty: dict) -> bool:
    """The owner of a hand line among the seated `names` (the longest name the line begins
    with, followed by one space), and that line read into `results[owner]`; False (and
    `results` untouched) when the line is no seated player's result line."""
    owner = _line_owner(line, names)
    if owner is None:
        return False
    record = results.get(owner, {})
    if not _read_result(line[len(owner):], record, has_bounty=has_bounty,
                        seat_bounty=seat_bounty):
        return False
    results[owner] = record
    return True


# ── private helpers of the tournament part: shared notation ──────────────────────────

# Currency signs and the currency each names; "C$" comes before "$" so it is tried first.
_SIGN_CURRENCY = {"C$": "CAD", "$": "USD", "€": "EUR", "£": "GBP"}
_SIGN = "(?:" + "|".join(re.escape(s) for s in _SIGN_CURRENCY) + ")"
_AMOUNT = re.compile(AMT_NUM)
_BLANKS = re.compile(r"\s*")
_DIGITS = re.compile(r"[0-9]+")


class _Cursor:
    """A read position in a text. Each `take_*` either consumes what it reads and returns
    it, or reads nothing, leaves the position where it was and returns a false value."""
    __slots__ = ("text", "pos")

    def __init__(self, text: str, pos: int = 0):
        self.text = text
        self.pos = pos

    def take(self, literal: str) -> bool:
        if self.text.startswith(literal, self.pos):
            self.pos += len(literal)
            return True
        return False

    def take_re(self, pattern: re.Pattern) -> re.Match | None:
        m = pattern.match(self.text, self.pos)
        if m:
            self.pos = m.end()
        return m

    def take_until(self, closer: str) -> str | None:
        """The text up to the next `closer`, consuming the closer too."""
        end = self.text.find(closer, self.pos)
        if end < 0:
            return None
        inner = self.text[self.pos:end]
        self.pos = end + len(closer)
        return inner

    def skip_to(self, anchor: re.Pattern, barrier: str = "") -> re.Match | None:
        """The annotation rule (below): pass over the text before the next `anchor` and
        consume the anchor. Nothing is consumed when the anchor does not follow, or when the
        text passed over would hold a `barrier` character (the delimiter of the field just
        read, so an annotation never runs into another field of the same kind)."""
        m = anchor.search(self.text, self.pos)
        if m is None or any(c in barrier for c in self.text[self.pos:m.start()]):
            return None
        self.pos = m.end()
        return m

    def skip_blanks(self) -> None:
        self.take_re(_BLANKS)

    def take_sign(self) -> str | None:
        for sign in _SIGN_CURRENCY:
            if self.take(sign):
                return sign
        return None

    def take_amount(self) -> Decimal | None:
        m = self.take_re(_AMOUNT)
        return chip_amount(m.group(0)) if m else None

    def take_chips(self) -> Decimal | None:
        """An amount, with one optional sign written directly before it."""
        start = self.pos
        self.take_sign()
        amount = self.take_amount()
        if amount is None:
            self.pos = start
        return amount

    def rest(self) -> str:
        return self.text[self.pos:]


# The annotation rule (a new choice; not checked against Hand2Note's output). Once a closed
# field has been read (the blinds in their parentheses, the table name in its quotes), the
# text up to the next known anchor (the dash before the time; " N-max Seat #B is the
# button") is not read, whatever it says, as long as it holds no delimiter of the field
# just read (a quote, for the table name). The earlier parser accepted two forms there,
# "[text]" after the blinds and "(digits)" after the table name; the rule accepts those
# and any other text in the same two places. The only examples known are test inputs,
# "Level 3 (20/40) [Final Table]" and "Table '2 1'(5) 6-max Seat #1 is the button", not
# lines from real files.


# ── header line ──────────────────────────────────────────────────────────────────────

_OPENING_TEXT = r"PokerStars (?:Zoom )?(?:Hand|Game) #([0-9]+):\s+(?:Zoom )?Tournament "
_OPENING = re.compile(_OPENING_TEXT)
_OPENING_B = re.compile(_OPENING_TEXT.encode("ascii"))

# Words a game name can start with
_GAME_WORDS = ("Hold'em", "Omaha", "Razz", "7 Card Stud", "5 Card Draw", "Courchevel",
               "Triple Draw", "Single Draw", "Badugi", "HORSE", "8-Game", "Mixed", "6+ Hold'em",
               "Stud", "Draw")
# The one game read. The game text is compared as printed: the earlier parser also dropped
# the word "Anonymous" from it first; no header carrying that word is known, so that removal
# is no longer made (a new choice; not checked against Hand2Note's output).
_PLAYABLE_GAME = "Hold'em No Limit"
# A dash with blanks on both sides: what ends the game text and starts the level part
_LEVEL_DASH = re.compile(r"\s+-\s+")


class _HeaderParts(NamedTuple):
    hand_id: str
    prefix: str | None
    tournament_id: str
    price: str
    game: str
    level_part: str


def _header_parts(line: str) -> _HeaderParts:
    """Cut a header line into its parts; ValueError when it lacks that form.

    Read from the left up to the comma after the tournament number; the rest is cut at the
    level dash: the first blank-surrounded dash whose left side holds a game word. Left of
    that dash, the game is the text from the earliest game word on, the price what comes
    before it; right of it is the level part."""
    form_error = ValueError(f"Cannot parse tournament header line: {line}")
    cur = _Cursor(line)
    opening = cur.take_re(_OPENING)
    if opening is None:
        raise form_error
    prefix = None
    if cur.take("("):
        prefix = cur.take_until(")")
        if prefix is None:
            raise form_error
        cur.skip_blanks()
    tid = cur.take_re(_DIGITS) if cur.take("#") else None
    if tid is None or not cur.take(","):
        raise form_error
    cur.skip_blanks()
    tail = cur.rest()
    for dash in _LEVEL_DASH.finditer(tail):
        left = tail[:dash.start()]
        game_at = min((i for i in map(left.find, _GAME_WORDS) if i >= 0), default=None)
        if game_at is not None:
            return _HeaderParts(opening.group(1), prefix, tid.group(0),
                                left[:game_at].strip(), left[game_at:], tail[dash.end():])
    raise form_error


# ── price ────────────────────────────────────────────────────────────────────────────
#
# A paid price is first cut into tokens (blank, sign, amount, "+", word), then the string of
# token kinds, one letter per token, is matched against two shapes. Our grammar (a new
# choice; not checked against Hand2Note's output; the forms cited are the earlier parser's
# and test inputs', not from known real files):
#
#   points price   amount [blanks] unit      unit: the word FPP or SC ("500FPP", "500 FPP",
#                                            "100SC", "0.25 SC"); nothing before or after
#   money price    term ["+" term ["+" term]] [blanks code]
#                  term: an amount with an optional sign written directly before it
#                  ("$1.84", "C$5", "10"); blanks allowed around "+"; code: three capital
#                  letters ("USD", "CAD")
#
# The terms are buy-in, then (two terms) rake, or (three terms) bounty and rake. One form
# is outside the grammar, the earlier parser's and kept (no real file is known to use it):
# the first term may lack its amount, so "$" alone is a buy-in of 0 in dollars and "+$1" a
# price with no buy-in (then play money).

_PRICE_LEXER = re.compile(
    rf"(?P<_>\s+)|(?P<s>{_SIGN})|(?P<a>{AMT_NUM})|(?P<p>\+)|(?P<w>[A-Za-z]+)")
_POINTS_SHAPE = re.compile(r"(?P<a>a)_?(?P<unit>w)")
_MONEY_SHAPE = re.compile(
    r"(?P<t1>s?a?)(?:_?p_?(?P<t2>s?a)(?:_?p_?(?P<t3>s?a))?)?(?:_(?P<code>w))?")
_POINT_UNITS = frozenset({"FPP", "SC"})
_CODE = re.compile(r"[A-Z]{3}")
_TERM_ROLES = {1: ("buy_in",), 2: ("buy_in", "rake"), 3: ("buy_in", "knockout_bounty", "rake")}


class _PaidPrice(NamedTuple):
    currency: str | None       # None: nothing names a currency (play money)
    terms: tuple               # Decimal | None per term, None only for a missing first amount


def _price_tokens(text: str) -> list[tuple[str, str]] | None:
    """(kind letter, text) per token; None when some character starts no token."""
    tokens, pos = [], 0
    while pos < len(text):
        m = _PRICE_LEXER.match(text, pos)
        if m is None:
            return None
        tokens.append((m.lastgroup, m.group()))
        pos = m.end()
    return tokens


def _read_paid_price(text: str) -> _PaidPrice | None:
    """A non-freeroll price by the grammar above; None when it fits neither shape."""
    tokens = _price_tokens(text)
    if not tokens:
        return None
    kinds = "".join(kind for kind, _ in tokens)

    def piece(m: re.Match, group: str) -> list[tuple[str, str]]:
        return tokens[m.start(group):m.end(group)] if m.start(group) >= 0 else []

    def amount(term: list) -> Decimal | None:
        return next((chip_amount(t) for kind, t in term if kind == "a"), None)

    points = _POINTS_SHAPE.fullmatch(kinds)
    if points and piece(points, "unit")[0][1] in _POINT_UNITS:
        return _PaidPrice("FPP", (amount(piece(points, "a")),))
    money = _MONEY_SHAPE.fullmatch(kinds)
    if money is None:
        return None
    code = piece(money, "code")
    if code and not _CODE.fullmatch(code[0][1]):
        return None
    terms = [piece(money, g) for g in ("t1", "t2", "t3") if money.start(g) >= 0]
    sign = next((t for kind, t in terms[0] if kind == "s"), None)
    currency = code[0][1] if code else _SIGN_CURRENCY.get(sign)
    return _PaidPrice(currency, tuple(amount(term) for term in terms))


# The bounty a "(Bounty ...)" prefix states. Of the amounts in the prefix, one with a sign
# before it ranks above one without, then the earlier above the later; a prefix with no
# amount states a bounty of 0. Only the signed form has an example ("Tournament (Bounty $2)
# #7, $3+$0.30 USD", a test input); the unsigned ("(Bounty 5)") and empty ("(Bounty)")
# forms are the earlier parser's rule, kept, and not seen in real files.
_PREFIX_AMOUNT = re.compile(rf"({_SIGN}\s*)?({AMT_NUM})")


def _prefix_bounty(prefix: str | None) -> Decimal | None:
    """The bounty a "(Bounty ...)" prefix states; None without such a prefix."""
    if prefix is None or not prefix.startswith("Bounty"):
        return None
    best = min(_PREFIX_AMOUNT.finditer(prefix),
               key=lambda m: (m.group(1) is None, m.start()), default=None)
    return Decimal("0") if best is None else chip_amount(best.group(2))


def _price(text: str, prefix: str | None, line: str) -> dict:
    """The price dict (buy_in / rake / knockout_bounty / currency / is_freeroll) from the
    price text and the header's prefix."""
    price = {"buy_in": Decimal("0"), "rake": None, "knockout_bounty": _prefix_bounty(prefix),
             "currency": None, "is_freeroll": False}
    if text.startswith("Freeroll"):
        price["is_freeroll"] = True
        return price
    paid = _read_paid_price(text)
    if paid is None:
        raise ValueError(f"Cannot parse tournament buy-in: {line}")
    if paid.currency is None:
        raise ValueError(f"Play-money tournaments are not imported: {line}")
    price["currency"] = paid.currency
    for role, value in zip(_TERM_ROLES[len(paid.terms)], paid.terms):
        if value is not None:
            price[role] = value
    return price


# ── level part and blinds ────────────────────────────────────────────────────────────

_MATCH_ROUND = re.compile(r"Match Round [0-9]+,\s*")
_LEVEL_NUMBER = re.compile(r"[0-9]+|[IVXLCDM]+")
_TIME_DASH = re.compile(r"-\s*")
_ANTE_CLAUSE = re.compile(r"\s*-\s*(?:BB )?Ante ")


class _LevelPart(NamedTuple):
    shootout: bool
    number: int
    blinds: str
    time_text: str


def _level_part(text: str, line: str) -> _LevelPart:
    """Shootout round, level number, blinds text and time text of the level part. Between
    the blinds' closing parenthesis and the dash before the time, the annotation rule
    applies."""
    cur = _Cursor(text)
    shootout = cur.take_re(_MATCH_ROUND) is not None
    number = cur.take_re(_LEVEL_NUMBER) if cur.take("Level ") else None
    blinds = None
    if number is not None:
        cur.skip_blanks()
        blinds = cur.take_until(")") if cur.take("(") else None
    if blinds is None or cur.skip_to(_TIME_DASH) is None:
        raise ValueError(f"Cannot parse tournament level: {line}")
    digits = number.group(0)
    value = int(digits) if digits.isdigit() else parse_roman(digits)
    return _LevelPart(shootout, value, blinds, cur.rest())


def _blinds(text: str, line: str) -> tuple[Decimal, Decimal, Decimal | None]:
    """Small blind, big blind and optional ante from the start of the blinds text."""
    cur = _Cursor(text.strip())
    small = cur.take_chips()
    big = cur.take_chips() if small is not None and cur.take("/") else None
    if big is None:
        raise ValueError(f"Cannot parse tournament blinds: {line}")
    ante = cur.take_chips() if cur.take_re(_ANTE_CLAUSE) else None
    return small, big, ante


# ── table line and seats ─────────────────────────────────────────────────────────────

_TABLE_OPEN = "Table '"
_TABLE_REST = re.compile(r" ([0-9]+)-max Seat #([0-9]+) is the button")
_SEAT_LINE = re.compile(
    rf"Seat ([0-9]+): (.+?) \({_SIGN}?({AMT_NUM}) in chips(?:, {_SIGN}?({AMT_NUM}) bounty)?\)")


def _table(line: str) -> tuple[str, int, int]:
    """Name, size and button seat from the first quoted table name in `line` that the size /
    button statement follows; between the name's closing quote and that statement the
    annotation rule applies. ValueError when there is none."""
    at = line.find(_TABLE_OPEN)
    while at >= 0:
        cur = _Cursor(line, at + len(_TABLE_OPEN))
        name = cur.take_until("'")
        m = cur.skip_to(_TABLE_REST, barrier="'") if name else None
        if m:
            return name, int(m.group(1)), int(m.group(2))
        at = line.find(_TABLE_OPEN, at + 1)
    raise ValueError(f"Cannot parse table line: {line}")


def _use_summary_names(seats: list[dict], body: list[str]) -> None:
    """Fix seat-line names that don't match the rest of the hand.

    Some histories have garbled names on the seat lines only (e.g.
    "Seat:One" there, "SeatOne" in every action and the summary).
    If the summary names a seat differently and that name is the one the
    actions use, take it — otherwise those actions belong to nobody.
    """
    try:
        start = next(i for i, l in enumerate(body) if RE_SUMMARY.match(l))
    except StopIteration:
        return
    actors = {l.split(": ", 1)[0] for l in body[:start] if ": " in l}
    by_seat = {s["seat"]: s for s in seats}
    for line in body[start + 1:]:
        m = RE_SEAT_USERNAME.match(line)
        if not m:
            continue
        seat = by_seat.get(int(m.group("seat")))
        name = m.group("name").strip()
        if seat and seat["username"] != name and name in actors and seat["username"] not in actors:
            seat["username"] = name


def _should_skip(line: str) -> bool:
    return RE_SKIP.search(line) is not None


def detect(sample: str) -> bool:
    """Check if this content is a PokerStars hand history."""
    s = sample[:500]
    return bool(re.search(r'PokerStars (?:Zoom )?(?:Hand|Game) #', s))


def split_hands(content: str) -> list[str]:
    """Split a file with multiple PokerStars hand histories into individual hands."""
    return re.split(r'\n(?=PokerStars (?:Zoom )?(?:Hand|Game) #)', content)


# No proper prefix of a hand passes hand_complete() (auto-import may use a short idle time)
HAND_COMPLETE_EXACT = True


def hand_complete(hand_text: str) -> bool:
    """The hand is fully written: its summary lists every seat."""
    from app.parsers.common import summary_seats_complete
    return summary_seats_complete(hand_text, "*** SUMMARY ***", all_seats=True)


def extract_hand_id(hand_text: str) -> str | None:
    """Extract hand ID from the first line."""
    m = re.search(r'PokerStars (?:Zoom )?(?:Hand|Game) #(\w+):', hand_text)
    return m.group(1) if m else None


def header_utc(tail: str) -> datetime:
    """UTC start of a hand from the header from its time on: "time ZONE", or
    "time ZONE [time ZONE2]" (the bracketed time and zone win, as in Hand2Note). An unknown
    or missing zone reads as UTC."""
    tail = tail.strip()
    if tail.endswith("]") and "[" in tail:
        tail = tail[tail.rindex("[") + 1:-1]
    m = RE_TIME_ZONE.match(tail)
    if not m:
        raise ValueError(f"Cannot parse header time: {tail}")
    y, mo, d, h, mi, sec, zone = m.groups()
    wall = datetime(int(y), int(mo), int(d), int(h), int(mi), int(sec or 0))
    return clock.pokerstars_to_utc(wall, zone) if zone else wall


def parse_hand_history(hand_text: str) -> ParsedHand:
    """Parse a single PokerStars hand history into structured data.

    Returns a ParsedHand dataclass. Does NOT write to DB or compute stats.
    """
    # Strip BOM and invisible chars
    hand_text = hand_text.replace("\ufeff", "").replace("\x00", "")
    lines = hand_text.strip().split("\n")
    lines = [l.strip() for l in lines if l.strip()]

    # ── Parse header and table line ──
    head = None
    if is_tournament_header(lines[0]):
        # Tournament: chips, the header's blinds
        head = read_tournament_head(lines[0], lines[1] if len(lines) > 1 else "")
        hand_id = head.hand_id
        sb_amount = head.small_blind
        bb_amount = head.big_blind
        played_at_utc = header_utc(head.time_text)
        stakes = f"{fmt_chips(sb_amount)}/{fmt_chips(bb_amount)}"
        R, num = _TOUR, chip_amount
        table_name, table_size, button_seat = head.table_name, head.table_size, head.button_seat
    else:
        m = RE_HEADER.search(lines[0])
        if not m:
            raise ValueError(f"Cannot parse header line: {lines[0]}")

        hand_id = m.group(1)
        sb_amount = Decimal(m.group(2))
        bb_amount = Decimal(m.group(3))
        played_at_utc = header_utc(lines[0][m.start(4):])

        # Preserve the header currency for stake filters and the cash ledger.
        # This changes the label only. Never convert amounts between currencies.
        label = m.group(0).partition("(")[2].partition(")")[0]
        symbol = "€" if "€" in label or "EUR" in label else "£" if "£" in label or "GBP" in label else "$"

        def _fmt_stake(d: Decimal) -> str:
            if d == d.to_integral_value():
                return f"{symbol}{int(d)}"
            return f"{symbol}{d:.2f}"
        stakes = f"{_fmt_stake(sb_amount)}/{_fmt_stake(bb_amount)}"
        R, num = _CASH, Decimal
        m = RE_TABLE.search(lines[1])
        if not m:
            raise ValueError(f"Cannot parse table line: {lines[1]}")
        table_name = m.group(1)
        table_size = int(m.group(2))
        button_seat = int(m.group(3))
    played_at = clock.to_local(played_at_utc)
    game_type = "NLH"

    # Detect Zoom
    game_mode = "Fast Fold" if RE_ZOOM.search(lines[0]) else ""

    # ── Parse seats ──
    seats = []
    sitting_out = set()   # seat lines that end with "is sitting out"
    line_idx = 2
    pre_seat: list[str] = []         # tournament: lines between the table line and the seats
    seat_bounty: dict[str, Decimal] = {}   # tournament: seat lines that state a bounty
    if head:
        while line_idx < len(lines) and not lines[line_idx].startswith("Seat "):
            pre_seat.append(lines[line_idx])
            line_idx += 1

    while line_idx < len(lines):
        if head:
            ts = read_tournament_seat(lines[line_idx])
            if ts is None:
                break
            seat_num, username, stack = ts.seat, ts.username, ts.stack
            if ts.bounty is not None:
                seat_bounty[username] = ts.bounty
        else:
            m = R.SEAT.match(lines[line_idx])
            if not m:
                break
            seat_num = int(m.group(1))
            username = m.group(2)
            stack = num(m.group(3))
        seats.append({"seat": seat_num, "username": username, "stack": stack})
        if lines[line_idx].endswith("is sitting out"):
            sitting_out.add(username)
        line_idx += 1

    if not seats:
        raise ValueError("No seats found")

    _use_summary_names(seats, lines[line_idx:])
    _assign_positions(seats, button_seat, table_size)

    # Build lookup
    username_to_info = {s["username"]: s for s in seats}
    name_by_seat = {s["seat"]: s["username"] for s in seats}

    # ── Parse action lines ──
    hero_cards = {}
    actions_by_street = {"preflop": [], "flop": [], "turn": [], "river": []}
    current_street = "preflop"
    board_cards = {"flop": [], "turn": [], "river": []}
    uncalled_returns = {}
    collected = {}
    collected_pots: dict[str, dict[int, Decimal]] = {}
    total_rake = _ZERO
    total_jackpot = _ZERO
    went_to_showdown_players = set()
    in_showdown = False
    in_summary = False

    sb_player = None
    bb_player = None

    action_order = 0
    # Tournament result records by player name (record_result_line)
    t_res: dict[str, dict] = {}
    t_names = list(username_to_info) if head else []
    t_has_bounty = bool(head) and head.tournament.is_knockout

    def _t_result(line: str) -> bool:
        return record_result_line(line, t_names, t_res, has_bounty=t_has_bounty,
                                  seat_bounty=seat_bounty)

    for line in pre_seat:
        _t_result(line)

    for line in lines[line_idx:]:
        if _should_skip(line):
            continue

        # Street markers
        if line.startswith("*** HOLE CARDS ***"):
            current_street = "preflop"
            continue
        _stars = line.startswith("*** ")  # every street / showdown / summary marker starts with it
        m = RE_FLOP.match(line) if _stars else None
        if m:
            current_street = "flop"
            board_cards["flop"] = m.group(1).split()
            continue
        m = RE_TURN.match(line) if _stars else None
        if m:
            current_street = "turn"
            board_cards["turn"] = [m.group(1)]
            continue
        m = RE_RIVER.match(line) if _stars else None
        if m:
            current_street = "river"
            board_cards["river"] = [m.group(1)]
            continue

        if _stars and RE_SHOWDOWN.match(line):
            in_showdown = True
            continue
        if _stars and RE_SUMMARY.match(line):
            in_summary = True
            continue

        # Summary section
        if in_summary:
            m = R.SUMMARY_POT_RAKE.search(line)
            if m:
                total_rake = num(m.group(2))
                continue

            # Board line fallback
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

            # Seat numbers survive aliases containing action words or a seat
            # label, e.g. "I won" or "River (button)". The seat names have
            # already been reconciled with the actions above.
            seat = RE_SUMMARY_SEAT.match(line)
            uname = name_by_seat.get(int(seat.group(1))) if seat else None
            if uname is not None:
                result = line[seat.end():].removeprefix(uname)
                showed = RE_SHOWED.search(result)
                if showed:
                    hero_cards[uname] = (showed.group(1), showed.group(2))
                for m_coll in R.COLLECTED_WON_AMOUNT.finditer(result):
                    collected[uname] = collected.get(uname, _ZERO) + num(m_coll.group(1))
            continue

        # Dealt hole cards
        if line.startswith("Dealt to"):
            m = RE_DEALT.match(line)
            if m:
                hero_cards[m.group(1)] = (m.group(2), m.group(3))
            continue

        # Tournament: a line with no ": " may be a result line
        if head and ": " not in line and _t_result(line):
            continue

        # Antes
        m = R.ANTE.match(line) if ": posts the ante " in line else None
        if m:
            uname = m.group(1)
            amt = num(m.group(2))
            action_order += 1
            actions_by_street["preflop"].append({
                "username": uname,
                "action": "ante",
                "amount": amt,
                "is_all_in": False,
                "order": action_order,
            })
            continue

        # Small blind
        m = R.SMALL_BLIND.match(line) if ": posts small blind " in line else None
        if m:
            uname = m.group(1)
            amt = num(m.group(2))
            sb_player = uname
            action_order += 1
            actions_by_street["preflop"].append({
                "username": uname,
                "action": "sb",
                "amount": amt,
                "is_all_in": False,
                "order": action_order,
            })
            continue

        # "posts small & big blinds $X": an out-of-turn big blind of X - SB plus a
        # dead small blind (the second small-blind post, dead money)
        m = R.SB_AND_BB.match(line) if ": posts small & big blinds " in line else None
        if m:
            uname = m.group(1)
            amt = num(m.group(2))
            for kind, part in (("sb", min(sb_amount, amt)), ("bb", max(amt - sb_amount, _ZERO))):
                action_order += 1
                actions_by_street["preflop"].append({
                    "username": uname, "action": kind, "amount": part,
                    "is_all_in": False, "order": action_order,
                })
            continue

        # Straddle (": straddle $X" or ": posts straddle $X")
        m = R.STRADDLE.match(line) if "straddle " in line else None
        if m:
            action_order += 1
            actions_by_street["preflop"].append({
                "username": m.group(1), "action": "straddle", "amount": num(m.group(2)),
                "is_all_in": False, "order": action_order,
            })
            continue

        # Big blind
        m = R.BIG_BLIND.match(line) if ": posts big blind " in line else None
        if m:
            uname = m.group(1)
            amt = num(m.group(2))
            bb_player = uname
            action_order += 1
            actions_by_street["preflop"].append({
                "username": uname,
                "action": "bb",
                "amount": amt,
                "is_all_in": False,
                "order": action_order,
            })
            continue

        # Uncalled bet
        m = R.UNCALLED.match(line) if line.startswith("Uncalled bet (") else None
        if m:
            amt = num(m.group(1))
            uname = m.group(2).strip()
            uncalled_returns[uname] = uncalled_returns.get(uname, _ZERO) + amt
            continue

        # Collected during hand body: the summary gives each player's total; the
        # body's "from main pot" / "from side pot-N" lines give the per-pot amounts
        # (our pot numbers: main pot = 1, side pot = 2, side pot-N = N + 1)
        if not in_summary and " collected " in line:
            m = R.COLLECTED_FROM_POT.match(line)
            if m:
                where = m.group(3)
                if where != "pot":
                    pot = 1 if where == "main pot" else int(m.group(4) or 1) + 1
                    per_pot = collected_pots.setdefault(m.group(1), {})
                    per_pot[pot] = per_pot.get(pot, _ZERO) + num(m.group(2))
                continue

        # Shows hand (during showdown)
        m = RE_SHOWS.match(line) if ": shows [" in line else None
        if m:
            uname = m.group(1)
            hero_cards[uname] = (m.group(2), m.group(3))
            went_to_showdown_players.add(uname)
            continue

        # ── Voluntary actions ──
        is_all_in = "and is all-in" in line

        m = RE_FOLD.match(line) if ": folds" in line else None
        if m:
            uname = m.group(1)
            if uname in username_to_info:
                action_order += 1
                actions_by_street[current_street].append({
                    "username": uname,
                    "action": "fold",
                    "amount": _ZERO,
                    "is_all_in": False,
                    "order": action_order,
                })
            continue

        m = RE_CHECK.match(line) if ": checks" in line else None
        if m:
            uname = m.group(1)
            if uname in username_to_info:
                action_order += 1
                actions_by_street[current_street].append({
                    "username": uname,
                    "action": "check",
                    "amount": _ZERO,
                    "is_all_in": False,
                    "order": action_order,
                })
            continue

        m = R.CALL.match(line) if ": calls " in line else None
        if m:
            uname = m.group(1)
            amt = num(m.group(2))
            if uname in username_to_info:
                action_order += 1
                actions_by_street[current_street].append({
                    "username": uname,
                    "action": "call",
                    "amount": amt,
                    "is_all_in": is_all_in,
                    "order": action_order,
                })
            continue

        m = R.BET.match(line) if ": bets " in line else None
        if m:
            uname = m.group(1)
            amt = num(m.group(2))
            if uname in username_to_info:
                action_order += 1
                actions_by_street[current_street].append({
                    "username": uname,
                    "action": "bet",
                    "amount": amt,
                    "is_all_in": is_all_in,
                    "order": action_order,
                })
            continue

        m = R.RAISE.match(line) if ": raises " in line else None
        if m:
            uname = m.group(1)
            raise_to = num(m.group(3))  # Store the "to" amount
            if uname in username_to_info:
                action_order += 1
                actions_by_street[current_street].append({
                    "username": uname,
                    "action": "raise",
                    "amount": raise_to,
                    "is_all_in": is_all_in,
                    "order": action_order,
                })
            continue

    # Old histories (e.g. 2011) have no "Uncalled bet ... returned" line;
    # "Total pot" and "collected" already exclude it, so derive it.
    if not uncalled_returns:
        uncalled_returns = compute_uncalled_returns(actions_by_street)

    parsed = ParsedHand(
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
        total_jackpot=total_jackpot,
        went_to_showdown_players=went_to_showdown_players,
        in_showdown=in_showdown,
        sb_player=sb_player,
        bb_player=bb_player,
        raw_text=hand_text,
        collected_pots=collected_pots,
    )
    if not head:
        return drop_sitting_out(parsed, sitting_out)
    # Tournament: every seat that posted or acted stays, flagged or not
    parsed = drop_sitting_out(parsed)
    results = {u: HandTournamentResult(**r) for u, r in t_res.items()}
    return finish_tournament_hand(parsed, head.tournament, head.level, head.ante, results)
