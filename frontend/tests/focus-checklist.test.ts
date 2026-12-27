/**
 * Tests for the Focus checklist: the fixed rows, the player's frequency next to the field's, and the
 * tournament stack switch.
 * Run: cd frontend && npx tsx --test tests/focus-checklist.test.ts
 *
 * The rules are Mimir Poker's own: nothing here is a Hand2Note number.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  FOCUS_STACKS,
  checklistCompareNote,
  focusChecklist,
  readableField,
  stackSteps,
  type ChecklistRow,
  type FocusStack,
} from '../src/lib/focus/checklist';
import { FOCUS_MIN_DECISIONS, FOCUS_MIN_GAP_POINTS, type SpotTreeCompare } from '../src/lib/focus/rank';
import type { FieldFrequency, SpotOverlap, SpotTreeRules } from '../src/lib/focus/types';
import type { ReferenceFile } from '../src/lib/reference-file';

const PREFLOP = ['V01', 'V02', 'P01', 'P07', 'P03', 'P26F'];
const POSTFLOP = ['C01', 'C02', 'C03', 'C04', 'C08'];

const RULES = { min_coverage: 0.5 } as SpotTreeRules;

function field(over: Partial<FieldFrequency> = {}): FieldFrequency {
  return { hits: 1000, opps: 5000, pct: 20, ci: [19, 21], coverage: 1, ...over };
}

function overlap(key: string, over: Partial<SpotOverlap> = {}): SpotOverlap {
  return {
    key,
    label: `Stat ${key}`,
    street: 'preflop',
    hits: 300,
    opps: 1000,
    pct: 30,
    ci: [27, 33],
    share: 0.1,
    ev_bb100: 1,
    ev_se: 0.5,
    ev_ci: [0, 2],
    steps: [{ k: 'row', key }],
    field: field(),
    vs_me: null,
    ...over,
  };
}

const checklist = (overlaps: SpotOverlap[], compared?: SpotOverlap[]) =>
  focusChecklist({ overlaps, rules: RULES }, compared && { overlaps: compared });

/** The one row of a tree that has a single stat. */
function rowOf(over: Partial<SpotOverlap>): ChecklistRow {
  return checklist([overlap('V01', over)])[0].rows[0];
}

// ── order and missing rows ─────────────────────────────────────────────────────────────────

test('the rows keep their fixed order, whatever order the tree lists them in', () => {
  const groups = checklist([...POSTFLOP, ...PREFLOP].reverse().map((key) => overlap(key)));
  assert.deepEqual(groups.map((g) => g.label), ['Preflop', 'Postflop']);
  assert.deepEqual(groups[0].rows.map((r) => r.key), PREFLOP);
  assert.deepEqual(groups[1].rows.map((r) => r.key), POSTFLOP);
});

test('a row carries the overlap\'s label, chances and steps, and a line on what the stat counts', () => {
  const [row] = checklist([overlap('P01', { label: 'Raise 1st In', opps: 640 })])[0].rows;
  assert.equal(row.label, 'Raise 1st In');
  assert.equal(row.chances, 640);
  assert.deepEqual(row.steps, [{ k: 'row', key: 'P01' }]);
  assert.ok(row.hint.length > 0);
});

test('a stat without chances has no overlap, so its row is left out and the others close up', () => {
  const [group] = checklist([overlap('V01'), overlap('P07')]);
  assert.deepEqual(group.rows.map((r) => r.key), ['V01', 'P07']);
});

test('a group with no row is left out, and an empty tree has no groups', () => {
  assert.deepEqual(checklist([overlap('C04')]).map((g) => g.label), ['Postflop']);
  assert.deepEqual(checklist([]), []);
});

test('a stat the checklist does not list adds no row', () => {
  assert.deepEqual(checklist([overlap('T99')]), []);
});

// ── thin rows ──────────────────────────────────────────────────────────────────────────────

test('under the decisions a row is thin: its numbers stay, the gap and the highlight go', () => {
  const row = rowOf({ opps: FOCUS_MIN_DECISIONS - 1 });
  assert.equal(row.thin, true);
  assert.equal(row.you, 30);
  assert.equal(row.field, 20);
  assert.equal(row.gap, null);
  assert.equal(row.apart, false);
});

test('at the decisions a row is read', () => {
  const row = rowOf({ opps: FOCUS_MIN_DECISIONS });
  assert.equal(row.thin, false);
  assert.equal(row.gap, 10);
  assert.equal(row.apart, true);
});

// ── highlight ──────────────────────────────────────────────────────────────────────────────

test('a row stands out only with both the gap and intervals that do not touch', () => {
  const wide = rowOf({ pct: 20 + FOCUS_MIN_GAP_POINTS, ci: [23, 27] });
  assert.equal(wide.gap, FOCUS_MIN_GAP_POINTS);
  assert.equal(wide.apart, true);

  const small = rowOf({ pct: 20 + FOCUS_MIN_GAP_POINTS - 0.5, ci: [24, 25] });
  assert.equal(small.apart, false);
  assert.notEqual(small.gap, null);

  const overlapping = rowOf({ pct: 30, ci: [20, 40] });
  assert.equal(overlapping.gap, 10);
  assert.equal(overlapping.apart, false);

  const touching = rowOf({ pct: 30, ci: [21, 39] });
  assert.equal(touching.apart, false);
});

