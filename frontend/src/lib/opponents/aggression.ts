/**
 * How they fight back, pure (spec docs/specs/FIELD.md §8.5; contract ./types.ts `AggressionResponse`).
 * Four small tables: raises of bets by size (§8.1), answers to a first raise by position with an
 * opener matrix for the blinds (§8.2), blinds against a steal by size (§8.3), the raiser's answer to
 * a 3-bet and to a 4-bet (§8.4). Every share is per answer, drawn "Against everyone · Against you"
 * with its interval and sample, or as a count under `RAISE_MIN_ANSWERS`. No click-through: no step
 * selects the field's answers. No colour judges a number (§0.5).
 *
 * Hand2Note shows no field: every threshold and grouping here is Mimir Poker's own.
 * Tests: tests/field-aggression.test.ts.
 */
import { grouped, plural, shareWithBand } from '@/lib/format';
import { intervalsApart } from '@/lib/focus/rank';
import type { Pos } from '@/lib/reports/types';
import { RESPONSE_COMPARE_MIN, againstTargetWord, frequencyBand } from './responses';
import {
  PRE_SIZE_BUCKETS, RAISE_ROWS,
  type AggressionResponse, type Band, type Frequency, type PreSizeBucket, type RaiseRow, type RaiseRowKey,
  type ReraiseAnswerRow, type SidePair, type VsOpenRow, type VsStealCell, type VsStealRow,
} from './types';
import { t } from '@/lib/i18n';

/** Under this many answers a share shows only as a count. Not checked against Hand2Note: chosen. */
export const RAISE_MIN_ANSWERS = 30;

/** Position order of every table (§8.5). */
export const POS_ORDER: readonly Pos[] = ['EP', 'MP', 'CO', 'BTN', 'SB', 'BB', 'SBHU', 'BBHU'];

const posIndex = (p: Pos | 'any') => (p === 'any' ? -1 : POS_ORDER.indexOf(p));

/** The block's heading (§8.5). */
export const AGGRESSION_HEADING = t('How they fight back');

/** One line saying how a cell reads: field first, the target second (§8.5). */
export function cellLegend(name: string | null): string {
  return t('Each cell: {everyone} · {you}', { everyone: t('Against everyone'), you: againstTargetWord(name) });
}

/** A table without rows (§8.5). */
export const NO_ANSWERS = t('No answers in these hands.');

// ── One share ───────────────────────────────────────────────────────────────────────────────

/** How one per-answer share is drawn. */
export interface FreqView {
  /** `none`: no answers; `count`: under `RAISE_MIN_ANSWERS`, the count only; `value`: the share. */
  state: 'none' | 'count' | 'value';
  answers: number;
  value: number | null;
  ci: Band | null;
  /** "12%", "14 answers" or "--". */
  text: string;
  /** "[9–15]"; null unless `value`. */
  band: string | null;
  /** "340"; null unless `value`. */
  sample: string | null;
}

/** "14 answers" */
export function answersText(n: number): string {
  return `${grouped(n)} ${plural(n, 'answer')}`;
}

const NO_FREQ: FreqView = { state: 'none', answers: 0, value: null, ci: null, text: '--', band: null, sample: null };

export function freqView(f: Frequency | null | undefined): FreqView {
  const answers = f?.opps ?? 0;
  if (!f || answers <= 0) return NO_FREQ;
  if (answers < RAISE_MIN_ANSWERS || f.pct === null) return { ...NO_FREQ, state: 'count', answers, text: answersText(answers) };
  const ci = frequencyBand(f);
  const shown = shareWithBand(f.pct, ci);
  return { state: 'value', answers, value: f.pct, ci, text: shown.text, band: shown.band, sample: grouped(answers) };
}

/** "12% [9–15] · 340", "14 answers" or "--". */
export function freqLine(v: FreqView): string {
  if (v.state !== 'value') return v.text;
  return [v.text, v.band].filter(Boolean).join(' ') + (v.sample ? ` · ${v.sample}` : '');
}

export interface PairView {
  field: FreqView;
  vs_me: FreqView;
}

export function pairView(p: SidePair | null | undefined): PairView {
  return { field: freqView(p?.field), vs_me: freqView(p?.vs_me) };
}

/** Whether any of the pairs has an answer on either side. */
export function hasAnswers(pairs: readonly (SidePair | null | undefined)[]): boolean {
  return pairs.some((p) => (p?.field?.opps ?? 0) > 0 || (p?.vs_me?.opps ?? 0) > 0);
}

/** The B side's field value under A's (§12): its line, and whether the two are marked apart. */
export interface CompareFreq {
  view: FreqView;
  /** "B 14% [10–19] · 210" */
  text: string;
  apart: boolean;
  /** Where B lies against A when `apart`; null otherwise. */
  direction: 'above' | 'below' | null;
  hint: string;
}

