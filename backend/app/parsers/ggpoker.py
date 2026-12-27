"""
GGPoker hand history parser.

Parses a single hand history text block into structured data.
Returns a ParsedHand dataclass — does NOT write to DB or compute stat flags.

Cash hands are read whole by parse_cash_hand. A tournament hand's first line looks like
    Poker Hand #TM1: Tournament #150000001, Bounty Hunters $3.20 Hold'em No Limit
        - Level5(125/250(35)) - 2024/01/15 20:15:30
(one line). The tournament section at the end reads that line (hand id, tournament, level,
blinds, ante, start time; the title through gg_title.py), decides which hands are tournament
hands, reads their body with parse_hand_body and finishes their ParsedHand with the
tournament fields.
"""

import re
from decimal import Decimal
from datetime import datetime

from app import clock
from app.parsers.common import (
    ParsedHand, TournamentInfo, _ZERO, _assign_positions, POSITIONS_BY_COUNT,
    chip_amount, drop_sitting_out, finish_tournament_hand, fmt_chips,
)
from app.parsers.common import AMT_NUM as _CHIPS
from app.parsers.gg_title import is_knockout, read_title, speed_of

SITE_ID = 1
SITE_CODE = "GG"
SITE_NAME = "GGPoker"
# The header time has no zone. Hand2Note 4.1.261 shows it as a UTC time converted to the
# computer's local time, so we do too (owner decision D1, side-by-side 2026-11-01: the latest
# Hand2Note is the reference). GG's own downloads (PokerCraft) may write the
# player's clock instead; the room's time zone shift setting (Configuration > Poker Sites)
# corrects such a history, as in Hand2Note.
CLOCK = clock.UTC
_STANDARD_BB = [
    Decimal("0.02"), Decimal("0.05"), Decimal("0.10"), Decimal("0.20"),
    Decimal("0.25"), Decimal("0.50"), Decimal("1"), Decimal("2"),
    Decimal("5"), Decimal("10"), Decimal("25"), Decimal("50"),
    Decimal("100"), Decimal("200"), Decimal("500"),
]


_STANDARD_BB_SET = set(_STANDARD_BB)


# Stakes where the SB isn't half the BB
_STANDARD_SB = {Decimal("0.05"): Decimal("0.02"), Decimal("0.25"): Decimal("0.10")}


def _detect_sb(
    bb: Decimal, header_sb: Decimal, header_bb: Decimal, posted_sb: Decimal | None,
) -> Decimal:
    """Small blind for the detected BB. Not always BB/2: $0.02/$0.05, $0.10/$0.25.

    Prefers the header (when its BB matches the detected one), then the posted
    SB, as long as the value is a plausible SB (2:5 to 1:2 of the BB) — either
    can be hit by GG's byte corruption.
    """
    candidates = (header_sb if header_bb == bb else None, posted_sb)
    for sb in candidates:
        if sb and bb * Decimal("0.4") <= sb <= bb / 2:
            return sb
    return _STANDARD_SB.get(bb, bb / 2)


def _snap_to_nearest_standard(bb: Decimal) -> Decimal:
    """Snap a non-standard BB value to the nearest standard stake.

    GGPoker byte corruption can produce values like $0.52 instead of $0.50.
    Only snaps if within 10% of a standard stake to avoid wild guesses.
    """
    best = bb
    best_ratio = Decimal("Infinity")
    for std in _STANDARD_BB:
        if std == 0:
            continue
        ratio = abs(bb - std) / std
        if ratio < best_ratio:
            best_ratio = ratio
            best = std
    if best_ratio <= Decimal("0.10"):
        return best
    return bb


