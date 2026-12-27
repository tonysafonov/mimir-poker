/**
 * A Spots column past the map (lib/spots/split-column.ts): rows in the report's order, the path a
 * row opens, the selected row by its step (labels ignored).
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SplitRow, Step } from '../src/lib/reports/types';
import { splitColumnRows } from '../src/lib/spots/split-column';

const ROW: Step = { k: 'row', key: 'C01', label: 'Open Raise → Continuation Bet' };
const BARREL: Step = { k: 'next', street: 'turn', a: 'bet_vs_call' } as Step;
const MISSED: Step = { k: 'next', street: 'turn', a: 'check_vs_call' } as Step;

const row = (key: string, caption: string, filter: Step, hands: number): SplitRow => ({ key, caption, filter, values: { hands } });

test('splitColumnRows: report order, hands, the path a row opens', () => {
  const rows = splitColumnRows({ chain: [ROW], selected: null }, null, [
    row('a', 'Missed 2nd Barrel', MISSED, 974),
    row('b', '2nd Barrel', BARREL, 1561),
  ]);
  assert.deepEqual(rows.map((r) => [r.key, r.hands, r.selected]), [['a', 974, false], ['b', 1561, false]]);
  assert.equal(rows[1].path.branch, null);
  assert.equal(rows[1].path.steps.length, 2);
  assert.deepEqual(rows[1].path.steps[0], ROW);
  // the row's step carries the row's name for the path line
  assert.equal(rows[1].path.steps[1].k, 'next');
  assert.equal(typeof rows[1].path.steps[1].label, 'string');
});

test('splitColumnRows: the selected row is the path\'s step, its label ignored; no hands reads 0', () => {
  const rows = splitColumnRows({ chain: [ROW], selected: { ...BARREL, label: 'something else' } as Step }, 'pot', [
    row('a', 'Missed 2nd Barrel', MISSED, 974),
    { key: 'b', caption: '2nd Barrel', filter: BARREL, values: {} },
  ]);
  assert.deepEqual(rows.map((r) => r.selected), [false, true]);
  assert.equal(rows[1].hands, 0);
  assert.equal(rows[0].path.branch, 'pot');
});

test('splitColumnRows: no rows, no rows', () => {
  assert.deepEqual(splitColumnRows({ chain: [], selected: null }, null, []), []);
});
