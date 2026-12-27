/**
 * Tests for the Field's "Compare with…" (lib/opponents/compare-fields.ts). Spec:
 * docs/specs/FIELD.md §12. Not checked against Hand2Note: chosen (Hand2Note shows no field).
 * Run: cd frontend && npx tsx --test tests/field-compare.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FIELD_COMPARE_MIN, barASide, barNote, barReadable, compareFieldParams, effectiveA, defaultFieldCompare, emptyBLine, fieldCompareOptions, fieldDifference,
  fixedValue, kindValues, offPlan, pickerLabel, planFieldCompare, sideName, type FieldCompareBar, type FieldCompareInput,
} from '../src/lib/opponents/compare-fields';
import { COMPARE_THIN_SAMPLE } from '../src/lib/modern/compare';
import type { FieldParams, FieldScope } from '../src/lib/opponents/types';
import type { ReportQuery } from '../src/lib/reports/types';

const SCOPE: FieldScope = {
  rooms: [{ id: 1, name: 'GG Network' }],
  stakes: ['$0.05/$0.10', '$0.10/$0.25'],
  table_sizes: [6],
  all_rooms: [{ id: 1, name: 'GG Network' }, { id: 2, name: 'PokerStars' }],
  all_stakes: ['$0.05/$0.10', '$0.10/$0.25', '$0.25/$0.50'],
  all_table_sizes: [6],
};

const A: FieldParams = { workspace_id: 1, chain: [{ k: 'date', from: '2026-10-01', to: '2026-10-31' }, { k: 'pos', v: ['BTN'] }] };

const PREVIOUS: ReportQuery = { workspace_id: 1, chain: [{ k: 'date', from: '2026-08-31', to: '2026-09-30' }, { k: 'row', key: 'P01' }] };

function input(extra: Partial<FieldCompareInput> = {}): FieldCompareInput {
  return { params: A, scope: SCOPE, hasDate: true, previous: PREVIOUS, bar: null, ...extra };
}

const byKind = (i: FieldCompareInput, k: string) => fieldCompareOptions(i).find((o) => o.kind === k)!;

// ── values and names ────────────────────────────────────────────────────────────────────────

test('sideName: the stake, the room\'s name, N-max', () => {
  assert.equal(sideName('stakes', '$0.10/$0.25', SCOPE), '$0.10/$0.25');
  assert.equal(sideName('room', 2, SCOPE), 'PokerStars');
  assert.equal(sideName('room', 9, SCOPE), 'Room 9');
  assert.equal(sideName('tsize', 6, SCOPE), '6-max');
  assert.deepEqual(kindValues('room', SCOPE, true).map((v) => v.name), ['GG Network', 'PokerStars']);
});

test('fixedValue: a one-value step, or hands of one value only; null when the hands mix', () => {
  assert.equal(fixedValue('stakes', A.chain, SCOPE), null);
  assert.equal(fixedValue('stakes', [{ k: 'stakes', v: ['$0.10/$0.25'] }], SCOPE), '$0.10/$0.25');
  assert.equal(fixedValue('room', A.chain, SCOPE), 1);
  assert.equal(fixedValue('tsize', [], SCOPE), 6);
});

// ── options and their disabled states ───────────────────────────────────────────────────────

test('fieldCompareOptions: order, and From the bar only for a period-like bar comparison', () => {
  assert.deepEqual(fieldCompareOptions(input()).map((o) => o.kind), ['stakes', 'room', 'tsize', 'previous_period', 'off']);
  const bar: FieldCompareBar = { target: { kind: 'checkpoint', id: 3 }, baseline: PREVIOUS, name: 'Before Reset', block: null };
  assert.deepEqual(fieldCompareOptions(input({ bar })).map((o) => o.kind), ['stakes', 'room', 'tsize', 'previous_period', 'bar', 'off']);
  const player: FieldCompareBar = { target: { kind: 'player', player: { kind: 'player', id: 9, username: 'v', site: 'GG' } }, baseline: PREVIOUS, name: 'v', block: null };
  assert.ok(!fieldCompareOptions(input({ bar: player })).some((o) => o.kind === 'bar'));
  assert.ok(barReadable(bar) && !barReadable(player));
  // Tournaments: no stakes pair (their stakes are blind levels)
  assert.deepEqual(fieldCompareOptions(input({ params: { ...A, session_type: 'tournament' } })).map((o) => o.kind), ['room', 'tsize', 'previous_period', 'off']);
});

test('stakes not fixed: a pair, A among the filter\'s values, B among all', () => {
  const o = byKind(input(), 'stakes');
  assert.equal(o.disabled, null);
  assert.deepEqual(o.aValues?.map((v) => v.value), ['$0.05/$0.10', '$0.10/$0.25']);
  assert.deepEqual(o.values.map((v) => v.value), ['$0.05/$0.10', '$0.10/$0.25', '$0.25/$0.50']);
});

test('room fixed by the hands: A is the filter, B the other rooms', () => {
  const o = byKind(input(), 'room');
  assert.equal(o.aValues, null);
  assert.deepEqual(o.values.map((v) => v.name), ['PokerStars']);
});

test('one value only: disabled with the kind\'s own words', () => {
  assert.equal(byKind(input(), 'tsize').disabled, 'Only one table size in these hands.');
  const oneStake = { ...SCOPE, stakes: ['$0.05/$0.10'], all_stakes: ['$0.05/$0.10'] };
  assert.equal(byKind(input({ scope: oneStake }), 'stakes').disabled, 'Only one stake in these hands.');
  const oneRoom = { ...SCOPE, all_rooms: [{ id: 1, name: 'GG Network' }] };
  assert.equal(byKind(input({ scope: oneRoom }), 'room').disabled, 'Only one room in these hands.');
});

test('previous period: needs a date step, and a window before it', () => {
  assert.equal(byKind(input(), 'previous_period').disabled, null);
  assert.equal(byKind(input({ hasDate: false, previous: null }), 'previous_period').disabled, 'Pick a date range first.');
  assert.match(byKind(input({ previous: null }), 'previous_period').disabled ?? '', /no window/);
});

test('the bar\'s comparison: blocked or without hands is disabled with its reason', () => {
  const blocked: FieldCompareBar = { target: { kind: 'previous_period' }, baseline: null, name: 'Previous period', block: 'Set a start date first.' };
  assert.equal(byKind(input({ bar: blocked }), 'bar').disabled, 'Set a start date first.');
  const none: FieldCompareBar = { ...blocked, block: null };
  assert.equal(byKind(input({ bar: none }), 'bar').disabled, 'This comparison has no hands.');
});

// ── params ──────────────────────────────────────────────────────────────────────────────────

test('compareFieldParams: replaces its own kind (stakes also the game step); target and the rest stay', () => {
  const a: FieldParams = { workspace_id: 1, player_id: 4, chain: [{ k: 'stakes', v: ['x', 'y'] }, { k: 'game', stakes: '', bb: 0.1, mode: 'regular', tsize: null }, { k: 'pos', v: ['CO'] }] };
  assert.deepEqual(compareFieldParams(a, { kind: 'stakes', value: 'z' }), { workspace_id: 1, player_id: 4, chain: [{ k: 'pos', v: ['CO'] }, { k: 'stakes', v: ['z'] }] });
  assert.deepEqual(compareFieldParams(a, { kind: 'room', value: 2 }).chain?.at(-1), { k: 'room', v: [2] });
  assert.deepEqual(compareFieldParams({ workspace_id: 1, chain: [{ k: 'tsize', v: [6, 9] }] }, { kind: 'tsize', value: 9 }).chain, [{ k: 'tsize', v: [9] }]);
  // a period swaps the date (the baseline's date step, the shown chain's other steps)
  const prev = compareFieldParams(A, { kind: 'period', target: { kind: 'previous_period' }, baseline: PREVIOUS });
  assert.deepEqual(prev.chain, [{ k: 'date', from: '2026-08-31', to: '2026-09-30' }, { k: 'pos', v: ['BTN'] }]);
});

// ── plans ───────────────────────────────────────────────────────────────────────────────────

test('planFieldCompare: off leaves A as the filter', () => {
  const plan = planFieldCompare({ kind: 'off' }, input());
  assert.equal(plan.a, A);
  assert.deepEqual([plan.compare, plan.aSteps, plan.line], [null, [], null]);
  assert.deepEqual(offPlan(A), plan);
  assert.equal(pickerLabel(plan), 'Compare with…');
});

test('planFieldCompare: the pair case narrows A, names both sides and says the filter is unchanged', () => {
  const plan = planFieldCompare({ kind: 'stakes', b: '$0.10/$0.25' }, input());
  // A defaults to the value with most hands that is not B
  assert.deepEqual(plan.a.chain?.at(-1), { k: 'stakes', v: ['$0.05/$0.10'] });
  assert.deepEqual(plan.aSteps, [{ k: 'stakes', v: ['$0.05/$0.10'] }]);
  assert.equal(plan.compare?.aName, '$0.05/$0.10');
  assert.equal(plan.compare?.name, '$0.10/$0.25');
  assert.deepEqual(plan.compare?.params.chain?.at(-1), { k: 'stakes', v: ['$0.10/$0.25'] });
  assert.equal(plan.line, 'Comparing $0.05/$0.10 with $0.10/$0.25 on the Field only; your filter is unchanged.');
  assert.equal(pickerLabel(plan), 'Compared with $0.10/$0.25');
  // the two sides never overlap
  assert.notDeepEqual(plan.a.chain?.at(-1), plan.compare?.params.chain?.at(-1));
});

test('planFieldCompare: a picked A is kept; an A equal to B moves to another value', () => {
  const plan = planFieldCompare({ kind: 'stakes', b: '$0.25/$0.50', a: '$0.10/$0.25' }, input());
  assert.equal(plan.compare?.aName, '$0.10/$0.25');
  const same = planFieldCompare({ kind: 'stakes', b: '$0.05/$0.10', a: '$0.05/$0.10' }, input());
  assert.equal(same.compare?.aName, '$0.10/$0.25');
});

test('planFieldCompare: fixed kind, A stays the filter', () => {
  const plan = planFieldCompare({ kind: 'room', b: 2 }, input());
  assert.equal(plan.a, A);
  assert.equal(plan.compare?.aName, null);
  assert.equal(plan.compare?.name, 'PokerStars');
  assert.deepEqual(plan.aSteps, []);
});

test('planFieldCompare: an unusable choice falls back to off', () => {
  assert.equal(planFieldCompare({ kind: 'tsize', b: 9 }, input()).compare, null); // one table size
  assert.equal(planFieldCompare({ kind: 'room', b: 1 }, input()).compare, null); // the fixed room itself
  assert.equal(planFieldCompare({ kind: 'room', b: 77 }, input()).compare, null); // not listed
  assert.equal(planFieldCompare({ kind: 'previous_period' }, input({ previous: null })).compare, null);
  assert.equal(planFieldCompare({ kind: 'bar' }, input()).compare, null);
});

test('planFieldCompare: previous period and the bar compare A as it is', () => {
  const prev = planFieldCompare({ kind: 'previous_period' }, input());
  assert.equal(prev.a, A);
  assert.equal(prev.compare?.name, 'Previous period');
  assert.equal(prev.compare?.aName, null);
  const bar: FieldCompareBar = { target: { kind: 'period', from: '2026-01-01', to: '2026-03-31' }, baseline: { workspace_id: 1, chain: [{ k: 'date', from: '2026-01-01', to: '2026-03-31' }] }, name: 'Q1', block: null };
  const fromBar = planFieldCompare({ kind: 'bar' }, input({ bar }));
  assert.equal(fromBar.compare?.name, 'Q1');
  assert.deepEqual(fromBar.compare?.params.chain?.[0], { k: 'date', from: '2026-01-01', to: '2026-03-31' });
});

// ── the bar's sides never overlap (§12) ─────────────────────────────────────────────────────

/** The bar on a checkpoint at 5 Oct 14:00 as `compareQuery` builds it: B = up to the checkpoint. */
function checkpointBar(from?: string): FieldCompareBar {
  return {
    target: { kind: 'checkpoint', id: 3 },
    baseline: { workspace_id: 1, chain: [{ k: 'date', ...(from ? { from } : {}), to: '2026-10-05T14:00:00' }] },
    name: 'Before Reset',
    block: null,
  };
}

