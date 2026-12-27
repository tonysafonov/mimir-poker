/**
 * Behaviour of the number-shortening functions (hand counts, amounts) and the culture-invariant
 * number-to-string conversion, written from their observable outputs.
 *
 * Run: cd frontend && npx tsx --test tests/number-shortening-behaviour.test.ts
 */
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import {
  H2N_APPEARANCE,
  H2N_APPEARANCE_DEFAULTS,
  invariantString,
  shortenAlways,
  shortenAmountAlways,
} from '../src/lib/format/h2n.ts';
import { invariantString as invariantFromIndex, shortenAlways as shortenFromIndex } from '../src/lib/format/index.ts';

afterEach(() => {
  Object.assign(H2N_APPEARANCE, H2N_APPEARANCE_DEFAULTS);
});

// ── invariantString ───────────────────────────────────────────────

test('a number prints in its shortest round-trip form without trailing zeros', () => {
  assert.equal(invariantString(123.456), '123.456');
  assert.equal(invariantString(1.5), '1.5');
  assert.equal(invariantString(20), '20');
  assert.equal(invariantString(-5), '-5');
  assert.equal(invariantString(0.1 + 0.2), '0.30000000000000004');
});

test('negative zero prints with its sign, positive zero without', () => {
  assert.equal(invariantString(-0), '-0');
  assert.equal(invariantString(0), '0');
});

test('very large and very small magnitudes use exponent notation', () => {
  assert.equal(invariantString(1e21), '1e+21');
  assert.equal(invariantString(1e-7), '1e-7');
  assert.equal(invariantString(0.000001), '0.000001');
  assert.equal(invariantString(1e20), '100000000000000000000');
});

test('non-finite numbers print by name', () => {
  assert.equal(invariantString(NaN), 'NaN');
  assert.equal(invariantString(Infinity), 'Infinity');
  assert.equal(invariantString(-Infinity), '-Infinity');
});

// ── shortenAlways (whole-number counts) ───────────────────────────

test('counts below a thousand print as whole numbers, cut toward zero', () => {
  assert.equal(shortenAlways(0), '0');
  assert.equal(shortenAlways(999), '999');
  assert.equal(shortenAlways(999.99), '999');
  assert.equal(shortenAlways(-999.99), '-999');
  assert.equal(shortenAlways(42.7), '42');
});

test('a count that cuts to zero prints "0", never "-0"', () => {
  assert.equal(shortenAlways(-0), '0');
  assert.equal(shortenAlways(-0.9), '0');
  assert.equal(shortenAlways(0.9), '0');
});

test('thousands below ten thousand get one decimal and a "k"', () => {
  assert.equal(shortenAlways(1000), '1k');
  assert.equal(shortenAlways(1051), '1.1k');
  assert.equal(shortenAlways(9949), '9.9k');
  assert.equal(shortenAlways(-1000), '-1k');
});

test('one-decimal thousands round an exact half to the even digit', () => {
  assert.equal(shortenAlways(1050), '1k');
  assert.equal(shortenAlways(1250), '1.2k');
  assert.equal(shortenAlways(1350), '1.4k');
  assert.equal(shortenAlways(-1250), '-1.2k');
  assert.equal(shortenAlways(-1350), '-1.4k');
});

test('the decimal of a count is cut before shortening', () => {
  assert.equal(shortenAlways(1050.9), '1k');
  assert.equal(shortenAlways(44_500.99), '44k');
});

test('a count close to ten thousand rounds up to "10k"', () => {
  assert.equal(shortenAlways(9950), '10k');
  assert.equal(shortenAlways(9999), '10k');
});

test('ten thousand up to a million prints whole thousands, halves to even', () => {
  assert.equal(shortenAlways(10_000), '10k');
  assert.equal(shortenAlways(44_499), '44k');
  assert.equal(shortenAlways(44_500), '44k');
  assert.equal(shortenAlways(45_500), '46k');
  assert.equal(shortenAlways(99_999), '100k');
});

// Not checked against Hand2Note's output: digits that round up to the next unit are shown in it.
test('a count that rounds to a thousand thousands prints "1m"', () => {
  assert.equal(shortenAlways(999_499), '999k');
  assert.equal(shortenAlways(999_500), '1m');
  assert.equal(shortenAlways(999_999), '1m');
});

test('millions below ten million get one decimal and an "m"', () => {
  assert.equal(shortenAlways(1_000_000), '1m');
  assert.equal(shortenAlways(1_050_000), '1m');
  assert.equal(shortenAlways(1_250_000), '1.2m');
  assert.equal(shortenAlways(2_500_000), '2.5m');
  assert.equal(shortenAlways(9_950_000), '10m');
});

test('ten million and above print whole millions, halves to even', () => {
  assert.equal(shortenAlways(10_000_000), '10m');
  assert.equal(shortenAlways(12_500_000), '12m');
  assert.equal(shortenAlways(13_500_000), '14m');
  assert.equal(shortenAlways(-13_500_000), '-14m');
});

test('there is no unit above "m"', () => {
  assert.equal(shortenAlways(2e9), '2000m');
  assert.equal(shortenAlways(1e15), '1000000000m');
});

test('count shortening ignores the Shorten Amounts setting', () => {
  H2N_APPEARANCE.shortenAmounts = false;
  assert.equal(shortenAlways(44_123), '44k');
});

test('the format index re-exports the same functions', () => {
  assert.equal(shortenFromIndex(1250), '1.2k');
  assert.equal(invariantFromIndex(-0), '-0');
});

// ── shortenAmountAlways (amounts with decimals) ───────────────────

