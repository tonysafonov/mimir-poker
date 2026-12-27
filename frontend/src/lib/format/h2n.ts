/**
 * Stat number formats: the short strings the stat grids show for percents, bb/100, counts,
 * money and samples, plus the live "Stat Appearance" settings those strings read.
 *
 * Everything is pure except the one mutable settings object (`H2N_APPEARANCE`), its version
 * counter and its listeners. Every formatter reads the settings when it is called.
 *
 * Provenance. No rule here has been checked against Hand2Note's output: this module was
 * rewritten from a behaviour description of its previous version (kept outside the repository,
 * cited as "SPEC §n"; `tests/h2n-format-behaviour.test.ts` restates its examples). Each rule is
 * marked either "contract (SPEC §n), not checked against Hand2Note's output" or "not checked
 * against Hand2Note's output: chosen ..." where the description was set aside in this rewrite
 * (edge cases no screen can show, one rounding policy, money on cents).
 */
import type { StatAppearance } from '../config/types';

export interface H2NAppearance {
  showSampleBelow: number;
  dimBelow: number;
  dimSmallSamples: boolean;
  oneDecimalBelow: number;
  leadingZero: boolean;
  shortenAmounts: boolean;
}

/**
 * Defaults of the Stat Appearance settings. Source: the contract's settings table (SPEC §2.1).
 * Not checked against Hand2Note's settings screen on a fresh install.
 */
export const H2N_APPEARANCE_DEFAULTS: Readonly<H2NAppearance> = {
  showSampleBelow: 15,
  dimBelow: 10,
  dimSmallSamples: true,
  oneDecimalBelow: 10,
  leadingZero: false,
  shortenAmounts: true,
};

/** The live settings: one object for the module's lifetime, writable from outside. */
export const H2N_APPEARANCE: H2NAppearance = { ...H2N_APPEARANCE_DEFAULTS };

export const MONEY_SYMBOL = '$';

export type H2NUnits = 'percent' | 'bb100' | 'count';

export type WireNumber = number | 'inf' | '-inf' | null;

export interface H2NCellInput {
  value?: WireNumber;
  sample?: number | null;
  cases?: number;
  opps?: number;
  vs_user?: { value?: WireNumber; sample: number; cases?: number; opps?: number } | null;
}

export interface H2NCellDisplay {
  text: string;
  sampleText: string | null;
  opacity: number;
}

// ── Settings ──

/** Stored (snake_case) setting name -> runtime field. */
const STORED_TO_RUNTIME: ReadonlyArray<readonly [keyof StatAppearance, keyof H2NAppearance]> = [
  ['one_decimal_below', 'oneDecimalBelow'],
  ['leading_zero', 'leadingZero'],
  ['shorten_amounts', 'shortenAmounts'],
  ['show_sample_below', 'showSampleBelow'],
  ['dim_below', 'dimBelow'],
  ['dim_small_samples', 'dimSmallSamples'],
];

const appearanceListeners = new Set<() => void>();
let appearanceVersion = 0;

/**
 * Copies each mapped field of `cfg` that differs from the live value. Returns whether
 * anything changed; on a change the version goes up by one and each listener is called once.
 */
export function setStatAppearance(cfg: StatAppearance): boolean {
  const source = cfg as unknown as Record<string, unknown>;
  const live = H2N_APPEARANCE as unknown as Record<string, unknown>;
  let changed = false;
  for (const [stored, runtime] of STORED_TO_RUNTIME) {
    const next = source[stored];
    if (next !== undefined && next !== live[runtime]) {
      live[runtime] = next;
      changed = true;
    }
  }
  if (changed) {
    appearanceVersion += 1;
    for (const listener of [...appearanceListeners]) listener();
  }
  return changed;
}

/** Registers a change listener; returns the function that removes it. */
export const subscribeStatAppearance = (listener: () => void): (() => void) => {
  appearanceListeners.add(listener);
  return () => {
    appearanceListeners.delete(listener);
  };
};

/** Number of `setStatAppearance` calls that changed something since the module loaded. */
export const getStatAppearanceVersion = (): number => appearanceVersion;

// ── Texts every formatter shares ──

