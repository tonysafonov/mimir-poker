/** Run: cd frontend && npx tsx --test tests/reports-no-tables.test.ts */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FAST_FOLD_TABLES, splitCellHover, statHover } from '../src/lib/reports/no-tables.ts';

// Avg. Tables has no number for hands that include fast-fold hands (backend app/sessions_h2n.py):
// the "--" cell / stat says why on hover, every other cell and stat keeps its own hover.

const NOTE = 'Fast-fold tables change every hand, so they cannot be counted';

test('a fast-fold Avg. Tables cell explains its "--"', () => {
  assert.equal(splitCellHover('avg_tables', { avg_tables: null, [FAST_FOLD_TABLES]: 1 }), NOTE);
});

test('other empty cells have no hover', () => {
  assert.equal(splitCellHover('avg_tables', { avg_tables: null }), undefined);   // e.g. a player set
  assert.equal(splitCellHover('hands_h', { hands_h: null, [FAST_FOLD_TABLES]: 1 }), undefined);
});

test('a stat keeps its full name unless its Avg. Tables is a fast-fold one', () => {
  assert.equal(statHover({ caption: 'Avg. Tables', title: 'Average Number of Tables', fast_fold: true }), NOTE);
  assert.equal(statHover({ caption: 'Avg. Tables', title: 'Average Number of Tables' }), 'Average Number of Tables');
  assert.equal(statHover({ caption: 'VPIP' }), 'VPIP');
});