def _detect_bb(
    header_bb: Decimal,
    header_sb: Decimal,
    posted_bb: Decimal | None,
    posted_sb: Decimal | None,
    preflop_amounts: list[Decimal],
    stacks: list[Decimal],
) -> Decimal:
    """Detect the correct BB amount from multiple signals.

    GGPoker hand histories suffer from random byte corruption that can hit
    any dollar amount. Strategy:

    1. If header and posted BB agree, use that (snap if non-standard).
    2. If they disagree, use SB as tiebreaker (correct BB = 2× SB).
    3. If SB can't break the tie, use preflop action amounts to score
       which candidate produces more typical bet sizing (2-3x BB opens).
    4. If no actions, prefer the candidate supported by stack sizes.

    Candidates are restricted to header_bb, posted_bb, and their snapped
    variants — NOT all standard stakes, to avoid pulling hands to adjacent
    stakes (e.g. NL25 → NL20).
    """
    header_std = header_bb in _STANDARD_BB_SET
    posted_std = posted_bb is not None and posted_bb in _STANDARD_BB_SET

    # ── Fast path: agreement ──
    if posted_bb is not None and posted_bb == header_bb:
        bb = header_bb
        if bb not in _STANDARD_BB_SET:
            bb = _snap_to_nearest_standard(bb)
        # Both can agree on a wrong value (e.g. both corrupted to $0.52).
        # Sanity-check: if actions exist and look wildly wrong for this BB,
        # fall through to action scoring instead of returning early.
        if preflop_amounts and bb > 0:
            # A huge amount that still fits the biggest stack is a deep
            # all-in (e.g. $33 at NL5 = 660 bb), not corruption: Hand2Note shows
            # the agreed BB there (parity round 3).
            max_stack = max(stacks) if stacks else _ZERO
            bad = 0
            for amt in preflop_amounts:
                ratio = amt / bb
                if ratio < Decimal("0.5") or (ratio > Decimal("500") and amt > max_stack):
                    bad += 1
            if bad == 0:
                return bb
            # else: actions don't make sense at this BB — fall through
        elif stacks and bb > 0:
            # No actions, check stacks
            sorted_s = sorted(stacks)
            median = sorted_s[len(sorted_s) // 2]
            ratio = median / bb
            if Decimal("5") <= ratio <= Decimal("500"):
                return bb
            # else: stacks don't make sense — fall through
        else:
            return bb

    # ── One is standard, the other isn't ──
    if header_std and not posted_std:
        if posted_bb is None:
            return header_bb
        # posted_bb exists but is non-standard — header is probably right,
        # but verify with SB if available
        if posted_sb and posted_sb == posted_bb / 2 and posted_bb != header_bb:
            # SB supports posted — but posted is non-standard and header is.
            # Only override if actions strongly support posted.
            pass  # fall through to action scoring
        else:
            return header_bb

    if posted_std and not header_std:
        return posted_bb

    # ── Both standard but disagree ──
    if header_std and posted_std:
        # SB tiebreaker: correct BB = 2× SB
        if posted_sb and posted_sb == posted_bb / 2:
            return posted_bb
        if posted_sb and posted_sb == header_bb / 2:
            return header_bb
        if header_sb == posted_bb / 2:
            return posted_bb
        if header_sb == header_bb / 2:
            return header_bb
        # SB didn't help — fall through to action scoring

    # ── Build candidates for scoring ──
    # Start with direct BB evidence + snapped variants.
    candidates: set[Decimal] = set()
    candidates.add(header_bb)
    candidates.add(_snap_to_nearest_standard(header_bb))
    if posted_bb is not None:
        candidates.add(posted_bb)
        candidates.add(_snap_to_nearest_standard(posted_bb))
    # If header and posted agreed but failed the sanity check above,
    # the real BB is far from both. Expand to all standard stakes so
    # action/stack scoring can find the correct one.
    if posted_bb is not None and posted_bb == header_bb:
        candidates.update(_STANDARD_BB_SET)
    candidates.discard(_ZERO)

    # ── Score by preflop actions (strongest signal) ──
    if preflop_amounts and len(candidates) > 1:
        best_candidate = header_bb
        best_score = -1

        for candidate in candidates:
            score = 0
            if candidate in _STANDARD_BB_SET:
                score += 2
            for amt in preflop_amounts:
                ratio = amt / candidate
                if Decimal("1.5") <= ratio <= Decimal("5"):
                    score += 5  # Typical open/3bet sizing
                elif Decimal("0.5") <= ratio <= Decimal("30"):
                    score += 3  # Plausible (limps, 4bets)
                elif Decimal("0.5") <= ratio <= Decimal("500"):
                    score += 1
            for stack in stacks:
                ratio = stack / candidate
                if Decimal("30") <= ratio <= Decimal("200"):
                    score += 2
                elif Decimal("5") <= ratio <= Decimal("500"):
                    score += 1

            if score > best_score or (
                score == best_score
                and candidate in _STANDARD_BB_SET
                and best_candidate not in _STANDARD_BB_SET
            ):
                best_score = score
                best_candidate = candidate

        bb = best_candidate
    elif len(candidates) == 1:
        bb = next(iter(candidates))
    else:
        # No actions — use stacks as tiebreaker
        best_candidate = header_bb
        best_score = -1
        for candidate in candidates:
            score = 0
            if candidate in _STANDARD_BB_SET:
                score += 2
            for stack in stacks:
                ratio = stack / candidate
                if Decimal("30") <= ratio <= Decimal("200"):
                    score += 2
                elif Decimal("5") <= ratio <= Decimal("500"):
                    score += 1
            if score > best_score or (
                score == best_score
                and candidate in _STANDARD_BB_SET
                and best_candidate not in _STANDARD_BB_SET
            ):
                best_score = score
                best_candidate = candidate
        bb = best_candidate

    return _snap_to_nearest_standard(bb) if bb not in _STANDARD_BB_SET else bb



# Single combined skip regex (patterns → 1 search per line)
RE_SKIP = re.compile(
    r"is disconnected|has timed out|is sitting out|is connected|"
    r"has returned|Cashout:|was removed from the table|said,|"
    r"leaves the table|joins the table|"
    r"\*\*\* (?:FIRST|SECOND) BOARD \*\*\*|"
    r"\*\*\* (?:SECOND|THIRD) SHOWDOWN \*\*\*|"
    r"^Hand was run"
)

# An amount: "$1.25" in cash games, chips in tournaments ("1,250": a comma followed by
# exactly three digits is a thousands separator).
# `amount()` turns the captured text into a Decimal. Shared with the modules that read GG
# raw text themselves (app/money.py).
AMT_NUM = r"[0-9]+(?:,[0-9]{3})*(?:\.[0-9]+)?"
AMT = r"\$?(" + AMT_NUM + r")"
AMT_NC = r"\$?" + AMT_NUM


def amount(text: str) -> Decimal:
    """Decimal of an amount captured by AMT ("1,250" -> 1250)."""
    return Decimal(text.replace(",", "") if "," in text else text)


# Regex patterns for parsing
RE_HEADER = re.compile(
    r"Poker Hand #(\w+): (?:Tournament #\S+, )?"
    # Ante tables add the ante in parentheses: ($0.02/$0.05($0.01))
    r"Hold'em No Limit \(\$([0-9.]+)/\$([0-9.]+)(?:\(\$[0-9.]+\))?\)"
    r" - (\d{4}/\d{2}/\d{2} \d{2}:\d{2}:\d{2})"
)
RE_TABLE = re.compile(
    r"Table '([^']+)' (\d+)-max Seat #(\d+) is the button"
)
RE_SEAT = re.compile(
    r"Seat (\d+): (.+?) \(" + AMT + r" in chips\)"
)
RE_ANTE = re.compile(
    r"^(.+?): posts (?:the )?ante " + AMT
)
RE_SMALL_BLIND = re.compile(
    r"^(.+?): posts small blind " + AMT
)
RE_BIG_BLIND = re.compile(
    r"^(.+?): posts big blind " + AMT
)
RE_STRADDLE = re.compile(
    r"^(.+?): (?:posts )?straddle " + AMT   # GG also writes "X: straddle $Y"
)
RE_DEALT = re.compile(
    r"Dealt to (.+?) \[(\w{2}) (\w{2})\]"
)
RE_FOLD = re.compile(r"^(.+?): folds")
RE_CHECK = re.compile(r"^(.+?): checks")
RE_CALL = re.compile(
    r"^(.+?): calls " + AMT + r"(?:\s+and is all-in)?"
)
RE_BET = re.compile(
    r"^(.+?): bets " + AMT + r"(?:\s+and is all-in)?"
)
RE_RAISE = re.compile(
    r"^(.+?): raises " + AMT + r" to " + AMT + r"(?:\s+and is all-in)?"
)
RE_ALLIN_MARKER = re.compile(r"and is all-in")
RE_UNCALLED = re.compile(
    r"Uncalled bet \(" + AMT + r"\) returned to (.+)"
)
RE_COLLECTED = re.compile(
    r"(.+?) collected \(" + AMT + r"\)"
)
RE_COLLECTED_FROM_POT = re.compile(
    r"^(.+?) collected " + AMT + r" from (?:main |side )?pot"
)
RE_WON = re.compile(
    r"(.+?) won \(" + AMT + r"\)"
)
RE_BOARD = re.compile(r"Board \[(.+?)\]")
RE_SUMMARY_POT = re.compile(
    r"Total pot " + AMT
)
RE_SUMMARY_FEE = re.compile(
    r"(?:Rake|Jackpot|Bingo|Fortune|Tax) " + AMT
)
RE_SUMMARY_JACKPOT = re.compile(
    r"Jackpot " + AMT
)
RE_SUMMARY_RAKE = re.compile(
    r"Rake " + AMT
)
RE_CASH_DROP = re.compile(r"Cash Drop to Pot : total " + AMT)
RE_SUMMARY_SEAT = re.compile(
    r"Seat (\d+): (.+?)(?:\s+\(.*?\))* (?:collected|folded|showed|mucked|lost|won)"
)
# Extract username from summary seat lines — stops before position labels and action words
RE_SEAT_USERNAME = re.compile(
    # Heads-up the button is also the small blind: "(button) (small blind)"
    r"Seat \d+: (.+?)(?:\s+\((?:button|small blind|big blind)\))*\s+(?:showed|mucked|folded|collected|won|received|bought)"
)
RE_SHOWED = re.compile(
    r"Seat (\d+): (.+?) (?:.*?)(?:showed|mucked) \[(\w{2}) (\w{2})\]"
)
RE_FLOP = re.compile(r"\*\*\* (?:FIRST )?FLOP \*\*\* \[(.+?)\]")
RE_TURN = re.compile(r"\*\*\* (?:FIRST )?TURN \*\*\* \[.+?\] \[(\w{2})\]")
RE_RIVER = re.compile(r"\*\*\* (?:FIRST )?RIVER \*\*\* \[.+?\] \[(\w{2})\]")
RE_SECOND_FLOP  = re.compile(r"\*\*\* SECOND FLOP \*\*\* \[(.+?)\]")
RE_SECOND_TURN  = re.compile(r"\*\*\* SECOND TURN \*\*\* \[.+?\] \[(\w{2})\]")
RE_SECOND_RIVER = re.compile(r"\*\*\* SECOND RIVER \*\*\* \[.+?\] \[(\w{2})\]")
RE_THIRD_FLOP   = re.compile(r"\*\*\* THIRD FLOP \*\*\* \[(.+?)\]")
RE_THIRD_TURN   = re.compile(r"\*\*\* THIRD TURN \*\*\* \[.+?\] \[(\w{2})\]")
RE_THIRD_RIVER  = re.compile(r"\*\*\* THIRD RIVER \*\*\* \[.+?\] \[(\w{2})\]")
RE_CASHOUT      = re.compile(r"Chooses to EV Cashout|Receives Cashout")
RE_SHOWDOWN = re.compile(r"\*\*\* (?:FIRST )?SHOW\s?DOWN \*\*\*")
RE_SUMMARY = re.compile(r"\*\*\* SUMMARY \*\*\*")
RE_DOES_NOT_SHOW = re.compile(r"^(.+?): does not show hand")
RE_SHOWS = re.compile(r"^(.+?): shows \[(\w{2}) (\w{2})\]")
RE_COLLECTED_WON_AMOUNT = re.compile(r"(?:collected|won) \(" + AMT + r"\)")



def _should_skip(line: str) -> bool:
    return RE_SKIP.search(line) is not None


def detect(sample: str) -> bool:
    """Check if this content is a GGPoker hand history."""
    return bool(re.search(r'Poker Hand #(?:RC|TM|HD)', sample))


def split_hands(content: str) -> list[str]:
    """Split a file with multiple GGPoker hand histories into individual hands."""
    return re.split(r'\n(?=Poker Hand #)', content)


# No proper prefix of a hand passes hand_complete() (auto-import may use a short idle time)
HAND_COMPLETE_EXACT = True


def hand_complete(hand_text: str) -> bool:
    """The hand is fully written: its summary lists every seat."""
    from app.parsers.common import summary_seats_complete
    return summary_seats_complete(hand_text, "*** SUMMARY ***", all_seats=True)


def extract_hand_id(hand_text: str) -> str | None:
    """Extract hand ID from the first line."""
    m = re.search(r'Poker Hand #(\w+):', hand_text)
    return m.group(1) if m else None



def _cash_blinds(m, lines: list[str]) -> tuple[Decimal, Decimal, str]:
    """(sb, bb, stakes label) of a cash hand: the header's blinds checked against the posts,
    actions and stacks (GG byte corruption, _detect_bb)."""
    header_sb = Decimal(m.group(2))
    header_bb = Decimal(m.group(3))
    # GGPoker has random byte corruption in hand history files that can hit
    # any dollar amount — header stakes, blind postings, bet sizes.
    # We use a vote-based approach: collect candidate BB values, then score
    # them by how well preflop action amounts, stack sizes, and standard-
    # stake membership agree.

    # Pre-scan: collect stacks, posted blinds, and preflop action amounts
    _scanned_stacks: list[Decimal] = []
    posted_bb: Decimal | None = None
    posted_sb: Decimal | None = None
    preflop_amounts: list[Decimal] = []
    _in_preflop = False

    for _sl in lines:
        # Stacks
        _sm = RE_SEAT.match(_sl) if _sl.startswith("Seat ") else None
        if _sm:
            _scanned_stacks.append(amount(_sm.group(3)))
            continue
        # Posted blinds
        if posted_bb is None and ": posts big blind $" in _sl:
            _bm = RE_BIG_BLIND.match(_sl)
            if _bm:
                posted_bb = amount(_bm.group(2))
                continue
        if posted_sb is None and ": posts small blind $" in _sl:
            _sbm = RE_SMALL_BLIND.match(_sl)
            if _sbm:
                posted_sb = amount(_sbm.group(2))
                continue
        # Preflop action amounts
        if "*** HOLE CARDS ***" in _sl:
            _in_preflop = True
            continue
        if _in_preflop:
            if _sl.startswith("***"):
                _in_preflop = False
                continue
            if _sl.startswith("Dealt "):
                continue
            _rm = RE_RAISE.match(_sl) if ": raises $" in _sl else None
            if _rm:
                preflop_amounts.append(amount(_rm.group(3)))  # "to" amount
                continue
            _cm = RE_CALL.match(_sl) if ": calls $" in _sl else None
            if _cm:
                preflop_amounts.append(amount(_cm.group(2)))
                continue
            _bm2 = RE_BET.match(_sl) if ": bets $" in _sl else None
            if _bm2:
                preflop_amounts.append(amount(_bm2.group(2)))
                continue

    bb_amount = _detect_bb(
        header_bb, header_sb, posted_bb, posted_sb,
        preflop_amounts, _scanned_stacks,
    )
    sb_amount = _detect_sb(bb_amount, header_sb, header_bb, posted_sb)

    def _fmt_stake(d: Decimal) -> str:
        if d == d.to_integral_value():
            return f"${int(d)}"
        return f"${d:.2f}"
    stakes = f"{_fmt_stake(sb_amount)}/{_fmt_stake(bb_amount)}"
    return sb_amount, bb_amount, stakes



def parse_cash_hand(hand_text: str) -> ParsedHand:
    """A hand with a cash header (see the module docstring)."""
    return _parse(hand_text, None)


def parse_hand_body(hand_text: str, *, hand_id: str, played_at_text: str,
                    sb_amount: Decimal, bb_amount: Decimal, stakes: str) -> ParsedHand:
    """The hand read with the caller's header values (see the module docstring)."""
    return _parse(hand_text, (hand_id, played_at_text, sb_amount, bb_amount, stakes))


def _parse(hand_text: str, given) -> ParsedHand:
    # Strip BOM, null bytes, zero-width chars, and other invisible Unicode before parsing
    hand_text = hand_text.replace("\x00", "").replace("\ufeff", "").replace("\u200b", "").replace("\u200c", "").replace("\u200d", "")
    lines = [l for l in map(str.strip, hand_text.strip().split("\n")) if l]

    # ── Parse header ──
    if given is None:
        m = RE_HEADER.search(lines[0])
        if not m:
            raise ValueError(f"Cannot parse header line: {lines[0]}")
        hand_id = m.group(1)
        _ts = m.group(4)
    else:
        hand_id, _ts, sb_amount, bb_amount, stakes = given
    # \d{4}/\d{2}/\d{2} \d{1,2}:\d{2}:\d{2} (the regexes): same result as strptime
    _d, _t = _ts.split(" ")
    _hms = _t.split(":")
    played_at_utc = datetime(int(_d[0:4]), int(_d[5:7]), int(_d[8:10]),
                             int(_hms[0]), int(_hms[1]), int(_hms[2]))   # UTC (CLOCK)
    played_at = clock.to_local(played_at_utc)
    if given is None:
        sb_amount, bb_amount, stakes = _cash_blinds(m, lines)
    game_type = "NLH"

    # ── Parse table info ──
    m = RE_TABLE.search(lines[1])
    if not m:
        raise ValueError(f"Cannot parse table line: {lines[1]}")

    table_name = m.group(1)
    table_size = int(m.group(2))
    button_seat = int(m.group(3))

    # Detect game mode from hand ID prefix and table name
    if hand_id.startswith("RC") or table_name.startswith("RushAndCash"):
        game_mode = "Fast Fold"
    else:
        game_mode = ""

    # ── Parse seats ──
    seats = []  # list of {seat, username, stack}
    username_to_seat = {}
    line_idx = 2

    while line_idx < len(lines):
        m = RE_SEAT.match(lines[line_idx])
        if not m:
            break
        seat_num = int(m.group(1))
        username = m.group(2)
        stack = amount(m.group(3))
        seats.append({"seat": seat_num, "username": username, "stack": stack})
        username_to_seat[username] = seat_num
        line_idx += 1

    if not seats:
        raise ValueError("No seats found")

    _assign_positions(seats, button_seat, table_size)

    # Build lookup structures
    username_to_info = {s["username"]: s for s in seats}

    # ── Parse action lines ──
    # We need to track: hole cards, actions per street, board cards, collected amounts
    hero_cards = {}  # username -> (card1, card2)
    actions_by_street = {"preflop": [], "flop": [], "turn": [], "river": []}
    current_street = "preflop"
    board_cards = {"flop": [], "turn": [], "river": []}
    _board2: dict[str, list[str]] = {"flop": [], "turn": [], "river": []}
    _board3: dict[str, list[str]] = {"flop": [], "turn": [], "river": []}
    is_cashout = False
    uncalled_returns = {}  # username -> amount
    collected = {}  # username -> total amount collected
    total_rake = _ZERO      # rake only
    total_jackpot = _ZERO
    total_fees = _ZERO      # rake + jackpot + bingo + fortune + tax
    cash_drop_received = _ZERO
    went_to_showdown_players = set()
    in_showdown = False
    in_summary = False

    # Track blinds/antes posted
    blinds_posted = {}  # username -> "sb" | "bb" | "straddle" | "ante"
    sb_player = None
    bb_player = None

    action_order = 0

    _skip = RE_SKIP.search
    for line in lines[line_idx:]:
        if _skip(line) is not None:
            continue

        # Cash Drop line (appears before blinds)
        if "Cash Drop to Pot" in line:
            m = RE_CASH_DROP.search(line)
            if m:
                cash_drop_received = amount(m.group(1))
                continue

        # Street markers (every street / showdown / summary pattern starts with "*** ")
        _stars = line.startswith("*** ")
        if _stars and line.startswith("*** HOLE CARDS ***"):
            current_street = "preflop"
            continue
        m = RE_FLOP.match(line) if _stars else None
        if m:
            current_street = "flop"
            cards = m.group(1).split()
            board_cards["flop"] = cards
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

        # Second board (Run It Twice)
        m = RE_SECOND_FLOP.match(line) if _stars else None
        if m:
            _board2["flop"] = m.group(1).split()
            continue
        m = RE_SECOND_TURN.match(line) if _stars else None
        if m:
            _board2["turn"] = [m.group(1)]
            continue
        m = RE_SECOND_RIVER.match(line) if _stars else None
        if m:
            _board2["river"] = [m.group(1)]
            continue

        # Third board (Run It Three Times)
        m = RE_THIRD_FLOP.match(line) if _stars else None
        if m:
            _board3["flop"] = m.group(1).split()
            continue
        m = RE_THIRD_TURN.match(line) if _stars else None
        if m:
            _board3["turn"] = [m.group(1)]
            continue
        m = RE_THIRD_RIVER.match(line) if _stars else None
        if m:
            _board3["river"] = [m.group(1)]
            continue

        # EV Cashout lines: the money rules read the amounts (app/money.py)
        if "Cashout" in line and RE_CASHOUT.search(line):
            is_cashout = True
            continue

        if _stars and RE_SHOWDOWN.match(line):
            in_showdown = True
            continue
        if _stars and RE_SUMMARY.match(line):
            in_summary = True
            continue

        # Summary section parsing
        if in_summary:
            m = RE_SUMMARY_POT.search(line)
            if m:
                # Sum all fees: Rake + Jackpot + Bingo + Fortune + Tax
                for fee_m in RE_SUMMARY_FEE.finditer(line):
                    total_fees += amount(fee_m.group(1))
                rm = RE_SUMMARY_RAKE.search(line)
                if rm:
                    total_rake = amount(rm.group(1))
                jm = RE_SUMMARY_JACKPOT.search(line)
                if jm:
                    total_jackpot = amount(jm.group(1))
                continue

            # Board line fallback — populate board_cards from summary if empty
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

            m = RE_SHOWED.match(line)
            if m:
                uname = m.group(2).strip()
                if uname in username_to_info:
                    hero_cards[uname] = (m.group(3), m.group(4))
                # Don't continue — also check for won/collected on same line (e.g. "showed [As 8h] and won ($11.00)")

            # Collected/won in summary — handle multiple "won ($X)" on same line (Run It Twice)
            seat_m = RE_SEAT_USERNAME.match(line)
            uname_from_seat = seat_m.group(1).strip() if seat_m else None

            # Find ALL won/collected amounts on this line
            found_any = False
            for m_coll in RE_COLLECTED_WON_AMOUNT.finditer(line):
                amt = amount(m_coll.group(1))
                uname = uname_from_seat or "unknown"
                collected[uname] = collected.get(uname, _ZERO) + amt
                found_any = True

            if found_any:
                continue
            continue

        # Dealt hole cards (skip lines like "Dealt to Player " with no cards)
        if line.startswith("Dealt to"):
            m = RE_DEALT.match(line)
            if m:
                hero_cards[m.group(1)] = (m.group(2), m.group(3))
            continue

        # Blinds / antes (before action tracking); all four patterns need ": posts "
        _posts = ": posts " in line
        m = RE_ANTE.match(line) if _posts else None
        if m:
            uname = m.group(1)
            amt = amount(m.group(2))
            blinds_posted[uname] = "ante"
            action_order += 1
            actions_by_street["preflop"].append({
                "username": uname,
                "action": "ante",
                "amount": amt,
                "is_all_in": False,
                "order": action_order,
            })
            continue

        m = RE_SMALL_BLIND.match(line) if _posts else None
        if m:
            uname = m.group(1)
            amt = amount(m.group(2))
            sb_player = uname
            blinds_posted[uname] = "sb"
            action_order += 1
            actions_by_street["preflop"].append({
                "username": uname,
                "action": "sb",
                "amount": amt,
                "is_all_in": False,
                "order": action_order,
            })
            continue

        m = RE_BIG_BLIND.match(line) if _posts else None
        if m:
            uname = m.group(1)
            amt = amount(m.group(2))
            bb_player = uname
            blinds_posted[uname] = "bb"
            action_order += 1
            actions_by_street["preflop"].append({
                "username": uname,
                "action": "bb",
                "amount": amt,
                "is_all_in": False,
                "order": action_order,
            })
            continue

        m = RE_STRADDLE.match(line) if _posts else None
        if m:
            uname = m.group(1)
            amt = amount(m.group(2))
            blinds_posted[uname] = "straddle"
            action_order += 1
            actions_by_street["preflop"].append({
                "username": uname,
                "action": "straddle",
                "amount": amt,
                "is_all_in": False,
                "order": action_order,
            })
            continue

        # Uncalled bet
        m = RE_UNCALLED.match(line) if line.startswith("Uncalled bet (") else None
        if m:
            amt = amount(m.group(1))
            uname = m.group(2).strip()
            uncalled_returns[uname] = uncalled_returns.get(uname, _ZERO) + amt
            continue

        # Collected during hand body (before summary) — skip these,
        # we use the summary section as the authoritative source to avoid double-counting
        if not in_summary and " collected " in line:
            m = RE_COLLECTED_FROM_POT.match(line) or RE_COLLECTED.search(line)
            if m:
                continue

        # Shows hand (during showdown)
        m = RE_SHOWS.match(line) if ": shows [" in line else None
        if m:
            uname = m.group(1)
            hero_cards[uname] = (m.group(2), m.group(3))
            went_to_showdown_players.add(uname)
            continue

        # "does not show hand" — still went to showdown if in showdown section
        m = RE_DOES_NOT_SHOW.match(line) if ": does not show hand" in line else None
        if m and in_showdown:
            went_to_showdown_players.add(m.group(1))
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

        m = RE_CALL.match(line) if ": calls " in line else None
        if m:
            uname = m.group(1)
            amt = amount(m.group(2))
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

        m = RE_BET.match(line) if ": bets " in line else None
        if m:
            uname = m.group(1)
            amt = amount(m.group(2))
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

        m = RE_RAISE.match(line) if ": raises " in line else None
        if m:
            uname = m.group(1)
            raise_to = amount(m.group(3))  # GGPoker shows raise TO amount
            if uname in username_to_info:
                action_order += 1
                actions_by_street[current_street].append({
                    "username": uname,
                    "action": "raise",
                    "amount": raise_to,  # Store the "to" amount
                    # "raises $X to $Y" with X == Y: Hand2Note counts X as the chips put in
                    # (app.h2n.sequence._gg_cash_reading); only kept when it says so
                    **({"put_in": raise_to} if amount(m.group(2)) == raise_to else {}),
                    "is_all_in": is_all_in,
                    "order": action_order,
                })
            continue

    # Assemble extra boards from RIT data
    # A board is non-empty if ANY street has cards (RIT can start at flop, turn, or river)
    extra_boards: list[dict[str, list[str]]] = []
    if _board2["flop"] or _board2["turn"] or _board2["river"]:
        extra_boards.append(_board2)
    if _board3["flop"] or _board3["turn"] or _board3["river"]:
        extra_boards.append(_board3)
    rit_boards = 1 + len(extra_boards)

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
        total_fees=total_fees,
        went_to_showdown_players=went_to_showdown_players,
        in_showdown=in_showdown,
        sb_player=sb_player,
        bb_player=bb_player,
        cash_drop_received=cash_drop_received,
        raw_text=hand_text,
        extra_boards=extra_boards,
        rit_boards=rit_boards,
        is_cashout=is_cashout,
    )
    # A seat that posted nothing before the deal and has no action is sitting out (Hand2Note
    # counts no hand for it); a tournament hand keeps only the seats that are not
    # sitting out, posted, or acted, so there only the seats with no posts and no actions go.
    # A seat all-in by posting (ante / blind) stays: it posted. GG never flags a seat as
    # sitting out itself, so for GG this is drop_sitting_out with no flagged seats, cash or
    # tournament.
    parsed = drop_sitting_out(parsed)
    if given is not None:
        return parsed
    # A cash-out player is one whose cash-out amount is not 0 (Hand2Note): a "Chooses
    # to EV Cashout" line alone or "Receives Cashout ($0)" is a normal hand, "Pays
    # Cashout Risk" and an insurance payment are cash-outs
    from app.money import cashout_amounts
    parsed.is_cashout = bool(cashout_amounts(parsed))
    return parsed