const NO_VALUE = '--';
const INFINITY_SIGN = '∞';

const signedInfinity = (v: number): string => (v > 0 ? INFINITY_SIGN : '-' + INFINITY_SIGN);

/**
 * Whether a number's digits are worth printing: finite and no larger than
 * `Number.MAX_SAFE_INTEGER`. Past that limit neighbouring integers are no longer distinct
 * doubles, so no count, chip or cent amount there is exact.
 */
const isPrintable = (x: number): boolean => Number.isFinite(x) && Math.abs(x) <= Number.MAX_SAFE_INTEGER;

/**
 * Text for a number `isPrintable` refuses. Not checked against Hand2Note's output: chosen
 * that an infinity keeps its sign (`∞` / `-∞`), while NaN and a finite magnitude past the exact
 * range show as no value (`--`): the General API sends a real infinity as `'inf'` and the Reports
 * split's stand-in (the largest double) is read back in lib/reports/format-value.ts, so a huge
 * finite number here can only be a fault and has no digits worth showing.
 */
const unprintableText = (x: number): string => (Number.isNaN(x) || Number.isFinite(x) ? NO_VALUE : signedInfinity(x));

/** A number printed plainly (`invariantString`), or `unprintableText` outside the exact range. */
const plainText = (x: number): string => (isPrintable(x) ? invariantString(x) : unprintableText(x));

// ── Number primitives ──

/**
 * Nearest integer, an exact tie going to the even neighbour (contract, SPEC §3.2). NaN / ±∞
 * come back unchanged; a negative input that rounds to zero gives -0.
 *
 * `Math.round` already gives the nearest integer with ties toward +∞ (and -0 for inputs in
 * [-0.5, 0)); a tie is recognised by the rounded value being exactly half above the input, and
 * then an odd result steps down to its even neighbour. From 2^52 on every double is an integer,
 * `Math.round` returns it unchanged and no tie is possible.
 */
export function roundHalfEvenInt(x: number): number {
  const up = Math.round(x);
  const wasTie = up - x === 0.5;
  return wasTie && up % 2 !== 0 ? up - 1 : up;
}

/**
 * Half-to-even rounding to `digits` decimals on the double product `x * 10**digits`, divided
 * back (contract, SPEC §3.2). Stats use this rule. Monetary amounts use roundAmount.
 */
export function roundHalfEven(x: number, digits = 0): number {
  if (digits === 0) return roundHalfEvenInt(x);
  const unit = 10 ** digits;
  return roundHalfEvenInt(x * unit) / unit;
}

/**
 * Nearest integer, an exact tie going away from zero; the sign is kept, so a negative input that
 * rounds to zero gives -0. NaN / ±∞ come back unchanged.
 */
function roundHalfAwayInt(x: number): number {
  const magnitude = Math.round(Math.abs(x));
  return x < 0 || Object.is(x, -0) ? -magnitude : magnitude;
}

/**
 * An amount (money, blinds, hand-row chips) rounded to `digits` decimals, cents by default: the
 * integer nearest to the double product `x * 10**digits`, an exact tie going away from zero, then
 * divided back; an overflowing product gives ±∞ (contract, SPEC §3.3; tests/h2n-units.test.ts
 * states it as the amount rounding of the stat units Hand2Note shows).
 */
export function roundAmount(x: number, digits = 2): number {
  if (digits === 0) return roundHalfAwayInt(x);
  const unit = 10 ** digits;
  return roundHalfAwayInt(x * unit) / unit;
}

/** `String(x)`, except negative zero prints `-0` (contract, SPEC §3.1). */
export function invariantString(x: number): string {
  return Object.is(x, -0) ? '-0' : String(x);
}

/** Multiply first to keep midpoints exact, as in the range popup (23/40 = 57.5%). */
export function actionPercent(cases: number, opps: number): number {
  return (cases * 100) / opps;
}

// ── Shortening ──
//
// A shortened number is shown in one of three units, thousands apart: plain, `k`, `m` (there is
// none above `m`). The unit is first picked from the magnitude; the quotient is rounded to the
// decimals that unit allows; and when the rounded digits reach the next unit's size they are
// shown in that unit instead (`climb`).
//
// The unit sizes and decimals are the contract's (SPEC §5.1 / §5.3), not checked against
// Hand2Note's output. The climb is not checked against Hand2Note's output: chosen, so that a
// value never prints as `1000k` (999 999 -> `1m`) and an amount never as `10000` (9 999.5 -> `10k`).

