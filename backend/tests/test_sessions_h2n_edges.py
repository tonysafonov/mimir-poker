"""Edge behaviour of app.sessions_h2n: the hand length, the played-time cell, the Avg. Tables
window and rounding, Summary merges, the live boundary and span joins (the rules the module's
comments name). None of these rules is checked against Hand2Note's output."""
from __future__ import annotations

import datetime as dt

from app import sessions_h2n as sh

T = dt.datetime(2026, 3, 10, 18, 0, 0)


# Every number below that is labelled "derived" is computed from the module's rules. The
# histories are the ones that would tell the candidate values apart on Hand2Note's screens;
# the candidate tables say which reading each outcome supports.

EDGE = dt.datetime(2000, 1, 1)          # epoch_s(EDGE) % 90 == 0 (and % 180, % 60, % 45)


def _at(*offsets):
    return [EDGE + dt.timedelta(seconds=o) for o in offsets]


def _cells_for(offsets, cell_s, hand_s=180):
    """Cells a history marks with cell length `cell_s` (same rule as hand_slots)."""
    base = sh.epoch_s(EDGE)
    return len({(base + o) // cell_s + k for o in offsets for k in range(-(-hand_s // cell_s))})


def test_one_hand_lasts_three_minutes():
    # One hand at 2026-03-10 18:00:00 is a session 18:00:00 -> 18:03:00.
    assert sh.HAND_SECONDS == 180
    [s] = sh.split_sessions([(1, T)], 600)
    assert (s.start, s.end, s.duration_s) == (T, T + dt.timedelta(minutes=3), 180)
    ts = sh.time_stats([T], ["t"], [True])
    assert (ts.duration_s, ts.played_slots, ts.hands_per_hour) == (180, 2, 20.0)


# Derived Hands / h per candidate cell length, for histories starting on a cell edge.
HANDS_PER_HOUR_BY_CELL = {
    "lone":      {45: 20.0, 60: 20.0, 90: 20.0, 120: 15.0, 180: 20.0},
    "two_89s":   {45: 32.0, 60: 30.0, 90: 40.0, 120: 30.0, 180: 40.0},
    "two_91s":   {45: 2 / (6 * 45 / 3600), 60: 30.0, 90: 2 / (3 * 90 / 3600), 120: 30.0,
                  180: 40.0},
    "twelve_45": {45: 64.0, 60: 12 / (11 * 60 / 3600), 90: 12 / (7 * 90 / 3600), 120: 60.0,
                  180: 80.0},
}
HISTORIES = {"lone": (0,), "two_89s": (0, 89), "two_91s": (0, 91),
             "twelve_45": tuple(45 * i for i in range(12))}


def test_cell_length_candidates_derived():
    # The candidate table is internally consistent with the cell rule.
    for name, offsets in HISTORIES.items():
        for cell_s, hph in HANDS_PER_HOUR_BY_CELL[name].items():
            n = _cells_for(offsets, cell_s)
            assert len(offsets) / (n * cell_s / 3600.0) == hph, (name, cell_s)


def test_cell_length_is_90_seconds():
    # SLOT_SECONDS = 90 (the previous module's value). With it, the module gives the 90 column of the derived table: lone 20.0, 89 s pair 40.0 (2 cells),
    # 91 s pair 26.67 (3 cells), twelve hands 45 s apart 68.57 (7 cells, 630 s).
    assert sh.SLOT_SECONDS == 90
    for name, offsets in HISTORIES.items():
        ts = sh.time_stats(_at(*offsets), None)
        assert ts.hands_per_hour == HANDS_PER_HOUR_BY_CELL[name][90], name
    ts = sh.time_stats(_at(*HISTORIES["twelve_45"]), ["A", "B"] * 6)
    assert (ts.played_slots, ts.played_s, ts.duration_s, ts.avg_tables) == (7, 630, 675, 2)


def test_duration_and_played_time_at_a_fixed_cell_boundary():
    # One second between starts in both cases. Only the second pair crosses 00:01:30.
    before = sh.time_stats(_at(88, 89), ["A", "B"])
    across = sh.time_stats(_at(89, 90), ["A", "B"])
    assert before.duration_s == across.duration_s == 181
    assert (before.played_s, before.avg_tables) == (180, 2)
    assert (across.played_s, across.avg_tables) == (270, 1)


def test_session_includes_a_pause_that_hourly_rates_skip():
    starts = _at(0, 450)
    [session] = sh.split_sessions(list(enumerate(starts)), 600)
    stats = sh.time_stats(starts, None)
    assert session.duration_s == stats.duration_s == 630
    assert (stats.played_s, stats.hands_per_hour) == (360, 20)


def test_table_window_derived():
    # Derived (tables are keyed by start // 90, a window of its own that today has the
    # played-time cell's length): A at a window edge, B 89 s later -> one window with 2 tables;
    # B 91 s later -> two windows with one table each.
    near = sh.time_stats(_at(0, 89), ["A", "B"])
    far = sh.time_stats(_at(0, 91), ["A", "B"])
    assert (near.start_slots, near.table_slots, near.avg_tables) == (1, 2, 2)
    assert (far.start_slots, far.table_slots, far.avg_tables) == (2, 2, 1)


def test_avg_tables_fractional_average_is_rounded_down():
    # Rounded down: 2.7 tables reads 2. Exact average 3 / 2 = 1.5 -> 1.
    ts = sh.TimeStats(10, 3, ((0, 100), (200, 260)), None, {1: {"a", "b"}, 2: {"a"}})
    assert (ts.table_slots, ts.start_slots, ts.avg_tables) == (3, 2, 1)
    # Same from hands: tables {A, B} in one window, {A} in the next (exact 1.5 -> 1).
    ts = sh.time_stats(_at(0, 10, 90), ["A", "B", "A"])
    assert (ts.table_slots, ts.start_slots, ts.avg_tables) == (3, 2, 1)
    # Five hands in two windows, tables {A, B, C} and {A, B}: exact 2.5 -> 2.
    ts = sh.time_stats(_at(0, 10, 20, 90, 100), ["A", "B", "C", "A", "B"])
    assert (ts.table_slots, ts.start_slots, ts.avg_tables) == (5, 2, 2)
    # Eight pairs over three windows: exact 2.67 -> 2.
    ts = sh.TimeStats(1, 0, (), frozenset(), {1: {"a", "b", "c"}, 2: {"a", "b", "c"},
                                              3: {"a", "b"}})
    assert ts.avg_tables == 2


def test_merge_is_a_set_union_of_marks():
    a = sh.TimeStats(1, 0, (), frozenset({1}), {1: {"a"}})
    b = sh.TimeStats(1, 0, (), frozenset({1, 2}), {1: {"a", "b"}, 2: {"c"}})
    m = a.merge(b)
    assert m.tables == {1: {"a", "b"}, 2: {"c"}}
    assert m.slots == frozenset({1, 2})
    assert a.tables == {1: {"a"}}            # inputs unchanged
    assert sh.EMPTY_TIME.merge(sh.TimeStats(0, 0, (), frozenset(), {})).tables == {}


def test_is_live_boundary_inclusive():
    # Inclusive: exactly max_break after the end is still live.
    end = T
    assert sh.is_live(end, end + dt.timedelta(seconds=600), 600)
    assert not sh.is_live(end, end + dt.timedelta(seconds=600, microseconds=1), 600)
    assert sh.is_live(end, end - dt.timedelta(seconds=5), 0)
    assert sh.is_live(end, end, 0)


def test_join_spans_closed_intervals():
    # Spans read as closed intervals: touching spans share an instant and join; a 1 s gap keeps two spans.
    assert sh.join_spans([(0, 10), (10, 20)]) == ((0, 20),)
    assert sh.join_spans([(0, 10), (11, 20)]) == ((0, 10), (11, 20))
    assert sh.join_spans([(30, 40), (0, 5), (4, 31)]) == ((0, 40),)
    assert sh.join_spans([(5, 9), (0, 10)]) == ((0, 10),)
    assert sh.join_spans([(0, 0), (0, 0)]) == ((0, 0),)
    assert sh.join_spans([(3, 3), (3, 8)]) == ((3, 8),)
    assert sh.join_spans([]) == ()
    # Duration is the same under either rule for touching or 1 s-apart spans.
    t = sh.TimeStats(2, 0, sh.join_spans([(0, 10), (10, 20)]), frozenset())
    g = sh.TimeStats(2, 0, sh.join_spans([(0, 10), (11, 21)]), frozenset())
    assert t.duration_s == g.duration_s == 20


def test_summary_of_split_rows_with_touching_and_gapped_spans():
    # Two split rows whose Duration spans touch merge into one span; 1 s apart stay two.
    a = sh.TimeStats(1, 0, ((0, 180),), frozenset({0, 1}))
    touch = sh.TimeStats(1, 0, ((180, 360),), frozenset({2, 3}))
    gap = sh.TimeStats(1, 0, ((181, 361),), frozenset({2, 3}))
    assert a.merge(touch).spans == ((0, 360),)
    assert a.merge(gap).spans == ((0, 180), (181, 361))
    assert sh.merge_all([a, touch, gap]).spans == ((0, 361),)
