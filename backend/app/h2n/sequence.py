"""A hand replayed as a list of decisions, with the money and the situation at each one.

`build_sequence(parsed)` replays the betting street by street. Every fold, check, call, bet
and raise becomes an `Act` that records what the player owed, what he could still lose,
the pot, what he did and a set of situation bits (first in, facing a raise, in position,
able to raise, ...). Posts are no decisions; they only put the starting money in.

Players are numbered clockwise from the button seat (index 0). Amounts are floats in the
hand's own unit (money for cash, chips for tournaments); every `*_bb` value is divided by
the main blind (`app.moneycore.blinds.big_blind_unit`).

Betting rules used below, in poker terms:
- The minimum raise is the size of the last full raise of the street. The first wager of a
  street (preflop: the big blind) counts as a full raise of one main blind.
- A full raise sets the new size. Short all-ins leave that size unchanged. A player who
  already acted can raise again once the increases since that player's own last action
  add up to a full raise (Mimir Poker rule, not checked against Hand2Note's output).

Tolerances (`_AMT_EPS`, `_EPS`) are this project's own. A rule below with no cited source
(a parity hand, a side-by-side) is not checked against Hand2Note's output.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from app.moneycore.blinds import big_blind_unit, winamax_dead_sb
from app.moneycore.handtext import post_lines, text_of
from app.parsers.common import ParsedHand

__all__ = ['Act', 'HandSeq', 'build_sequence', 'h2n_positions', 'FOLD', 'CHECK', 'CALL',
           'BET', 'RAISE', 'TYPE_LETTERS', 'STREET_NAMES']

STREET_NAMES = ('preflop', 'flop', 'turn', 'river')
PREFLOP = 0

FOLD, CHECK, CALL, BET, RAISE = 0, 1, 2, 3, 4
TYPE_LETTERS = 'FXCBR'

# Situation bits. Packed sequences are stored with these values, so they never move.
FR = 1 << 0
OPEN = 1 << 1
FIRST = 1 << 2
LAST = 1 << 3
LIMP = 1 << 4
TB = 1 << 5
VPIP = 1 << 6
ALLIN = 1 << 7
IPL = 1 << 8
OOPL = 1 << 9
IPV = 1 << 10
OOPV = 1 << 11
P_RAISE = 1 << 12
P_BET = 1 << 13
P_CHECK = 1 << 14
P_CALL = 1 << 15
P_LIMP = 1 << 16
P_FR = 1 << 17
P_OPEN = 1 << 18
P_TB = 1 << 19
NO_REOPEN = 1 << 20
CB = 1 << 21

# Indexed by effective action type. A voluntary fold with nothing to call is
# not a response to a wager and is left out of decision statistics.
ACTION_POSSIBLE = (P_CALL, P_CHECK, P_CALL, P_BET, P_RAISE)

FLAG_NAMES: dict[int, str] = {
    FR: 'fr', OPEN: 'open', FIRST: 'first', LAST: 'last', LIMP: 'limp', TB: '3b',
    VPIP: 'vpip', ALLIN: 'allin', IPL: 'ipl', OOPL: 'oopl', IPV: 'ipv', OOPV: 'oopv',
    P_RAISE: 'p_raise', P_BET: 'p_bet', P_CHECK: 'p_check', P_CALL: 'p_call',
    P_LIMP: 'p_limp', P_FR: 'p_fr', P_OPEN: 'p_open', P_TB: 'p_3b',
    NO_REOPEN: 'no_reopen', CB: 'cb',
}
_NAMED_BITS = sorted(FLAG_NAMES.items())

_EPS = 1e-9          # float noise
_AMT_EPS = 0.005     # half a cent: amounts closer than this are the same amount
_NO_TYPES: tuple = ((),) * 5   # one empty idx list per action type

_DECISIONS = {'fold': FOLD, 'check': CHECK, 'call': CALL, 'bet': BET, 'raise': RAISE}
_POST_KINDS = ('ante', 'sb', 'bb', 'straddle')
_CHIPS_IN = (CALL, BET, RAISE)
_SITE_GG = 1


def _num(x) -> float:
    return 0.0 if x is None else float(x)


# ===================================================================== public types

class Act:
    """One decision: who, where, the money at that moment, what he did, the situation bits."""
    __slots__ = ('name', 'actor', 'pos', 'street', 'idx', 'raw', 'eff', 'flags', 'is_all_in',
                 'bb', 'pot', 'to_call', 'stack_left', 'inc', 'to', 'amt_bb')

    def __init__(self, street: int, idx: int, actor: int, name: str, raw: int, eff: int,
                 flags: int, pos: str, inc: float, to: float, bb: float, pot: float,
                 to_call: float, stack_left: float, is_all_in: bool):
        self.street, self.idx, self.actor, self.name, self.pos = street, idx, actor, name, pos
        self.raw, self.eff, self.flags, self.is_all_in = raw, eff, flags, is_all_in
        self.inc, self.to, self.bb, self.pot = inc, to, bb, pot
        self.to_call, self.stack_left = to_call, stack_left
        self.amt_bb: Any = 0

    @property
    def inc_bb(self) -> float:
        return self.inc / self.bb

    @property
    def to_bb(self) -> float:
        return self.to / self.bb

    @property
    def pot_bb(self) -> float:
        return self.pot / self.bb

    @property
    def to_call_bb(self) -> float:
        return self.to_call / self.bb

    @property
    def stack_left_bb(self) -> float:
        return self.stack_left / self.bb

    @property
    def letter(self) -> str:
        return TYPE_LETTERS[self.eff]

    @property
    def raw_letter(self) -> str:
        return TYPE_LETTERS[self.raw]

    def has(self, flag: int) -> bool:
        return self.flags & flag != 0

    def flag_names(self) -> list[str]:
        return [name for bit, name in _NAMED_BITS if self.flags & bit]

    def __repr__(self) -> str:
        kind = self.letter if self.raw == self.eff else f'{self.letter}/{self.raw_letter}'
        return (f'Act({STREET_NAMES[self.street]}:{self.idx} {self.name} ({self.pos}) {kind} '
                f'amt={self.amt_bb:g}bb {"|".join(self.flag_names()) or "-"})')


class HandSeq:
    """Every act of a hand per street, plus per-player indexes (see `build_sequence`)."""
    __slots__ = ('names', 'index', 'pos', 'btn', 'bb', 'streets', 'own', 'by_type',
                 'first_raise_idx', 'open_idx', 'fold_street', 'seq_end', 'has_seq',
                 'dead', 'start_total', 'start_left', 'pot_total', 'reject', 'row_results')

    def __init__(self, names: list[str], pos: list[str], bb: float):
        n = len(names)
        self.names = names
        self.index = {name: i for i, name in enumerate(names)}
        self.pos = pos
        self.btn: int | None = None
        self.bb = bb
        self.streets: list[list[Act]] = [[], [], [], []]
        self.own: list[list[list[int]]] = []
        self.by_type: list[list[list[int]]] = []
        self.first_raise_idx = [-1, -1, -1, -1]
        self.open_idx = [-1, -1, -1, -1]
        self.fold_street = [-1] * n
        self.seq_end: list[list[int]] = []
        self.has_seq: list[list[bool]] = []
        self.dead = [0.0] * n
        self.start_total: list[float] | None = None
        self.start_left: list[float] | None = None
        self.pot_total: Any = 0.0
        self.reject: str | None = None
        self.row_results: dict | None = None

    def acts(self, street: int) -> list[Act]:
        return self.streets[street]

    def player_acts(self, player: int, street: int) -> list[Act]:
        return [self.streets[street][k] for k in self.own[player][street]]


# ===================================================================== posts and seats

def _posts(parsed: ParsedHand) -> list[tuple[str, str, float]]:
    """(name, kind, amount) of every post in order. GGPoker posts come from the text, which
    also has the missed-blind and straddle lines its parser leaves out of the actions."""
    text = text_of(parsed)
    if parsed.site_id == _SITE_GG and text:
        return [(p.name, p.kind, _num(p.amount)) for p in post_lines(text)]
    return [(a['username'], a['action'], _num(a['amount']))
            for a in parsed.actions_by_street.get('preflop', ()) if a['action'] in _POST_KINDS]


def regular_blinds(parsed: ParsedHand) -> tuple[str | None, str | None]:
    """(regular small blind, regular big blind): the first `sb` and the first `bb` poster.
    On Winamax a small blind whose next seat does not post the big blind is a dead small
    blind, so there is no regular small blind."""
    first: dict[str, str] = {}
    for a in parsed.actions_by_street.get('preflop', ()):
        first.setdefault(a['action'], a['username'])
    small = first.get('sb')
    if small is not None and winamax_dead_sb(parsed) == small:
        small = None
    return small, first.get('bb')


def _idle_names(parsed: ParsedHand) -> set[str]:
    """Seats that take no part in the hand: no post, no action on any street and no known
    cards (a player sitting out). Kept when that would leave nobody."""
    busy = {name for name, _, _ in _posts(parsed)}
    busy.update(a['username'] for acts in parsed.actions_by_street.values() for a in acts)
    busy.update(parsed.hero_cards or ())
    idle = {s['username'] for s in parsed.seats if s['username'] not in busy}
    return idle if len(idle) < len(parsed.seats) else set()


def _clockwise_after(seats: list[dict], seat_no: int) -> list[dict]:
    """The seats in clockwise order, beginning with the first one after seat `seat_no`."""
    ordered = sorted(seats, key=lambda s: s['seat'])
    return ([s for s in ordered if s['seat'] > seat_no]
            + [s for s in ordered if s['seat'] <= seat_no])


def _playing_seats(parsed: ParsedHand) -> list[dict]:
    idle = _idle_names(parsed)
    return [s for s in parsed.seats if s['username'] not in idle]


def h2n_positions(parsed: ParsedHand) -> dict[str, str]:
    """Seat label per player taking part. The regular blinds are SB and BB. Everyone else is
    labelled backwards, clockwise order read in reverse: BTN, CO, MP, then EP.

    The count runs back from the dealer seat. With no small blind but a big blind it runs
    back from the seat before the big blind: Hand2Note shows the player between the dealer
    and such a big blind as BTN and the dealer as CO."""
    seats = _playing_seats(parsed)
    small, big = regular_blinds(parsed)
    labels = {name: tag for name, tag in ((small, 'SB'), (big, 'BB')) if name is not None}
    seat_of = {s['username']: s['seat'] for s in seats}
    anchor = parsed.button_seat
    if small is None and big in seat_of:
        anchor = seat_of[big]
    others = [s['username'] for s in _clockwise_after(seats, anchor)
              if s['username'] not in labels]
    backwards = ('BTN', 'CO', 'MP')
    for distance, name in enumerate(reversed(others)):
        labels[name] = backwards[distance] if distance < len(backwards) else 'EP'
    return {s['username']: labels[s['username']] for s in seats}


# ===================================================================== hand state

@dataclass
class _Seat:
    """One player's money over the hand."""
    name: str
    start_total: float       # stack minus dead money
    put_in: float            # live money put in so far, every street
    folded: bool = False
    all_in: bool = False
    voluntary: bool = False  # made a call / bet / raise earlier in the hand

    @property
    def behind(self) -> float:
        return self.start_total - self.put_in

    @property
    def can_act(self) -> bool:
        return not self.folded and not self.all_in