test('the bar\'s checkpoint: A is narrowed to the hands after it, B is the hands up to it', () => {
  // All Time: A was every hand, a superset of B; now A starts one second after the checkpoint
  const allTime: FieldParams = { workspace_id: 1, chain: [{ k: 'pos', v: ['BTN'] }] };
  const plan = planFieldCompare({ kind: 'bar' }, input({ params: allTime, hasDate: false, bar: checkpointBar() }));
  const aStep = { k: 'date', from: '2026-10-05T14:00:01' };
  assert.deepEqual(plan.a.chain, [aStep, { k: 'pos', v: ['BTN'] }]);
  assert.deepEqual(plan.aSteps, [aStep]);
  assert.deepEqual(plan.compare?.params.chain?.[0], { k: 'date', to: '2026-10-05T14:00:00' });
  assert.equal(plan.compare?.aName, 'Since 05-10-2026 14:00');
  assert.equal(plan.line, 'Comparing the hands after the checkpoint with Before Reset on the Field only; your filter is unchanged.');
  // a date range around the checkpoint: A keeps its end and starts after the checkpoint
  const inside = planFieldCompare({ kind: 'bar' }, input({ bar: checkpointBar('2026-10-01') }));
  assert.deepEqual(inside.a.chain?.[0], { k: 'date', from: '2026-10-05T14:00:01', to: '2026-10-31' });
  assert.deepEqual(inside.compare?.params.chain?.[0], { k: 'date', from: '2026-10-01', to: '2026-10-05T14:00:00' });
});