/** Marked only when both sides have `RESPONSE_COMPARE_MIN` answers and the intervals are apart. Not checked against Hand2Note: chosen. */
export function compareFreq(a: Frequency | null | undefined, b: Frequency | null | undefined, names: { a: string | null; b: string }): CompareFreq {
  const av = freqView(a);
  const bv = freqView(b);
  const apart = av.state === 'value' && bv.state === 'value'
    && av.answers >= RESPONSE_COMPARE_MIN && bv.answers >= RESPONSE_COMPARE_MIN && intervalsApart(av.ci, bv.ci);
  const hint = `${names.a ?? t('This field')}: ${freqLine(av)}. ${names.b}: ${freqLine(bv)}.${apart ? ` ${t('Apart. Worth a look.')}` : ''}`;
  const direction = apart && bv.value !== null && av.value !== null ? (bv.value > av.value ? 'above' : 'below') : null;
  return { view: bv, text: `B ${freqLine(bv)}`, apart, direction, hint };
}

// ── §8.1 Raises of bets by size ─────────────────────────────────────────────────────────────

export function raisesHeading(name: string | null): string {
  return name === null ? t('Raises by your bet size') : t("Raises by {name}'s bet size", { name });
}

/** The raises table's hint; against everyone = bets made once the target had folded (§1.2). */
export function raisesHint(name: string | null): string {
  return name === null
    ? t('Of the answers to bets of this spot and size, the share that raised: per answer. Against everyone counts only bets made after you folded.')
    : t('Of the answers to bets of this spot and size, the share that raised: per answer. Against everyone counts only bets made after {name} folded.', { name });
}

export const RAISE_ROW_LABELS: Readonly<Record<RaiseRowKey, string>> = {
  vs_flop_cbet_check_raise: t('Flop c-bet, check-raised'),
  vs_flop_cbet_raise: t('Flop c-bet, raised without a check'),
  vs_turn_barrel: t('Turn barrel'),
  vs_turn_delayed: t('Turn delayed c-bet'),
  vs_turn_probe: t('Turn probe'),
  vs_river_barrel: t('River barrel'),
  vs_river_after_check: t('River bet after a checked turn'),
  vs_river_lead: t('River lead'),
};

/** Raise rows in `RAISE_ROWS` order, those without an answer on either side left out. */
export function raiseRows(rows: readonly RaiseRow[]): RaiseRow[] {
  const order = new Map(RAISE_ROWS.map((k, i) => [k, i]));
  return [...rows]
    .sort((a, b) => (order.get(a.key) ?? 99) - (order.get(b.key) ?? 99))
    .filter((r) => hasAnswers([r.total, ...r.cells]));
}

// ── §8.2 Answers to a first raise ───────────────────────────────────────────────────────────

export function vsOpenHeading(): string {
  return t('Answers to a first raise, by position');
}

export const VS_OPEN_HINT = t(
  'Answers to an open, a steal or an isolation raise, by the answering seat. 3-bet: re-raised with nobody calling in front; squeeze: re-raised after a call. Players who had limped are left out: they answer a raise of their own limp.',
);

/** The four answers of §8.2, in column order. */
export const VS_OPEN_COLUMNS = ['three_bet', 'squeeze', 'call', 'fold'] as const;
export type VsOpenColumn = (typeof VS_OPEN_COLUMNS)[number];

export const VS_OPEN_WORDS: Readonly<Record<VsOpenColumn, string>> = {
  three_bet: '3-Bet',
  squeeze: 'Squeeze',
  call: t('Call'),
  fold: t('Fold'),
};

/** The toggle that turns the blinds' rows into a position × opener matrix (§8.5). */
export const BY_OPENER = t('By opener');

/** The blinds whose rows split by opener. */
const MATRIX_POS: readonly Pos[] = ['SB', 'BB'];

export interface VsOpenLine {
  /** Stable React key. */
  key: string;
  pos: Pos;
  opener: Pos | 'any';
  /** The position ("BB"), or the opener under it ("vs BTN"). */
  label: string;
  /** An opener row under its position's row. */
  nested: boolean;
  row: VsOpenRow;
}

/**
 * The rows to draw: each position's 'any' row in `POS_ORDER`; with `byOpener`, the SB and BB rows
 * are followed by one row per opener with answers (the position × opener matrix). Rows without an
 * answer on either side are left out.
 */
export function vsOpenLines(rows: readonly VsOpenRow[], byOpener: boolean): VsOpenLine[] {
  const answered = rows.filter((r) => hasAnswers(VS_OPEN_COLUMNS.map((c) => r[c])));
  const sorted = [...answered].sort((a, b) => posIndex(a.pos) - posIndex(b.pos) || posIndex(a.opener) - posIndex(b.opener));
  const out: VsOpenLine[] = [];
  for (const r of sorted) {
    if (r.opener === 'any') {
      out.push({ key: `${r.pos}-any`, pos: r.pos, opener: 'any', label: r.pos, nested: false, row: r });
    } else if (byOpener && MATRIX_POS.includes(r.pos)) {
      out.push({ key: `${r.pos}-${r.opener}`, pos: r.pos, opener: r.opener, label: t('vs {opener}', { opener: r.opener }), nested: true, row: r });
    }
  }
  return out;
}

