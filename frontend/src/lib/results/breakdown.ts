/**
 * "Where it comes from" on the Results tab (docs/specs/MODERN-UI.md "Results"): one breakdown at a time,
 * each row read as hands, bb/100 with its 95% range drawn around zero, the result in the graph's
 * unit and EV bb/100, a thin sample muted and named. The time breakdowns live here, not on Spots.
 * Pure apart from the localStorage helpers; tests in tests/results-breakdown.test.ts.
 *
 * Numbers are the split endpoint's (`POST /api/reports/split`); the range is its optional
 * `SplitRow.variance`. Mimir Poker's own reading: nothing here has a Hand2Note number to match.
 */
import type { SplitRow, SplitType } from '@/lib/reports/types';
import { stackLabel } from '@/lib/reports/steps';
import type { TournamentGroupBy } from '@/lib/tournaments/types';
import type { CashUnit } from './graph-prefs';
import { grouped, moneyTone, plural, signed, signedGrouped, signedMoneyGrouped } from '@/lib/format';
import { SPOT_SAMPLE_WORDS, spotSampleState, type SpotSampleState } from '@/lib/spots/row';
import { rateTone, type AnswerTone } from './answer';
import { st, t } from '@/lib/i18n';

/** A breakdown: a split report, or (tournaments) a money group of the tournament numbers. */
export type BreakdownKey = SplitType | `money:${MoneyBreakdown}`;

/** A money breakdown of tournaments: a group of the tournament numbers, or one row per tournament. */
export type MoneyBreakdown = TournamentGroupBy | 'tournament';

export interface BreakdownOption {
  key: BreakdownKey;
  label: string;
  hint: string;
}

/** Split reports Results offers for cash, in the order of the question "where": game, seat, time. */
export const CASH_BREAKDOWNS: readonly BreakdownOption[] = [
  { key: 'results', label: t('Stakes'), hint: t('Stakes and game type') },
  { key: 'format', label: t('Format'), hint: t('Fast-fold tables (Rush & Cash, Zoom) or regular ones') },
  { key: 'table_size', label: t('Table size'), hint: t('Seats at the table') },
  { key: 'rooms', label: t('Room'), hint: t('Poker room of the hand') },
  { key: 'stack_sizes', label: t('Stack'), hint: t('Starting stack in big blinds') },
  { key: 'preflop_category', label: t('Hand'), hint: t('Known hole cards by rank, gap and suit') },
  { key: 'hour_of_day', label: t('Hour'), hint: t('Local start hour of the hand') },
  { key: 'day_of_week', label: t('Day of week'), hint: t('Local start day of the hand') },
  { key: 'month_of_year', label: t('Month of year'), hint: t('Calendar month, all years together') },
  { key: 'month', label: t('Month'), hint: t('One row per calendar month played') },
  { key: 'year', label: t('Year'), hint: t('One row per year played') },
];

/**
 * Tournaments: the money groups first (whole tournaments, in the tournament's currency), then the
 * hand breakdowns in bb (a chip is worth a different amount in every tournament).
 */
export const TOURNAMENT_BREAKDOWNS: readonly BreakdownOption[] = [
  { key: 'money:format', label: t('Format'), hint: t('Tournament format: money per tournament') },
  { key: 'money:buy_in', label: t('Buy-in'), hint: t('Buy-in range: money per tournament') },
  { key: 'money:bounty', label: t('Bounty'), hint: t('Bounty or not: money per tournament') },
  { key: 'money:speed', label: t('Speed'), hint: t('Turbo, hyper or regular: money per tournament') },
  { key: 'money:tournament', label: t('Tournament'), hint: t('One row per tournament: buy-in, place, net won') },
  { key: 'stack_sizes', label: t('Stack'), hint: t('Starting stack in big blinds, in bb') },
  { key: 'preflop_category', label: t('Hand'), hint: t('Predefined hole-card groups, in bb') },
  { key: 'hour_of_day', label: t('Hour'), hint: t('Local start hour of the hand, in bb') },
  { key: 'day_of_week', label: t('Day of week'), hint: t('Local start day of the hand, in bb') },
  { key: 'month', label: t('Month'), hint: t('One row per calendar month played, in bb') },
  { key: 'year', label: t('Year'), hint: t('One row per year played, in bb') },
];