@dataclass
class _Round:
    """The betting of one street.

    `full_size` and `full_to` are the two facts behind the minimum raise: the size of the
    last full raise and the bet it went to, both starting from the big blind (on later
    streets the bet starts at 0)."""
    street: int
    bets: list[float]
    main_blind: float
    full_size: float = 0.0
    full_to: float = 0.0
    acted: set[int] = field(default_factory=set)
    raises: int = 0
    opened: bool = False
    aggressor: int | None = None

    def __post_init__(self) -> None:
        self.full_size = self.main_blind
        self.full_to = self.floor

    @property
    def floor(self) -> float:
        return self.main_blind if self.street == PREFLOP else 0.0

    @property
    def level(self) -> float:
        return max(max(self.bets, default=0.0), self.floor)

    def min_raise_to(self) -> float:
        """GGPoker preflop measures from the bet of the last full raise (short all-ins on top
        left out), later streets from the highest bet."""
        base = self.full_to if self.street == PREFLOP else self.level
        return base + self.full_size

    def note(self, actor: int, eff: int, to: float, level_before: float) -> None:
        if eff in (BET, RAISE):
            size = to - level_before
            if size >= self.full_size - _AMT_EPS:
                self.full_size, self.full_to = size, to
            self.aggressor = actor
        if eff == RAISE:
            self.raises += 1
        if eff in _CHIPS_IN:
            self.opened = True
        self.acted.add(actor)


