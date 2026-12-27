"""Shared parser types and utilities.

Contains ParsedHand dataclass, position logic, and constants used by all site parsers.
"""

import re
from dataclasses import dataclass, field
from decimal import Decimal
from datetime import datetime

_ZERO = Decimal("0")

SESSION_CASH = "cash"
SESSION_TOURNAMENT = "tournament"


@dataclass(frozen=True)
class TournamentInfo:
    """What a tournament hand's head (header, table line, seat lines) says about its tournament, the fields Hand2Note shows per tournament. Each room's
    parser builds it in `tournament_info(hand_text)` (app/parsers/__init__.py).

    buy_in: the buy-in as Hand2Note shows it, the prize-pool part of the price. GGPoker: the
        whole title
        amount (GG prints no split). None when the head prints none (a GG title without a
        "$" / "T$" amount; WPN); 0 for a freeroll.
    rake: the fee part (PokerStars "$X+$R", Winamax, 888); None when not printed.
    knockout_bounty: the bounty part of a 3-part price (PokerStars "$X+$B+$R", Winamax;
        PokerStars "(Bounty X)"); None when not printed.
    entry_cost: buy_in + rake + knockout_bounty (the full price incl. rake and bounty, as
        Hand2Note shows it; what the tournament cost); None when buy_in is None.
    currency: "USD", "EUR", "GBP", "CAD" (a currency code another room prints is kept as
        printed), "T$" (tournament dollars), "FPP" (PokerStars FPP / SC points); None when
        no amount is printed.
    speed: None (regular), "turbo" or "hyper" (Hand2Note's "Super Turbo" speed).
    is_knockout: a bounty tournament (a bounty part, "Bounty" in a GG title, a Winamax seat
        line with a bounty).
    is_spin: PokerStars "Spin & Go", Winamax "Expresso", partypoker "SPINS".
        Table size alone does not identify a product. The GG header
        reader sets no spin, freeroll or shootout flag.
    is_double_or_nothing / is_blast: Winamax "Double or Nothing" / partypoker "Double" in the
        name; 888 "BLAST".
    spin_multiplier: a Spin & Go's prize multiplier where the head states it; no room we
        read states it, so None.
    name: the tournament's name where the room prints one (GG title, Winamax, partypoker
        table name); "" for PokerStars / 888.
    """
    tournament_id: int
    name: str
    buy_in: Decimal | None = None
    currency: str | None = None
    is_knockout: bool = False
    speed: str | None = None
    is_spin: bool = False
    is_freeroll: bool = False
    is_shootout: bool = False
    rake: Decimal | None = None
    knockout_bounty: Decimal | None = None
    is_double_or_nothing: bool = False
    is_blast: bool = False
    spin_multiplier: int | None = None

    @property
    def entry_cost(self) -> Decimal | None:
        if self.buy_in is None:
            return None
        return self.buy_in + (self.rake or _ZERO) + (self.knockout_bounty or _ZERO)


@dataclass(frozen=True)
class HandTournamentResult:
    """What one tournament hand says about a player's tournament result (without the
    bust-out flag, which comes from the stacks).
    Amounts are money in the buy-in currency, 0 = not said; place 0 = not said.

    PokerStars / Winamax: "finished the tournament in Nth place[ and received X]", "wins the
    tournament[ and receives X]" (place 1), bounty lines ("wins ... for eliminating"),
    "re-buys and receives", "takes the add-on and receives".
    partypoker: "Player X finished in N [and received $Y]", "has knocked out ... and won a $X bounty".
    """
    place: int = 0
    won: Decimal = _ZERO
    bounty_won: Decimal = _ZERO
    rebuy: Decimal = _ZERO
    addon: Decimal = _ZERO


@dataclass(frozen=True)
class SummaryPlayer:
    """One player's result in a tournament summary.
    Amounts in the buy-in currency.

    place: 0 = unknown. won: the prize, 0 when not printed. bounty_won: None = the file does
    not say (GG, 888). reentries / rebuys / addons: counts. bounty_count: knockouts the file counts
    (PokerStars "You collected N bounties"), None when it does not say.
    """
    username: str
    place: int = 0
    won: Decimal = _ZERO
    bounty_won: Decimal | None = None
    reentries: int = 0
    addons: int = 0
    bounty_count: int | None = None
    rebuys: int = 0
    reentries_stated: bool = False  # distinguishes an explicit zero from no count


