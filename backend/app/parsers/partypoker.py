"""
partypoker hand history parser.

Parses a single hand history text block into structured data.
Returns a ParsedHand dataclass — does NOT write to DB or compute stat flags.
"""

import re
from decimal import Decimal
from datetime import datetime

from app import clock
from types import SimpleNamespace

from app.parsers import pp_head, pp_results
from app.parsers.common import (
    AMT_NUM, ParsedHand, TournamentInfo, _ZERO, _assign_positions, chip_amount,
    compute_uncalled_returns, drop_sitting_out, finish_tournament_hand, fmt_chips,
)

SITE_ID = 7
SITE_CODE = "PP"
SITE_NAME = "partypoker"
# "Sunday, January 05, 19:00:42 EST 2014": the abbreviation of the offset in force
# (clock.PP_OFFSETS)
CLOCK = clock.STATED

# Streets in order for investment/uncalled computation
_STREETS = ("preflop", "flop", "turn", "river")
_INVEST_ACTIONS = frozenset(("sb", "bb", "ante", "straddle", "call", "bet"))

# ── Regex patterns ──

RE_HEADER = re.compile(
    r"\*{5} Hand History [Ff]or Game (\d+) \*{5}"
)
RE_STAKES = re.compile(
    r"\$([0-9.]+)/\$([0-9.]+) USD"
)
RE_DATE = re.compile(
    r"\w+, (\w+) (\d+), (\d{2}:\d{2}:\d{2}) (\w+) (\d{4})"
)
RE_TABLE = re.compile(
    r"Table (.+?)(?:\s+(\d+)\s+Max)?\s+\((?:Real Money|Play Money)\)"
)
RE_TOTAL_PLAYERS = re.compile(
    r"Total number of players\s*:\s*\d+/(\d+)"
)
RE_BUTTON = re.compile(
    r"Seat (\d+) is the button"
)
RE_DEALT = re.compile(
    r"^Dealt to (.+?) \[\s+(.+?)\s+\]$"
)
RE_DEALING_STREET = re.compile(
    r"^\*\* Dealing (down cards|Flop|Turn|River) \*\*(?:\s*\[ (.+?) \])?"
)
# The pot of a "wins" line: "from the side pot N" is pot N + 1, anything else
# ("from the main pot", no pot named) pot 1 (our pot numbers)
RE_WINS_SIDE_POT = re.compile(r"pot (\d)")
RE_SHOWS = re.compile(
    r"^(.+?) shows \[ (.+?) \]"
)
RE_DOESNT_SHOW = re.compile(
    r"^(.+?) (?:doesn't|doesn\u2019t|does not) show \[ (.+?) \]"
)
RE_DOES_NOT_SHOW_NO_CARDS = re.compile(
    r"^(.+?) does not show cards\.$"
)
RE_FOOTER = re.compile(
    r"^\*{5} Hand History [Ff]or Game \d+ \*{5}$"
)

# Action patterns — amounts have [$X USD] format
RE_FOLD = re.compile(r"^(.+?) folds$")
RE_CHECK = re.compile(r"^(.+?) checks$")
RE_ALLIN = re.compile(r"(?:is all-[Ii]n|\[all in\])")


def _body_regexes(c: str, n: str, cur_end: str) -> SimpleNamespace:
    """The amount-bearing regexes: amounts `c` + `n` + `cur_end` (cash: "$1.25 USD";
    tournaments: chips "1,500")."""
    return SimpleNamespace(
        SEAT=re.compile(r"Seat (\d+): (.+?) \( " + c + n + cur_end + r" \)"),
        SMALL_BLIND=re.compile(r"^(.+?) posts small blind \[" + c + n + cur_end + r"\]\.$"),
        BIG_BLIND=re.compile(r"^(.+?) posts big blind \[" + c + n + cur_end + r"\]\.$"),
        # A returning / new player posting out of turn: live big blind + dead small blind
        BIG_BLIND_DEAD=re.compile(
            r"^(.+?) posts big blind \+ dead \[" + c + n + r"(?: USD)?\]\.?$"),
        WINS=re.compile(r"^(.+?) wins " + c + n + cur_end),
        CALL=re.compile(r"^(.+?) calls \[" + c + n + cur_end + r"\]$"),
        BET=re.compile(r"^(.+?) bets \[" + c + n + cur_end + r"\]$"),
        RAISE=re.compile(r"^(.+?) raises \[" + c + n + cur_end + r"\]$"),
        ALLIN_ACTION=re.compile(r"^(.+?) is all-[Ii]n\s+\[" + c + n + cur_end + r"\]$"),
        # Tournaments post antes ("posts ante [2]"; the cash reader keeps none)
        ANTE=re.compile(r"^(.+?) posts ante \[" + c + n + cur_end + r"\]\.?$"),
    )