@dataclass(frozen=True)
class _RaiseOption:
    """Distinguish a closed raise from having no effective chips left to raise."""
    on_offer: bool             # preflop, or a bet to answer
    chips_after_call: bool     # chips left once the call is paid
    someone_can_answer: bool   # an opponent not folded and not all-in
    reopened: bool             # first turn, or a full increase since the player's last turn

    @property
    def effective(self) -> bool:
        return self.on_offer and self.chips_after_call and self.someone_can_answer


# ===================================================================== GGPoker amounts

@dataclass
class _Reading:
    """How one decision's amount is read: type, money added, street total, and the problems
    that make the hand's amounts not fit the betting."""
    raw: int
    inc: float
    to: float
    problems: list[str] = field(default_factory=list)
    split_from: float | None = None   # the written "to" of a raise read as a call


def _plain_reading(kind: int, amount: float, own: float) -> _Reading:
    """The amounts as written: a raise states the street total, a call / bet what it adds."""
    if kind == RAISE:
        return _Reading(RAISE, amount - own, amount)
    if kind in (CALL, BET):
        return _Reading(kind, amount, own + amount)
    return _Reading(kind, 0.0, own)


def _gg_cash_reading(kind: int, amount: float, put_in: Any, own: float, level: float,
                     main_blind: float, street: int, all_in: bool) -> _Reading:
    """A GGPoker cash decision normalised to the street total the player meant.

    1. Intended total: a raise states it; "raises $X to $X" from a player with money in
       (the parser's `put_in`) is X put in on top of his bet; a call / bet adds its amount.
    2. One clamp, preflop: a raise or a non-all-in call never ends below the main blind.
       This also covers mismatched header and posted blinds.
    3. A raise whose total does not pass the bet is a call of the bet (raw CALL). Ending
       exactly at the bet is a split raise (checked after the hand, `_split_raise_problem`);
       ending below it, or putting nothing in, does not fit the betting.
    """
    if kind == RAISE:
        total = own + _num(put_in) if put_in is not None else amount
    elif kind in (CALL, BET):
        total = own + amount
    else:
        return _Reading(kind, 0.0, own)

    lifts = kind == RAISE or (kind == CALL and not all_in)
    if street == PREFLOP and lifts and total < main_blind - _EPS:
        total = main_blind

    reading = _Reading(kind, total - own, total)
    if kind == RAISE and total <= level + _AMT_EPS:
        reading.raw, reading.inc, reading.to = CALL, level - own, level
        if level - own <= _AMT_EPS:
            reading.problems.append(f'raises to {amount:g} and puts nothing in')
        elif total < level - _AMT_EPS:
            reading.problems.append(f'raises to {amount:g}, not above the bet of {level:g}')
        else:
            reading.split_from = amount
    return reading