test('amounts below a hundred print unchanged, all decimals kept', () => {
  assert.equal(shortenAmountAlways(99.99), '99.99');
  assert.equal(shortenAmountAlways(99.999999), '99.999999');
  assert.equal(shortenAmountAlways(-99.5), '-99.5');
  assert.equal(shortenAmountAlways(0), '0');
});

test('a negative zero amount keeps its sign', () => {
  assert.equal(shortenAmountAlways(-0), '-0');
});

test('amounts from a hundred to a thousand get at most one decimal, halves to even', () => {
  assert.equal(shortenAmountAlways(100), '100');
  assert.equal(shortenAmountAlways(999.94), '999.9');
  assert.equal(shortenAmountAlways(100.15), '100.2');
  assert.equal(shortenAmountAlways(100.25), '100.2');
  assert.equal(shortenAmountAlways(-100.25), '-100.2');
});

test('an amount just under a thousand can round to "1000" without a "k"', () => {
  assert.equal(shortenAmountAlways(999.95), '1000');
  assert.equal(shortenAmountAlways(999.99), '1000');
});

test('thousands below ten thousand use "k" only for whole hundreds', () => {
  assert.equal(shortenAmountAlways(1000), '1k');
  assert.equal(shortenAmountAlways(1200), '1.2k');
  assert.equal(shortenAmountAlways(1300), '1.3k');
  assert.equal(shortenAmountAlways(9900), '9.9k');
  assert.equal(shortenAmountAlways(-1300), '-1.3k');
});

test('other thousands print as the nearest whole number, halves to even', () => {
  assert.equal(shortenAmountAlways(1234), '1234');
  assert.equal(shortenAmountAlways(1250), '1250');
  assert.equal(shortenAmountAlways(1234.5), '1234');
  assert.equal(shortenAmountAlways(1235.5), '1236');
  assert.equal(shortenAmountAlways(-1234.5), '-1234');
  assert.equal(shortenAmountAlways(9950), '9950');
});

// Not checked against Hand2Note's output: an amount that rounds to 10 000 is shown in "k".
test('a whole-number amount that rounds up to ten thousand prints "10k"', () => {
  assert.equal(shortenAmountAlways(9999.4), '9999');
  assert.equal(shortenAmountAlways(9999.5), '10k');
});

// Not checked against Hand2Note's output: an amount within half a cent of a whole hundred counts
// as one (decided on integer cents), on both sides of it.
test('the whole-hundred test is decided on whole cents', () => {
  assert.equal(shortenAmountAlways(1300.00001), '1.3k');
  assert.equal(shortenAmountAlways(-1300.00001), '-1.3k');
  assert.equal(shortenAmountAlways(1299.99999), '1.3k');
  assert.equal(shortenAmountAlways(-1299.99999), '-1.3k');
  assert.equal(shortenAmountAlways(1300.004), '1.3k');
  assert.equal(shortenAmountAlways(1300.01), '1300');
  assert.equal(shortenAmountAlways(1299.99), '1300');
});

test('ten thousand up to a hundred thousand get one decimal and a "k"', () => {
  assert.equal(shortenAmountAlways(10_000), '10k');
  assert.equal(shortenAmountAlways(12_345), '12.3k');
  assert.equal(shortenAmountAlways(12_250), '12.2k');
  assert.equal(shortenAmountAlways(-25_500), '-25.5k');
  assert.equal(shortenAmountAlways(99_950), '100k');
});

test('a hundred thousand up to a million print whole thousands', () => {
  assert.equal(shortenAmountAlways(100_000), '100k');
  assert.equal(shortenAmountAlways(100_500), '100k');
  assert.equal(shortenAmountAlways(101_500), '102k');
  assert.equal(shortenAmountAlways(999_500), '1m');
});

test('millions below ten million get up to two decimals and an "m"', () => {
  assert.equal(shortenAmountAlways(1_000_000), '1m');
  assert.equal(shortenAmountAlways(1_234_567), '1.23m');
  assert.equal(shortenAmountAlways(1_235_000), '1.24m');
  assert.equal(shortenAmountAlways(9_995_000), '9.99m');
  assert.equal(shortenAmountAlways(9_999_999), '10m');
});

test('two-decimal millions round the double that the division produces', () => {
  // 1.245 x 100 lands just above 124.5 and 1.005 x 100 just below 100.5.
  assert.equal(shortenAmountAlways(1_245_000), '1.25m');
  assert.equal(shortenAmountAlways(1_005_000), '1m');
});

test('ten million and above print whole millions, halves to even', () => {
  assert.equal(shortenAmountAlways(10_000_000), '10m');
  assert.equal(shortenAmountAlways(12_500_000), '12m');
  assert.equal(shortenAmountAlways(-13_500_000), '-14m');
});

test('amount shortening ignores the Shorten Amounts setting', () => {
  H2N_APPEARANCE.shortenAmounts = false;
  assert.equal(shortenAmountAlways(25_500), '25.5k');
});

// Not checked against Hand2Note's output: an infinity keeps its sign, NaN and magnitudes past
// Number.MAX_SAFE_INTEGER show as no value.
test('numbers without exact digits print as infinity or no value', () => {
  assert.equal(shortenAmountAlways(NaN), '--');
  assert.equal(shortenAmountAlways(Infinity), '∞');
  assert.equal(shortenAlways(-Infinity), '-∞');
  assert.equal(shortenAlways(NaN), '--');
  assert.equal(shortenAlways(2 ** 60), '--');
  assert.equal(shortenAmountAlways(-Number.MAX_VALUE), '--');
});
