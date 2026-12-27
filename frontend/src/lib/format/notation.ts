/**
 * Pure notation helpers for the General screen's stat popup and hands list
 * (docs/specs/H2N-COMPATIBLE-STATS.md section 6). No React, no colours.
 */

import { formatBb100, invariantString, resolveCellDisplay, roundHalfEven, roundHalfEvenInt, shortenCount } from './h2n';

// ── Numbers ────────────────────────────────────────────────────────

/**
 * Money and bb amounts arrive as doubles with float noise (4.199999999999999,
 * 6.000000000000001). Snap them to 9 decimals first so a value that is a
 * midpoint in exact arithmetic is rounded as one.
 */
export function denoise(x: number): number {
  return Math.round(x * 1e9) / 1e9;
}

/**
 * Amounts in big blinds (action tokens, street pots): below 5 one decimal
 * with a trailing ".0" dropped ("2.6", "4"), from 5 a whole number ("16").
 * Banker's rounding, like the rest of the screen.
 */
export function formatBbAmount(x: number): string {
  const v = denoise(x);
  if (Math.abs(v) < 5) return invariantString(roundHalfEven(v, 1) + 0);
  return invariantString(roundHalfEvenInt(v) + 0);
}

/** Won / EV columns: signed bb amount ("+3.2", "-12", "0"). */
export function formatSignedBb(x: number | null | undefined): string {
  if (x === null || x === undefined || Number.isNaN(x)) return '';
  const s = formatBbAmount(x);
  if (s === '0' || s === '-0') return '0';
  return s.startsWith('-') ? s : `+${s}`;
}

/**
 * Range tab "Frequency, %": count × 100 / total as a whole number, banker's rounding. The
 * product comes first, which gives the number Hand2Note shows: 23 of 40 is exactly 57.5 → "58%", where
 * (23 / 40) × 100 = 57.49999… would round to 57.
 */
export function formatFrequency(count: number, total: number): string {
  if (!total) return '0%';
  return `${roundHalfEvenInt((count * 100) / total) + 0}%`;
}

/** Label over the strength bar: "48% weak" (100 × weak / total, as formatFrequency). Empty when there are no hands. */
export function formatWeak(weak: number, total: number): string {
  if (!total) return '';
  return `${roundHalfEvenInt((100 * weak) / total) + 0}% weak`;
}

/**
 * Hand2Note's stat rounding: 2 decimals under 5, 1 decimal under 20, else a whole number
 * (banker's rounding, trailing zeros dropped).
 */
export function roundByMagnitude(value: number): number {
  if (value < 5) return roundHalfEven(value, 2) + 0;
  if (value < 20) return roundHalfEven(value, 1) + 0;
  return roundHalfEvenInt(value) + 0;
}

/**
 * The Reports Hand Strength "Weak" figure: 100 × weak / known through
 * `roundByMagnitude`, with "%" ("52%", "12.5%", "3.14%"); "--" without known hands (the empty view).
 */
export function formatWeakShare(weak: number, known: number): string {
  if (!known) return '--';
  return `${invariantString(roundByMagnitude((100 * weak) / known))}%`;
}

/**
 * An Action Profit per hand (stat unit bb/hand: the bb/100 rule) of a summed profit over `hands`;
 * '' without hands (a 0-hand row draws no value).
 */
export function formatApPerHand(apBb: number, hands: number): string {
  if (!hands) return '';
  return formatBb100(apBb / hands);
}

/** Range tab counts: 142, 1.3k, 12k, 2.5m. */
export function formatRangeCount(n: number): string {
  return shortenCount(n);
}

/** Bar width in percent of the flex row (the bar shrinks when the label needs room). */
export function barWidthPct(count: number, max: number): number {
  if (!max || count <= 0) return 0;
  return (count / max) * 100;
}

export interface RatioLike {
  cases: number;
  opps: number;
}

export interface RatioDisplay {
  text: string;
  /** Small grey sample number (0 < opps < 15), else null. */
  sampleText: string | null;
  opacity: number;
}

/** A cases/opps ratio with the stat-value rules (popup section 1.2). */
export function formatRatio(r: RatioLike | null | undefined): RatioDisplay {
  const d = resolveCellDisplay(r ? { cases: r.cases, opps: r.opps } : { cases: 0, opps: 0 });
  return { text: d.text, sampleText: d.sampleText, opacity: d.opacity };
}

/** "2026-01-23 14:02:31" / ISO → "2026-01-23 14:02". */
export function formatHandDate(s: string | null | undefined): string {
  if (!s) return '';
  return s.replace('T', ' ').slice(0, 16);
}