_CASH = _body_regexes(r"\$", r"([0-9.]+)", " USD")
_TOUR = _body_regexes(r"(?:\$|€|£)?", "(" + AMT_NUM + ")", r"(?: chips| USD)?")

# ── Tournament head (pp_head) and result lines (pp_results) ──


def tournament_info(hand_text: str) -> TournamentInfo | None:
    """What the head of a partypoker hand says about its tournament.

    None for a cash hand or a head with fewer than three lines. Raises ValueError for an
    unreadable game line, a game other than No Limit Hold'em, an unreadable buy-in or an
    unreadable table line.
    """
    head = pp_head.head_lines(hand_text)
    if len(head) < 3 or not pp_head.marks_tournament(head[1]):
        return None
    return pp_head.build_info(head[1], head[2])


def is_tournament_head(head: bytes) -> bool:
    """The first bytes of a file (possibly cut anywhere) start a partypoker tournament hand."""
    lines = pp_head.head_lines(head.decode("utf-8", errors="replace"))
    return (len(lines) >= 2 and lines[0].startswith("*****")
            and pp_head.marks_tournament(lines[1]))


def _raises_to_totals(actions_by_street: dict[str, list[dict]]) -> None:
    """partypoker's "raises [$X]" is the chips added by that action (like a
    call), not the total. Rewrite it to the "raise to" convention ParsedHand uses.
    """
    for street in _STREETS:
        committed: dict[str, Decimal] = {}
        for a in actions_by_street[street]:
            uname = a["username"]
            action = a["action"]
            if action == "raise":
                a["amount"] = committed.get(uname, _ZERO) + a["amount"]
                committed[uname] = a["amount"]
            elif action in _INVEST_ACTIONS and action != "ante":
                committed[uname] = committed.get(uname, _ZERO) + a["amount"]


def detect(sample: str) -> bool:
    """Check if this content is a partypoker hand history."""
    s = sample[:500]
    if "888poker" in s:
        return False
    return bool(re.search(r"Hand History [Ff]or Game", s))


def split_hands(content: str) -> list[str]:
    """Split a file with multiple partypoker hand histories into individual hands.

    Each hand starts and ends with ***** Hand History For/for Game NNNN *****.
    Split on blank lines between hands, then strip footer lines.
    """
    parts = re.split(r'\n(?:\r?\n)+(?=\*{5} Hand History [Ff]or Game)', content)
    return [p.strip() for p in parts if p.strip()]


def hand_complete(hand_text: str) -> bool:
    """The hand is fully written: it ends with a 'wins $X USD' line (partypoker has no
    summary section; join / leave messages may follow) or the closing header line."""
    lines = [l.strip() for l in hand_text.splitlines() if l.strip()]
    while lines and (lines[-1].endswith(" has left the table.") or lines[-1].endswith(" has joined the table.")
                     or pp_results.is_result_line(lines[-1])
                     or lines[-1].startswith("The ")):
        lines.pop()  # table messages and tournament result lines written after the result
    # A lone header line also matches RE_FOOTER: not a finished hand
    return len(lines) > 1 and bool(_CASH.WINS.match(lines[-1]) or _TOUR.WINS.match(lines[-1])
                                   or RE_FOOTER.match(lines[-1]))


def extract_hand_id(hand_text: str) -> str | None:
    """Extract hand ID from the header line."""
    m = RE_HEADER.search(hand_text)
    return m.group(1) if m else None


def _parse_cards(card_str: str) -> list[str]:
    """Parse card string — handles both comma-separated 'Ah, Kd' and space-separated 'Ah Kd'."""
    if "," in card_str:
        return [c.strip() for c in card_str.split(",")]
    return card_str.strip().split()