export const DEFAULT_CASH_BREAKDOWN: BreakdownKey = 'results';
export const DEFAULT_TOURNAMENT_BREAKDOWN: BreakdownKey = 'money:format';

export function breakdownOptions(tournament: boolean): readonly BreakdownOption[] {
  return tournament ? TOURNAMENT_BREAKDOWNS : CASH_BREAKDOWNS;
}

/** The money group of a key, or null for a split report. */
export function moneyGroup(key: BreakdownKey): MoneyBreakdown | null {
  return key.startsWith('money:') ? (key.slice('money:'.length) as MoneyBreakdown) : null;
}

/** The stored pick, per session type; anything the type doesn't offer falls back to its default. */
export const BREAKDOWN_STORAGE_KEY = 'ohm.results.breakdown';
// The former Results toggles' keys (`ohm.results.all-columns`, `ohm.results.full-report`) are no longer read.

const storageKey = (tournament: boolean) => (tournament ? `${BREAKDOWN_STORAGE_KEY}.tournament` : BREAKDOWN_STORAGE_KEY);

export function parseBreakdown(raw: string | null, tournament: boolean): BreakdownKey {
  const options = breakdownOptions(tournament);
  const hit = options.find((o) => o.key === raw);
  return hit ? hit.key : tournament ? DEFAULT_TOURNAMENT_BREAKDOWN : DEFAULT_CASH_BREAKDOWN;
}

export function readBreakdown(tournament: boolean): BreakdownKey {
  try {
    return parseBreakdown(localStorage.getItem(storageKey(tournament)), tournament);
  } catch {
    return parseBreakdown(null, tournament);
  }
}

export function storeBreakdown(key: BreakdownKey, tournament: boolean): void {
  try {
    localStorage.setItem(storageKey(tournament), key);
  } catch {
    // localStorage unavailable
  }
}

// ── Rows ───────────────────────────────────────────────────────────────────────────────────

/** The unit of a row's result column: the cash graph's money or bb; tournament hands always bb. */
export type RowUnit = CashUnit;

export interface BreakdownRowView {
  key: string;
  caption: string;
  hands: number;
  handsText: string;
  /** bb/100; null without hands. */
  rate: number | null;
  rateText: string;
  rateTone: AnswerTone;
  /** The 95% range of bb/100; null when the response has none (under 2 hands, an older response). */
  range: [number, number] | null;
  result: string;
  resultTone: AnswerTone;
  evRate: string;
  state: SpotSampleState;
  /** Under `SPOT_EARLY_HANDS`: drawn muted, with `word`. */
  muted: boolean;
  /** The sample word shown on a muted row; null on the others. */
  word: string | null;
  /** Why the row reads as it does (hover / focus). */
  hint: string;
  src: SplitRow;
}

const NO_VALUE = '--';

