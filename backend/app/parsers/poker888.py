"""
888poker hand history parser.

Parses a single hand history text block into structured data.
Returns a ParsedHand dataclass — does NOT write to DB or compute stat flags.
"""

import re
from dataclasses import dataclass
from decimal import Decimal
from datetime import datetime

from app import clock
from types import SimpleNamespace

from app.parsers.common import (
    AMT_NUM, ParsedHand, TournamentInfo, _ZERO, _assign_positions,
    chip_amount, compute_uncalled_returns, drop_sitting_out, finish_tournament_hand, fmt_chips,
)

SITE_ID = 3
SITE_CODE = "888"
SITE_NAME = "888poker"
CLOCK = clock.LOCAL  # "*** 06 01 2014 13:39:55", no zone: the computer's clock (as Hand2Note)

# Streets in order for investment/uncalled computation
_STREETS = ("preflop", "flop", "turn", "river")
_INVEST_ACTIONS = frozenset(("sb", "bb", "ante", "straddle", "call", "bet"))

# ── Regex patterns ──

RE_HEADER = re.compile(
    # A word may stand before "Hand History" ("Snap" / "BLAST"; the exact form of those
    # headers is a guess: no real file checked)
    r"\*{5} 888poker (?:[A-Za-z]+ )*Hand History for Game (\d+) \*{5}"
)
_RE_HH = re.compile(r"888poker (?:[A-Za-z]+ )*Hand History")
RE_STAKES = re.compile(
    r"\$([0-9.]+)/\$([0-9.]+) Blinds"
)
RE_DATE = re.compile(
    r"\*{3} (\d{2}) (\d{2}) (\d{4}) (\d{2}:\d{2}:\d{2})"
)
RE_TABLE = re.compile(
    r"Table (.+?) (\d+) Max"
)
RE_BUTTON = re.compile(
    r"Seat (\d+) is the button"
)
RE_DEALT = re.compile(
    r"^Dealt to (.+?) \[ (.+?) \]$"
)
RE_DEALING_STREET = re.compile(
    r"^\*\* Dealing (down cards|flop|turn|river) \*\*(?:\s*\[ (.+?) \])?"
)
RE_SHOWS = re.compile(
    r"^(.+?) shows \[ (.+?) \]$"
)
RE_DID_NOT_SHOW = re.compile(
    r"^(.+?) did not show his hand$"
)
RE_END_OF_HAND = re.compile(
    r"^\*{5} End of hand"
)

# Action patterns (no colon before action keyword)
RE_FOLD = re.compile(r"^(.+?) folds$")
RE_CHECK = re.compile(r"^(.+?) checks$")
RE_ALLIN_MARKER = re.compile(r"\[all in\]")


def _body_regexes(c: str, n: str) -> SimpleNamespace:
    """The amount-bearing regexes with currency prefix `c` and amount capture `n` (cash:
    "$1.25"; tournaments: chips "1,500")."""
    return SimpleNamespace(
        SEAT=re.compile(r"Seat (\d+): (.+?) \( " + c + n + r" \)"),
        SMALL_BLIND=re.compile(r"^(.+?) posts small blind \[" + c + n + r"\](\s*\[all in\])?$"),
        BIG_BLIND=re.compile(r"^(.+?) posts big blind \[" + c + n + r"\](\s*\[all in\])?$"),
        # Posting out of turn: "[$dead + $live]": the small-blind part is dead money, the
        # big-blind part a live bet (the player can check preflop)
        DEAD_BLIND=re.compile(r"^(.+?) posts dead blind \[" + c + n + r" \+ " + c + n + r"\]$"),
        COLLECTED=re.compile(r"^(.+?) collected \[ " + c + n + r" \]$"),
        CALL=re.compile(r"^(.+?) calls \[" + c + n + r"\](?:\s*\[all in\])?$"),
        BET=re.compile(r"^(.+?) bets \[" + c + n + r"\](?:\s*\[all in\])?$"),
        RAISE=re.compile(r"^(.+?) raises \[" + c + n + r"\](?:\s*\[all in\])?$"),
        # Tournaments post antes (cash hands have none)
        ANTE=re.compile(r"^(.+?) posts ante \[" + c + n + r"\](\s*\[all in\])?$"),
    )


_CASH = _body_regexes(r"\$", r"([0-9.]+)")
_TOUR = _body_regexes("", "(" + AMT_NUM + ")")

# ── Tournament head ──
# tournament_info / is_tournament_head / the tournament side of parse_hand_history: which
# hands are tournament hands, what the head says about the tournament, the tournament stakes
# line and the tournament fields of a parsed hand.

