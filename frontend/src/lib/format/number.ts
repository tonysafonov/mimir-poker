/**
 * App-wide number formatting. One rounding rule everywhere: banker's rounding
 * (half to even, see `roundHalfEven`), never `toFixed` on a raw double.
 * Sign glyphs match the old page-local helpers: ASCII "-" and "+".
 */

import { intlLocale, pluralWord, t } from '@/lib/i18n';
import { roundHalfEven, shortenCount } from './h2n';

/** Fixed `digits` decimals, banker's rounding. Never prints "-0.0": a negative that rounds to zero prints unsigned. */
export function fixed(value: number, digits = 0): string {
  if (!Number.isFinite(value)) return String(value);
  const r = roundHalfEven(value, digits);
  return (r === 0 ? 0 : r).toFixed(digits);
}

const GROUPED = new Intl.NumberFormat(intlLocale(), { maximumFractionDigits: 0 });

/** Whole number with thousands separators: grouped(1234567) -> "1,234,567". */
export function grouped(value: number): string {
  return Number.isFinite(value) ? GROUPED.format(value) : String(value);
}

/** `fixed` with trailing zeros stripped: 6.00 -> "6", 3.50 -> "3.5". */
export function trimmed(value: number, digits = 1): string {
  const s = fixed(value, digits);
  return s.includes('.') ? s.replace(/\.?0+$/, '') : s;
}

/** Percent with a "%" sign: pct(12.34) -> "12.3%". */
export function pct(value: number, digits = 1): string {
  return `${fixed(value, digits)}%`;
}

/**
 * Decimals for a share shown with its 95% interval (the Field tab's blocks): whole points; one
 * decimal under 1%, under 10% with an interval narrower than 10 points (a well-read small share,
 * as the field table writes it), or when the interval's ends would round to one number. So a real
 * but small share never reads "0% [0–0]" and a tight interval never reads "[9–9]"; a thin small
 * share keeps whole points ("7% [1–31]").
 */
export function shareDigits(value: number, band?: readonly [number, number] | null): 0 | 1 {
  if (Math.abs(value) < 1) return 1;
  if (Math.abs(value) < 10 && band && band[1] - band[0] < 10) return 1;
  if (band && fixed(band[0], 0) === fixed(band[1], 0)) return 1;
  return 0;
}

/** A share and its interval in one rounding: { text: "0.2%", band: "[0.1–0.3]" }; band null without one. */
export function shareWithBand(value: number, band: readonly [number, number] | null): { text: string; band: string | null } {
  const d = shareDigits(value, band);
  return { text: pct(value, d), band: band ? `[${fixed(band[0], d)}–${fixed(band[1], d)}]` : null };
}

/** Big-blind amount without unit, trailing zeros stripped: bb(6) -> "6", bb(3.5) -> "3.5". */
export function bb(value: number, digits = 2): string {
  return trimmed(value, digits);
}

/** Win rate in bb/100, always two decimals: "1.20". */
export function bb100(value: number): string {
  return fixed(value, 2);
}

/** Dollar amount: usd(-3.5) -> "-$3.50". */
export function usd(value: number, digits = 2): string {
  const s = fixed(Math.abs(value), digits);
  return `${Number(s) === 0 || value >= 0 ? '' : '-'}$${s}`;
}

/** Like `usd` with an explicit "+" on positives: "+$3.50", "-$3.50", "$0.00". */
export function signedUsd(value: number, digits = 2): string {
  const s = usd(value, digits);
  return value > 0 && Number(fixed(value, digits)) !== 0 ? `+${s}` : s;
}

/**
 * Dollar amount with thousands separators: usdGrouped(-1267.28) -> "-$1,267.28". Mimir Poker's own
 * screens (Home); the Hand2Note-compatible screens keep their own money rules (`formatMoney`). The
 * decimal point stays a dot in every language, the grouping follows it (`grouped`).
 */
export function usdGrouped(value: number, digits = 2): string {
  const s = fixed(Math.abs(value), digits);
  return `${Number(s) === 0 || value >= 0 ? '' : '-'}$${groupWhole(s)}`;
}

/** `usdGrouped` with an explicit "+" on positives: "+$1,267.28", "-$3.50", "$0.00". */
export function signedUsdGrouped(value: number, digits = 2): string {
  const s = usdGrouped(value, digits);
  return value > 0 && Number(fixed(value, digits)) !== 0 ? `+${s}` : s;
}

/** Symbols of the currencies money is entered or played in (the Money tab); others print their code. */
const CURRENCY_SYMBOLS: Readonly<Record<string, string>> = { USD: '$', EUR: '€', GBP: '£', CAD: 'C$', CNY: '¥', INR: '₹' };

export function cashSymbol(currency = 'USD'): string {
  return CURRENCY_SYMBOLS[currency] ?? currency;
}

export function stakesCurrency(stakes?: string | null): string {
  return stakes?.startsWith('€') ? 'EUR' : stakes?.startsWith('£') ? 'GBP' : 'USD';
}

/** `usdGrouped` in a currency: moneyGrouped(-3.5, 'EUR') -> "-€3.50"; an unknown code -> "-3.50 XYZ". */
export function moneyGrouped(value: number, currency = 'USD', digits = 2): string {
  const s = usdGrouped(value, digits);
  const sym = CURRENCY_SYMBOLS[currency];
  return sym !== undefined ? s.replace('$', sym) : `${s.replace('$', '')} ${currency}`;
}