const num = (v: number | null | undefined): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * A row's 95% range: the response's `variance`, else (a response from before the field, the
 * landing's recorded answers) the same interval from the row's Dispersion when the report has
 * that column: Dispersion is the population SD of won bb per hand over the same sums, so the
 * sample SD is Dispersion x sqrt(n / (n - 1)) and the range bb/100 ± 1.96 x SD x 100 / sqrt(n),
 * the backend's rule to the rounding. Null under 2 hands or with neither.
 */
export function rowRange(row: Pick<SplitRow, 'values' | 'variance'>): [number, number] | null {
  if (row.variance) return [row.variance.ci_lower_bb100, row.variance.ci_upper_bb100];
  const n = num(row.values.hands) ?? 0;
  const disp = num(row.values.dispersion);
  const rate = num(row.values.bb100);
  if (n < 2 || disp === null || rate === null) return null;
  const half = 1.96 * disp * Math.sqrt(n / (n - 1)) * 100 / Math.sqrt(n);
  return [rate - half, rate + half];
}

/**
 * A row's name in plain words: an hour as a span ("13:00-14:00"), a stack as its range in bb, a
 * month of the year by its name; the rest as the report names it (stakes "NL $10, 6-max, Zoom").
 */
export function rowCaption(type: SplitType, row: Pick<SplitRow, 'caption' | 'filter'>): string {
  const f = row.filter;
  if (type === 'hour_of_day' && f.k === 'hour' && f.v.length === 1) {
    const h = f.v[0];
    return `${String(h).padStart(2, '0')}:00-${String((h + 1) % 24).padStart(2, '0')}:00`;
  }
  if (type === 'stack_sizes' && f.k === 'stack') return stackLabel(f.lo, f.hi);
  if (type === 'month_of_year' && f.k === 'month' && f.label) return st(f.label);
  return st(row.caption);
}

/**
 * Rows in the order sent. `unit`: the result column. A tournament row's `won` is chips (different
 * in every tournament), so tournament breakdowns pass 'bb' and read bb won from the win rate.
 */
export function breakdownRows(rows: readonly SplitRow[], unit: RowUnit, type: SplitType = 'results'): BreakdownRowView[] {
  return rows.map((row) => {
    const v = row.values;
    const hands = num(v.hands) ?? 0;
    const rate = num(v.bb100);
    const state = spotSampleState(hands);
    const muted = state === 'thin' || state === 'none';
    const range = rowRange(row);
    const money = unit !== 'bb' ? num(v.won) : rate === null ? null : (rate * hands) / 100;
    const ev = num(v.ev_bb100);
    const words = SPOT_SAMPLE_WORDS[state];
    return {
      key: row.key,
      caption: rowCaption(type, row),
      hands,
      handsText: grouped(hands),
      rate,
      rateText: rate === null ? NO_VALUE : signed(rate, rate !== 0 && Math.abs(rate) < 10 ? 2 : 1),
      rateTone: rate === null ? 'subtle' : rateTone(rate, range, state),
      range,
      result: money === null ? NO_VALUE : unit !== 'bb' ? signedMoneyGrouped(money, unit.toUpperCase()) : t('{bb} bb', { bb: signedGrouped(money, 1) }),
      resultTone: money === null || muted ? 'subtle' : moneyTone(money, unit !== 'bb' ? 2 : 1),
      evRate: ev === null ? NO_VALUE : signed(ev, ev !== 0 && Math.abs(ev) < 10 ? 2 : 1),
      state,
      muted,
      word: muted ? words.label : null,
      hint: words.hint,
      src: row,
    };
  });
}

// ── Interval bars ──────────────────────────────────────────────────────────────────────────

/** The bb/100 scale every bar of a breakdown shares; zero always inside. */
export interface BarScale {
  lo: number;
  hi: number;
}

/**
 * A side's far end is cut when one row reaches over this many times as far as the next (one hand
 * group's +527 bb/100 against ±30). Not checked against Hand2Note: chosen: a scale a single row
 * stretches tenfold leaves the others as dots on the zero line.
 */
export const OUTLIER_RATIO = 3;

/** The end of one side of the scale: the farthest value, unless it alone is an outlier. */
function sideEnd(values: number[]): number {
  const v = values.filter((x) => x > 0).sort((a, b) => b - a);
  if (v.length >= 3 && v[0] > OUTLIER_RATIO * v[1]) return v[1] * 1.5;
  return v[0] ?? 0;
}

/**
 * The scale every bar shares: every read row's rate (its dot), and the ranges of the rows with
 * enough hands (`SPOT_ENOUGH_HANDS`), so a few hundred hands' ±40 bb/100 doesn't flatten the
 * others: a range past the scale is cut at the edge and says so. A lone far value on one side
 * (over `OUTLIER_RATIO` times the next) is cut too. No row with enough hands: the read rows'
 * ranges; all rows muted: all of them. Zero always inside; padded by 8% each side.
 */
export function barScale(rows: readonly Pick<BreakdownRowView, 'range' | 'rate' | 'muted' | 'state'>[]): BarScale {
  const read = rows.filter((r) => !r.muted && r.rate !== null);
  const use = read.length ? read : rows;
  const ranged = use.some((r) => r.state === 'enough' && r.range !== null) ? use.filter((r) => r.state === 'enough') : use;
  // each row's farthest reach on each side: its dot, and its range when ranges count
  const high: number[] = [];
  const low: number[] = [];
  for (const r of use) {
    const ends = [...(r.rate !== null ? [r.rate] : []), ...(ranged.includes(r) && r.range ? r.range : [])];
    if (!ends.length) continue;
    high.push(Math.max(0, ...ends));
    low.push(Math.max(0, ...ends.map((v) => -v)));
  }
  const lo = -sideEnd(low);
  const hi = sideEnd(high);
  if (hi - lo <= 0) return { lo: -1, hi: 1 };
  const pad = (hi - lo) * 0.08;
  return { lo: lo - pad, hi: hi + pad };
}

export interface BarGeometry {
  /** Percent of the track from the left. */
  zero: number;
  /** The range, clipped to the track; null without one. */
  from: number | null;
  to: number | null;
  /** The rate's dot; null without a rate. */
  dot: number | null;
  /** The range goes past the track's edge on that side. */
  cutLeft: boolean;
  cutRight: boolean;
}

const pctOf = (v: number, s: BarScale) => ((v - s.lo) / (s.hi - s.lo)) * 100;
const clamp = (v: number) => Math.min(100, Math.max(0, v));

export function barGeometry(range: readonly [number, number] | null, rate: number | null, scale: BarScale): BarGeometry {
  const zero = clamp(pctOf(0, scale));
  if (range === null) {
    const d = rate === null ? null : pctOf(rate, scale);
    return { zero, from: null, to: null, dot: d === null ? null : clamp(d), cutLeft: d !== null && d < 0, cutRight: d !== null && d > 100 };
  }
  const a = pctOf(range[0], scale);
  const b = pctOf(range[1], scale);
  const d = rate === null ? null : pctOf(rate, scale);
  return {
    zero,
    from: clamp(a),
    to: clamp(b),
    dot: d === null ? null : clamp(d),
    cutLeft: a < 0 || (d !== null && d < 0),
    cutRight: b > 100 || (d !== null && d > 100),
  };
}

/** The bar's accessible text: "bb/100 -2.10, 95% range -4.0 to -0.2". */
export function barLabel(row: Pick<BreakdownRowView, 'rate' | 'range'>): string {
  if (row.rate === null) return t('No win rate');
  if (row.range === null) return t('bb/100 {rate}, no range', { rate: signed(row.rate, 2) });
  return t('bb/100 {rate}, 95% range {low} to {high}', { rate: signed(row.rate, 2), low: signed(row.range[0], 1), high: signed(row.range[1], 1) });
}

// ── Comparison ─────────────────────────────────────────────────────────────────────────────

/** The baseline's bb/100 per row key: its range when the response has one, else the rate alone. */
export interface BaselineMark {
  rate: number;
  range: [number, number] | null;
  hands: number;
}

export function baselineMarks(rows: readonly SplitRow[]): Record<string, BaselineMark> {
  const out: Record<string, BaselineMark> = {};
  for (const row of rows) {
    const rate = num(row.values.bb100);
    if (rate === null) continue;
    out[row.key] = {
      rate,
      range: rowRange(row),
      hands: num(row.values.hands) ?? 0,
    };
  }
  return out;
}

/** A baseline mark's text (hover): "Previous period: +1.20 bb/100 (95% -0.8 to +3.2), 12,040 hands". */
export function baselineText(source: string, mark: BaselineMark): string {
  const range = mark.range ? t(' (95% {low} to {high})', { low: signed(mark.range[0], 1), high: signed(mark.range[1], 1) }) : '';
  return t('{source}: {rate} bb/100{range}, {hands}', { source, rate: signed(mark.rate, 2), range, hands: `${grouped(mark.hands)} ${plural(mark.hands, 'hand')}` });
}