_IGNORED_CHARS = str.maketrans("", "", "\ufeff\x00")
_GAME_NO_PREFIX = "#Game No"


def _clean(text: str) -> str:
    """The text without BOM and NUL characters (wherever they stand)."""
    return text.translate(_IGNORED_CHARS)


def _hand_lines(text: str, physical_limit: int | None = None) -> list[str]:
    """The hand's lines, trimmed, empty ones and leading `#Game No` lines left out.

    With `physical_limit`, only that many physical lines are looked at, counted from the
    text's first non-whitespace character."""
    raw = _clean(text).lstrip().split("\n")
    if physical_limit is not None:
        raw = raw[:physical_limit]
    lines: list[str] = []
    for line in raw:
        line = line.strip()
        if not line or (not lines and line.startswith(_GAME_NO_PREFIX)):
            continue
        lines.append(line)
    return lines


# The head readers look for the three head lines only this far into the text.
_HEAD_PHYSICAL_LINES = 6

_TOURNAMENT_MARK = "Tourn"            # third head line of a tournament hand (parsing)
_TOURNAMENT_HEAD_MARK = "Tournament #"  # third head line, as the file-head probe checks it

_TOURNAMENT_ID = re.compile(r"Tournament #([0-9]+)(?= )")
_LINE_SEPARATOR = " - "

_FREEROLL_WORD = re.compile(r"\bfreeroll\b", re.IGNORECASE)
_BLAST_WORD = "BLAST"

_CURRENCY_OF_SYMBOL = {"$": "USD", "€": "EUR", "£": "GBP"}
_SYMBOL_CLASS = "[" + re.escape("".join(_CURRENCY_OF_SYMBOL)) + "]"
_PRICE_AMOUNT = re.compile(
    rf"(?P<pre>{_SYMBOL_CLASS})?(?P<num>{AMT_NUM})(?P<post>{_SYMBOL_CLASS})?")
_PRICE_MAX_PARTS = 2

_TABLE_SIZE = re.compile(r"(?:^|(?<=\s))([0-9]+) Max")
_TABLE_NAME_SIZE_SUFFIX = re.compile(r" [0-9]+ Max$")
_DEFAULT_TABLE_SIZE = 10

_TOURNAMENT_STAKES = re.compile(rf"^({AMT_NUM})/({AMT_NUM}) Blinds (.*?) - \*\*\*")
_SUPPORTED_GAME = "No Limit Holdem"


@dataclass(frozen=True)
class _Price:
    """A readable price: its amounts and the first amount's currency (None = no symbol)."""
    buy_in: Decimal
    rake: Decimal | None
    currency: str | None


@dataclass(frozen=True)
class _TournamentHead:
    """What a tournament hand's head says: the tournament and its table."""
    info: TournamentInfo
    table_name: str
    table_size: int


def _head(text: str, physical_limit: int | None) -> list[str]:
    """The head lines (header, stakes line, table line); fewer when the text is short."""
    return _hand_lines(text, physical_limit)[:3]


def _read_price_amount(part: str) -> tuple[Decimal, str | None] | None:
    """One price amount ("$1", "0.25$", "1,000") as (amount, currency); None if unreadable."""
    m = _PRICE_AMOUNT.fullmatch(part.strip())
    if m is None or (m["pre"] and m["post"]):
        return None
    symbol = m["pre"] or m["post"]
    return chip_amount(m["num"]), (_CURRENCY_OF_SYMBOL[symbol] if symbol else None)


def _read_price(price: str) -> _Price | None:
    """An amount price ("<amount>[ + <amount>]"), None when it is not one."""
    parts = price.split("+")
    if len(parts) > _PRICE_MAX_PARTS:
        return None
    amounts = [_read_price_amount(p) for p in parts]
    if any(a is None for a in amounts):
        return None
    (buy_in, currency), *rest = amounts
    return _Price(buy_in, rest[0][0] if rest else None, currency)


def _table_size(table_part: str) -> int:
    """The `<n> Max` number of the table part (10 when it prints none)."""
    m = _TABLE_SIZE.search(table_part)
    return int(m.group(1)) if m else _DEFAULT_TABLE_SIZE


def _table_name(table_part: str) -> str:
    """The table part before its first " (", without a trailing " <n> Max"."""
    return _TABLE_NAME_SIZE_SUFFIX.sub("", table_part.split(" (", 1)[0])


