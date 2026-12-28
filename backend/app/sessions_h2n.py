"""Sessions and played-time numbers for the Sessions and Results screens.

Three parts:

* splitting a player's hands into sessions with the user's max break
  (`split_sessions` on plain tuples, `build_sessions` on the database);
* the time numbers of a block of hands: Duration, played time, Hands / h and Avg. Tables
  (`time_stats`, `TimeStats`, `merge_all`);
* small helpers for one session: its id, ISO text, caption and live state.

Times are naive local datetimes (`hands.played_at`). Nothing here converts zones: when epoch
seconds are needed, a naive datetime is read as if it were UTC. Nothing reads the wall clock
except `caption(..., now=None)`.

Contract of the Sessions screen: frontend/src/lib/sessions/types.ts. A block with a fast-fold
hand has no Avg. Tables (`TimeStats.avg_tables` is None): fast-fold rooms name a new table for
every hand, so the count would be hands started per cell, not tables (not checked against
Hand2Note's output on fast-fold hands). app/reports/split.py writes SLOT_SECONDS into its SQL.
"""

from __future__ import annotations

import datetime as _dt
from dataclasses import dataclass, field
from decimal import Decimal
from typing import Any, Iterable, Sequence

from app.cash_currency import CASH_CURRENCY, single_currency
from app.date_filters import bound_datetime
from app.targets import Target

__all__ = ['HAND_SECONDS', 'SLOT_SECONDS', 'MONTHS', 'WEEKDAYS', 'Session', 'SessionRow',
           'split_sessions', 'build_sessions', 'is_live', 'caption', 'iso', 'session_id',
           'time_stats', 'TimeStats', 'EMPTY_TIME', 'epoch_s', 'hand_slots', 'join_spans',
           'merge_all']

# Every hand is taken to last this long: hand histories state when a hand began, not when it
# ended, so a hand covers [start, start + HAND_SECONDS].
HAND_SECONDS: int = 180

# Played time is counted in cells of this many seconds; one default hand fills exactly two
# cells. Not checked against Hand2Note's output (histories that would tell candidate values
# apart: tests/test_sessions_h2n_edges.py).
SLOT_SECONDS: int = 90

MONTHS: tuple[str, ...] = ('January', 'February', 'March', 'April', 'May', 'June', 'July',
                           'August', 'September', 'October', 'November', 'December')
WEEKDAYS: tuple[str, ...] = ('Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday',
                             'Saturday', 'Sunday')

_UNIX_ZERO = _dt.datetime(1970, 1, 1)
_HAND_LENGTH = _dt.timedelta(seconds=HAND_SECONDS)
_SLOTS_NEEDED = 'time stats with only a played-cell count cannot be merged'


# ── small helpers ───────────────────────────────────────────────────────────────────────

def epoch_s(t: _dt.datetime) -> int:
    """Whole seconds since 1970-01-01 00:00, the naive `t` read as UTC (sub-seconds dropped)."""
    if t.tzinfo is not None:
        t = t.astimezone(_dt.timezone.utc).replace(tzinfo=None)
    gap = t.replace(microsecond=0) - _UNIX_ZERO
    return gap.days * 86400 + gap.seconds


def session_id(start: _dt.datetime) -> int:
    """Stable key of a session: the epoch second of its first hand (a player's sessions never
    overlap, so no two share it)."""
    return epoch_s(start)


def is_live(end: _dt.datetime, now: _dt.datetime, max_break_s: int) -> bool:
    """Whether a session ending at `end` is still going on at `now`.

    Live while `now - end <= max_break_s` (an `end` after `now` is live too). The boundary is
    inclusive, one second past the join rule of `split_sessions`, where a hand joins only
    when it starts strictly before end + max break: at exactly end + max break a new hand
    would open a new session, yet the old one still shows as live for that second. Not
    checked against Hand2Note's output.
    """
    return (now - end).total_seconds() <= max_break_s


def iso(t: _dt.datetime) -> str:
    """`YYYY-MM-DDTHH:MM:SS`, no fraction, no zone."""
    return (f'{t.year:04d}-{t.month:02d}-{t.day:02d}'
            f'T{t.hour:02d}:{t.minute:02d}:{t.second:02d}')


def caption(start: _dt.datetime, numeric: bool = False,
            now: _dt.datetime | None = None) -> str:
    """Title of a session on screen.

    Worded: "March 4, Monday 05:06", led by the year ("2019 March 4, ...") when the session is
    not from `now`'s year. Numeric: "04-03-2019, 05:06", always with the year. `now` defaults
    to the computer's clock; only its year matters.
    """
    clock = f'{start.hour:02d}:{start.minute:02d}'
    if numeric:
        return f'{start.day:02d}-{start.month:02d}-{start.year:04d}, {clock}'
    words = f'{MONTHS[start.month - 1]} {start.day}, {WEEKDAYS[start.weekday()]} {clock}'
    this_year = (now or _dt.datetime.now()).year
    return words if start.year == this_year else f'{start.year} {words}'