test('the bar\'s checkpoint: a range after it stays as it is; a range ending before it is disabled', () => {
  const after: FieldParams = { workspace_id: 1, chain: [{ k: 'date', from: '2026-11-01', to: '2026-11-30' }] };
  const plan = planFieldCompare({ kind: 'bar' }, input({ params: after, bar: checkpointBar() }));
  assert.equal(plan.a, after);
  assert.deepEqual(plan.aSteps, []);
  assert.equal(plan.compare?.aName, null);
  const before: FieldParams = { workspace_id: 1, chain: [{ k: 'date', from: '2026-09-01', to: '2026-09-30' }] };
  assert.deepEqual(barASide(before, checkpointBar('2026-09-01')), { kind: 'none', reason: 'Your date range ends before this checkpoint.' });
  assert.equal(byKind(input({ params: before, bar: checkpointBar('2026-09-01') }), 'bar').disabled, 'Your date range ends before this checkpoint.');
  assert.equal(planFieldCompare({ kind: 'bar' }, input({ params: before, bar: checkpointBar('2026-09-01') })).compare, null);
  // Last Session: its dates are the backend's, A stays as it is
  const last: FieldParams = { workspace_id: 1, chain: [{ k: 'date', last_session: true }] };
  assert.deepEqual(barASide(last, checkpointBar()), { kind: 'as_is' });
});

