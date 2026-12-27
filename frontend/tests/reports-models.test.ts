/** Run: cd frontend && npx tsx --test tests/reports-models.test.ts */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ALL_CLASSES, invertClasses, rangeFilter, shownRange } from '../src/lib/reports/range-grid.ts';
import { cellProfit, profitTone } from '../src/lib/reports/range-prefs.ts';
import { formatReportValue } from '../src/lib/reports/format-value.ts';
import type { Step } from '../src/lib/reports/types.ts';
import { isStep } from '../src/lib/reports/step-guard.ts';

const BTN: Step = { k: 'pos', v: ['BTN'], label: 'BTN' };
const RFI: Step = { k: 'row', key: 'P01', label: 'Raise 1st In' };
const CBET: Step = { k: 'next', street: 'flop', a: 'bet', label: 'Continuation Bet' };
const FOLD: Step = { k: 'next', street: 'flop', a: 'fold' };

test('preflop range Action Profit mode: profit per hand, nothing at exactly 0; 0 is shaded positive', () => {
  assert.equal(cellProfit(-6, 3), -2);
  assert.equal(cellProfit(0, 3), null);
  assert.equal(cellProfit(5, 0), null);
  assert.equal(profitTone(0, 4), 'pos');
  assert.equal(profitTone(0.5, 1), 'pos');
  assert.equal(profitTone(-0.01, 1), 'neg');
  assert.equal(profitTone(3, 0), null);
});

test('isStep validates shapes of every kind', () => {
  const ok: Step[] = [
    BTN, RFI, CBET, FOLD,
    { k: 'stakes', v: ['NL10'] }, { k: 'mode', v: 'fast' }, { k: 'tsize', v: [6] },
    { k: 'date', from: '2026-01-01' }, { k: 'hour', v: [1, 2] }, { k: 'stack', lo: 0, hi: null },
    { k: 'game', stakes: 'NL10', mode: 'fast', tsize: 6 }, { k: 'cells', v: ['AA'] },
    { k: 'hv', street: 'flop', cats: ['x'] }, { k: 'faced', street: 'turn', a: 'villain_bet' },
    { k: 'betsize', bucket: '33' }, { k: 'known' }, { k: 'dow', v: [1, 7] }, { k: 'month', v: [12] },
  ];
  for (const s of ok) assert.ok(isStep(s), JSON.stringify(s));
  for (const s of [null, 1, {}, { k: 'pos', v: ['ZZ'] }, { k: 'mode', v: 'x' }, { k: 'stack', lo: 'a', hi: 1 }, { k: 'row' }, { k: 'pos', v: [], label: 3 }, { k: 'dow', v: [0] }, { k: 'month', v: [13] }]) {
    assert.ok(!isStep(s), JSON.stringify(s));
  }
});

test('formatReportValue by ValueFormat', () => {
  assert.equal(formatReportValue(null, 'pct'), '--');
  assert.equal(formatReportValue(1250, 'count'), '1.2k');
  assert.equal(formatReportValue(-3.5, 'money'), '$-3.5');
  assert.equal(formatReportValue(3.5, 'bb'), '3.5');
  assert.equal(formatReportValue(1.2, 'bb100'), '1.2');
  assert.equal(formatReportValue(42.4, 'pct'), '42');
  assert.equal(formatReportValue(10, 'pct', 0), '--');
});

test('preflop range: all 169 classes or none = no filter; Invert; Select All draws every cell', () => {
  assert.equal(ALL_CLASSES.length, 169);
  assert.deepEqual(rangeFilter([...ALL_CLASSES]), []);
  assert.deepEqual(rangeFilter(['AA']), ['AA']);
  assert.deepEqual(invertClasses([]), [...ALL_CLASSES]);
  const inv = invertClasses(['AA', 'KK']);
  assert.equal(inv.length, 167);
  assert.ok(!inv.includes('AA') && inv.includes('AKs'));
  // the Ranges tab draws the full range from its filter step + flag
  assert.deepEqual(shownRange([], true), [...ALL_CLASSES]);
  assert.deepEqual(shownRange(['AA'], true), ['AA']);
  assert.deepEqual(shownRange([], false), []);
});