# ===================================================================== situation bits

@dataclass(frozen=True)
class _Turn:
    """Everything the situation bits of one act depend on."""
    street: int
    idx: int
    eff: int
    inc: float
    to_call: float
    left: float
    level: float
    own: float
    raises: int
    opened: bool
    first_turn: bool
    can_act: bool
    raise_option: _RaiseOption
    last_aggressor_before: bool

    @property
    def facing(self) -> bool:
        return self.to_call > _AMT_EPS


def _may_limp(t: _Turn) -> bool:
    """A limp is possible preflop when nobody has raised, the player owes chips, has put
    nothing in on the street (blinds and other posters never limp) and could pay more than
    the call."""
    return (t.street == PREFLOP and t.raises == 0 and t.facing and t.own <= _EPS
            and t.left > t.to_call + _AMT_EPS)


def _decision_bits(t: _Turn) -> int:
    """Every bit except LAST and the position bits."""
    preflop = t.street == PREFLOP
    chips_in = t.eff in _CHIPS_IN
    option = t.raise_option
    bits = 0
    if t.first_turn:
        bits |= FIRST
    if preflop:
        if not t.opened:
            bits |= P_OPEN | (OPEN if chips_in else 0)
    elif t.idx == 0:
        bits |= P_OPEN | OPEN
    if chips_in:
        bits |= VPIP
        if t.inc >= t.left - _AMT_EPS:
            bits |= ALLIN
    if t.eff == RAISE:
        bits |= FR if t.raises == 0 else 0
        bits |= TB if preflop and t.raises == 1 else 0
    if t.can_act and t.left > _EPS:
        if t.facing:
            bits |= P_CALL
        elif option.someone_can_answer:
            bits |= P_CHECK
            if not preflop and t.level <= _EPS:
                bits |= P_BET
        if option.effective:
            if option.reopened:
                bits |= P_RAISE
                bits |= P_FR if t.raises == 0 else 0
                bits |= P_TB if preflop and t.raises == 1 else 0
            elif t.facing:
                bits |= NO_REOPEN
    if _may_limp(t):
        bits |= P_LIMP | (LIMP if t.eff == CALL else 0)
    if t.eff == BET and not preflop and not t.facing and t.last_aggressor_before:
        bits |= CB
    return bits