# ── Tournament hands ──

TournamentHeader = tuple[str, TournamentInfo, int, Decimal, Decimal, "Decimal | None", str]

# ── The header line ──

_HAND_ID = r"[A-Za-z0-9_]+"
# The start every tournament header shares; it alone decides "tournament hand".
_TOURNAMENT_START = re.compile(r"Poker Hand #" + _HAND_ID + r": Tournament #[0-9]+, ")

_HEADER = re.compile(
    r"Poker Hand #(?P<hand_id>" + _HAND_ID + r")"
    r": Tournament #(?P<tid>[0-9]+), "
    r"(?P<title>.*?)"
    r" - (?:[^,]*, )?"                                   # optional round ("Match Round 2, ")
    r"Level ?(?P<level>[0-9]+)"
    r"\((?P<sb>" + _CHIPS + r")/(?P<bb>" + _CHIPS + r")(?:\((?P<ante>" + _CHIPS + r")\))?\)"
    r" - (?P<date>[0-9]{4}/[0-9]{2}/[0-9]{2} [0-9]{1,2}:[0-9]{2}:[0-9]{2})",
    re.DOTALL,
)

# Characters every reader here ignores wherever they stand.
_IGNORED_FOR_INFO = str.maketrans("", "", "\x00﻿")
_IGNORED_FOR_HAND = str.maketrans("", "", "\x00﻿​‌‍")