@dataclass(frozen=True)
class TournamentSummary:
    """One tournament summary file. Readers:
    app/parsers/ggpoker_summary.py, pokerstars_summary.py, poker888_summary.py,
    winamax_summary.py. Amounts are in the buy-in currency.

    buy_in: the buy-in as Hand2Note shows it (GG: buy-in part 1 + part 3, so a bounty part
        is inside it);
        0 for a freeroll or when the file has no buy-in line.
    rake: the fee part. With a zero buy-in, zero means free and None means unknown.
    currency: as TournamentInfo.currency; None when there is no buy-in line.
    knockout_bounty: the bounty part (PokerStars "X/B/R"); 0 when the file prints none
        (always for GG: Hand2Note shows none there).
    total_players / prize_pool: None when the line is missing.
    is_spin_title: always False now (the GG reader no longer sets it from the title; the
        game kind is to be derived where a screen needs it); kept for the stored column.
    players: every player the file has a result for (GG / 888 / Winamax: only the user;
        PokerStars: every player listed, "still playing" ones left out).
    rebuy_price / addon_price: the price of one rebuy / add-on (888), None when not printed.
    target_buy_in: the target tournament's buy-in of a PokerStars satellite, else None.
    started_at_utc / finished_at_utc: None = the file does not say.
    """
    site_id: int
    tournament_id: int
    players: tuple[SummaryPlayer, ...] = ()
    currency: str | None = None
    buy_in: Decimal = _ZERO
    rake: Decimal | None = None
    knockout_bounty: Decimal = _ZERO
    total_players: int | None = None
    prize_pool: Decimal | None = None
    is_spin_title: bool = False
    rebuy_price: Decimal | None = None
    addon_price: Decimal | None = None
    target_buy_in: Decimal | None = None
    started_at_utc: datetime | None = None
    finished_at_utc: datetime | None = None


@dataclass
class ParsedHand:
    """Output of parsing a single hand history. Contains all extracted data."""
    hand_id: str
    site_id: int
    played_at: datetime
    game_type: str
    game_mode: str  # "Fast Fold" or ""
    stakes: str
    sb_amount: Decimal
    bb_amount: Decimal
    table_name: str
    table_size: int
    button_seat: int
    seats: list[dict]  # [{seat, username, stack, position}]
    actions_by_street: dict[str, list[dict]]
    board_cards: dict[str, list[str]]
    hero_cards: dict[str, tuple[str, str]]
    uncalled_returns: dict[str, Decimal]
    collected: dict[str, Decimal]
    total_rake: Decimal
    total_jackpot: Decimal
    went_to_showdown_players: set[str]
    in_showdown: bool
    sb_player: str | None
    bb_player: str | None
    raw_text: str
    cash_drop_received: Decimal = _ZERO
    extra_boards: list[dict[str, list[str]]] = field(default_factory=list)
    rit_boards: int = 1       # 1=normal, 2=RIT, 3=RIT3
    is_cashout: bool = False
    # Everything the site took from the pot (rake + jackpot + other fees).
    # None means rake + jackpot is the whole of it. GGPoker sets it because
    # its summary also lists Bingo, Fortune and Tax.
    total_fees: Decimal | None = None
    # Collected per pot as the site prints it (PokerStars "collected $X from main pot" ->
    # pot 1, "from side pot-N" -> pot N + 1), our pot numbers. Totals stay in
    # `collected`; empty when the site prints only totals.
    collected_pots: dict[str, dict[int, Decimal]] = field(default_factory=dict)
    # What each player collected as the site prints it, when the parser took a computed
    # uncalled bet out of `collected` (sites with no "Uncalled bet returned" line, whose
    # collected amount includes it). The money rules reconcile from these.
    site_collected: dict[str, Decimal] | None = None
    # The hand's start as a UTC instant, read with the room's clock rule (app/clock.py,
    # the parser's CLOCK). `played_at` is its local time on the computer with no room shift
    # (clock.to_local); the import applies the room's shift (import_worker). None only for
    # a ParsedHand built by hand (tests): played_at is then taken as is.
    played_at_utc: datetime | None = None
    # played_at_utc plus the room's shift, set by the import (import_worker.apply_shift);
    # None = no shift (hands.played_at_shifted_utc is then played_at_utc).
    played_at_shifted_utc: datetime | None = None
    # Hand2Note's session type: "cash" or "tournament" (SESSION_*). A tournament hand's
    # amounts (stakes, blinds, stacks, actions, collected) are chips, never money; it
    # carries no rake. Cash screens never read tournament hands (app/session_scope.py).
    session_type: str = SESSION_CASH
    tournament: TournamentInfo | None = None   # None for cash
    level: int | None = None   # the blind level ("Level5"); None for cash or when not printed
    # The hand's ante in chips: the largest "posts the ante" amount, else the header's
    # ante; None for cash (cash antes stay in the
    # actions only) or a tournament hand without one.
    ante: Decimal | None = None
    # Tournament results the hand states, per player name (HandTournamentResult); only the
    # players the hand says something about. Empty for cash and for GGPoker (GG hands print
    # no results).
    tournament_results: dict[str, "HandTournamentResult"] = field(default_factory=dict)
    # Set by the import when the hand was read repaired (app/hand_repair.py): what was read
    # differently (hands.text_repair) and the downloaded text to store (raw_text is then the
    # repaired text every computation reads). None = read as downloaded.
    text_repair: str | None = None
    stored_text: str | None = None

    @property
    def is_tournament(self) -> bool:
        return self.session_type == SESSION_TOURNAMENT

    @property
    def fees(self) -> Decimal:
        if self.total_fees is not None:
            return self.total_fees
        return self.total_rake + self.total_jackpot