test('a gap below the field stands out the same way', () => {
  const row = rowOf({ pct: 10, ci: [8, 12] });
  assert.equal(row.gap, -10);
  assert.equal(row.apart, true);
});

test('an unknown interval never stands out, the gap still shows', () => {
  const row = rowOf({ ci: null });
  assert.equal(row.gap, 10);
  assert.equal(row.apart, false);
  assert.equal(rowOf({ field: field({ ci: null }) }).apart, false);
});

test('a row with no value of its own has no gap', () => {
  const row = rowOf({ pct: null, ci: null });
  assert.equal(row.you, null);
  assert.equal(row.field, 20);
  assert.equal(row.gap, null);
  assert.equal(row.apart, false);
});

// ── the field's coverage ───────────────────────────────────────────────────────────────────

test('a field covering too little of the sample is not shown: no field, no gap, no highlight', () => {
  const row = rowOf({ field: field({ coverage: 0.49 }) });
  assert.equal(row.field, null);
  assert.equal(row.gap, null);
  assert.equal(row.apart, false);
  assert.equal(row.thin, false);
  assert.equal(row.you, 30);
});

test('a field at the coverage is read', () => {
  assert.equal(rowOf({ field: field({ coverage: 0.5 }) }).field, 20);
});

test('readableField: the coverage rule, and a field with no number', () => {
  const read = field({ coverage: 0.5 });
  assert.equal(readableField(read, RULES), read);
  assert.equal(readableField(field({ coverage: 0.49 }), RULES), null);
  assert.equal(readableField(field({ pct: null }), RULES), null);
  assert.equal(readableField(null, RULES), null);
});

test('a row without a field keeps the player\'s own number', () => {
  const row = rowOf({ field: null });
  assert.equal(row.you, 30);
  assert.equal(row.field, null);
  assert.equal(row.gap, null);
});

// ── the comparison ─────────────────────────────────────────────────────────────────────────

test('the compare column joins by stat, and a stat missing there has no number', () => {
  const [group] = checklist([overlap('V01'), overlap('V02')], [overlap('V02', { pct: 44 }), overlap('P01', { pct: 12 })]);
  assert.deepEqual(group.rows.map((r) => [r.key, r.compare]), [['V01', null], ['V02', 44]]);
});

test('no comparison: no number in any row', () => {
  assert.equal(rowOf({}).compare, null);
});

const inForce = (over: Partial<SpotTreeCompare> = {}): SpotTreeCompare => ({
  source: { name: 'Previous period' }, target: { kind: 'previous_period' }, baseline: null, reference: null, block: null, ...over,
});

test('compare note: nothing to say when the column can show', () => {
  assert.equal(checklistCompareNote(null), null);
  assert.equal(checklistCompareNote(inForce()), null);
});

test('compare note: a blocked comparison says why', () => {
  assert.equal(checklistCompareNote(inForce({ block: 'Set a start date first.' })), 'Previous period: Set a start date first.');
});

test('compare note: regulars and a file carry no frequency per row, so they point to Spots', () => {
  const regulars = inForce({ source: { name: 'Regulars' }, target: { kind: 'regulars' } });
  assert.equal(checklistCompareNote(regulars), 'Regulars: see Spots.');
  assert.equal(checklistCompareNote({ ...regulars, block: 'This report has none.' }), 'Regulars: see Spots.');
  const reference = { label: 'Friend' } as ReferenceFile;
  assert.equal(checklistCompareNote(inForce({ source: { name: 'File: Friend' }, target: null, reference })), 'File: Friend: see Spots.');
});

// ── wording ────────────────────────────────────────────────────────────────────────────────

test('no row calls a spot a leak', () => {
  const groups = checklist([...PREFLOP, ...POSTFLOP].map((key) => overlap(key)));
  assert.doesNotMatch(groups.flatMap((g) => g.rows.map((r) => r.hint)).join(' '), /leak/i);
});

// ── the stack switch ───────────────────────────────────────────────────────────────────────

test('the stack switch: its positions in order, each with its label', () => {
  assert.deepEqual(FOCUS_STACKS.map((s) => [s.value, s.label]), [['all', 'All'], ['under_20', 'Under 20'], ['20_40', '20-40'], ['40_plus', '40+']]);
});

test('stackSteps: All narrows nothing, the others are one stack step', () => {
  assert.deepEqual(stackSteps('all'), []);
  assert.deepEqual(stackSteps('under_20'), [{ k: 'stack', lo: 0, hi: 20 }]);
  assert.deepEqual(stackSteps('20_40'), [{ k: 'stack', lo: 20, hi: 40 }]);
  assert.deepEqual(stackSteps('40_plus'), [{ k: 'stack', lo: 40, hi: null }]);
});

test('stackSteps: a position that no longer exists narrows nothing', () => {
  assert.deepEqual(stackSteps('deep' as FocusStack), []);
});
