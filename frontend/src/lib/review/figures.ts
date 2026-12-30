/**
 * Review tab, a cash session's header (docs/specs/MODERN-UI.md › Review): four numbers and the
 * session's facts under them. The result and the all-in EV result (money, then bb), the win rate and
 * the EV win rate (bb/100); then hands, hands per hour, length, tables when the room tells them,
 * rake paid. The results are facts and keep the money colours; a win rate is a reading and gets a
 * money colour only when its whole 95% range is on one side of zero, as on Results
 * (lib/results/answer.ts `rateTone`). The EV win rate has no range of its own and never gets one.
 * With money hidden (the Home eye) every amount is in bb and the rake in bb/100 only. Pure.
 *
 * Mimir Poker's own reading: nothing here has a Hand2Note number to match. The recipe's numbers
 * are the Sessions recipe's (Hand2Note's session summary).
 */
import { duration, fixed, grouped, handCount, moneyTone, signedMoneyGrouped, moneyGrouped } from '@/lib/format';
import type { SpotStat } from '@/lib/reports/types';
import { amountText, rangeHint, rateText, rateTone, type AnswerTone } from '@/lib/results/answer';
import type { SessionRow } from '@/lib/sessions/types';
import { bandText, spotSampleState } from '@/lib/spots/row';
import { t } from '@/lib/i18n';

export interface HeaderFigure {
  id: 'result' | 'ev_result' | 'win_rate' | 'ev_win_rate';
  caption: string;
  text: string;
  /** Under the number: the bb of a money amount, a win rate's range. */
  sub: string | null;
  tone: AnswerTone;
  /** The number's explanation (hover / focus). */
  hint: string;
}

export interface SessionHeader {
  figures: HeaderFigure[];
  /** The facts line, in order; a fact the session doesn't have is left out. */
  facts: string[];
}

export interface SessionHeaderInput {
  row: Pick<SessionRow, 'currency' | 'won' | 'won_ev' | 'won_bb' | 'won_ev_bb' | 'hands' | 'duration_s'>;
  /**
   * The session recipe's stats when they count the whole session (no filter narrows it); null
   * while loading or when a filter narrows it: the hands per hour, tables and rake then stay out.
   */
  recipe: readonly SpotStat[] | null;
  /** The win rate's 95% range, bb/100 (the session graph's), when the graph counts the whole session. */
  range: readonly [number, number] | null;
  hideMoney: boolean;
}

/** Digits of a range and of the rake's bb/100: a second decimal is noise there. */
const ONE_DIGIT = 1;

const statValue = (stats: readonly SpotStat[] | null, id: string): number | null => {
  const v = stats?.find((s) => s.id === id)?.value;
  return v === null || v === undefined || !Number.isFinite(v) ? null : v;
};

function amountFigure(id: 'result' | 'ev_result', money: number | null, bb: number, currency: string | null): Omit<HeaderFigure, 'caption' | 'hint'> {
  if (currency === null || money === null) return { id, text: amountText(bb, 'bb'), sub: null, tone: moneyTone(bb, 1) };
  return { id, text: signedMoneyGrouped(money, currency), sub: amountText(bb, 'bb'), tone: moneyTone(money) };
}

export function sessionHeader({ row, recipe, range, hideMoney }: SessionHeaderInput): SessionHeader {
  const currency = hideMoney || row.currency === null ? null : row.currency ?? 'USD';
  const hands = Math.max(row.hands, 0);
  const state = spotSampleState(hands);
  const rate = hands > 0 ? (row.won_bb / hands) * 100 : 0;
  const evRate = hands > 0 ? (row.won_ev_bb / hands) * 100 : 0;
  const shownRange: [number, number] | null = hands > 0 && range ? [range[0], range[1]] : null;
  const figures: HeaderFigure[] = [
    {
      ...amountFigure('result', row.won, row.won_bb, currency),
      caption: t('Result'),
      hint: t('What the session won, after rake.'),
    },
    {
      ...amountFigure('ev_result', row.won_ev, row.won_ev_bb, currency),
      caption: t('All-in EV result'),
      hint: t('The result with every all-in at its equity. The difference from the result is the cards, not the play.'),
    },
    {
      id: 'win_rate',
      caption: t('Win rate'),
      text: rateText(rate),
      sub: shownRange ? t('95%: {range}', { range: bandText(shownRange, ONE_DIGIT) ?? '' }) : null,
      tone: hands > 0 ? rateTone(rate, shownRange, state) : 'subtle',
      hint: rangeHint(shownRange, state),
    },
    {
      id: 'ev_win_rate',
      caption: t('EV win rate'),
      text: rateText(evRate),
      sub: null,
      tone: state === 'none' || state === 'thin' ? 'subtle' : 'plain',
      hint: t('The win rate with every all-in at its equity. It has no range of its own, so it never wears a money colour.'),
    },
  ];

  const facts: string[] = [handCount(hands, grouped)];
  const perHour = statValue(recipe, 'hands_h');
  if (perHour !== null) facts.push(t('{n} hands/h', { n: grouped(Math.round(perHour)) }));
  facts.push(duration(row.duration_s));
  const tables = statValue(recipe, 'avg_tables');
  if (tables !== null) facts.push(t('{n} tables on average', { n: fixed(tables, ONE_DIGIT) }));
  const rake = statValue(recipe, 'rake');
  const rakeRate = statValue(recipe, 'rake_bb100');
  if (rakeRate !== null) {
    const perHundred = t('{n} bb/100', { n: fixed(rakeRate, ONE_DIGIT) });
    facts.push(rake !== null && currency
      ? t('rake {amount} ({rate})', { amount: moneyGrouped(rake, currency), rate: perHundred })
      : t('rake {rate}', { rate: perHundred }));
  }
  return { figures, facts };
}

/** A tournament session's facts line: hands, hands per hour, length (no money, no rake). */
export function tournamentFacts(row: Pick<SessionRow, 'hands' | 'duration_s'>, recipe: readonly SpotStat[] | null): string[] {
  const facts: string[] = [handCount(Math.max(row.hands, 0), grouped)];
  const perHour = statValue(recipe, 'hands_h');
  if (perHour !== null) facts.push(t('{n} hands/h', { n: grouped(Math.round(perHour)) }));
  facts.push(duration(row.duration_s));
  return facts;
}