# ── Tournament chip amounts (shared by the room parsers) ──

# A chip amount: "1500", "1,500" (a comma followed by exactly three digits is a thousands
# separator), "12.5"
AMT_NUM = r"[0-9]+(?:,[0-9]{3})*(?:\.[0-9]+)?"


def chip_amount(text: str) -> Decimal:
    """Decimal of an amount matched by AMT_NUM ("1,250" -> 1250)."""
    return Decimal(text.replace(",", "") if "," in text else text)


def fmt_chips(d: Decimal) -> str:
    """A chip amount for a tournament stakes label: "125", "1000", "12.5"."""
    return str(int(d)) if d == d.to_integral_value() else str(d.normalize())


# Currency symbols and codes in tournament prices -> TournamentInfo.currency
CURRENCY_BY_SYMBOL = {"$": "USD", "€": "EUR", "£": "GBP", "C$": "CAD", "T$": "T$"}


def parse_roman(text: str) -> int:
    """An Arabic or Roman level number ("12", "XIV")."""
    if text.isdigit():
        return int(text)
    values = {"I": 1, "V": 5, "X": 10, "L": 50, "C": 100, "D": 500, "M": 1000}
    total = 0
    prev = 0
    for ch in reversed(text.upper()):
        v = values.get(ch)
        if v is None:
            raise ValueError(f"Not a level number: {text}")
        total = total - v if v < prev else total + v
        prev = max(prev, v)
    return total


def finish_tournament_hand(parsed: "ParsedHand", tournament: TournamentInfo, level: int | None,
                           header_ante: Decimal | None,
                           results: dict[str, "HandTournamentResult"] | None = None
                           ) -> "ParsedHand":
    """The tournament fields of a parsed tournament hand, the same in every room: session
    type, the head's tournament, level, no rake / fees (Hand2Note counts rake 0 for every
    tournament hand), the ante (the largest "posts the ante" amount, else the header's), the
    result lines of the seated players. Call after drop_sitting_out(parsed) with no flagged
    seats: a tournament hand keeps a seat that posted or acted, even one the room marks as
    sitting out."""
    parsed.session_type = SESSION_TOURNAMENT
    parsed.tournament = tournament
    parsed.level = level
    parsed.total_rake = parsed.total_jackpot = _ZERO
    parsed.total_fees = _ZERO
    antes = [a["amount"] for a in parsed.actions_by_street["preflop"] if a["action"] == "ante"]
    parsed.ante = max(antes) if antes else header_ante
    if results:
        seated = {s["username"] for s in parsed.seats}
        parsed.tournament_results = {u: r for u, r in results.items() if u in seated}
    return parsed