def _postflop_order(player: int, button: int, n: int) -> int:
    """Place in the postflop acting order: the player after the button first, the button
    (`HandSeq.btn`) last."""
    return (player - button - 1) % n


def _position_bits(me: int, opponents: list[int], voluntary: list[int], button: int,
                   n: int) -> int:
    """IPL / OOPL against every opponent, IPV / OOPV against the opponents who put chips in
    voluntarily, in the postflop acting order."""
    def order(i: int) -> int:
        return _postflop_order(i, button, n)

    def side(group: list[int], after_all: int, before_all: int) -> int:
        if group and all(order(me) > order(j) for j in group):
            return after_all
        if group and all(order(me) < order(j) for j in group):
            return before_all
        return 0

    return side(opponents, IPL, OOPL) | side(voluntary, IPV, OOPV)


# ===================================================================== build

@dataclass(frozen=True)
class _SplitRaise:
    """A GGPoker raise line read as a call of the bet (`_gg_cash_reading`)."""
    street: int
    idx: int
    actor: int
    written_to: float
    first_raise_line: bool   # no raise line before it on the street, as written


def build_sequence(parsed: ParsedHand) -> HandSeq:
    """The hand as a `HandSeq`: every act with its amounts and situation bits, plus the
    per-player indexes (acts per player and type, fold street, where each player's
    sequence ends, whether he still had decisions on a street) and, when the amounts do not
    fit the betting, `reject` saying why."""
    # Index 0 is the player on the button seat. With that seat empty or sitting out, the
    # closest player before it takes index 0 (not checked against Hand2Note's output; never
    # seen on our real hands).
    seats = _clockwise_after(_playing_seats(parsed), parsed.button_seat)
    seats = seats[-1:] + seats[:-1]
    names = [s['username'] for s in seats]
    labels = h2n_positions(parsed)
    main_blind = _num(big_blind_unit(parsed))
    seq = HandSeq(names, [labels[name] for name in names], main_blind)
    n = len(names)
    # `btn`: the player who acts last after the flop, the one labelled BTN (index 0 when
    # nobody is, heads-up). It is index 0 except with no small blind posted, where the
    # positions count back from the big blind; Hand2Note's in / out of position follows the
    # positions there too (synthetic hand in tests/test_h2n_fast_paths.py, dead small blind).
    seq.btn = next((i for i, tag in enumerate(seq.pos) if tag == 'BTN'), 0) if names else None
    where = seq.index

    # Posts. Dead: antes, missed blinds, a small blind from anyone but the regular small
    # blind. Live (the player's preflop bet): the regular small blind, every big blind and
    # straddles (a straddle states the new total). "Small & big blinds" never occurs on
    # our data; chosen here: live up to the main blind, the rest dead.
    small, _ = regular_blinds(parsed)
    dead = [0.0] * n
    live = [0.0] * n
    for name, kind, amount in _posts(parsed):
        i = where.get(name)
        if i is None:
            continue
        if kind == 'bb' or (kind == 'sb' and name == small):
            live[i] += amount
        elif kind == 'straddle':
            live[i] = max(live[i], amount)
        elif kind == 'sb+bb':
            live[i] += min(amount, main_blind)
            dead[i] += amount - min(amount, main_blind)
        else:
            dead[i] += amount
    table = [_Seat(name, _num(seats[i].get('stack')) - dead[i], live[i])
             for i, name in enumerate(names)]
    pot = sum(dead) + sum(live) + _num(parsed.cash_drop_received)

    def cover(i: int, bets: list[float]) -> float | None:
        """The most any other player still in could have in on this street."""
        reach = [bets[j] + table[j].behind for j in range(n) if j != i and not table[j].folded]
        return max(reach) if reach else None

    def at_risk(i: int, bets: list[float]) -> float:
        most = cover(i, bets)
        return table[i].behind if most is None else min(table[i].behind, most - bets[i])

    seq.start_left = [at_risk(i, live) for i in range(n)]
    out_after: list[int | None] = [None] * n   # last street a player could still act on
    for i, left in enumerate(seq.start_left):
        if left <= _EPS:
            table[i].all_in = True
            out_after[i] = -1

    gg_cash = parsed.site_id == _SITE_GG and not parsed.is_tournament and bool(text_of(parsed))
    problems: list[str] = []
    splits: list[_SplitRaise] = []
    aggressors: list[int | None] = []

    for street, street_name in enumerate(STREET_NAMES):
        rnd = _Round(street, list(live) if street == PREFLOP else [0.0] * n, main_blind)
        bets = rnd.bets
        acts = seq.streets[street]
        raise_lines = 0
        for line in parsed.actions_by_street.get(street_name, ()):
            kind = _DECISIONS.get(line['action'])
            i = where.get(line['username'])
            if kind is None or i is None:
                continue
            me = table[i]
            idx = len(acts)
            own, level = bets[i], rnd.level
            to_call = level - own
            most = cover(i, bets)
            left = at_risk(i, bets)
            amount = _num(line.get('amount'))
            all_in = bool(line.get('is_all_in'))

            if gg_cash:
                rd = _gg_cash_reading(kind, amount, line.get('put_in'), own, level, main_blind,
                                      street, all_in)
                floor_to = rnd.min_raise_to()
                if rd.raw == RAISE and not all_in and level + _EPS < rd.to < floor_to - _AMT_EPS:
                    rd.problems.append(f'raises to {rd.to:g}, below the minimum raise to '
                                       f'{floor_to:g}')
                if rd.raw == BET and not all_in and rd.inc < min(main_blind, left) - _AMT_EPS:
                    rd.problems.append(f'bets {rd.inc:g}, below the main blind')
                if rd.split_from is not None:
                    splits.append(_SplitRaise(street, idx, i, rd.split_from, raise_lines == 0))
                if kind == RAISE:
                    raise_lines += 1
            else:
                rd = _plain_reading(kind, amount, own)
            raw, inc, to = rd.raw, rd.inc, rd.to

            # A raise that, capped at what anyone else could still match (and at his own
            # chips), does not pass the bet only calls it.
            reach = min(to, own + me.behind) if most is None else min(to, own + me.behind, most)
            eff = CALL if raw == RAISE and reach <= level + _EPS else raw

            opponents = [j for j in range(n) if j != i and table[j].can_act]
            option = _RaiseOption(on_offer=street == PREFLOP or to_call > _AMT_EPS,
                                  chips_after_call=left > to_call + _AMT_EPS,
                                  someone_can_answer=bool(opponents),
                                  reopened=i not in rnd.acted or to_call >= rnd.full_size - _AMT_EPS)
            earlier_aggressor = next((a for a in reversed(aggressors) if a is not None), None)
            turn = _Turn(street=street, idx=idx, eff=eff, inc=inc, to_call=to_call, left=left,
                         level=level, own=own, raises=rnd.raises, opened=rnd.opened,
                         first_turn=i not in rnd.acted, can_act=me.can_act, raise_option=option,
                         last_aggressor_before=earlier_aggressor == i)
            flags = _decision_bits(turn)

            # Position gate, not checked against Hand2Note's output: preflop, a player who
            # can only call all-in or fold takes no decision after the flop, so he gets no
            # position bits. Later streets retain them.
            calls_off_stack = street == PREFLOP and turn.facing and to_call >= left - _AMT_EPS
            if not calls_off_stack:
                voluntary = [j for j in opponents if table[j].voluntary]
                flags |= _position_bits(i, opponents, voluntary, seq.btn, n)

            if raw == CALL and kind == CALL:
                short = inc < to_call - _AMT_EPS and not (all_in or flags & ALLIN)
                if inc > to_call + _AMT_EPS or short:
                    rd.problems.append(f'calls {inc:g} with {to_call:g} to call')
            problems.extend(f'{street_name}: {me.name} {p}' for p in rd.problems)

            act = Act(street, idx, i, me.name, raw, eff, flags, seq.pos[i], inc, to,
                      main_blind, pot, to_call, left, all_in)
            if eff == RAISE:
                act.amt_bb = (to if most is None else min(to, most)) / main_blind
            elif eff == BET:
                act.amt_bb = max(0.0, inc if most is None else min(inc, most - level)) / main_blind
            elif eff == CALL:
                act.amt_bb = min(inc, left) / main_blind
            acts.append(act)

            rnd.note(i, eff, to, level)
            bets[i] = to
            me.put_in += inc
            pot += inc
            if raw == FOLD:
                me.folded = True
                seq.fold_street[i] = street
            if flags & ALLIN and not me.all_in:
                me.all_in = True
                out_after[i] = street
            if eff in _CHIPS_IN:
                me.voluntary = True
        aggressors.append(rnd.aggressor)

    problems.extend(_split_raise_problems(seq, splits))

    _fill_indexes(seq, out_after)
    seq.dead = dead
    seq.start_total = [s.start_total for s in table]
    seq.pot_total = pot
    seq.reject = '; '.join(problems) or None
    return seq