const SUFFIXES = ['', 'k', 'm'] as const;
const TOP_POWER = SUFFIXES.length - 1;

/** Digits before the decimal point of a magnitude (1 for anything below 10). */
function integerDigits(magnitude: number): number {
  let digits = 1;
  while (magnitude >= 10 ** digits) digits += 1;
  return digits;
}

/** How a family of numbers (counts, amounts) is shown in each unit. */
interface UnitRules {
  /** Decimals of the quotient `q` (its magnitude) in unit `power` (0 plain, 1 `k`, 2 `m`). */
  decimals(power: number, q: number): number;
  /** Whether rounded digits of this magnitude still belong in unit `power`. */
  fits(power: number, rounded: number): boolean;
}

/** `x` shown from unit `power` upward: the first unit its rounded digits fit, the top at last. */
function climb(x: number, power: number, rules: UnitRules): string {
  for (let p = power; ; p += 1) {
    const q = x / 1000 ** p;
    const rounded = roundHalfEven(q, rules.decimals(p, Math.abs(q)));
    if (p === TOP_POWER || rules.fits(p, Math.abs(rounded))) return invariantString(rounded) + SUFFIXES[p];
  }
}

/**
 * Counts (contract, SPEC §5.1; not checked against Hand2Note's output): a whole number below
 * 1 000; in `k` and `m` one decimal while the quotient is a single digit, none from 10 on
 * (1250 -> `1.2k`, 44 500 -> `44k`, 1 234 567 -> `1.2m`, 12 345 678 -> `12m`).
 */
const COUNT_RULES: UnitRules = {
  decimals: (power, q) => (power > 0 && q < 10 ? 1 : 0),
  fits: (_power, rounded) => rounded < 1000,
};

const countPower = (magnitude: number): number => (magnitude < 1e3 ? 0 : magnitude < 1e6 ? 1 : 2);

/**
 * Amounts from 100 on (contract, SPEC §5.3; not checked against Hand2Note's output): plain
 * with four significant digits up to 10 000 (100.25 -> `100.2`, 1234.5 -> `1234`), then `k` with
 * three (12 345.678 -> `12.3k`, 123 456 -> `123k`), then `m` with two decimals below 10m and
 * none from there (1 234 567 -> `1.23m`, 12 345 678 -> `12m`).
 */
const AMOUNT_RULES: UnitRules = {
  decimals: (power, q) => {
    if (power === 2) return q < 10 ? 2 : 0;
    const significant = power === 0 ? 4 : 3;
    return Math.max(0, significant - integerDigits(q));
  },
  fits: (power, rounded) => rounded < (power === 0 ? 1e4 : 1000),
};

/**
 * Whether an amount between 1 000 and 10 000 is shown in `k`: a whole number of hundreds, to the
 * cent (contract, SPEC §5.3: 1300 -> `1.3k`, 1250 -> `1250`; not checked against Hand2Note's
 * output). Judged on whole cents, so an amount within half a cent of a whole hundred counts as one.
 */
const isWholeHundreds = (magnitude: number): boolean => toCents(magnitude) % 10_000 === 0;

function amountPower(magnitude: number): number {
  if (magnitude >= 1e6) return 2;
  if (magnitude >= 1e4) return 1;
  return magnitude >= 1e3 && isWholeHundreds(magnitude) ? 1 : 0;
}

const groupedWhole = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

/**
 * A count as a whole number: cut toward zero, a zero always `0`, never `-0` (contract, SPEC §5.1;
 * tests/session-type.test.ts and tests/stat-appearance.test.ts state it as Hand2Note's Count and
 * Chips units: hands / h 61.9 -> `61`, chips -801.7 -> `-801`).
 */
const wholeCount = (value: number): number => Math.trunc(value) + 0;