# Position labels for 6-max (clockwise from BTN)
POSITIONS_6MAX = ["BTN", "SB", "BB", "EP", "MP", "CO"]


def position_labels(num_players: int) -> list[str]:
    """Position labels clockwise from BTN, always from the six buckets
    BTN/SB/BB/EP/MP/CO that every stat and filter is grouped by.

    Matches Hand2Note's column groups: counting back from the button the
    seats are CO, then MP (always exactly one seat, the HJ), then EP for
    every earlier seat (H2N's EP + UTG1..UTG4). So 5-max is MP CO, 6-max
    EP MP CO, 9-max EP EP EP EP MP CO. Heads-up the button posts the small
    blind and is "SB" (H2N's SB-HU), the other player "BB" (BB-HU); there is
    no BTN. Labels repeat at 7+ players; use the seat's "action_order" when
    exact order matters.
    """
    if num_players == 2:
        return ["SB", "BB"]
    if num_players <= 3:
        return ["BTN", "SB", "BB"][:num_players]
    middle = num_players - 4  # seats between BB and CO
    mp = min(middle, 1)
    return ["BTN", "SB", "BB"] + ["EP"] * (middle - mp) + ["MP"] * mp + ["CO"]


POSITIONS_BY_COUNT = {n: position_labels(n) for n in range(2, 11)}


STREETS = ("preflop", "flop", "turn", "river")
INVEST_ACTIONS = frozenset(("sb", "bb", "ante", "straddle", "call", "bet"))


def compute_uncalled_returns(
    actions_by_street: dict[str, list[dict]],
) -> dict[str, Decimal]:
    """Compute uncalled bet returns from action sequence.

    When a player bets/raises and everyone else folds, their excess
    over the next highest contribution is returned.
    """
    uncalled: dict[str, Decimal] = {}

    # Find the last street that had actions
    last_street = None
    for street in reversed(STREETS):
        if actions_by_street[street]:
            last_street = street
            break

    if last_street is None:
        return uncalled

    # Track who folded and all players across all streets
    folded: set[str] = set()
    all_players: set[str] = set()
    for street in STREETS:
        for a in actions_by_street[street]:
            all_players.add(a["username"])
            if a["action"] == "fold":
                folded.add(a["username"])

    remaining = all_players - folded
    if len(remaining) > 1:
        # Multiple players remained — no uncalled bet (went to showdown)
        return uncalled

    # One player left — compute their excess on the last active street
    street_put_in: dict[str, Decimal] = {}
    for a in actions_by_street[last_street]:
        uname = a["username"]
        action = a["action"]
        amt = a["amount"]

        if action in INVEST_ACTIONS:
            street_put_in[uname] = street_put_in.get(uname, _ZERO) + amt
        elif action == "raise":
            street_put_in[uname] = amt  # "to" amount

    if not street_put_in:
        return uncalled

    amounts = sorted(street_put_in.values(), reverse=True)
    if len(amounts) < 2:
        max_player = max(street_put_in, key=street_put_in.get)  # type: ignore[arg-type]
        if max_player in remaining:
            uncalled[max_player] = amounts[0]
        return uncalled

    max_amount = amounts[0]
    second_max = amounts[1]

    if max_amount > second_max:
        for p, amt in street_put_in.items():
            if amt == max_amount and p in remaining:
                uncalled[p] = max_amount - second_max
                break

    return uncalled