def _split_raise_problems(seq: HandSeq, splits: list[_SplitRaise]) -> list[str]:
    """The refusals a GGPoker raise read as a call (it ends at the bet) brings. Hand2Note
    imports such a hand but leaves it out of every stat when (verdicts of the 2026-11-01
    side-by-side, tests/test_h2n_import_rules.py):

    (b) the split raiser could raise, and a player who had acted (and not folded) before it
        has it as the only raise since his last act, and his next act is a check or a bet
        (so on a later street: the raise did not reopen the betting for him); a raise here
        is an act read as a raise, or another split raise whose player could raise;
    (a) it is the street's first raise line, and a later act on the street could raise.

    The (b) refusals come first. Returns the problems, empty when the hand is kept."""
    if not splits:
        return []
    order = [a for acts in seq.streets for a in acts]          # every act, in hand order
    at = {(a.street, a.idx): k for k, a in enumerate(order)}
    # The import check historically tests effective chips, even when a short
    # all-in already closed betting. Keep that separate from stat eligibility.
    effective_raise = P_RAISE | NO_REOPEN
    raising = [a.eff == RAISE for a in order]
    for split in splits:
        if order[at[split.street, split.idx]].flags & effective_raise:
            raising[at[split.street, split.idx]] = True

    def head(split: _SplitRaise) -> str:
        return (f'{STREET_NAMES[split.street]}: {seq.names[split.actor]} raises to '
                f'{split.written_to:g}, read as a call')

    rule_b: list[str] = []
    rule_a: list[str] = []
    for split in splits:
        k = at[split.street, split.idx]
        if raising[k]:
            for player in range(len(seq.names)):
                if player == split.actor:
                    continue
                before = next((j for j in range(k - 1, -1, -1) if order[j].actor == player), None)
                after = next((j for j in range(k + 1, len(order)) if order[j].actor == player),
                             None)
                if before is None or after is None or order[before].raw == FOLD:
                    continue
                answer = order[after]
                if answer.eff not in (CHECK, BET):
                    continue
                if sum(raising[j] for j in range(before + 1, after)) == 1:
                    verb = 'checks' if answer.eff == CHECK else 'bets'
                    rule_b.append(f'{head(split)}; {answer.name} {verb} on the '
                                  f'{STREET_NAMES[answer.street]} after it')
                    break
        if split.first_raise_line:
            later = next((a for a in seq.streets[split.street][split.idx + 1:]
                          if a.flags & effective_raise), None)
            if later is not None:
                rule_a.append(f'{head(split)}; {later.name} acts after it')
    return rule_b + rule_a