def _tournament_info_of(tid: str, title: str, line: str) -> TournamentInfo:
    """The TournamentInfo a header's title gives; ValueError when it is no NLH game."""
    reading = read_title(title)
    if reading is None:
        raise ValueError("Not a No Limit Hold'em tournament: " + repr(line))
    price = reading.price
    buy_in = price.amount if price else None
    return TournamentInfo(
        tournament_id=int(tid),
        name=reading.name,
        buy_in=buy_in,
        currency=price.currency if price else None,
        is_knockout=is_knockout(reading.name, reading.bounty_marker),
        speed=speed_of(reading.name),
        # Our rule, not checked against Hand2Note's output: a buy-in of 0 is a freeroll.
        is_freeroll=buy_in is not None and buy_in == 0,
    )


def parse_tournament_header(line: str) -> TournamentHeader:
    """(hand id, tournament info, level, sb, bb, ante or None, date text) of a tournament
    header line. Raises ValueError("Cannot parse tournament header: ...") for a line that
    does not have the layout, ValueError("Not a No Limit Hold'em tournament: ...") for a
    title that names no No Limit Hold'em game."""
    m = _HEADER.match(line)
    if m is None:
        raise ValueError("Cannot parse tournament header: " + repr(line))
    info = _tournament_info_of(m["tid"], m["title"], line)
    ante = chip_amount(m["ante"]) if m["ante"] is not None else None
    return (m["hand_id"], info, int(m["level"]), chip_amount(m["sb"]), chip_amount(m["bb"]),
            ante, m["date"])