def _assign_positions(seats: list[dict], button_seat: int, table_size: int) -> None:
    """Assign position labels to seated players based on button seat.

    Sorts players clockwise from button and assigns positions.
    seats is a list of dicts with 'seat' key, mutated to add 'position'.
    """
    if not seats:
        return

    num_players = len(seats)
    pos_labels = POSITIONS_BY_COUNT.get(num_players) or position_labels(num_players)

    # Sort seats clockwise starting from button
    seat_numbers = sorted(s["seat"] for s in seats)
    # Find button index
    btn_idx = None
    for i, sn in enumerate(seat_numbers):
        if sn == button_seat:
            btn_idx = i
            break
    if btn_idx is None:
        # Button seat not occupied — find the closest seat before button going backwards
        # (the seat that would act as button)
        for i in range(len(seat_numbers) - 1, -1, -1):
            if seat_numbers[i] < button_seat:
                btn_idx = i
                break
        if btn_idx is None:
            btn_idx = len(seat_numbers) - 1

    # Reorder clockwise from button
    ordered = seat_numbers[btn_idx:] + seat_numbers[:btn_idx]

    seat_to_pos = {}
    for i, sn in enumerate(ordered):
        if i < len(pos_labels):
            seat_to_pos[sn] = pos_labels[i]
        else:
            seat_to_pos[sn] = f"S{sn}"

    # Postflop action order: SB first ... BTN last (heads-up: BB first, the
    # button, labelled SB, last).
    # Needed because position labels repeat at 7+ players.
    seat_to_order = {sn: (i - 1) % num_players for i, sn in enumerate(ordered)}

    for s in seats:
        s["position"] = seat_to_pos[s["seat"]]
        s["action_order"] = seat_to_order[s["seat"]]


# Preflop post kinds in the parsers' action lists (Hand2Note does not count posts as actions)
_POST_ACTIONS = frozenset(("sb", "bb", "ante", "straddle", "dead"))
_RE_POST_LINE = re.compile(r"^(.+?): (?:posts |straddle )", re.MULTILINE)


def drop_sitting_out(parsed: ParsedHand, flagged: set[str] | frozenset = frozenset()) -> ParsedHand:
    """Remove the seats that sit out (cash games: as in Hand2Note, they are not part
    of the hand, get no hand count, no position): a seat that posted nothing before
    the deal and has no action at all, or one the site marks as sitting out
    (`flagged`) that posted nothing and made no preflop action but a fold.
    Positions of the remaining seats are assigned again. Mutates and returns `parsed`.

    Hand2Note also counts no hand for a flagged seat that did post, nor for a seat left
    with 0 chips by its posts that still has actions; we keep those, because removing a player
    whose money is in the pot breaks the hand's winnings (guess: such text only
    comes from broken histories).
    """
    posted: set[str] = set()
    acted: set[str] = set()
    acted_preflop: set[str] = set()
    text = parsed.raw_text or ""
    end = text.find("*** HOLE CARDS ***")
    if end > 0:  # GG / PokerStars post lines a parser may not keep (straddle, missed blind)
        posted.update(m.group(1) for m in _RE_POST_LINE.finditer(text, 0, end))
    for street, acts in parsed.actions_by_street.items():
        for a in acts:
            u = a["username"]
            if a["action"] in _POST_ACTIONS:
                posted.add(u)
            else:
                acted.add(u)
                if street == "preflop" and a["action"] != "fold":
                    acted_preflop.add(u)
    drop = {
        s["username"] for s in parsed.seats
        if s["username"] not in posted
        and (s["username"] not in acted
             or (s["username"] in flagged and s["username"] not in acted_preflop))
    }
    if drop and len(drop) < len(parsed.seats):
        parsed.seats = [s for s in parsed.seats if s["username"] not in drop]
        for street in parsed.actions_by_street:
            parsed.actions_by_street[street] = [
                a for a in parsed.actions_by_street[street] if a["username"] not in drop]
        _assign_positions(parsed.seats, parsed.button_seat, parsed.table_size)
    return parsed


# ── Is a hand fully written? (auto-import: the last hand of a file still being written) ──

_RE_SEAT_LINE = re.compile(r"^Seat \d+:", re.MULTILINE)


def summary_seats_complete(text: str, summary_marker: str, all_seats: bool) -> bool:
    """True when the hand has its summary section (a line starting with `summary_marker`)
    followed by seat lines: one per seat listed before it when `all_seats` (GGPoker /
    PokerStars list every seat there), else at least one (Winamax lists only some)."""
    idx = text.find("\n" + summary_marker)
    if idx < 0:
        return False
    after = len(_RE_SEAT_LINE.findall(text, idx))
    if after == 0:
        return False
    if not all_seats:
        return True
    return after >= len(_RE_SEAT_LINE.findall(text, 0, idx))