# ── sessions ────────────────────────────────────────────────────────────────────────────

@dataclass
class Session:
    """One session: first start, end (latest hand end), latest start, and the caller's
    members in timeline order."""
    start: _dt.datetime
    end: _dt.datetime
    last_start: _dt.datetime
    members: list = field(default_factory=list)

    @property
    def duration_s(self) -> int:
        return int((self.end - self.start).total_seconds())


def _timeline(hands: Iterable[tuple]) -> list[tuple[Any, _dt.datetime, _dt.datetime]]:
    """(member, start, end) of every hand with a start, ordered by start, then by member.

    A missing end is the start plus the hand length. Members that cannot be compared keep
    the caller's order among equal starts.
    """
    items = []
    for hand in hands:
        member, start = hand[0], hand[1]
        if start is None:
            continue
        end = hand[2] if len(hand) > 2 and hand[2] is not None else start + _HAND_LENGTH
        items.append((member, start, end))
    try:
        items.sort(key=lambda it: (it[1], it[0]))
    except TypeError:
        items.sort(key=lambda it: it[1])
    return items


def split_sessions(hands: Iterable[tuple], max_break_s: int) -> list[Session]:
    """Cut `(member, start[, end])` tuples into sessions, in chronological order.

    Walking the hands by start, a hand stays in the running session when it starts strictly
    before the latest end seen so far plus `max_break_s`; otherwise it opens a new session.
    With default ends (start + HAND_SECONDS) two hands join when their starts are less than
    HAND_SECONDS + max break apart. Hands without a start are skipped.
    """
    pause = _dt.timedelta(seconds=max_break_s)
    sessions: list[Session] = []
    reach: _dt.datetime | None = None          # latest end so far + max break
    for member, start, end in _timeline(hands):
        if reach is None or start >= reach:
            sessions.append(Session(start=start, end=end, last_start=start, members=[]))
        current = sessions[-1]
        current.members.append(member)
        current.end = max(current.end, end)
        current.last_start = max(current.last_start, start)
        reach = end + pause if reach is None else max(reach, end + pause)
    return sessions


# ── played-time cells and spans ─────────────────────────────────────────────────────────

