/** Run: cd frontend && npx tsx --test tests/reports-split-grid.test.ts */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  compareSplitValues, ENTRY_COLUMN, ENTRY_SORT_DESC_FIRST, SPLIT_DEFAULT_SORTING, splitGridRows, splitSortValue, splitSummaryRow,
} from '../src/lib/reports/split-grid.ts';
import { nextSorting } from '../src/components/ui/data-grid/logic.ts';
import type { SplitRow } from '../src/lib/reports/types.ts';

const rows = ['BTN', 'SB', 'BB'].map((caption) => ({ key: caption, caption, values: {}, filter: {} }) as unknown as SplitRow);

// The default sort and how a header click changes it, as Hand2Note's split reports show them.

test('split rows carry the response order index', () => {
  assert.deepEqual(splitGridRows(rows).map((r) => r.order), [0, 1, 2]);
});

test('a fresh split report is sorted by the row name column ascending', () => {
  assert.deepEqual(SPLIT_DEFAULT_SORTING, [{ id: ENTRY_COLUMN, desc: false }]);
});

test('clicking the row name column of a fresh report flips it to descending, then back', () => {
  const first = nextSorting(SPLIT_DEFAULT_SORTING, ENTRY_COLUMN, ENTRY_SORT_DESC_FIRST);
  assert.deepEqual(first, [{ id: ENTRY_COLUMN, desc: true }]);
  assert.deepEqual(nextSorting(first, ENTRY_COLUMN, ENTRY_SORT_DESC_FIRST), [{ id: ENTRY_COLUMN, desc: false }]);
});

test('a stat column starts descending; going back to the row name column starts descending too', () => {
  const byStat = nextSorting(SPLIT_DEFAULT_SORTING, 'vpip', true);
  assert.deepEqual(byStat, [{ id: 'vpip', desc: true }]);
  assert.deepEqual(nextSorting(byStat, 'vpip', true), [{ id: 'vpip', desc: false }]);
  assert.deepEqual(nextSorting(byStat, ENTRY_COLUMN, ENTRY_SORT_DESC_FIRST), [{ id: ENTRY_COLUMN, desc: true }]);
});

test('a stat with no sample sorts below every number, a missing stat as 0', () => {
  const col = { id: 'vpip', sample: 'vpip_opps' };
  assert.equal(splitSortValue({ vpip: 25, vpip_opps: 40 }, col), 25);
  assert.equal(splitSortValue({ vpip: 0, vpip_opps: 0 }, col), null, 'sample 0 is no value');
  assert.equal(splitSortValue({ vpip: null, vpip_opps: 3 }, col), null);
  assert.equal(splitSortValue({ won: -4 }, { id: 'won' }), -4);
  assert.equal(splitSortValue({}, { id: 'won' }), 0, 'a stat the row lacks is 0');

  const values = [3, null, -7, 0, null, 12];
  const asc = values.slice().sort(compareSplitValues);
  assert.deepEqual(asc, [null, null, -7, 0, 3, 12]);
  // the grid negates the comparison for descending: no-sample rows go last
  const desc = values.slice().sort((a, b) => -compareSplitValues(a, b));
  assert.deepEqual(desc, [12, 3, 0, -7, null, null]);
});

test('Summary row only for two or more rows, never mixed into the row order', () => {
  assert.equal(splitSummaryRow({ a: 1 }, 0), null);
  assert.equal(splitSummaryRow({ a: 1 }, 1), null);
  assert.equal(splitSummaryRow(undefined, 3), null);
  const s = splitSummaryRow({ a: 1 }, 2);
  assert.equal(s?.caption, 'Summary');
  assert.equal(s?.order, -1);
});

test('single-limper groups balance displayed percentages independently and preserve raw ratios', () => {
  function choice(a: string, hands: number, opps: number): SplitRow {
    return {
      key: 'preflop:' + a, caption: a, filter: { k: 'next', street: 'preflop', a },
      values: { hands, opps, stat_value: 100 * hands / opps },
    } as SplitRow;
  }
  const source = [
    choice('fold_vs_limp', 1, 3), choice('call_vs_limp', 1, 3), choice('raise_vs_limp', 1, 3),
    choice('check_vs_bb_limp', 1, 3), choice('raise_vs_bb_limp', 2, 3),
    choice('check_vs_sb_complete', 3, 3), choice('raise_vs_sb_complete', 0, 3),
    choice('raise_vs_call', 1, 3),
  ];
  const grid = splitGridRows(source);
  assert.deepEqual(grid.map(r => r.shareText), ['33.34', '33.33', '33.33', '33.33', '66.67', '100.00', '0.00', undefined]);
  assert.equal(grid[0].values.stat_value, 100 / 3);
  assert.equal(splitGridRows(source.slice(0, 2))[0].shareText, undefined);
});