def _fill_indexes(seq: HandSeq, out_after: list[int | None]) -> None:
    """Acts per player and per type, LAST bits, the open and first raise of each street,
    where each player's sequence ends and whether he still had decisions on a street."""
    n = len(seq.names)
    seq.own = [[[], [], [], []] for _ in range(n)]
    seq.by_type = [[[] for _ in TYPE_LETTERS] for _ in STREET_NAMES]
    for street, acts in enumerate(seq.streets):
        for act in acts:
            seq.own[act.actor][street].append(act.idx)
            seq.by_type[street][act.eff].append(act.idx)
        for player in range(n):
            mine = seq.own[player][street]
            if mine:
                acts[mine[-1]].flags |= LAST
        raises = seq.by_type[street][RAISE]
        seq.first_raise_idx[street] = raises[0] if raises else -1
        if street == PREFLOP:
            seq.open_idx[street] = next((a.idx for a in acts if a.eff in _CHIPS_IN), -1)
        else:
            seq.open_idx[street] = 0 if acts else -1

    seq.seq_end, seq.has_seq = [], []
    for i in range(n):
        folded_on = seq.fold_street[i]
        gone_from = len(STREET_NAMES)
        if folded_on >= 0:
            gone_from = folded_on + 1
        if out_after[i] is not None:
            gone_from = min(gone_from, out_after[i] + 1)
        seq.seq_end.append([seq.own[i][s][-1] + 1 if s == folded_on else len(acts)
                            for s, acts in enumerate(seq.streets)])
        seq.has_seq.append([bool(acts) and s < gone_from for s, acts in enumerate(seq.streets)])
