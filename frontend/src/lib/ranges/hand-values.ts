/**
 * The postflop part of the Ranges tab (docs/specs/MODERN-UI.md "Ranges"): one street of POST
 * /api/reports/hand-strength as table rows. The categories keep their keys (the `hv` step) and the
 * backend's short name beside ours; the numbers are the endpoint's, each column printed with one
 * precision: share of the known hands in whole tenths, hands grouped, profit in bb per hand with two
 * decimals. Pure; tests in tests/range-hand-values.test.ts.
 */
import { st, t } from '@/lib/i18n';
import { grouped, moneyTone, pct, signed, type MoneyTone } from '@/lib/format';
import { madeHandWords } from '@/lib/reports/hand-groups';
import type { HandStrengthStreet } from '@/lib/reports/types';
import { SPOT_SAMPLE_WORDS, spotSampleState } from '@/lib/spots/row';
import { RANGE_CELL_MIN_HANDS } from './decisions';

export interface HandValueRow {
  key: string;
  /** Ours, in plain words. */
  name: string;
  /** The backend's short name ("Gutshot"), translated; shown beside ours. */
  short: string;
  /** The backend's description of the category (tooltip). */
  description: string;
  hands: number;
  /** "12.3%" of the street's known hands. */
  share: string;
  /** "1,046". */
  count: string;
  /** "+2.85" bb per hand; null without hands or when the street carries no money. */
  profit: string | null;
  /** Money colour; `subtle` for a thin row (never coloured as money). */
  tone: MoneyTone | 'subtle';
  /** Under `RANGE_CELL_MIN_HANDS` hands: drawn faded. */
  thin: boolean;
  weak: boolean;
  /** Bar width, 0-100 of the street's biggest category. */
  bar: number;
}

export interface HandValueStreet {
  known: number;
  /** The street's sample in words ("Early sign"), with its hint. */
  sample: { label: string; hint: string; thin: boolean };
  /** "60.2%"; null without known hands. */
  weak: string | null;
  showProfit: boolean;
  rows: HandValueRow[];
}

export function handValueStreet(report: HandStrengthStreet): HandValueStreet {
  const max = report.rows.reduce((m, r) => Math.max(m, r.hands), 0);
  const state = spotSampleState(report.known);
  return {
    known: report.known,
    sample: { ...SPOT_SAMPLE_WORDS[state], thin: state === 'thin' || state === 'none' },
    weak: report.known > 0 ? pct((100 * report.weak) / report.known, 1) : null,
    showProfit: report.show_ap,
    rows: report.rows.map((r) => {
      const thin = r.hands < RANGE_CELL_MIN_HANDS;
      const perHand = r.hands > 0 ? r.ap_bb / r.hands : null;
      return {
        key: r.key,
        name: madeHandWords(r.key) ?? st(r.label),
        short: st(r.label),
        description: st(r.description),
        hands: r.hands,
        share: report.known > 0 ? pct((100 * r.hands) / report.known, 1) : '--',
        count: grouped(r.hands),
        profit: report.show_ap && perHand !== null ? signed(perHand, 2) : null,
        tone: thin || perHand === null ? 'subtle' : moneyTone(perHand, 2),
        thin,
        weak: r.weak,
        bar: max > 0 ? (100 * r.hands) / max : 0,
      };
    }),
  };
}

/** Reports and the popup both supply the category flags, including zero-count rows. */
export function weakHint(rows: readonly { weak: boolean; label: string }[], metric: 'share' | 'profit' = 'share'): string {
  const names = rows.filter((r) => r.weak).map((r) => st(r.label));
  const rule = metric === 'profit'
    ? t('Average Action Profit per hand in the weak groups only.')
    : t('Weak counts known hands below middle pair, excluding hands that play the board. Hidden cards limit what this tells you about bluffing.');
  if (!names.length) return t('No weak groups on this street.');
  return `${rule} ${names.join(' · ')}. ${t('Equity and the result of the hand do not affect the label.')}`;
}
