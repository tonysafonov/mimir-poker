/**
 * Tests for the Review tab's session review models: the list's days and period totals, the session
 * opened on arrival, a hand's line in words, the stats against the usual game, and the hands marked
 * on the graph. Spec: docs/specs/MODERN-UI.md › Review.
 * Run: cd frontend && npx tsx --test tests/review-session.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ActionItem } from '../src/lib/api';
import type { GeneralCell } from '../src/lib/api-general';
import type { SessionRow } from '../src/lib/sessions/types';

import { dayCaption, groupByDay, localDayKey, periodTotals, totalOf, weekStart } from '../src/lib/review/days.ts';
import { arrivalKey, arrivalSession, sessionNarrowing } from '../src/lib/review/scope.ts';
import { ALL_IN_EV_MIN_BB, allInStreet, allInWords, factLine, handLine, potKind } from '../src/lib/review/hand-line.ts';
import { FOREST_AXIS_POINTS, USUAL_MIN_GAP_POINTS, USUAL_STATS, clearDifferences, forestPosition, forestSpan, usualRows, usualVerdict } from '../src/lib/review/usual.ts';
import { COMPARE_THIN_SAMPLE } from '../src/lib/modern/compare.ts';
import { placeMarks, pointOf } from '../src/lib/results/graph-marks.ts';

const row = (start: string, won = 0, hands = 100, tournaments: number | null = null): SessionRow => ({
  id: Date.parse(start) / 1000, number: 1, start, last_hand_at: start, end: start, duration_s: 600, is_live: false,
  hands, won, won_ev: won, won_bb: won * 10, won_ev_bb: won * 10, tournaments, chipev_t: null,
  filter: { k: 'session', start, end: start },
});

// ── Days ─────────────────────────────────────────────────────────────────────────────────────

test('groupByDay: runs of one start day in the list order; a session past midnight stays on its start day', () => {
  const rows = [row('2026-11-07T22:19:28'), row('2026-11-06T23:50:00'), row('2026-11-06T16:35:54'), row('2026-10-27T21:46:20')];
  const days = groupByDay(rows);
  assert.deepEqual(days.map((d) => [d.key, d.rows.length]), [['2026-11-07', 1], ['2026-11-06', 2], ['2026-10-27', 1]]);
  assert.deepEqual(groupByDay([]), []);
});

test('grouping and totals use the local day start across a month boundary', () => {
  const rows = [row('2026-06-01T05:00:00'), row('2026-06-01T04:59:59'), row('2026-05-31T23:00:00')];
  const today = localDayKey(new Date(2026, 5, 1, 4, 59), 5);
  assert.equal(today, '2026-05-31');
  assert.deepEqual(groupByDay(rows, 5).map((d) => [d.key, d.rows.length]), [['2026-06-01', 1], [today, 2]]);
  const { week, month } = periodTotals(rows, today, false, 5);
  assert.equal(week.hands, 200);
  assert.equal(month.hands, 200);
});

test('dayCaption: today, yesterday, then a short date; numeric format; another year', () => {
  const today = '2026-11-12';
  assert.equal(dayCaption('2026-11-12', { today, numeric: false }), 'Today');
  assert.equal(dayCaption('2026-11-11', { today, numeric: false }), 'Yesterday');
  assert.equal(dayCaption('2026-11-06', { today, numeric: true }), '06-11-2026');
  const older = dayCaption('2026-11-06', { today, numeric: false });
  assert.match(older, /6/);
  assert.doesNotMatch(older, /2026/);
  assert.match(dayCaption('2025-12-31', { today, numeric: false }), /2025/);
  // Across a month and a year end
  assert.equal(dayCaption('2026-12-31', { today: '2027-01-01', numeric: false }), 'Yesterday');
});

test('weekStart: the Monday of the week', () => {
  assert.equal(weekStart('2026-11-12'), '2026-11-09'); // Thursday
  assert.equal(weekStart('2026-11-09'), '2026-11-09'); // Monday
  assert.equal(weekStart('2026-11-15'), '2026-11-09'); // Sunday
  assert.equal(weekStart('2026-01-01'), '2025-12-29');
});

test('periodTotals: this week and this month by start day; cash sums money', () => {
  const rows = [row('2026-11-10T10:00:00', 1.5, 200), row('2026-11-07T22:19:28', 0.53, 1022), row('2026-11-06T16:35:54', -3.88, 421), row('2026-10-31T23:00:00', -2, 50)];
  const { week, month } = periodTotals(rows, '2026-11-12', false);
  assert.deepEqual(week, { currency: 'USD', sessions: 1, hands: 200, won: 1.5, wonBb: 15, tournaments: 0 });
  assert.equal(month.sessions, 3);
  assert.equal(month.hands, 1643);
  assert.ok(Math.abs(month.won - -1.85) < 1e-9);
  const none = periodTotals([], '2026-11-12', false);
  assert.deepEqual(none.week, { sessions: 0, hands: 0, won: 0, wonBb: 0, tournaments: 0 });
});

test('totalOf: a tournament list never sums chips, it counts tournaments', () => {
  const t = totalOf([row('2026-11-06T16:20:14', -61850, 523, 7), row('2026-10-28T17:15:02', -40000, 244, 2)], true);
  assert.deepEqual(t, { sessions: 2, hands: 767, won: 0, wonBb: 0, tournaments: 9 });
});

// ── Arrival ──────────────────────────────────────────────────────────────────────────────────

test('arrivalSession: the newest listed session when none is picked', () => {
  const rows = [row('2026-11-07T22:19:28'), row('2026-11-06T16:35:54')];
  assert.equal(arrivalSession(rows, undefined), rows[0]);
  assert.equal(arrivalSession(rows, { k: 'session', start: '2026-11-06T16:35:54', end: '2026-11-06T18:13:09' }), null);
  assert.equal(arrivalSession([], undefined), null);
});

test('arrivalKey: changes with the player, alias and session type, not with the chain', () => {
  const base = { workspace_id: 1, chain: [] };
  const a = arrivalKey({ ...base });
  assert.equal(a, arrivalKey({ ...base, session_type: 'cash' }));
  assert.equal(a, arrivalKey({ ...base, chain: [{ k: 'stakes', v: ['$1/$2'] }] } as never));
  assert.notEqual(a, arrivalKey({ ...base, session_type: 'tournament' }));
  assert.notEqual(a, arrivalKey({ ...base, player_id: 4 }));
  assert.notEqual(a, arrivalKey({ ...base, alias_id: 4 }));
});

// ── Hand line ────────────────────────────────────────────────────────────────────────────────

const act = (a: string, h = false, ai = false): ActionItem => ({ a, h, ai });
const lines = (pre: ActionItem[], flop: ActionItem[] = [], turn: ActionItem[] = [], river: ActionItem[] = []) =>
  ({ preflop_actions: pre, flop_actions: flop, turn_actions: turn, river_actions: river });

test('potKind: by the preflop raises; a walk has none', () => {
  assert.equal(potKind(lines([act('F'), act('F')])), null);
  assert.equal(potKind(lines([act('C'), act('X', true)])), 'limped');
  assert.equal(potKind(lines([act('R'), act('C', true)])), 'single');
  assert.equal(potKind(lines([act('R'), act('R', true), act('C')])), '3bet');
  assert.equal(potKind(lines([act('R'), act('R', true), act('R'), act('C', true)])), '4bet');
  assert.equal(potKind(lines([act('R'), act('R'), act('R'), act('R'), act('C')])), '5bet');
});

test('handLine: the pot and the player\'s last action; all-in named as such', () => {
  // A QQ hand: a 3-bet pot that ended with a river call
  const qq = lines([act('R'), act('R', true), act('C')], [act('X'), act('B', true), act('C')], [act('X'), act('X', true)], [act('B'), act('C', true)]);
  assert.equal(handLine(qq), '3-bet pot · river call');
  const shove = lines([act('R'), act('R', true, true), act('C')]);
  assert.equal(handLine(shove), '3-bet pot · preflop all-in');
  assert.equal(handLine(lines([])), '');
});

test('allInStreet / allInWords: the first street with an all-in on it', () => {
  assert.equal(allInStreet(lines([act('R'), act('C', true)], [act('B', false, true), act('C', true)])), 'flop');
  assert.equal(allInWords(lines([act('R', true, true), act('C')])), 'all-in preflop');
  assert.equal(allInWords(lines([act('R')], [], [act('B', true, true)])), 'all-in on the turn');
  assert.equal(allInWords(lines([act('R'), act('C', true)])), '');
});

test('factLine: the pot, the listed call or the last action, and an all-in\'s EV as a plain fact', () => {
  const qq = { ...lines([act('R'), act('R', true), act('C')], [act('X'), act('B', true), act('C')], [], [act('B'), act('C', true)]), won_bb: -49.5, all_in_ev_bb: -49.5 };
  assert.equal(factLine(qq), '3-bet pot · river call');
  assert.equal(factLine(qq, { call_bb: 33.5, street: 'river' }), '3-bet pot · river call 33.5 bb');
  assert.equal(factLine(qq, { call_bb: 12, street: 'turn' }), '3-bet pot · turn call 12 bb');
  // an all-in whose EV differs: the street of the all-in and the EV, no last action
  const shove = { ...lines([act('R'), act('C', true)], [act('X', true), act('B')], [act('B', false, true), act('C', true)]), won_bb: -100, all_in_ev_bb: -68.7 };
  assert.equal(factLine(shove), 'single-raised pot · all-in on the turn · all-in EV -68.7 bb');
  // at its EV (or within the rounding): said as the line, no EV
  assert.equal(factLine({ ...shove, all_in_ev_bb: -100 + ALL_IN_EV_MIN_BB / 2 }), 'single-raised pot · turn call');
  // a fold
  const fold = { ...lines([act('R', true), act('R'), act('C', true)], [act('B'), act('F', true)]), won_bb: -9, all_in_ev_bb: -9 };
  assert.equal(factLine(fold), '3-bet pot · flop fold');
});

// ── Usual game ───────────────────────────────────────────────────────────────────────────────

const action = (cases: number, opps: number): GeneralCell => ({ value: opps ? (cases / opps) * 100 : null, sample: opps, cases, opps });
const expr = (value: number, sample: number, inputs: Record<string, number>): GeneralCell => ({ value, sample, inputs });

test('usualVerdict: a thin sample says so; a clear gap has a direction; a small or unclear one is usual', () => {
  assert.equal(usualVerdict({ value: 44, sample: COMPARE_THIN_SAMPLE - 1 }, { value: 24, sample: 200_000 }), 'thin');
  assert.equal(usualVerdict({ value: 40, sample: 2000 }, { value: 24, sample: 200_000 }), 'higher');
  assert.equal(usualVerdict({ value: 10, sample: 2000 }, { value: 24, sample: 200_000 }), 'lower');
  // VPIP 28 on 407 hands against 24 on 200k: the interval holds zero
  assert.equal(usualVerdict({ value: 28, sample: 407 }, { value: 24, sample: 200_000 }), 'usual');
  // Clear but under the gap: as usual
  const small = 24 + USUAL_MIN_GAP_POINTS - 0.5;
  assert.equal(usualVerdict({ value: small, sample: 1_000_000 }, { value: 24, sample: 1_000_000 }), 'usual');
  assert.equal(usualVerdict({ value: null, sample: null }, { value: 24, sample: 100 }), 'none');
  assert.equal(usualVerdict({ value: 30, sample: 500 }, null), 'none');
});

// The example session of the spec (Sat Nov 7 22:19, 1,022 hands) and the usual game around it
const SESSION: Record<string, GeneralCell> = {
  'summary.vpip.Total': action(311, 999),
  'summary.pfr.Total': action(274, 999),
  'preflop.fold_to_3bet.Total': action(21, 31),
  'postflop.af.Flop': expr(6.75, 161, { bet_hands: 73, raise_hands: 8, call_hands: 12 }),
  // W$SD divides by the 44 showdowns, though the cell's sample says 999
  'postflop.wsd.Total': expr(52.27, 999, { won_at_showdown: 23, went_to_showdown: 44 }),
};
const USUAL: Record<string, GeneralCell> = {
  'summary.vpip.Total': action(53_900, 224_000),
  'summary.pfr.Total': action(44_800, 224_000),
  'preflop.fold_to_3bet.Total': action(4_100, 6_000),
  'postflop.af.Flop': expr(3.2, 40_000, {}),
  'postflop.wsd.Total': expr(56, 200_000, { won_at_showdown: 5_600, went_to_showdown: 10_000 }),
};

test('usualRows: the fixed order, a stat the session lacks left out; verdicts per row', () => {
  const rows = usualRows(SESSION, USUAL);
  assert.deepEqual(rows.map((r) => [r.caption, r.verdict]), [
    ['VPIP', 'higher'], ['PFR', 'higher'], ['Fold to 3-Bet', 'thin'], ['Aggression flop', 'none'], ['W$SD', 'thin'],
  ]);
  assert.deepEqual(clearDifferences(rows).map((r) => r.caption), ['VPIP', 'PFR']);
  const vpip = rows[0];
  assert.ok(Math.abs((vpip.diff ?? 0) - (31.13 - 24.06)) < 0.01);
  assert.ok(vpip.ci && vpip.ci[0] > 0 && vpip.ci[1] > vpip.ci[0]);
  // a ratio: two numbers, no interval
  const af = rows[3];
  assert.deepEqual([af.value, af.usual, af.ci, af.verdict], [6.75, 3.2, null, 'none']);
  // the expression's own denominator
  assert.equal(rows[4].sample, 44);
});

test('usualRows: while the usual numbers load, a thin row still says so; no chance at a stat is no number', () => {
  assert.deepEqual(usualRows(SESSION, null).map((r) => r.verdict), ['none', 'none', 'thin', 'none', 'thin']);
  const none = usualRows({ 'postflop.donk.Flop': action(0, 0) }, USUAL);
  assert.deepEqual(none.map((r) => [r.value, r.verdict]), [[null, 'none']]);
});

test('forestPosition / forestSpan: one scale for every row, cut at the edges', () => {
  assert.equal(forestPosition(0), 50);
  assert.equal(forestPosition(FOREST_AXIS_POINTS), 100);
  assert.equal(forestPosition(-FOREST_AXIS_POINTS / 2), 25);
  assert.equal(forestPosition(40), 100);
  assert.deepEqual(forestSpan([-30, 5]), { from: 0, to: forestPosition(5), cutLow: true, cutHigh: false });
  assert.equal(USUAL_STATS.length, 15);
});

// ── Graph marks ──────────────────────────────────────────────────────────────────────────────

const pt = (n: number, at: string, bb: number) => ({ hand_number: n, played_at: at, cumulative_bb: bb });

test('pointOf: the point of the hand\'s time; two hands in one second told apart by their result', () => {
  const points = [pt(1, '2026-11-06T16:35:54', -2), pt(2, '2026-11-06T16:36:14', -1), pt(3, '2026-11-06T16:36:14', -126), pt(4, '2026-11-06T16:37:00', -125)];
  assert.equal(pointOf(points, { played_at: '2026-11-06T16:36:14', won_bb: -125 })?.hand_number, 3);
  assert.equal(pointOf(points, { played_at: '2026-11-06T16:36:14', won_bb: 7 })?.hand_number, 2);
  assert.equal(pointOf(points, { played_at: '2026-11-06T16:35:54', won_bb: -2 })?.hand_number, 1);
  // A thinned graph: the first point after the hand
  assert.equal(pointOf(points, { played_at: '2026-11-06T16:36:30', won_bb: 1 })?.hand_number, 4);
  assert.equal(pointOf(points, { played_at: '2026-11-06T17:00:00', won_bb: 1 }), null);
});

test('placeMarks: one mark per hand the graph reaches', () => {
  const points = [pt(1, '2026-11-06T16:35:54', -2), pt(2, '2026-11-06T16:36:14', -103)];
  const marks = placeMarks(points, [
    { key: 'a', played_at: '2026-11-06T16:36:14', won_bb: -101, kind: 'cards', label: 'KQ' },
    { key: 'b', played_at: '2026-11-06T18:00:00', won_bb: -1, kind: 'read', label: 'AT' },
  ]);
  assert.deepEqual(marks.map((m) => [m.key, m.x, m.kind]), [['a', 2, 'cards']]);
});

test('sessionNarrowing: the ignored scope, then the situation; a date or the session itself narrow nothing', () => {
  const session = { k: 'session', start: '2026-11-06T16:35:54', end: '2026-11-06T18:13:09' } as const;
  assert.deepEqual(sessionNarrowing([session, { k: 'date', from: '2026-11-01' }]), []);
  assert.deepEqual(sessionNarrowing([session, { k: 'stakes', v: ['$0.05/$0.10'] }], true), ['stakes', 'clean view']);
  assert.deepEqual(sessionNarrowing([session, { k: 'pos', v: ['BTN'] } as never]), ['situation']);
});
