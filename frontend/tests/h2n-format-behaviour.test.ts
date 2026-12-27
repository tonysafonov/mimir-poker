/**
 * Behaviour tests of lib/format/h2n.ts. None of these outputs was checked against Hand2Note's
 * output. Each block says its source:
 *   "contract SPEC §n"  the behaviour description of the module's previous version that the
 *                       rewrite started from (kept outside the repository);
 *   "chosen"            a rule chosen in the rewrite, where that description was set aside.
 * Run: cd frontend && npx tsx --test tests/h2n-format-behaviour.test.ts
 */
import { strict as assert } from 'node:assert';
import { afterEach, describe, it } from 'node:test';
import * as f from '../src/lib/format/h2n';

const reset = () => Object.assign(f.H2N_APPEARANCE, f.H2N_APPEARANCE_DEFAULTS);
afterEach(reset);

const table = (fn: (v: number) => string, rows: ReadonlyArray<readonly [number, string]>) => {
  for (const [input, expected] of rows) assert.equal(fn(input), expected, `${input}`);
};

describe('rounding on the double product', () => {
  it('contract SPEC §3.2: ties to even, judged on the product', () => {
    assert.equal(f.roundHalfEvenInt(2.5), 2);
    assert.equal(f.roundHalfEvenInt(-57.5), -58);
    assert.ok(Object.is(f.roundHalfEvenInt(-0.25), -0));
    assert.equal(f.roundHalfEven(2.675, 2), 2.68);
  });
  it('contract SPEC §3.3: roundAmount sends an exact tie away from zero', () => {
    assert.equal(f.roundAmount(2.675), 2.68);
    assert.equal(f.roundAmount(0.125), 0.13);
    assert.equal(f.roundAmount(-0.005), -0.01);
    assert.equal(f.roundAmount(1234.5, 0), 1235);
    assert.equal(f.roundAmount(-0.5, 0), -1);
    assert.ok(Object.is(f.roundAmount(-0.25, 0), -0));
    assert.equal(f.roundAmount(1.005), 1); // the product is 100.49999999999999
    assert.equal(f.roundAmount(Number.MAX_VALUE), Infinity);
  });
  it('contract SPEC §4.5-4.7: the amount formatters round through it', () => {
    assert.equal(f.formatMoney(0.125), '$0.13');
    assert.equal(f.formatMoney(-0.005), '$-0.01');
    assert.equal(f.formatBlinds(0.125), '0.13');
    assert.equal(f.formatHandChips(2.5), '3');
    assert.equal(f.formatHandMoney(0.005), '0.01$');
  });
});

describe('percent / unit-less (contract SPEC §4.1)', () => {
  it('one-decimal window, both sides of the default limit 10', () => {
    table(f.formatPercent, [
      [9.5, '9.5'],
      [10, '10'],
      [10.5, '10'],
    ]);
  });
  it('chosen: exact 100 stays 100 for percent and unit-less values', () => {
    assert.equal(f.formatPercent(100), '100');
    assert.equal(f.formatPercent(99.5), '100');
    assert.equal(f.formatNumber(100), '100');
  });
  it('above 100 is cut toward zero', () => {
    table(f.formatPercent, [
      [100.5, '100'],
      [101.9, '101'],
      [999.95, '999'],
      [-150.9, '-150'],
      [1250, '1.2k'],
    ]);
  });
  it('only non-finite numbers are infinite', () => {
    assert.equal(f.formatPercent(Infinity), '∞');
    assert.equal(f.formatPercent(-Infinity), '-∞');
  });
  it('a zero sample masks the value independently of precision, including infinities', () => {
    for (const value of [0, 5.4, 100, 1250, Infinity, -Infinity]) {
      assert.equal(f.formatPercent(value, 0), '--');
    }
    assert.equal(f.formatPercent(Infinity, null), '∞');
    assert.equal(f.formatStatValue(0, 'count', 0), '0');
  });
  it('a padded single digit keeps its own precision when the decimal setting changes', () => {
    f.H2N_APPEARANCE.leadingZero = true;
    f.H2N_APPEARANCE.oneDecimalBelow = 0;
    table(f.formatPercent, [
      [-0.75, '-0.8'], [5.4, '05'], [9.5, '10'], [-9.5, '-10'],
    ]);
    f.H2N_APPEARANCE.oneDecimalBelow = 10;
    table(f.formatPercent, [
      [-0.75, '-0.8'], [5.4, '05'], [9.5, '9.5'], [-9.5, '-9.5'],
    ]);
  });
  it('chosen order: Leading zero before the one-decimal window', () => {
    f.H2N_APPEARANCE.leadingZero = true;
    table(f.formatPercent, [
      [5.4, '05'],
      [9.5, '9.5'],
      [100, '100'],
    ]);
  });
});

describe('withLeadingZero', () => {
  it('contract SPEC §4.1 for the mode: single digits padded, fractions below 1 kept', () => {
    table(f.withLeadingZero, [
      [5.4, '05'],
      [-5, '-05'],
      [0, '00'],
      [0.05, '00'],
      [0.5, '0.5'],
      [-0.75, '-0.8'],
    ]);
  });
  it('chosen: padding follows the rendered number', () => {
    table(f.withLeadingZero, [
      [0.995, '01'],
      [-0.995, '-01'],
    ]);
  });
  it('chosen: outside its domain the value comes back unpadded', () => {
    table(f.withLeadingZero, [
      [9.5, '10'],
      [-57.5, '-58'],
    ]);
  });
});

