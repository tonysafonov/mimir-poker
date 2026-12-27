import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { H2N_APPEARANCE, H2N_APPEARANCE_DEFAULTS, formatHands, formatNumber, formatPercent, sampleOpacity, setStatAppearance, shouldDim, shouldShowSample, resolveCellDisplay } from '../src/lib/format/h2n.ts';
import { bytes } from '../src/lib/format/number.ts';
import type { StatAppearance } from '../src/lib/config/types.ts';

const DEFAULT_CFG: StatAppearance = {
  one_decimal_below: 10,
  show_99_for_100: true,
  leading_zero: false,
  shorten_amounts: true,
  show_sample_below: 15,
  dim_below: 10,
  vs_user_substitute_above: 50,
  dim_small_samples: true,
  show_vs_user: false,
  show_vs_user_above: 15,
};

afterEach(() => {
  setStatAppearance(DEFAULT_CFG);
});

test('defaults map to the built-in appearance', () => {
  assert.equal(setStatAppearance(DEFAULT_CFG), false);
  assert.equal(H2N_APPEARANCE_DEFAULTS.oneDecimalBelow, 10);
});

test('one_decimal_below moves the decimal window', () => {
  assert.equal(formatPercent(7.46, 100), '7.5');
  setStatAppearance({ ...DEFAULT_CFG, one_decimal_below: 5 });
  assert.equal(formatPercent(7.46, 100), '7');
  assert.equal(formatPercent(4.46, 100), '4.5');
});

test('the legacy show_99_for_100 field has no effect on display', () => {
  assert.equal(setStatAppearance({ ...DEFAULT_CFG, show_99_for_100: false }), false);
  assert.equal(formatPercent(100, 5), '100');
  assert.equal(setStatAppearance({ ...DEFAULT_CFG, show_99_for_100: true }), false);
  assert.equal(formatPercent(100, 5), '100');
});

// Hand2Note's stat appearance (percent and unit-less stats): Leading Zero wins over the
// one-decimal rule for values that round inside (-10, 10): "00" when the value rounds to 0.0,
// one decimal inside (-1, 1), else "0N" / "-0N" of the rounded value.
test('leading zero wins over the one-decimal rule (default threshold 10)', () => {
  setStatAppearance({ ...DEFAULT_CFG, leading_zero: true });
  assert.equal(formatPercent(5.4, 100), '05');
  assert.equal(formatPercent(5.5, 100), '06'); // half to even: 5.5 -> 6
  assert.equal(formatPercent(4.5, 100), '04'); // 4.5 -> 4
  assert.equal(formatPercent(0, 100), '00');
  assert.equal(formatPercent(0.04, 100), '00'); // rounds to 0.0
  assert.equal(formatPercent(0.5, 100), '0.5'); // inside (-1, 1): one decimal
  assert.equal(formatPercent(-0.5, 100), '-0.5');
  assert.equal(formatPercent(-5, 100), '-05');
  assert.equal(formatPercent(9.4, 100), '09');
  assert.equal(formatPercent(9.6, 100), '9.6'); // rounds to 10: not a single digit
  assert.equal(formatPercent(12, 100), '12');
  assert.equal(formatNumber(2.4), '02'); // unit-less values too
  assert.equal(formatPercent(100, 5), '100');
});

test('leading zero off: one decimal below the threshold', () => {
  assert.equal(formatPercent(5.4, 100), '5.4');
  assert.equal(formatPercent(0, 100), '0');
});

// Hand2Note: Count units with Shorten Amounts off print as whole numbers with group separators; a percent
// beyond ±100 is cut to an integer without separators.
test('shorten_amounts off prints counts in full with separators', () => {
  assert.equal(formatHands(12500), '12k');
  setStatAppearance({ ...DEFAULT_CFG, shorten_amounts: false });
  assert.equal(formatHands(12500), '12,500');
  assert.equal(formatHands(44123), '44,123');
  assert.equal(formatHands(999), '999');
  assert.equal(formatPercent(1250.7), '1250');
});

test('sample thresholds', () => {
  assert.equal(shouldShowSample(12), true);
  setStatAppearance({ ...DEFAULT_CFG, show_sample_below: 5, dim_below: 3 });
  assert.equal(shouldShowSample(12), false);
  assert.equal(shouldDim(4), false);
  assert.equal(shouldDim(2), true);
});

test('legacy Vs Hero settings leave the grid unchanged', () => {
  const cell = { cases: 100, opps: 400, vs_user: { cases: 30, opps: 60, sample: 60 } };
  for (const threshold of [0, 1, 50, 100]) {
    assert.equal(setStatAppearance({
      ...DEFAULT_CFG, vs_user_substitute_above: threshold, show_vs_user: true, show_vs_user_above: 1,
    }), false);
    assert.deepEqual(resolveCellDisplay(cell), { text: '25', sampleText: null, opacity: 1 });
  }
});

// Hand2Note draws a small-sample value faded below the dim
// threshold. We don't fade: a factor below 1 means "draw in text-subtle-foreground", 1 = no dim.
test('dim small samples: the factor below the dim threshold', () => {
  assert.equal(sampleOpacity(9), 0.5);
  assert.equal(sampleOpacity(10), 1);
  setStatAppearance({ ...DEFAULT_CFG, dim_small_samples: false });
  assert.equal(H2N_APPEARANCE.dimSmallSamples, false);
  assert.equal(sampleOpacity(3), 1);
});

test('bytes', () => {
  assert.equal(bytes(512), '512 B');
  assert.equal(bytes(1536), '1.5 KB');
  assert.equal(bytes(5 * 1024 * 1024), '5.0 MB');
  assert.equal(bytes(-1), '--');
});
