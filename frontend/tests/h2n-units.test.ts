/**
 * Stat-unit formats (the number formats Hand2Note shows) and our value colours in Reports grids, split summaries, the Stats tab,
 * Sessions and hands lists. Vectors from the formats Hand2Note shows in Reports split summaries
 * and stat cells, the stat popup's hands list row and the General top line (rates:
 * docs/specs/H2N-COMPATIBLE-STATS.md §3.2): stat value strings per unit, amount rounding
 * (midpoint away from zero), amount shortening, the winnings colour class and the win-rate
 * colour ranges.
 *
 * Run: cd frontend && npx tsx --test tests/h2n-units.test.ts
 */
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import {
  H2N_APPEARANCE,
  H2N_APPEARANCE_DEFAULTS,
  formatBlinds,
  formatHandMoney,
  formatMoney,
  formatNumber,
  roundAmount,
  shortenAmountAlways,
} from '../src/lib/format/h2n.ts';
import { winRateTone, winningsTone } from '../src/lib/format/number.ts';
import { formatReportValue } from '../src/lib/reports/format-value.ts';

afterEach(() => {
  Object.assign(H2N_APPEARANCE, H2N_APPEARANCE_DEFAULTS);
});

test('amount rounding: the midpoint goes away from zero', () => {
  assert.equal(roundAmount(0.125, 2), 0.13);
  assert.equal(roundAmount(-0.125, 2), -0.13);
  assert.equal(roundAmount(1046.734, 2), 1046.73);
  assert.ok(Object.is(roundAmount(-0.001, 2), -0));
});

// Money: symbol first, then the signed amount rounded to cents and
// shortened (< 100 as is, 100-999 one decimal, 1000-9999 whole or "1.2k" for whole hundreds,
// 10k-99k one decimal k, 100k+ whole k, then m).
test('money: "$" then the rounded, shortened amount', () => {
  assert.equal(formatMoney(-801.1), '$-801.1');
  assert.equal(formatMoney(-801.10), '$-801.1');
  assert.equal(formatMoney(32.56), '$32.56');
  assert.equal(formatMoney(3.5), '$3.5');
  assert.equal(formatMoney(-3.5), '$-3.5');
  assert.equal(formatMoney(1046.73), '$1047');
  assert.equal(formatMoney(1200), '$1.2k');
  assert.equal(formatMoney(12345.6), '$12.3k');
  assert.equal(formatMoney(250_000), '$250k');
  assert.equal(formatMoney(0), '$0');
  assert.equal(formatMoney(null), '--');
  assert.equal(formatMoney(NaN), '--');
});

test('money with Shorten Amounts off: grouped, cents only when there are any', () => {
  H2N_APPEARANCE.shortenAmounts = false;
  assert.equal(formatMoney(-1046.73), '$-1,046.73');
  assert.equal(formatMoney(1047), '$1,047');
  assert.equal(formatMoney(0), '$0');
  assert.equal(formatMoney(3.5), '$3.50');
});

// bb totals: rounded to 2 decimals, then the money shortening without a symbol.
test('bb amounts: 2 decimals, then shortened', () => {
  assert.equal(formatBlinds(1435.27), '1435');
  assert.equal(formatBlinds(13000), '13k');
  assert.equal(formatBlinds(20100.5), '20.1k');
  assert.equal(formatBlinds(3.256), '3.26');
  assert.equal(formatBlinds(-12.5), '-12.5');
  assert.equal(formatBlinds(450.26), '450.3');
  H2N_APPEARANCE.shortenAmounts = false;
  assert.equal(formatBlinds(1435.27), '1435.27');
});

test('amount shortening thresholds', () => {
  assert.equal(shortenAmountAlways(99.99), '99.99');
  assert.equal(shortenAmountAlways(999.94), '999.9');
  assert.equal(shortenAmountAlways(1234), '1234');
  assert.equal(shortenAmountAlways(1300), '1.3k');
  assert.equal(shortenAmountAlways(-25_500), '-25.5k');
  assert.equal(shortenAmountAlways(1_234_567), '1.23m');
});