def _split_tournament_line(line: str) -> tuple[int, str, str]:
    """`Tournament #<id> <price> - <table part>` as (id, price, table part)."""
    m = _TOURNAMENT_ID.match(line)
    cut = line.find(_LINE_SEPARATOR, m.end()) if m else -1
    if cut < 0:
        raise ValueError(f"Cannot parse tournament line: {line}")
    return int(m.group(1)), line[m.end():cut].strip(), line[cut + len(_LINE_SEPARATOR):]


def _buy_in_fields(header: str, line: str, price_text: str) -> dict:
    """buy_in / rake / currency / is_freeroll of a tournament head.

    A Freeroll word in the header or the tournament line makes a freeroll whatever the price
    says; an unreadable price gives an unknown buy-in; a price without a currency symbol is
    play money and refused. Not checked against Hand2Note's output: a readable buy-in of 0
    counting as a freeroll, and the unknown buy-in of an unreadable price."""
    if _FREEROLL_WORD.search(header) or _FREEROLL_WORD.search(line):
        return {"buy_in": _ZERO, "rake": None, "currency": None, "is_freeroll": True}
    price = _read_price(price_text)
    if price is None:
        return {"buy_in": None, "rake": None, "currency": None, "is_freeroll": False}
    if price.currency is None:
        raise ValueError(f"Play-money tournaments are not imported: {line}")
    return {"buy_in": price.buy_in, "rake": price.rake, "currency": price.currency,
            "is_freeroll": price.buy_in == 0}


def _read_tournament_head(header: str, line: str) -> _TournamentHead:
    """The tournament and table of a tournament hand from its header and tournament line."""
    tournament_id, price_text, table_part = _split_tournament_line(line)
    size = _table_size(table_part)
    info = TournamentInfo(
        tournament_id=tournament_id,
        name="",
        is_blast=_BLAST_WORD in header,
        **_buy_in_fields(header, line, price_text),
    )
    return _TournamentHead(info, _table_name(table_part), size)


def _is_tournament_table_line(line: str) -> bool:
    return line.startswith(_TOURNAMENT_MARK)


def tournament_info(hand_text: str) -> TournamentInfo | None:
    """What the head of an 888poker hand says about its tournament.

    None for a cash hand (or a text too short to have a head). Raises ValueError for a
    tournament line that does not have the tournament line's shape and for a play-money price.
    An unreadable price gives the info with an unknown buy-in (buy_in, rake, currency None).
    """
    head = _head(hand_text, _HEAD_PHYSICAL_LINES)
    if len(head) < 3 or not _is_tournament_table_line(head[2]):
        return None
    return _read_tournament_head(head[0], head[2]).info


def is_tournament_head(head: bytes) -> bool:
    """The first bytes of a file (possibly cut anywhere) start an 888poker tournament hand:
    its third head line begins with "Tournament #". Never raises."""
    lines = _head(head.decode("utf-8", errors="replace"), _HEAD_PHYSICAL_LINES)
    return len(lines) >= 3 and lines[2].startswith(_TOURNAMENT_HEAD_MARK)


def _read_tournament_stakes(line: str) -> tuple[Decimal, Decimal, str]:
    """(sb, bb, stakes label) of a tournament stakes line `<sb>/<bb> Blinds <game> - ***`."""
    m = _TOURNAMENT_STAKES.match(line)
    if m is None:
        raise ValueError(f"Cannot parse stakes: {line}")
    game = m.group(3).strip()
    if game != _SUPPORTED_GAME:
        raise ValueError(f"Unsupported tournament game: {game}")
    sb, bb = chip_amount(m.group(1)), chip_amount(m.group(2))
    return sb, bb, f"{fmt_chips(sb)}/{fmt_chips(bb)}"


def _finish_tournament(parsed: ParsedHand, info: TournamentInfo) -> ParsedHand:
    """The tournament fields of a parsed tournament hand (888 prints no level, no results)."""
    return finish_tournament_hand(parsed, info, None, None)


def detect(sample: str) -> bool:
    """Check if this content is an 888poker hand history."""
    return _RE_HH.search(sample[:500]) is not None


def split_hands(content: str) -> list[str]:
    """Split a file with multiple 888poker hand histories into individual hands.

    Files may have '#Game No : NNNN' lines before each hand header.
    Split on the ***** header, then re-attach any preceding #Game No line.
    """
    # Strip BOM if present
    content = content.lstrip("\ufeff")
    # Split just before the ***** header line
    parts = re.split(r'\n(?=\*{5} 888poker (?:[A-Za-z]+ )*Hand History)', content)
    # Also handle files that start with #Game No before the first hand
    result = []
    for p in parts:
        p = p.strip()
        if not p:
            continue
        # Skip standalone #Game No fragments (no header follows)
        if p.startswith("#Game No") and not _RE_HH.search(p):
            continue
        result.append(p)
    return result