# ── Which hands are tournament hands ──

def _first_line(text: str) -> str:
    """The first line of `text` after leading whitespace, trimmed."""
    return text.lstrip().split("\n", 1)[0].strip()


def _first_nonempty_line(text: str) -> str:
    """The first line of `text` that is not blank, trimmed ("" when there is none)."""
    for line in text.split("\n"):
        if line.strip():
            return line.strip()
    return ""


def tournament_info(hand_text: str) -> TournamentInfo | None:
    """TournamentInfo of a hand's header; None when the hand is not a tournament hand.
    Raises ValueError like parse_tournament_header."""
    line = _first_line(hand_text.translate(_IGNORED_FOR_INFO))
    if not _TOURNAMENT_START.match(line):
        return None
    return parse_tournament_header(line)[1]


def is_tournament_head(head: bytes) -> bool:
    """A file's first bytes start a GG tournament hand."""
    return head.startswith(b"Poker Hand #TM")


# ── Whole hands ──

def _stakes_label(sb: Decimal, bb: Decimal) -> str:
    """"<sb>/<bb>" in chips without separators or trailing zeros: "10.5/21"."""
    return f"{fmt_chips(sb)}/{fmt_chips(bb)}"


def parse_hand_history(hand_text: str) -> ParsedHand:
    """One GGPoker hand, cash or tournament. Cash hands are read by
    ggpoker_base.parse_cash_hand; tournament hands use ggpoker_base.parse_hand_body for the
    body and get their tournament fields from the header."""
    header = _first_nonempty_line(hand_text.translate(_IGNORED_FOR_HAND))
    if not _TOURNAMENT_START.match(header):
        return parse_cash_hand(hand_text)
    hand_id, info, level, sb, bb, ante, date_text = parse_tournament_header(header)
    parsed = parse_hand_body(hand_text, hand_id=hand_id, played_at_text=date_text,
                             sb_amount=sb, bb_amount=bb, stakes=_stakes_label(sb, bb))
    return finish_tournament_hand(parsed, info, level, ante)