/** A count shortened with `k` / `m` whatever the setting, cut to a whole number first (`wholeCount`). */
export function shortenAlways(value: number): string {
  if (!isPrintable(value)) return unprintableText(value);
  const count = wholeCount(value);
  return climb(count, countPower(Math.abs(count)), COUNT_RULES);
}

/** A count: shortened when Shorten Amounts is on, else whole with `,` groups (SPEC §5.2). */
export function shortenCount(value: number): string {
  if (H2N_APPEARANCE.shortenAmounts) return shortenAlways(value);
  if (!isPrintable(value)) return unprintableText(value);
  return groupedWhole.format(wholeCount(value));
}

/** An amount shortened with `k` / `m` whatever the setting; below 100 printed unchanged (SPEC §5.3). */
export function shortenAmountAlways(amount: number): string {
  if (!isPrintable(amount)) return unprintableText(amount);
  const magnitude = Math.abs(amount);
  if (magnitude < 100) return invariantString(amount);
  return climb(amount, amountPower(magnitude), AMOUNT_RULES);
}

/** An amount: shortened when Shorten Amounts is on, else printed plainly. */
export function shortenAmount(amount: number): string {
  return H2N_APPEARANCE.shortenAmounts ? shortenAmountAlways(amount) : plainText(amount);
}

// ── Leading zero ──

/**
 * The `05` look, defined only for a value whose whole rounding (half-to-even) has one digit;
 * `null` for any other value (NaN included).
 *
 * The value is rendered as the Leading zero mode shows it: below 1 in magnitude to one decimal,
 * else whole. A rendered whole number gets one zero before its digit, the sign taken from the
 * rendered number (5.4 -> `05`, -5 -> `-05`, 0.05 renders 0 -> `00`); a rendered fraction is
 * left as is (0.5 -> `0.5`, -0.75 -> `-0.8`). Contract for the mode (SPEC §4.1); not checked
 * against Hand2Note's output: chosen that padding follows the rendered number, so 0.995
 * (rendered 1) prints `01` like 1 does.
 */
function padSingleDigit(value: number): string | null {
  if (!(Math.abs(roundHalfEvenInt(value)) < 10)) return null;
  const shown = Math.abs(value) < 1 ? roundHalfEven(value, 1) : roundHalfEvenInt(value);
  const sign = shown < 0 ? '-' : '';
  const digits = invariantString(Math.abs(shown));
  return Number.isInteger(shown) ? sign + '0' + digits : sign + digits;
}

/**
 * `05` for a value whose whole rounding has one digit (see `padSingleDigit`). Outside that
 * domain the value is returned unpadded, rounded to a whole number. Not checked against
 * Hand2Note's output: chosen (10 -> `10`, 999.5 -> `1000`, NaN -> `--`).
 */
export function withLeadingZero(value: number): string {
  return padSingleDigit(value) ?? plainText(roundHalfEvenInt(value));
}

// ── Formatters ──

const isMissing = (v: number | null | undefined): v is null | undefined =>
  v === null || v === undefined || Number.isNaN(v);

// Display rules and boundary examples: docs/specs/STATS-GRID.md.
// The unitless scale also carries ratios such as aggression. Above 100 in
// magnitude, retain whole units. Plain ratios never use grouping separators.
function largeRatio(value: number): string {
  const whole = Math.trunc(value);
  return H2N_APPEARANCE.shortenAmounts ? shortenAlways(whole) : plainText(whole);
}

// Leading zero is a separate way to show single digits. A value that
// rounds to two digits (e.g. 9.5) still uses the configured precision.
function boundedNumber(value: number): string {
  const { leadingZero, oneDecimalBelow } = H2N_APPEARANCE;
  const padded = leadingZero ? padSingleDigit(value) : null;
  const digits = Math.abs(value) < oneDecimalBelow ? 1 : 0;
  return padded ?? invariantString(roundHalfEven(value, digits));
}

export function formatNumber(value: number | null | undefined): string {
  if (isMissing(value)) return NO_VALUE;
  if (!Number.isFinite(value)) return signedInfinity(value);
  return Math.abs(value) <= 100 ? boundedNumber(value) : largeRatio(value);
}