def hand_complete(hand_text: str) -> bool:
    """The hand is fully written: an '** Summary **' section with a collected line, or the
    '***** End of hand' marker."""
    idx = hand_text.find("** Summary **")
    if idx >= 0 and any(_CASH.COLLECTED.match(l) or _TOUR.COLLECTED.match(l)
                        for l in hand_text[idx:].splitlines()):
        return True
    return any(RE_END_OF_HAND.match(l) for l in hand_text.splitlines())


def extract_hand_id(hand_text: str) -> str | None:
    """Extract hand ID from the header line."""
    m = RE_HEADER.search(hand_text)
    return m.group(1) if m else None


def _parse_cards(card_str: str) -> list[str]:
    """Parse comma-separated card string like 'Ah, Kd' into ['Ah', 'Kd']."""
    return [c.strip() for c in card_str.split(",")]


def parse_hand_history(hand_text: str) -> ParsedHand:
    """Parse a single 888poker hand history into structured data.

    Returns a ParsedHand dataclass. Does NOT write to DB or compute stats.
    """
    # Strip BOM and invisible chars
    hand_text = hand_text.replace("\ufeff", "").replace("\x00", "")
    lines = hand_text.strip().split("\n")
    lines = [l.strip() for l in lines if l.strip()]

    # Skip "#Game No :" prefix line if present
    while lines and lines[0].startswith("#Game No"):
        lines.pop(0)

    # ── Parse header ──
    m = RE_HEADER.search(lines[0])
    if not m:
        raise ValueError(f"Cannot parse 888poker header: {lines[0]}")
    hand_id = m.group(1)

    tournament = t_head = None
    if len(lines) > 2 and _is_tournament_table_line(lines[2]):
        t_head = _read_tournament_head(lines[0], lines[2])
        tournament = t_head.info
        sb_amount, bb_amount, t_stakes = _read_tournament_stakes(lines[1])
        R, num = _TOUR, chip_amount
    else:
        # ── Parse stakes and date from second line ──
        m = RE_STAKES.search(lines[1])
        if not m:
            raise ValueError(f"Cannot parse stakes: {lines[1]}")
        sb_amount = Decimal(m.group(1))
        bb_amount = Decimal(m.group(2))
        R, num = _CASH, Decimal

    m = RE_DATE.search(lines[1])
    if not m:
        raise ValueError(f"Cannot parse date: {lines[1]}")
    day, month, year, time_str = m.group(1), m.group(2), m.group(3), m.group(4)
    played_at_utc = clock.local_to_utc(
        datetime.strptime(f"{year}/{month}/{day} {time_str}", "%Y/%m/%d %H:%M:%S"))
    played_at = clock.to_local(played_at_utc)

    def _fmt_stake(d: Decimal) -> str:
        if d == d.to_integral_value():
            return f"${int(d)}"
        return f"${d:.2f}"
    if tournament is None:
        stakes = f"{_fmt_stake(sb_amount)}/{_fmt_stake(bb_amount)}"
    else:
        stakes = t_stakes
    game_type = "NLH"
    game_mode = ""  # 888poker doesn't have fast-fold in these histories

    # ── Parse table info ──
    if tournament is None:
        m = RE_TABLE.search(lines[2])
        if not m:
            raise ValueError(f"Cannot parse table: {lines[2]}")
        table_name = m.group(1)
        table_size = int(m.group(2))
    else:
        table_name, table_size = t_head.table_name, t_head.table_size

    # ── Parse button ──
    m = RE_BUTTON.search(lines[3])
    if not m:
        raise ValueError(f"Cannot parse button: {lines[3]}")
    button_seat = int(m.group(1))

    # ── Parse seats ──
    seats = []
    username_to_seat = {}
    line_idx = 4  # Skip "Total number of players" line

    # Skip the "Total number of players" line
    while line_idx < len(lines):
        if lines[line_idx].startswith("Total number of players"):
            line_idx += 1
            break
        line_idx += 1

    while line_idx < len(lines):
        m = R.SEAT.match(lines[line_idx])
        if not m:
            break
        seat_num = int(m.group(1))
        username = m.group(2)
        stack = num(m.group(3))
        seats.append({"seat": seat_num, "username": username, "stack": stack})
        username_to_seat[username] = seat_num
        line_idx += 1

    if not seats:
        raise ValueError("No seats found")

    _assign_positions(seats, button_seat, table_size)
    username_set = {s["username"] for s in seats}

    # ── Parse action lines ──
    hero_cards = {}
    actions_by_street = {"preflop": [], "flop": [], "turn": [], "river": []}
    current_street = "preflop"
    board_cards = {"flop": [], "turn": [], "river": []}
    collected = {}
    went_to_showdown_players = set()
    in_showdown = False

    sb_player = None
    bb_player = None

    action_order = 0

    for line in lines[line_idx:]:
        # End of hand marker
        if RE_END_OF_HAND.match(line):
            break

        # Street markers
        m = RE_DEALING_STREET.match(line)
        if m:
            street_name = m.group(1)
            if street_name == "down cards":
                current_street = "preflop"
            elif street_name == "flop":
                current_street = "flop"
                if m.group(2):
                    board_cards["flop"] = _parse_cards(m.group(2))
            elif street_name == "turn":
                current_street = "turn"
                if m.group(2):
                    board_cards["turn"] = _parse_cards(m.group(2))
            elif street_name == "river":
                current_street = "river"
                if m.group(2):
                    board_cards["river"] = _parse_cards(m.group(2))
            continue

        # Dealt hole cards
        m = RE_DEALT.match(line)
        if m:
            cards = _parse_cards(m.group(2))
            if len(cards) == 2:
                hero_cards[m.group(1)] = (cards[0], cards[1])
            continue

        # Antes (tournaments)
        m = R.ANTE.match(line) if tournament is not None else None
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

        m = R.DEAD_BLIND.match(line)
        if m:
            uname = m.group(1)
            for action, amt in (("ante", num(m.group(2))), ("bb", num(m.group(3)))):
                if amt <= _ZERO:
                    continue
                action_order += 1
                actions_by_street["preflop"].append({
                    "username": uname,
                    "action": action,
                    "amount": amt,
                    "is_all_in": False,
                    "order": action_order,
                })
            continue

        # Shows hand
        m = RE_SHOWS.match(line)
        if m:
            uname = m.group(1)
            cards = _parse_cards(m.group(2))
            if len(cards) == 2 and uname in username_set:
                hero_cards[uname] = (cards[0], cards[1])
                went_to_showdown_players.add(uname)
            continue

        # Did not show hand
        m = RE_DID_NOT_SHOW.match(line)
        if m:
            continue

        # Collected
        m = R.COLLECTED.match(line)
        if m:
            uname = m.group(1)
            amt = num(m.group(2))
            collected[uname] = collected.get(uname, _ZERO) + amt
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
            amt = num(m.group(2))  # "to" amount
            if uname in username_set:
                action_order += 1
                actions_by_street[current_street].append({
                    "username": uname,
                    "action": "raise",
                    "amount": amt,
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

    # ── Compute rake ──
    # total_invested from actions (same logic as _compute_financials)
    total_invested = _ZERO
    for street in _STREETS:
        street_put_in: dict[str, Decimal] = {}
        for a in actions_by_street[street]:
            uname = a["username"]
            action = a["action"]
            amt = a["amount"]

            if action in _INVEST_ACTIONS:
                # Dead money doesn't count toward the street's bet
                if action != "ante":
                    street_put_in[uname] = street_put_in.get(uname, _ZERO) + amt
                total_invested += amt
            elif action == "raise":
                already_in = street_put_in.get(uname, _ZERO)
                increment = amt - already_in
                if increment > 0:
                    total_invested += increment
                street_put_in[uname] = amt

    total_uncalled = sum(uncalled_returns.values())
    total_collected = sum(collected.values())
    # When nobody else put money in (e.g. a lone small blind and a walk),
    # "collected" is just the player's own blind coming back, which is also
    # the uncalled return. Don't credit it twice.
    if total_collected > total_invested - total_uncalled:
        for uname, amt in uncalled_returns.items():
            if uname in collected:
                collected[uname] -= amt
                if collected[uname] <= _ZERO:
                    del collected[uname]
        total_collected = sum(collected.values())
    total_rake = total_invested - total_uncalled - total_collected
    if total_rake < _ZERO:
        total_rake = _ZERO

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
        total_jackpot=_ZERO,
        went_to_showdown_players=went_to_showdown_players,
        in_showdown=in_showdown,
        sb_player=sb_player,
        bb_player=bb_player,
        raw_text=hand_text,
        site_collected=site_collected,
    )
    parsed = drop_sitting_out(parsed)
    if tournament is None:
        return parsed
    return _finish_tournament(parsed, tournament)