def hand_slots(e: int, duration_s: int = HAND_SECONDS) -> list[int]:
    """Played-time cells of a hand starting at epoch second `e`.

    Cell n covers [n * SLOT_SECONDS, (n + 1) * SLOT_SECONDS) epoch seconds, so a new cell starts
    at every multiple of SLOT_SECONDS. A hand takes ceil(duration_s / SLOT_SECONDS) consecutive
    cells from the one holding `e`, so a default hand always counts as 180 s of play.
    """
    if duration_s <= 0:
        return []
    first = e // SLOT_SECONDS
    count = -(-duration_s // SLOT_SECONDS)
    return list(range(first, first + count))


def join_spans(spans: Iterable[tuple[int, int]]) -> tuple[tuple[int, int], ...]:
    """Union of closed intervals (a, b), sorted. Intervals that overlap or touch become one;
    any positive gap keeps two apart. Zero-length intervals are kept."""
    joined: list[list[int]] = []
    for a, b in sorted(spans):
        if joined and a <= joined[-1][1]:
            joined[-1][1] = max(joined[-1][1], b)
        else:
            joined.append([a, b])
    return tuple((a, b) for a, b in joined)


# ── time statistics ─────────────────────────────────────────────────────────────────────

def _add_tables(acc: dict, tables: dict) -> None:
    """Add a cell -> tables mapping into `acc` (cell -> set), as set unions."""
    for cell, names in tables.items():
        acc.setdefault(cell, set()).update(names)


def _frozen_tables(acc: dict) -> dict:
    return {cell: frozenset(names) for cell, names in acc.items()}


@dataclass(frozen=True)
class TimeStats:
    """Time numbers of a block of hands.

    `spans`: the covered time ranges (Duration). `slots`: the played cells, or None when only
    their count `n_played` is known. `tables`: per cell in which a hand started, the tables
    those hands were at. `fast_fold`: a hand was at a fast-fold pool, where table names change
    every hand, so Avg. Tables has no value.
    """
    hands: int
    n_played: int = 0
    spans: tuple[tuple[int, int], ...] = ()
    slots: frozenset | None = None
    tables: dict | None = None
    fast_fold: bool = False

    @property
    def duration_s(self) -> int:
        return sum(b - a for a, b in self.spans)

    @property
    def played_slots(self) -> int:
        return self.n_played if self.slots is None else len(self.slots)

    @property
    def start_slots(self) -> int:
        return len(self.tables) if self.tables else 0

    @property
    def table_slots(self) -> int:
        return sum(len(names) for names in self.tables.values()) if self.tables else 0

    @property
    def played_s(self) -> int:
        return self.played_slots * SLOT_SECONDS

    @property
    def hands_per_hour(self) -> float | None:
        played = self.played_s
        if played == 0:
            return None
        return self.hands / (played / 3600)

    @property
    def avg_tables(self) -> int | None:
        """Tables per start cell, rounded down (the rounding is not checked against
        Hand2Note's output); None for fast-fold play or without a start cell."""
        cells = self.start_slots
        if self.fast_fold or cells == 0:
            return None
        return self.table_slots // cells

    def merge(self, o: 'TimeStats') -> 'TimeStats':
        """Both blocks as one (the Summary row over its sessions). Needs the cells of both."""
        return merge_all((self, o))


EMPTY_TIME = TimeStats(0, 0, (), frozenset(), None)


def merge_all(parts: Iterable[TimeStats]) -> TimeStats:
    """All parts as one block: counts add, spans join, cells and per-cell tables unite.

    Equal to merging the parts one after another; no parts give EMPTY_TIME. Every part must
    carry its cells (`slots`), else ValueError.
    """
    hands = n_played = 0
    spans: list[tuple[int, int]] = []
    slots: set[int] = set()
    tables: dict | None = None
    fast = False
    for part in parts:
        if part.slots is None:
            raise ValueError(_SLOTS_NEEDED)
        hands += part.hands
        n_played += part.n_played
        spans.extend(part.spans)
        slots |= part.slots
        if part.tables is not None:
            if tables is None:
                tables = {}
            _add_tables(tables, part.tables)
        fast = fast or part.fast_fold
    return TimeStats(hands, n_played, join_spans(spans), frozenset(slots),
                     None if tables is None else _frozen_tables(tables), fast)


def time_stats(starts: Sequence[_dt.datetime | None], tables: Sequence[str | None] | None,
               fast: Sequence[bool] | None = None) -> TimeStats:
    """Time numbers of one block of hands (index-aligned starts, table names, fast-fold flags).

    One span from the earliest start to the latest start plus the hand length (no break rule
    inside a block); the played cells of every hand; per start cell the tables of the hands
    that started in it (`tables` None: one unnamed table per cell). Hands without a start are
    left out.
    """
    seconds: list[int] = []
    slots: set[int] = set()
    per_cell: dict[int, set] = {}
    any_fast = False
    for i, start in enumerate(starts):
        if start is None:
            continue
        e = epoch_s(start)
        seconds.append(e)
        slots.update(hand_slots(e))
        per_cell.setdefault(e // SLOT_SECONDS, set()).add(None if tables is None else tables[i])
        any_fast = any_fast or bool(fast is not None and fast[i])
    if not seconds:
        return EMPTY_TIME
    return TimeStats(
        hands=len(seconds),
        spans=((min(seconds), max(seconds) + HAND_SECONDS),),
        slots=frozenset(slots),
        tables=_frozen_tables(per_cell),
        fast_fold=any_fast,
    )


# ── session rows from the database ──────────────────────────────────────────────────────

@dataclass
class SessionRow:
    """One line of the Sessions list. `hands` and the money cover the session's hands inside
    the date range; `total_hands`, the times and the number cover the whole session."""
    number: int
    start: _dt.datetime
    last_start: _dt.datetime
    end: _dt.datetime
    total_hands: int
    hands: int
    won: float | None
    won_ev: float | None
    won_bb: float
    won_ev_bb: float
    tournaments: int = 0
    currency: str | None = "USD"

    @property
    def id(self) -> int:
        return session_id(self.start)

    @property
    def duration_s(self) -> int:
        return int((self.end - self.start).total_seconds())


@dataclass(frozen=True)
class _Row:
    """One (player, hand) row of the target with what a session line adds up."""
    row_id: int
    start: _dt.datetime
    won: Any                 # DECIMAL money (cash) or chips (tournament)
    won_ev: Any              # chips EV (tournament); None for cash
    won_bb: Decimal
    ev_bb: Decimal
    bb: Decimal
    tournament: int | None
    currency: str


# What each session type reads as Won / Won EV (cash: money, tournament: chips).
_WON_COLUMNS = {
    'cash': ('hp.won', 'NULL'),
    'tournament': ('hp.won_chips', 'hp.won_ev_chips'),
}


def _target_rows(db, workspace_id: int, target) -> list[_Row]:
    """The target's valid rows of its session type in the workspace, in the order written.

    Valid: not refused by the import (`h2n_valid` FALSE); NULL (a row written without the
    column) counts as valid, as in every other hand reader."""
    won_col, ev_col = _WON_COLUMNS[target.session]
    sql = f"""
        SELECT hp.id, h.played_at, {won_col}, {ev_col}, hp.won_bb,
               COALESCE(hp.all_in_ev_bb, hp.won_bb), h.bb_amount, h.tournament_id, {CASH_CURRENCY}
        FROM hand_players hp
        JOIN hands h ON h.id = hp.hand_id
        WHERE hp.workspace_id = ? AND h.workspace_id = ?
          AND {target.pred('hp.player_id')}
          AND {target.hp_scope('hp')} AND {target.hands_scope('h')}
          AND COALESCE(hp.h2n_valid, TRUE)
          AND h.played_at IS NOT NULL
        ORDER BY hp.id
    """
    zero = Decimal(0)
    return [_Row(int(r[0]), r[1], r[2] if r[2] is not None else 0, r[3],
                 r[4] if r[4] is not None else zero, r[5] if r[5] is not None else zero,
                 r[6] if r[6] is not None else zero, r[7], r[8])
            for r in db.execute(sql, [workspace_id, workspace_id, target.param]).fetchall()]


def _date_window(date_from, date_to, day_start: int):
    """Predicate on a start for the optional range (None when there is no bound).

    A plain date covers a local day beginning at `day_start`. Explicit timestamps are
    inclusive and unshifted. A start bound after the end bound matches nothing.
    """
    def bound(kind, value):
        if value is None or value == '':
            return None
        if isinstance(value, _dt.datetime):
            return value.replace(tzinfo=None), True
        if isinstance(value, _dt.date):
            value = value.isoformat()
        return bound_datetime(kind, str(value), day_start)

    low, high = bound('from', date_from), bound('to', date_to)
    if low is None and high is None:
        return None

    def inside(t: _dt.datetime) -> bool:
        if low is not None and t < low[0]:
            return False
        if high is not None and (t > high[0] or (t == high[0] and not high[1])):
            return False
        return True

    return inside


def _float_sum(values: Iterable) -> float:
    """Doubles added one by one, in the given order."""
    total = 0.0
    for v in values:
        total += float(v)
    return total


def _session_money(rows: list[_Row], tournament: bool, currency: str | None
                   ) -> tuple[float | None, float | None, float, float]:
    """(won, won_ev, won_bb, won_ev_bb) of rows already in the order they were written.

    Cash Won and won_bb are exact decimal sums turned into a double once; the EV numbers are
    one double per row (EV in money = EV in big blinds times the big blind, multiplied
    exactly) added in row order. Tournament Won / Won EV are chips, added in row order.
    """
    won_bb = float(sum((r.won_bb for r in rows), Decimal(0)))
    ev_bb = _float_sum(r.ev_bb for r in rows)
    if tournament:
        won = _float_sum(r.won for r in rows)
        won_ev = _float_sum(r.won if r.won_ev is None else r.won_ev for r in rows)
    elif currency is None:
        return None, None, won_bb, ev_bb
    else:
        won = float(sum((Decimal(r.won) for r in rows), Decimal(0)))
        won_ev = _float_sum(Decimal(r.ev_bb) * Decimal(r.bb) for r in rows)
    return won, won_ev, won_bb, ev_bb


def build_sessions(db: Any, workspace_id: int, target: Any, max_break_s: int,
                   date_from: _dt.date | str | None = None, date_to: _dt.date | str | None = None,
                   day_start: int = 0) -> list[SessionRow]:
    """Every session of the target in the workspace, numbered 1..n by start.

    Sessions come from all the target's valid rows of its session type (the date range moves
    no boundary). Per session, `hands`, the money and the tournament count cover only rows
    inside the range, so a session without such rows is still returned, with zeros.
    An int target is that player's cash hands.
    """
    if not isinstance(target, Target):
        target = Target.player(int(target))
    if not target.ids:
        return []
    rows = _target_rows(db, workspace_id, target)
    if not rows:
        return []
    by_id = {r.row_id: r for r in rows}
    inside = _date_window(date_from, date_to, day_start)
    tournament = target.is_tournament
    out: list[SessionRow] = []
    for number, session in enumerate(
            split_sessions([(r.row_id, r.start) for r in rows], max_break_s), start=1):
        counted = sorted(rid for rid in session.members
                         if inside is None or inside(by_id[rid].start))
        picked = [by_id[rid] for rid in counted]
        currency = None if tournament else single_currency(r.currency for r in picked)
        won, won_ev, won_bb, won_ev_bb = _session_money(picked, tournament, currency)
        events = {r.tournament for r in picked if r.tournament is not None} if tournament else ()
        out.append(SessionRow(
            number=number,
            start=session.start,
            last_start=session.last_start,
            end=session.last_start + _HAND_LENGTH,
            total_hands=len(session.members),
            hands=len(picked),
            won=won, won_ev=won_ev, won_bb=won_bb, won_ev_bb=won_ev_bb,
            tournaments=len(events), currency=currency,
        ))
    return out