// A report can divide before multiplying by 100. Reconcile machine noise
// around hundredths (all ties for whole numbers and tenths lie there).
// Keep ratios outside the percentage scale exact until truncation.
function stablePercent(value: number): number {
  if (Math.abs(value) > 100) return value;
  const hundredth = Math.round(value * 100) / 100;
  return Math.abs(value - hundredth) <= Number.EPSILON * Math.abs(value) ? hundredth : value;
}

/** No opportunities means no percentage, even if the payload supplies a value. */
export function formatPercent(value: number | null | undefined, sample: number | null = null): string {
  if (sample === 0 || isMissing(value)) return NO_VALUE;
  return formatNumber(stablePercent(value));
}

/**
 * bb/100 or bb/hand (contract, SPEC §4.3; not checked against Hand2Note's output): two
 * decimals below 1 in magnitude, one below 10, else a whole amount through `shortenAmount`.
 */
export function formatBb100(value: number | null | undefined): string {
  if (isMissing(value)) return NO_VALUE;
  if (!Number.isFinite(value)) return signedInfinity(value);
  const magnitude = Math.abs(value);
  if (magnitude < 1) return invariantString(roundHalfEven(value, 2));
  if (magnitude < 10) return invariantString(roundHalfEven(value, 1));
  return shortenAmount(roundHalfEvenInt(value));
}

/** Counts (hands, chips): `--` for no value, `∞` for infinity, else `shortenCount`. */
function formatCount(value: number | null | undefined): string {
  if (isMissing(value)) return NO_VALUE;
  if (!Number.isFinite(value)) return signedInfinity(value);
  return shortenCount(value);
}

export function formatHands(count: number | null | undefined): string {
  return formatCount(count);
}

/** Tournament chips as a money stat: same as a count. */
export function formatChips(value: number | null | undefined): string {
  return formatCount(value);
}

/** Whole cents of an amount, rounded once as `roundAmount` rounds (an exact tie away from zero). */
const toCents = (amount: number): number => roundHalfAwayInt(amount * 100);

/**
 * Money in full from whole cents: grouped whole units, then `.cc` unless the cents make a whole
 * number; zero cents (either sign) print `0`. Not checked against Hand2Note's output: chosen
 * to decide on integer cents (0.5 -> `0.50`, -1250 -> `-1,250`, -12 345.678 -> `-12,345.68`).
 */
function fullMoney(cents: number): string {
  if (cents === 0) return '0';
  const sign = cents < 0 ? '-' : '';
  const magnitude = Math.abs(cents);
  const rest = magnitude % 100;
  const units = groupedWhole.format((magnitude - rest) / 100);
  return sign + units + (rest === 0 ? '' : '.' + String(rest).padStart(2, '0'));
}

/**
 * Money in the grids: `$` before the amount (and before its sign), the amount in cents
 * (contract for the symbol and shortening, SPEC §4.5; not checked against Hand2Note's output).
 */
export function formatMoney(value: number | null | undefined): string {
  if (isMissing(value)) return NO_VALUE;
  if (!Number.isFinite(value)) return signedInfinity(value);
  const cents = toCents(value);
  if (!isPrintable(cents)) return unprintableText(value);
  return MONEY_SYMBOL + (H2N_APPEARANCE.shortenAmounts ? shortenAmountAlways(cents / 100) : fullMoney(cents));
}

/** Amounts in big blinds: cents, shortened when Shorten Amounts is on, no symbol (SPEC §4.6). */
export function formatBlinds(value: number | null | undefined): string {
  if (isMissing(value)) return NO_VALUE;
  if (!Number.isFinite(value)) return signedInfinity(value);
  const amount = roundAmount(value, 2);
  return isPrintable(amount) ? shortenAmount(amount) : unprintableText(value);
}

/**
 * Hand-row amount, always shortened (SPEC §4.7): `''` for no value (also for a number outside
 * the exact range), `∞` for infinity, else the amount rounded to `digits` decimals, shortened,
 * then `suffix`.
 */
function handRowAmount(value: number | null | undefined, digits: number, suffix: string): string {
  if (isMissing(value)) return '';
  if (!Number.isFinite(value)) return signedInfinity(value);
  const amount = roundAmount(value, digits);
  return isPrintable(amount) ? shortenAmountAlways(amount) + suffix : '';
}