// Rates (bb/hand, bb/100; bb/100 as in H2N-COMPATIBLE-STATS.md §3.2): |v| < 1 two decimals, < 10 one decimal, else whole, shortened.
test('bb/100 and bb/hand: 2 / 1 / 0 decimals by size', () => {
  assert.equal(formatReportValue(3.2, 'bb100'), '3.2');
  assert.equal(formatReportValue(11, 'bb100'), '11');
  assert.equal(formatReportValue(12.35, 'bb100'), '12');
  assert.equal(formatReportValue(-0.456, 'bb100'), '-0.46');
  assert.equal(formatReportValue(3.25, 'bbh'), '3.2'); // half to even on the scaled double
  assert.equal(formatReportValue(11.4, 'bbh'), '11');
  assert.equal(formatReportValue(0.456, 'bbh'), '0.46');
  assert.equal(formatReportValue(1234, 'bb100'), '1234');
  assert.equal(formatReportValue(12_000, 'bb100'), '12k');
});

// Percent / plain: Hits per 1000 and Ag. are unit-less (one decimal below 10).
test('unit-less numbers: Hits per 1000, Ag., Avg. Tables', () => {
  assert.equal(formatReportValue(2.4, 'ratio'), '2.4');
  assert.equal(formatReportValue(0.8, 'ratio'), '0.8');
  assert.equal(formatReportValue(2.45, 'ratio'), '2.4'); // Ag.: one decimal, not two (2.45 is just below the midpoint)
  assert.equal(formatReportValue(12.3, 'ratio'), '12');
  assert.equal(formatReportValue(100, 'ratio'), '100');
  assert.equal(formatReportValue(1500.7, 'ratio'), '1.5k'); // beyond ±100: cut, shortened
  assert.equal(formatNumber(null), '--');
});

// Seen side by side: Hand2Note shows "∞" for an Ag. of bets / 0 calls. JSON has no
// infinity, so the backend sends the largest double; 0 / 0 is null, "--".
test('Ag. of bets without calls: ∞', () => {
  assert.equal(formatReportValue(Number.MAX_VALUE, 'ratio'), '∞');
  assert.equal(formatReportValue(-Number.MAX_VALUE, 'ratio'), '-∞');
  assert.equal(formatReportValue(Infinity, 'ratio'), '∞');
  assert.equal(formatReportValue(JSON.parse('1.7976931348623157e+308'), 'ratio'), '∞');
  assert.equal(formatReportValue(null, 'ratio'), '--');
  assert.notEqual(formatReportValue(1e300, 'ratio'), '∞'); // only the largest double is infinity
});

// Hands / h is a Count stat: cut to a whole number (not rounded), shortened.
test('hands per hour: whole, cut, shortened', () => {
  assert.equal(formatReportValue(61.4, 'rate'), '61');
  assert.equal(formatReportValue(61.9, 'rate'), '61');
  assert.equal(formatReportValue(1234, 'rate'), '1.2k');
});

test('counts: cut and shortened', () => {
  assert.equal(formatReportValue(0.8, 'count'), '0');
  assert.equal(formatReportValue(44_499, 'count'), '44k');
});

// Winnings colour (positive-amount only when > 0; zero and "--" are negative-amount).
test('winnings tone', () => {
  assert.equal(winningsTone(0.01), 'pos');
  assert.equal(winningsTone(0), 'neg');
  assert.equal(winningsTone(-0.01), 'neg');
  assert.equal(winningsTone(null), 'neg');
  assert.equal(winningsTone(undefined), 'neg');
  assert.equal(winningsTone(NaN), 'neg');
});

// General top line, Win Rate: [0, ∞) green first, (-∞, 0] red, 0.01 tolerance.
test('General win rate colour ranges', () => {
  assert.equal(winRateTone(9.8), 'pos');
  assert.equal(winRateTone(0), 'pos');
  assert.equal(winRateTone(-0.009), 'pos');
  assert.equal(winRateTone(-0.01), 'neg');
  assert.equal(winRateTone(-5), 'neg');
  assert.equal(winRateTone(NaN), null);
});

// Stat popup hands list: Won and EV diff. in money by default: the rounded, shortened amount, then the
// currency symbol (always shortened, whatever the appearance setting).
test('hands list money: amount then symbol', () => {
  assert.equal(formatHandMoney(12.5), '12.5$');
  assert.equal(formatHandMoney(-3.254), '-3.25$');
  assert.equal(formatHandMoney(0), '0$');
  assert.equal(formatHandMoney(1200), '1.2k$');
  H2N_APPEARANCE.shortenAmounts = false;
  assert.equal(formatHandMoney(1200), '1.2k$');
  assert.equal(formatHandMoney(null), '');
});