describe('formatBb100 decimals (contract SPEC §4.3)', () => {
  it('both sides of 1 and 10', () => {
    table(f.formatBb100, [
      [0.75, '0.75'],
      [0.995, '1'],
      [2.675, '2.7'],
      [9.96, '10'],
      [10.5, '10'],
    ]);
  });
});

describe('counts: shortenAlways', () => {
  it('contract SPEC §5.1: one test per unit boundary', () => {
    table(f.shortenAlways, [
      [999, '999'],
      [1000, '1k'],
      [9999, '10k'],
      [10000, '10k'],
      [1e6, '1m'],
      [9999999, '10m'],
      [1e7, '10m'],
    ]);
  });
  it('contract SPEC §5.1: cut toward zero to a whole count, zero never -0', () => {
    table(f.shortenAlways, [
      [57.5, '57'],
      [99.95, '99'],
      [999.95, '999'],
      [-0.995, '0'],
      [1049.99, '1k'],
    ]);
    table(f.formatHands, [[61.9, '61']]);
    table(f.formatChips, [[-801.7, '-801']]);
    f.H2N_APPEARANCE.shortenAmounts = false;
    table(f.shortenCount, [
      [-12345.678, '-12,345'],
      [-0.5, '0'],
    ]);
  });
  it('chosen: the next unit once the rounded digits reach it', () => {
    assert.equal(f.shortenAlways(999999), '1m');
    assert.equal(f.shortenAlways(999499), '999k');
  });
  it('chosen: unprintable numbers', () => {
    table(f.shortenAlways, [
      [Infinity, '∞'],
      [NaN, '--'],
      [2 ** 60, '--'],
    ]);
  });
});

describe('amounts: shortenAmountAlways', () => {
  it('contract SPEC §5.3: one test per unit boundary', () => {
    table(f.shortenAmountAlways, [
      [99.95, '99.95'],
      [100, '100'],
      [100.25, '100.2'],
      [1250, '1250'],
      [1300, '1.3k'],
      [10000, '10k'],
      [99999, '100k'],
      [100000, '100k'],
      [1e6, '1m'],
      [1234567, '1.23m'],
      [1e7, '10m'],
    ]);
  });
  it('chosen: the next unit once the rounded digits reach it', () => {
    assert.equal(f.shortenAmountAlways(9999.5), '10k');
    assert.equal(f.shortenAmountAlways(999999), '1m');
    assert.equal(f.shortenAmountAlways(999.95), '1000');
  });
});

describe('money (chosen: decided on integer cents)', () => {
  it('in full: zero, whole, two decimals', () => {
    f.H2N_APPEARANCE.shortenAmounts = false;
    table(f.formatMoney, [
      [-0, '$0'],
      [0.004, '$0'],
      [-1250, '$-1,250'],
      [0.5, '$0.50'],
      [-12345.678, '$-12,345.68'],
    ]);
  });
  it('shortened: $ before the sign (contract SPEC §4.5)', () => {
    assert.equal(f.formatMoney(-12345.678), '$-12.3k');
    assert.equal(f.formatHandMoney(1300), '1.3k$');
  });
});

describe('sample display (contract SPEC §6)', () => {
  it('thresholds', () => {
    assert.equal(f.shouldShowSample(14), true);
    assert.equal(f.shouldShowSample(15), false);
    assert.equal(f.shouldDim(9), true);
    assert.equal(f.shouldDim(10), false);
    assert.equal(f.sampleOpacity(9), 0.5);
    f.H2N_APPEARANCE.dimSmallSamples = false;
    assert.equal(f.sampleOpacity(9), 1);
  });
});

describe('resolveCellDisplay', () => {
  it('the overall figure stays in the grid across both old Vs Hero thresholds', () => {
    for (const sample of [0, 1, 15, 16, 50, 51]) {
      const cell = { value: 50, sample: 100, vs_user: { value: 70, sample } };
      assert.deepEqual(f.resolveCellDisplay(cell), { text: '50', sampleText: null, opacity: 1 });
    }
  });
  it('contract SPEC §7.2: a count is dimmed by its own number, no input as a sample of 0', () => {
    assert.equal(f.resolveCellDisplay({ value: 5.4 }, 'count').opacity, 0.5);
    assert.equal(f.resolveCellDisplay({ value: 12345 }, 'count').opacity, 1);
    assert.equal(f.resolveCellDisplay({ value: 'inf' }, 'count').opacity, 1);
    assert.equal(f.resolveCellDisplay({}, 'count').opacity, 0.5);
    assert.deepEqual(f.resolveCellDisplay(null), { text: '--', sampleText: null, opacity: 0.5 });
    assert.equal(f.resolveCellDisplay({}).opacity, 1);
    assert.equal(f.resolveCellDisplay({ value: 26, sample: 3 }).opacity, 0.5);
    f.H2N_APPEARANCE.dimSmallSamples = false;
    assert.equal(f.resolveCellDisplay(null).opacity, 1);
  });
});