test('the bar\'s period: offered only outside the filter\'s dates', () => {
  const q1: FieldCompareBar = { target: { kind: 'period', from: '2026-01-01', to: '2026-03-31' }, baseline: { workspace_id: 1, chain: [{ k: 'date', from: '2026-01-01', to: '2026-03-31' }] }, name: 'Q1', block: null };
  assert.deepEqual(barASide(A, q1), { kind: 'as_is' }); // October vs Q1
  const allTime: FieldParams = { workspace_id: 1, chain: [] };
  const overlap = 'This period overlaps your date range. Pick dates outside it, or another comparison.';
  assert.equal(byKind(input({ params: allTime, hasDate: false, bar: q1 }), 'bar').disabled, overlap);
  assert.equal(planFieldCompare({ kind: 'bar' }, input({ params: allTime, hasDate: false, bar: q1 })).choice.kind, 'off');
  const oct: FieldCompareBar = { ...q1, target: { kind: 'period', from: '2026-10-15', to: '2026-11-15' } };
  assert.equal(barASide(A, oct).kind, 'none');
});

test('effectiveA: the asked A unless it is B, else the first other value', () => {
  const o = byKind(input(), 'stakes');
  assert.equal(effectiveA(o, '$0.10/$0.25', '$0.05/$0.10')?.value, '$0.05/$0.10');
  assert.equal(effectiveA(o, '$0.10/$0.25', '$0.10/$0.25')?.value, '$0.05/$0.10');
  assert.equal(effectiveA(o, '$0.05/$0.10')?.value, '$0.10/$0.25');
  assert.equal(effectiveA(byKind(input(), 'room'), 2), undefined); // no pair
});