/** Whether the "By opener" toggle has anything to show. */
export function hasOpenerRows(rows: readonly VsOpenRow[]): boolean {
  return rows.some((r) => r.opener !== 'any' && MATRIX_POS.includes(r.pos) && hasAnswers(VS_OPEN_COLUMNS.map((c) => r[c])));
}

/** The B side's row of the same position and opener. */
export function vsOpenRowOf(rows: readonly VsOpenRow[] | undefined, pos: Pos, opener: Pos | 'any'): VsOpenRow | undefined {
  return rows?.find((r) => r.pos === pos && r.opener === opener);
}

// ── §8.3 Blinds against a steal ─────────────────────────────────────────────────────────────

export function vsStealHeading(): string {
  return t('Blinds against a steal, by size');
}

export const VS_STEAL_HINT = t(
  "The small and big blind answering a steal from CO, BTN or SB (not heads-up), by the steal's raise-to in bb.",
);

/** Which answer the size cells show (a toggle; one share per cell keeps the table readable). */
export type StealView = 'fold' | 'call' | 'three_bet';
export const STEAL_VIEWS: readonly StealView[] = ['fold', 'call', 'three_bet'];
export const STEAL_VIEW_WORDS: Readonly<Record<StealView, string>> = {
  fold: t('Fold'),
  call: t('Call'),
  three_bet: '3-Bet',
};

/** The size columns: `PRE_SIZE_BUCKETS`, then all sizes. */
export const STEAL_COLUMNS: readonly (PreSizeBucket | 'all')[] = [...PRE_SIZE_BUCKETS, 'all'];

/** "BB vs BTN" */
export function stealRowLabel(row: Pick<VsStealRow, 'defender' | 'stealer'>): string {
  return t('{defender} vs {stealer}', { defender: row.defender, stealer: row.stealer });
}

const STEALERS = ['CO', 'BTN', 'SB'] as const;

/** SB then BB, stealer CO, BTN, SB; pairs without an answer left out. */
export function vsStealRows(rows: readonly VsStealRow[]): VsStealRow[] {
  const def = (d: VsStealRow['defender']) => (d === 'SB' ? 0 : 1);
  return [...rows]
    .filter((r) => hasAnswers([r.total.fold, r.total.call, r.total.three_bet, ...r.cells.flatMap((c) => [c.fold, c.call, c.three_bet])]))
    .sort((a, b) => def(a.defender) - def(b.defender) || STEALERS.indexOf(a.stealer) - STEALERS.indexOf(b.stealer));
}

/** The cell of a column ('all' = the row's total). */
export function stealCell(row: VsStealRow | undefined, bucket: PreSizeBucket | 'all'): VsStealCell | undefined {
  if (!row) return undefined;
  return bucket === 'all' ? row.total : row.cells.find((c) => c.bucket === bucket);
}

export function vsStealRowOf(rows: readonly VsStealRow[] | undefined, row: Pick<VsStealRow, 'defender' | 'stealer'>): VsStealRow | undefined {
  return rows?.find((r) => r.defender === row.defender && r.stealer === row.stealer);
}

// ── §8.4 The raiser's answer to a re-raise ──────────────────────────────────────────────────

export function reraiseHeading(): string {
  return t('Answer to a re-raise, by position');
}

export const RERAISE_HINT = t(
  'The player whose raise was re-raised: folded, called or raised again. A 3-bet answers an open; a 4-bet answers a 3-bet.',
);

export const RERAISE_COLUMNS = ['fold', 'call', 'raise'] as const;
export type ReraiseColumn = (typeof RERAISE_COLUMNS)[number];

/** The two halves side by side, with the raise column's name. */
export const RERAISE_PARTS = [
  { key: 'vs_3bet', title: t('Facing a 3-bet'), raise: '4-Bet' },
  { key: 'vs_4bet', title: t('Facing a 4-bet'), raise: '5-Bet' },
] as const;

export const RERAISE_WORDS: Readonly<Record<Exclude<ReraiseColumn, 'raise'>, string>> = {
  fold: t('Fold'),
  call: t('Call'),
};

/** Rows in `POS_ORDER`, those without an answer left out. */
export function reraiseRows(rows: readonly ReraiseAnswerRow[]): ReraiseAnswerRow[] {
  return rows
    .filter((r) => hasAnswers(RERAISE_COLUMNS.map((c) => r[c])))
    .sort((a, b) => posIndex(a.pos) - posIndex(b.pos));
}

export function reraiseRowOf(rows: readonly ReraiseAnswerRow[] | undefined, pos: Pos): ReraiseAnswerRow | undefined {
  return rows?.find((r) => r.pos === pos);
}

/** Whether the whole response holds no answer at all (every table empty). */
export function aggressionEmpty(r: AggressionResponse): boolean {
  return raiseRows(r.raises).length === 0
    && vsOpenLines(r.vs_open, false).length === 0
    && vsStealRows(r.vs_steal).length === 0
    && reraiseRows(r.vs_3bet).length === 0
    && reraiseRows(r.vs_4bet).length === 0;
}