def parse_hand_history(hand_text: str) -> ParsedHand:
    """Parse a single partypoker hand history into structured data.

    Returns a ParsedHand dataclass. Does NOT write to DB or compute stats.
    """
    # Strip BOM and invisible chars
    hand_text = hand_text.replace("\ufeff", "").replace("\x00", "")
    lines = hand_text.strip().split("\n")
    lines = [l.strip() for l in lines if l.strip()]

    # ── Parse header ──
    m = RE_HEADER.search(lines[0])
    if not m:
        raise ValueError(f"Cannot parse partypoker header: {lines[0]}")
    hand_id = m.group(1)

    tournament = None
    if len(lines) > 2 and pp_head.marks_tournament(lines[1]):
        tournament = pp_head.build_info(lines[1], lines[2])
        t_table = pp_head.read_table_line(lines[2])
        blinds = pp_head.read_blinds(hand_text)
        # the blinds line's (the posts' when it is missing are taken below); its big
        # blind is the live part of a "big blind + dead" post
        sb_amount = blinds.sb if blinds else _ZERO
        bb_amount = blinds.bb if blinds else _ZERO
        R, num = _TOUR, chip_amount
    else:
        # ── Parse stakes and date from second line ──
        # "$0.25/$0.50 USD NL Texas Hold'em - Monday, January 15, 14:30:00 UTC 2024"
        m = RE_STAKES.search(lines[1])
        if not m:
            raise ValueError(f"Cannot parse stakes: {lines[1]}")
        sb_amount = Decimal(m.group(1))
        bb_amount = Decimal(m.group(2))
        R, num = _CASH, Decimal

    m = RE_DATE.search(lines[1])
    if not m:
        raise ValueError(f"Cannot parse date: {lines[1]}")
    month_name, day, time_str, zone, year = m.groups()
    played_at_utc = clock.fixed_to_utc(
        datetime.strptime(f"{year}/{month_name}/{day} {time_str}", "%Y/%B/%d %H:%M:%S"), zone)
    played_at = clock.to_local(played_at_utc)

    def _fmt_stake(d: Decimal) -> str:
        if d == d.to_integral_value():
            return f"${int(d)}"
        return f"${d:.2f}"
    stakes = f"{_fmt_stake(sb_amount)}/{_fmt_stake(bb_amount)}"
    game_type = "NLH"
    game_mode = ""

    # ── Parse table info, button, and seat lines ──
    # Lines after header+stakes can vary in order: Table, Button, Total players, Seats
    table_name = None
    table_size = None
    button_seat = None
    line_idx = 2

    if tournament is not None:
        table_name = t_table.label
        line_idx = 3

    # Scan the metadata lines (table, button, total players) before seats
    while line_idx < len(lines):
        l = lines[line_idx]
        m = RE_TABLE.search(l) if tournament is None else None
        if m:
            table_name = m.group(1)
            if m.group(2):
                table_size = int(m.group(2))
            line_idx += 1
            continue

        m = RE_BUTTON.search(l)
        if m:
            button_seat = int(m.group(1))
            line_idx += 1
            continue

        m = RE_TOTAL_PLAYERS.search(l)
        if m:
            if table_size is None:
                table_size = int(m.group(1))
            line_idx += 1
            continue

        # If it's a seat line or something else, stop scanning metadata
        break

    if table_name is None:
        raise ValueError(f"Cannot parse table name from hand")
    if button_seat is None:
        raise ValueError(f"Cannot parse button seat from hand")
    if table_size is None:
        table_size = 9  # default

    # ── Parse seats ──
    seats = []
    username_to_seat = {}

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
    collected_pots: dict[str, dict[int, Decimal]] = {}
    went_to_showdown_players = set()
    in_showdown = False

    sb_player = None
    bb_player = None

    action_order = 0
    results = pp_results.ResultLines(username_set) if tournament is not None else None

    for line in lines[line_idx:]:
        # Footer line — same header pattern repeated at end of hand
        if RE_FOOTER.match(line):
            break

        # Street markers
        m = RE_DEALING_STREET.match(line)
        if m:
            street_name = m.group(1)
            if street_name == "down cards":
                current_street = "preflop"
            elif street_name == "Flop":
                current_street = "flop"
                if m.group(2):
                    board_cards["flop"] = _parse_cards(m.group(2))
            elif street_name == "Turn":
                current_street = "turn"
                if m.group(2):
                    board_cards["turn"] = _parse_cards(m.group(2))
            elif street_name == "River":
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

        if tournament is not None:
            if line.startswith("The ") or results.read(line):
                continue
            m = R.ANTE.match(line)
            if m:
                action_order += 1
                actions_by_street["preflop"].append({
                    "username": m.group(1), "action": "ante", "amount": num(m.group(2)),
                    "is_all_in": False, "order": action_order,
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
                "is_all_in": False,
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
                "is_all_in": False,
                "order": action_order,
            })
            continue

        # Big blind + dead: the big-blind part is live (counts toward the
        # preflop bet), the rest is dead money (like an ante)
        m = R.BIG_BLIND_DEAD.match(line)
        if m:
            uname = m.group(1)
            total = num(m.group(2))
            live = min(bb_amount, total)
            for action, amt in (("bb", live), ("ante", total - live)):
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

        # Doesn't show hand (with cards)
        m = RE_DOESNT_SHOW.match(line)
        if m:
            uname = m.group(1)
            cards = _parse_cards(m.group(2))
            if len(cards) == 2 and uname in username_set:
                hero_cards[uname] = (cards[0], cards[1])
            continue

        # Does not show cards (no card info)
        m = RE_DOES_NOT_SHOW_NO_CARDS.match(line)
        if m:
            continue

        # Wins
        m = R.WINS.match(line)
        if m:
            uname = m.group(1)
            amt = num(m.group(2))
            collected[uname] = collected.get(uname, _ZERO) + amt
            side = RE_WINS_SIDE_POT.search(line, m.end())
            pot = int(side.group(1)) + 1 if side else 1
            per_pot = collected_pots.setdefault(uname, {})
            per_pot[pot] = per_pot.get(pot, _ZERO) + amt
            continue

        # ── Voluntary actions ──
        is_all_in = bool(RE_ALLIN.search(line))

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
            amt = num(m.group(2))  # chips added; converted to "to" below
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

        # All-in as standalone action: "player is all-In  [$X USD]"
        m = R.ALLIN_ACTION.match(line)
        if m:
            uname = m.group(1)
            amt = num(m.group(2))
            if uname in username_set:
                action_order += 1
                actions_by_street[current_street].append({
                    "username": uname,
                    "action": "bet",
                    "amount": amt,
                    "is_all_in": True,
                    "order": action_order,
                })
            continue

        # Skip informational lines
        if "has left the table" in line:
            continue

    # ── Showdown detection ──
    # Determine who folded and who actually participated
    folded_players = set()
    active_players = set()
    for street in _STREETS:
        for a in actions_by_street[street]:
            active_players.add(a["username"])
            if a["action"] == "fold":
                folded_players.add(a["username"])

    remaining_players = active_players - folded_players
    if len(remaining_players) >= 2:
        # Multiple players remained — this is a showdown.
        went_to_showdown_players = remaining_players
        in_showdown = True
    elif len(went_to_showdown_players) >= 2:
        in_showdown = True

    _raises_to_totals(actions_by_street)

    # ── Compute uncalled returns ──
    uncalled_returns = compute_uncalled_returns(actions_by_street)
    site_collected = dict(collected)

    # "wins $X" includes the winner's own uncalled bet. Take it out so it
    # isn't credited twice (collected + uncalled return).
    for uname, amt in uncalled_returns.items():
        if uname in collected:
            collected[uname] = collected[uname] - amt
            if collected[uname] <= _ZERO:
                del collected[uname]

    # ── Compute rake ──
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
    total_rake = total_invested - total_uncalled - total_collected
    if total_rake < _ZERO:
        total_rake = _ZERO

    if tournament is not None:
        sb_amount, bb_amount = pp_head.tournament_blinds(blinds, actions_by_street["preflop"])
        stakes = f"{fmt_chips(sb_amount)}/{fmt_chips(bb_amount)}"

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
        collected_pots=collected_pots,
    ))
    if tournament is None:
        return parsed
    # partypoker prints no blind level
    header_ante = blinds.ante if blinds else None
    return finish_tournament_hand(parsed, tournament, None, header_ante, results.results())