/** `moneyGrouped` with an explicit "+" on positives: "+€1,267.28". */
export function signedMoneyGrouped(value: number, currency = 'USD', digits = 2): string {
  const s = moneyGrouped(value, currency, digits);
  return value > 0 && Number(fixed(value, digits)) !== 0 ? `+${s}` : s;
}

/** `signed` with thousands separators: signedGrouped(-3636.84) -> "-3,636.8", "+12.0", "0.0". */
export function signedGrouped(value: number, digits = 1): string {
  const s = fixed(Math.abs(value), digits);
  const sign = Number(s) === 0 ? '' : value > 0 ? '+' : '-';
  return `${sign}${groupWhole(s)}`;
}

/** "1267.28" -> "1,267.28": separators in the whole part of an unsigned fixed string. */
function groupWhole(s: string): string {
  const [whole, frac] = s.split('.');
  return `${grouped(Number(whole))}${frac === undefined ? '' : `.${frac}`}`;
}

/** Signed number with `digits` decimals: "+1.2", "-1.2", "0.0" (zero is unsigned). */
export function signed(value: number, digits = 1): string {
  const s = fixed(value, digits);
  return Number(s) > 0 ? `+${s}` : s;
}

/** Signed bb amount, `digits` decimals: signedBb(3.25) -> "+3.2". */
export function signedBb(value: number, digits = 1): string {
  return signed(value, digits);
}

/** Hand/opportunity count with k/m shortening: 999, 1.2k, 44k, 2.5m. */
export function count(n: number): string {
  return shortenCount(n);
}

/** The noun for a count: plural(1, 'hand') -> "hand", plural(2, 'hand') -> "hands" (also 0 and 1.2k). */
export function plural(n: number, one: string, many = `${one}s`): string {
  return pluralWord(n, one, many);
}

/** A hand count with its noun: "1 hand", "999 hands", "1.2k hands" (`fmt` formats the number, default `count`). */
export function handCount(n: number, fmt: (n: number) => string = count): string {
  return `${fmt(n)} ${plural(n, 'hand')}`;
}

/** Difference b - a, signed, `digits` decimals ("+1.5", "-0.3", "0.0"). */
export function delta(a: number, b: number, digits = 1): string {
  return signed(b - a, digits);
}

export type MoneyTone = 'pos' | 'neg' | 'zero';

/**
 * Colour tone of a money / win-rate value. Zero rule: a value that would
 * display as zero (|v| < half a display unit, i.e. 0.5 * 10^-digits; half a
 * cent for the default 2 digits) is 'zero'; so is NaN. Pass the number of
 * decimals the value is shown with.
 */
export function moneyTone(v: number, digits = 2): MoneyTone {
  if (!Number.isFinite(v)) return 'zero';
  const half = 0.5 * 10 ** -digits;
  if (Math.abs(v) < half) return 'zero';
  return v > 0 ? 'pos' : 'neg';
}

/** Tailwind class for a tone (tokens defined in index.css). */
export function toneClass(tone: MoneyTone): string {
  return tone === 'pos' ? 'text-money-pos' : tone === 'neg' ? 'text-money-neg' : 'text-money-zero';
}

/** Shorthand: toneClass(moneyTone(v, digits)). */
export function moneyClass(v: number, digits = 2): string {
  return toneClass(moneyTone(v, digits));
}

/**
 * Colour of a winnings value the Hand2Note way (Reports, Sessions, hands lists): above zero is
 * positive, anything else negative, zero and a missing value ("--") included. Hand2Note has no
 * neutral state here, unlike `moneyTone`.
 */
export function winningsTone(v: number | null | undefined): 'pos' | 'neg' {
  return typeof v === 'number' && v > 1e-6 ? 'pos' : 'neg';
}

/**
 * Colour of the General screen's Win Rate cells, as Hand2Note shows a cash win rate: 0 and
 * anything above -0.01 is positive, the rest negative. No value: no colour (null).
 */
export function winRateTone(v: number): 'pos' | 'neg' | null {
  if (!Number.isFinite(v)) return null;
  return v > -0.01 ? 'pos' : 'neg';
}

/** bb amount with unit: bbUnits(12.34) -> "12.3 BB". */
export function bbUnits(value: number, digits = 1): string {
  return `${fixed(value, digits)} BB`;
}

/** Duration in seconds as "2h 13m", "13m", "0m" (minutes rounded down), in the interface language. */
export function duration(seconds: number): string {
  const m = Math.max(0, Math.floor(seconds / 60));
  const h = Math.floor(m / 60);
  return h > 0 ? t('{h}h {m}m', { h, m: m % 60 }) : t('{m}m', { m });
}

/** File size: bytes(512) -> "512 B", bytes(1536) -> "1.5 KB", bytes(5e9) -> "4.7 GB" (1024-based). */
export function bytes(n: number): string {
  if (!Number.isFinite(n) || n < 0) return '--';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return i === 0 ? `${Math.round(v)} B` : `${fixed(v, 1)} ${units[i]}`;
}