test('defaultFieldCompare: the bar\'s readable comparison by default, else off', () => {
  const bar: FieldCompareBar = { target: { kind: 'previous_period' }, baseline: PREVIOUS, name: 'Previous period', block: null };
  assert.deepEqual(defaultFieldCompare(bar), { kind: 'bar' });
  assert.deepEqual(defaultFieldCompare({ ...bar, block: 'x' }), { kind: 'off' });
  assert.deepEqual(defaultFieldCompare({ ...bar, target: { kind: 'regulars' } }), { kind: 'off' });
  assert.deepEqual(defaultFieldCompare(null), { kind: 'off' });
});

test('barNote: a player or regulars comparison is not read on the Field', () => {
  assert.equal(barNote({ target: { kind: 'regulars' }, name: 'Regulars' }), 'Regulars: not read on the Field. Use Compare with… for a second field.');
  assert.equal(barNote({ target: { kind: 'previous_period' }, name: 'Previous period' }), null);
  assert.equal(barNote(null), null);
});

test('emptyBLine: a B side with no hands says so', () => {
  assert.equal(emptyBLine('$1/$2', 0), 'No hands for $1/$2.');
  assert.equal(emptyBLine('$1/$2', 5), null);
  assert.equal(emptyBLine('$1/$2', undefined), null);
});

// ── difference marking ──────────────────────────────────────────────────────────────────────

test('fieldDifference: both sides over FIELD_COMPARE_MIN and intervals apart; otherwise no mark', () => {
  assert.equal(FIELD_COMPARE_MIN, COMPARE_THIN_SAMPLE);
  assert.equal(fieldDifference({ value: 30, sample: 2000 }, { value: 20, sample: 2000 }), 'up');
  assert.equal(fieldDifference({ value: 20, sample: 2000 }, { value: 30, sample: 2000 }), 'down');
  // overlapping intervals
  assert.equal(fieldDifference({ value: 30, sample: 200 }, { value: 27, sample: 200 }), null);
  // a thin side, however far apart
  assert.equal(fieldDifference({ value: 90, sample: FIELD_COMPARE_MIN - 1 }, { value: 10, sample: 5000 }), null);
  assert.equal(fieldDifference({ value: null, sample: 500 }, { value: 10, sample: 500 }), null);
  assert.equal(fieldDifference({ value: 10, sample: null }, { value: 10, sample: 500 }), null);
});
