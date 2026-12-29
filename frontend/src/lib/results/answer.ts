/**
 * The answer on top of the Results tab (docs/specs/MODERN-UI.md "Results"): the result in the
 * graph's unit, the win rate with its 95% range, the cards' part (result minus all-in EV, said as
 * luck) and the sample in words. Every number is the results graph's
 * (`GET /api/reports/graph`: its last point and its variance), so the answer and the curve can't
 * disagree. Pure; tests in tests/results-answer.test.ts.
 *
 * Mimir Poker's own reading: nothing here has a Hand2Note number to match.
 */
import type { CashUnit } from './graph-prefs';
import type { GraphPoint, VarianceStats } from '@/lib/api';
import { grouped, moneyTone, plural, signed, signedGrouped, signedMoneyGrouped, moneyGrouped, type MoneyTone } from '@/lib/format';
import { luckWords, type LuckWords } from '@/lib/review/brief';
import { bandText, SPOT_SAMPLE_WORDS, spotSampleState, type SpotSampleState } from '@/lib/spots/row';
import { t } from '@/lib/i18n';

/** A money tone, or none: `plain` the number stands alone, `subtle` it stands on a thin sample. */
export type AnswerTone = MoneyTone | 'plain' | 'subtle';

/** The unit the answer speaks in: the cash graph's (money or bb). */
export type AnswerUnit = CashUnit;

/** Digits of a win rate's range: it is many bb/100 wide, so a second decimal is noise. */
const RANGE_DIGITS = 1;

/** Totals of a graph: its last point and its hand count. Null without hands. */
export interface GraphTotals {
  hands: number;
  wonBb: number;
  evBb: number;
  wonUsd: number | null;
  evUsd: number | null;
  /** Some all-in's EV differs from its result (else the cards' part is 0 by construction). */
  hasEv: boolean;
}

export function graphTotals(points: readonly GraphPoint[], hands: number): GraphTotals | null {
  const last = points.length ? points[points.length - 1] : null;
  if (!last || hands <= 0) return null;
  return {
    hands,
    wonBb: last.cumulative_bb,
    evBb: last.cumulative_ev_bb,
    wonUsd: last.cumulative_usd,
    evUsd: last.cumulative_ev_usd,
    hasEv: points.some((p) => p.cumulative_ev_bb !== p.cumulative_bb),
  };
}

/** An amount in the answer's unit: "-$441.70", "+1,060.2 bb". */
export function amountText(value: number, unit: AnswerUnit): string {
  return unit !== 'bb' ? signedMoneyGrouped(value, unit.toUpperCase()) : t('{bb} bb', { bb: signedGrouped(value, 1) });
}

/** An unsigned amount, for a sentence: "$75.90", "12.4 bb". */
function plainAmount(value: number, unit: AnswerUnit): string {
  if (unit !== 'bb') return moneyGrouped(Math.abs(value), unit.toUpperCase());
  const s = signedGrouped(Math.abs(value), 1);
  return t('{bb} bb', { bb: s.startsWith('+') ? s.slice(1) : s });
}

/** "-1.62 bb/100". */
export const rateText = (bb100: number): string => `${signed(bb100, 2)} bb/100`;

/**
 * A win rate's colour: a thin sample none (`subtle`), else the money colour only when its whole
 * 95% range is on one side of zero; a range that holds zero can't tell the rate from break-even,
 * so it stays `plain`. Without a range (one hand) the sample decides alone.
 */
export function rateTone(bb100: number, range: readonly [number, number] | null, state: SpotSampleState): AnswerTone {
  if (state === 'none' || state === 'thin') return 'subtle';
  if (range === null) return 'plain';
  if (range[0] > 0 || range[1] < 0) return moneyTone(bb100, 2);
  return 'plain';
}

/** What the range says, in words (the rate's hint). */
export function rangeHint(range: readonly [number, number] | null, state: SpotSampleState): string {
  if (state === 'none') return SPOT_SAMPLE_WORDS.none.hint;
  if (range === null) return t('Too few hands for a range.');
  const sample = SPOT_SAMPLE_WORDS[state].hint;
  if (range[0] > 0) return t('{sample} The whole 95% range is above zero.', { sample });
  if (range[1] < 0) return t('{sample} The whole 95% range is below zero.', { sample });
  return t('{sample} The 95% range holds zero: this win rate can\'t be told from break-even yet.', { sample });
}

export interface AnswerFigure {
  caption: string;
  text: string;
  tone: AnswerTone;
  /** On screen under the number. */
  sub: string | null;
  /** The number's explanation (hover / focus). */
  hint: string;
}

export interface CashAnswer {
  result: AnswerFigure;
  rate: AnswerFigure;
  /** The cards' part; null when no all-in has an EV of its own (nothing to tell apart). */
  cards: (AnswerFigure & { words: LuckWords }) | null;
  sample: { text: string; word: string; hint: string; state: SpotSampleState };
}

const LUCK_SENTENCES: Record<LuckWords, (amount: string) => string> = {
  below: (amount) => t('All-ins ran {amount} below their equity', { amount }),
  above: (amount) => t('All-ins ran {amount} above their equity', { amount }),
  even: () => t('All-ins ran at their equity'),
};

/**
 * The answer of a cash graph in `unit`. The result is a fact and keeps its colour; the win rate is
 * a reading (`rateTone`); the cards' part never wears a money colour: it is not the player's.
 */
export function cashAnswer(totals: GraphTotals, variance: VarianceStats | null, unit: AnswerUnit): CashAnswer {
  const { hands } = totals;
  if (totals.wonUsd === null || totals.evUsd === null) unit = 'bb';
  const won = unit === 'bb' || totals.wonUsd === null ? totals.wonBb : totals.wonUsd;
  const ev = unit === 'bb' || totals.evUsd === null ? totals.evBb : totals.evUsd;
  const bb100 = (totals.wonBb / hands) * 100;
  const state = spotSampleState(hands);
  const range: [number, number] | null = variance && variance.n >= 2 ? [variance.ci_lower_bb100, variance.ci_upper_bb100] : null;
  const digits = unit !== 'bb' ? 2 : 1;
  const luck = won - ev;
  const words = luckWords(luck, digits);
  const sampleWords = SPOT_SAMPLE_WORDS[state];
  return {
    result: {
      caption: t('Result'),
      text: amountText(won, unit),
      tone: moneyTone(won, digits),
      sub: unit !== 'bb' ? amountText(totals.wonBb, 'bb') : null,
      hint: t('What these hands won, after rake.'),
    },
    rate: {
      caption: t('Win rate'),
      text: rateText(bb100),
      tone: rateTone(bb100, range, state),
      sub: range ? t('95%: {range}', { range: bandText(range, RANGE_DIGITS) ?? '' }) : null,
      hint: rangeHint(range, state),
    },
    cards: totals.hasEv
      ? {
        caption: t('Cards'),
        text: amountText(luck, unit),
        tone: words === 'even' ? 'subtle' : 'plain',
        sub: LUCK_SENTENCES[words](plainAmount(luck, unit)),
        hint: t('All-in EV {ev}: the result with every all-in at its equity. The difference is the cards, not the play.', { ev: amountText(ev, unit) }),
        words,
      }
      : null,
    sample: {
      text: `${grouped(hands)} ${plural(hands, 'hand')}`,
      word: sampleWords.label,
      hint: sampleWords.hint,
      state,
    },
  };
}
