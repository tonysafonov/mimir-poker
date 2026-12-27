/**
 * "Where I lose" on the Results tab (lib/results/breakdown.ts): the options, the stored pick, the
 * rows (hands, bb/100 with its range, result, EV, thin samples), the shared bar scale and the
 * baseline marks. Mimir Poker's own reading (docs/specs/MODERN-UI.md "Results").
 * Run: cd frontend && npx tsx --test tests/results-breakdown.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CASH_BREAKDOWNS, TOURNAMENT_BREAKDOWNS, barGeometry, barLabel, barScale, baselineMarks, baselineText, breakdownRows, moneyGroup,
  parseBreakdown, rowCaption, rowRange,
} from '../src/lib/results/breakdown.ts';
import { SPOT_EARLY_HANDS } from '../src/lib/spots/row.ts';
import type { SplitRow } from '../src/lib/reports/types.ts';

const row = (key: string, hands: number, bb100: number, won: number, ev: number, ci?: [number, number]): SplitRow => ({
  key, caption: key, filter: { k: 'hour', v: [Number(key) || 0] },
  values: { hands, bb100, won, ev_bb100: ev },
  ...(ci ? { variance: { sd_bb: 9, sd_bb100: 90, winrate_bb100: bb100, ci_lower_bb100: ci[0], ci_upper_bb100: ci[1], n: hands } } : {}),
});

test('cash offers the time breakdowns', () => {
  for (const type of ['hour_of_day', 'day_of_week', 'month_of_year', 'month', 'year'] as const) {
    assert.ok(CASH_BREAKDOWNS.some((o) => o.key === type), type);
  }
});

test('tournaments offer money groups first, then hand breakdowns', () => {
  assert.equal(moneyGroup(TOURNAMENT_BREAKDOWNS[0].key), 'format');
  assert.equal(moneyGroup('hour_of_day'), null);
  assert.ok(TOURNAMENT_BREAKDOWNS.some((o) => o.key === 'stack_sizes'));
});

test('a stored pick the session type does not offer falls back to its default', () => {
  assert.equal(parseBreakdown('hour_of_day', false), 'hour_of_day');
  assert.equal(parseBreakdown('money:format', false), 'results');
  assert.equal(parseBreakdown('results', true), 'money:format');
  assert.equal(parseBreakdown(null, true), 'money:format');
  assert.equal(parseBreakdown('garbage', false), 'results');
});

test('rows: money in money mode, bb won from the rate in bb mode, a thin row muted and named', () => {
  const rows = breakdownRows([
    row('NL10', 115_000, 0.31, 49.67, 0.3, [-1.2, 1.8]),
    row('NL25', 8200, -18.4, -340.6, -12, [-30, -6.8]),
    row('NL50', 489, 15.2, 11.81, 15, [-60, 90]),
  ], 'usd');
  assert.deepEqual(rows.map((r) => r.result), ['+$49.67', '-$340.60', '+$11.81']);
  assert.deepEqual(rows.map((r) => r.rateText), ['+0.31', '-18.4', '+15.2']);
  // the range holds zero / is below zero / thin
  assert.deepEqual(rows.map((r) => r.rateTone), ['plain', 'neg', 'subtle']);
  assert.deepEqual(rows.map((r) => r.muted), [false, false, true]);
  assert.equal(rows[2].word, 'Thin sample');
  assert.equal(rows[2].resultTone, 'subtle');
  assert.equal(rows[0].word, null);
  assert.equal(rows[1].handsText, '8,200');
  const bb = breakdownRows([row('NL10', 1000, -2.5, -10, 0)], 'bb');
  assert.equal(bb[0].result, '-25.0 bb');
});

test('rows without a range (older response, one hand) keep their numbers and draw only a dot', () => {
  const [r] = breakdownRows([row('3', 1, 4060, 2, 0)], 'usd');
  assert.equal(r.range, null);
  assert.equal(r.state, 'thin');
  const g = barGeometry(r.range, r.rate, { lo: -10, hi: 10 });
  assert.equal(g.from, null);
  assert.equal(g.dot, 100);
  assert.equal(barLabel(r), 'bb/100 +4060.00, no range');
});

test('the scale holds every read rate and the ranges of rows with enough hands; wider ranges are cut', () => {
  const rows = breakdownRows([
    row('a', 50_000, -2, 0, 0, [-4, 0]),
    row('b', 60_000, 1, 0, 0, [-1, 3]),
    row('c', 600, 16.9, 0, 0, [-20, 55]),
    row('d', SPOT_EARLY_HANDS - 1, 500, 0, 0, [-900, 1900]),
  ], 'usd');
  const s = barScale(rows);
  // a, b ranges; c's dot (16.9) but not its range; d muted, out
  assert.ok(s.lo < -4 && s.lo > -6);
  assert.ok(s.hi > 16.9 && s.hi < 19);
  const c = barGeometry(rows[2].range, rows[2].rate, s);
  assert.equal(c.cutLeft, true);
  assert.equal(c.cutRight, true);
  const d = barGeometry(rows[3].range, rows[3].rate, s);
  assert.equal(d.from, 0);
  assert.equal(d.to, 100);
  const g = barGeometry(rows[0].range, rows[0].rate, s);
  assert.ok((g.from ?? 0) < (g.dot ?? 0) && (g.dot ?? 0) < (g.to ?? 0));
  // no row with enough hands: the read rows' ranges count
  const early = breakdownRows([row('x', 2000, 3, 0, 0, [-10, 16])], 'usd');
  assert.ok(barScale(early).hi > 16 && barScale(early).lo < -10);
  // every row thin: the scale reads them all; nothing at all: a unit scale around zero
  const thin = breakdownRows([row('x', 10, 30, 0, 0, [-50, 110])], 'usd');
  assert.ok(barScale(thin).hi > 110);
  assert.deepEqual(barScale([]), { lo: -1, hi: 1 });
});

test('baseline marks join by row key and name the source', () => {
  const marks = baselineMarks([row('NL10', 12_040, 1.2, 0, 0, [-0.8, 3.2]), row('NL2', 300, -5, 0, 0)]);
  assert.deepEqual(marks.NL10, { rate: 1.2, range: [-0.8, 3.2], hands: 12_040 });
  assert.equal(marks.NL2.range, null);
  assert.equal(baselineText('Previous period', marks.NL10), 'Previous period: +1.20 bb/100 (95% -0.8 to +3.2), 12,040 hands');
});

test('without the variance field the range comes from Dispersion by the same rule', () => {
  const n = 2500;
  const disp = 12;
  const r = rowRange({ values: { hands: n, bb100: -3, dispersion: disp } });
  const sd = disp * Math.sqrt(n / (n - 1));
  const half = 1.96 * sd * 100 / Math.sqrt(n);
  assert.ok(r);
  assert.ok(Math.abs(r[0] - (-3 - half)) < 1e-9 && Math.abs(r[1] - (-3 + half)) < 1e-9);
  // the field wins; one hand or no Dispersion: none
  assert.deepEqual(rowRange({ values: { hands: n, bb100: -3, dispersion: disp }, variance: { sd_bb: 1, sd_bb100: 10, winrate_bb100: -3, ci_lower_bb100: -4, ci_upper_bb100: -2, n } }), [-4, -2]);
  assert.equal(rowRange({ values: { hands: 1, bb100: 5, dispersion: 0 } }), null);
  assert.equal(rowRange({ values: { hands: 50, bb100: 5 } }), null);
});

test('rows are named in plain words: hours as spans, stacks as ranges, months by name', () => {
  assert.equal(rowCaption('hour_of_day', { caption: '13', filter: { k: 'hour', v: [13] } }), '13:00-14:00');
  assert.equal(rowCaption('hour_of_day', { caption: '23', filter: { k: 'hour', v: [23] } }), '23:00-00:00');
  assert.equal(rowCaption('stack_sizes', { caption: '[40; 80]', filter: { k: 'stack', lo: 40, hi: 80, incl: true } }), '40-80 bb');
  assert.equal(rowCaption('month_of_year', { caption: '3', filter: { k: 'month', v: [3], label: 'March' } }), 'March');
  assert.equal(rowCaption('results', { caption: 'NL $10, 6-max, Zoom', filter: { k: 'hour', v: [1] } }), 'NL $10, 6-max, Zoom');
});

test('a lone far rate on one side is cut, not allowed to flatten the others', () => {
  const rows = breakdownRows([
    row('22-99', 4000, -12.5, 0, 0, [-40, 15]),
    row('Suited broadways', 5000, 33.2, 0, 0, [5, 61]),
    row('A2s-A9s', 8100, 16.2, 0, 0, [-5, 37]),
    row('TT-AA', 4037, 526.8, 0, 0, [400, 650]),
  ], 'bb');
  const s = barScale(rows);
  assert.ok(s.hi > 61 && s.hi < 110, String(s.hi));
  const highPairs = barGeometry(rows[3].range, rows[3].rate, s);
  assert.equal(highPairs.dot, 100);
  assert.equal(highPairs.cutRight, true);
  // a dot alone past the edge says so too
  assert.equal(barGeometry(null, 900, s).cutRight, true);
});

test('tournaments list one row per tournament among the money breakdowns', () => {
  assert.equal(moneyGroup('money:tournament'), 'tournament');
  assert.equal(parseBreakdown('money:tournament', true), 'money:tournament');
  assert.equal(parseBreakdown('money:tournament', false), 'results');
});