/** Hand-row chips: whole chips, always shortened. */
export function formatHandChips(value: number | null | undefined): string {
  return handRowAmount(value, 0, '');
}

/** Hand-row money: cents, always shortened, `$` after the amount. */
export function formatHandMoney(value: number | null | undefined): string {
  return handRowAmount(value, 2, MONEY_SYMBOL);
}

export function formatHandAmount(value: number | null | undefined, chips: boolean): string {
  return chips ? formatHandChips(value) : formatHandMoney(value);
}

/** A stat value by its units: bb100 (sample 0 = no value), count (sample ignored), or percent. */
export function formatStatValue(
  value: number | null | undefined,
  units: H2NUnits,
  sample: number | null = null,
): string {
  switch (units) {
    case 'bb100':
      return sample === 0 ? NO_VALUE : formatBb100(value);
    case 'count':
      return formatHands(value);
    default:
      return formatPercent(value, sample);
  }
}

// ── Sample display ──

/**
 * Opacity that marks a dimmed value. Not checked against Hand2Note's output: the value one
 * half is the `sampleOpacity` contract (SPEC §6). It is a marker, not a fade: per the
 * StatAppearance setting's note the screens draw a dimmed value in the subtle text level of the
 * design tokens.
 */
const DIMMED_OPACITY = 0.5;

const isPresent = (s: number | null | undefined): s is number => s !== null && s !== undefined;

/** The small sample number is shown when 0 < sample < Show Sample Below (SPEC §6). */
export function shouldShowSample(sample: number | null | undefined): boolean {
  return isPresent(sample) && sample > 0 && sample < H2N_APPEARANCE.showSampleBelow;
}

/** A value is dimmed when its sample is below Dim Below (SPEC §6). */
export function shouldDim(sample: number | null | undefined): boolean {
  return isPresent(sample) && sample < H2N_APPEARANCE.dimBelow;
}

/** The dimmed marker for a dimmed value (when dimming is on), else 1. */
export function sampleOpacity(sample: number | null | undefined): number {
  return H2N_APPEARANCE.dimSmallSamples && shouldDim(sample) ? DIMMED_OPACITY : 1;
}

// ── Cells ──

/** API number: `'inf'` / `'-inf'` as infinities, missing as NaN. */
export function wireToNumber(v: WireNumber | undefined): number {
  if (v === 'inf') return Infinity;
  if (v === '-inf') return -Infinity;
  if (v === null || v === undefined) return NaN;
  return v;
}

/** A cell's number: cases / opps when both are given, else its value. */
export function cellNumber(input: { value?: WireNumber; cases?: number; opps?: number }): number {
  if (typeof input.cases === 'number' && typeof input.opps === 'number') {
    return actionPercent(input.cases, input.opps);
  }
  return wireToNumber(input.value);
}

/** A display without a sample line, dimmed as a sample of `dimSample` would be. */
const withoutSample = (text: string, dimSample: number): H2NCellDisplay => ({
  text,
  sampleText: null,
  opacity: sampleOpacity(dimSample),
});

/**
 * The grid always shows the overall figure. Against-Hero counts belong in the tooltip and detail.
 *
 * No input shows `--`, dimmed as a sample of 0. A count cell has no sample of its own: its number
 * is dimmed as a sample would be, NaN read as 0 (contract, SPEC §7.2; tests/h2n-format.test.ts
 * states it as Hand2Note's: a Hands cell is dimmed below Dim Below hands).
 */
export function resolveCellDisplay(
  input: H2NCellInput | null | undefined,
  units: H2NUnits = 'percent',
): H2NCellDisplay {
  if (input === null || input === undefined) return withoutSample(NO_VALUE, 0);
  if (units === 'count') {
    const count = cellNumber(input);
    return withoutSample(formatHands(count), Number.isNaN(count) ? 0 : count);
  }
  const sample = input.sample === undefined ? input.opps ?? null : input.sample;
  return {
    text: formatStatValue(cellNumber(input), units, sample),
    sampleText: shouldShowSample(sample) ? String(sample) : null,
    opacity: sampleOpacity(sample),
  };
}
