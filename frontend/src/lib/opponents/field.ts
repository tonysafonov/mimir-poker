/**
 * "How the field plays", pure (spec docs/specs/FIELD.md §4.2, §4.4; contract ./types.ts; tests in
 * tests/opponents-field.test.ts): which stats the table lists, which columns it shows, each figure
 * with its sample, sample level and 95% interval, the column captions, and "Where you differ".
 *
 * Columns (§4.2): All opponents (every decision of the field, the target's answers included), the
 * cohort of the switch (cash, not All), Against others and Against you (a hero target: the field's
 * decisions not against him / against him, from the stored vs-user bits), the compare picker's B
 * side, the bar's reference file, and the target himself (GET /api/general, the Stats tab's cache).
 *
 * The numbers are the General screen's cells counted over the field's seats; nothing here computes
 * a stat. The field's numbers carry no colour (§0.5); the target's own follow the Stats tab's Stat
 * Appearance. Intervals: Wilson 95% on an action cell's cases / opps; on an expression cell (WTSD,
 * W$SD, WWSF, AFq) Wilson on its count over its denominator, read from the cell's inputs (W$SD's
 * `sample` is hands, not showdowns), else on round(value × sample / 100) of the sample (not checked
 * against Hand2Note: chosen, Hand2Note draws no interval).
 */
import type { GeneralCell } from '@/lib/api-general';
import { cellNumber, fixed, grouped, plural, resolveCellDisplay, signed } from '@/lib/format';
import { FOCUS_MIN_DECISIONS, FOCUS_MIN_GAP_POINTS, intervalsApart } from '@/lib/focus/rank';
import { wilsonBand, type CompareCell } from '@/lib/modern/compare';
import type { SessionType } from '@/lib/players/types';
import type { Interval } from '@/lib/spots/row';
import { sampleLevel, type SampleLevel } from '@/lib/statistics/cell-info';
import { cohortHint, cohortName, groupOf } from './cohort';
import { fieldDifference } from './compare-fields';
import type { CohortKey, FieldGroup, FieldResponse, FieldVsCell } from './types';
import { t } from '@/lib/i18n';

export type FieldSection = 'preflop' | 'postflop' | 'showdown';

export interface FieldRowDef {
  /** General cell id: the same id in the field response and in GET /api/general. */
  id: string;
  /** Stat names stay English (lib/i18n/README.md). */
  label: string;
  section: FieldSection;
}

/** The stats of the table, in order. Each id is in the backend's FIELD_CELLS. Not checked against Hand2Note: chosen, what players read a pool by. */
export const FIELD_ROWS: readonly FieldRowDef[] = [
  { id: 'summary.vpip.Total', label: 'VPIP', section: 'preflop' },
  { id: 'summary.pfr.Total', label: 'PFR', section: 'preflop' },
  { id: 'preflop.three_bet.Total', label: '3-Bet', section: 'preflop' },
  { id: 'preflop.fold_to_3bet.Total', label: 'Fold to 3-Bet', section: 'preflop' },
  { id: 'steal.steal.Total', label: 'Steal', section: 'preflop' },
  { id: 'steal.vs_steal_fold.SB', label: 'Fold to Steal, SB', section: 'preflop' },
  { id: 'steal.vs_steal_fold.BB', label: 'Fold to Steal, BB', section: 'preflop' },
  { id: 'postflop.cbet.Flop', label: 'C-Bet Flop', section: 'postflop' },
  { id: 'postflop.cbet.Turn', label: 'C-Bet Turn', section: 'postflop' },
  { id: 'postflop.cbet.River', label: 'C-Bet River', section: 'postflop' },
  { id: 'postflop.fold_to_cbet.Flop', label: 'Fold to C-Bet Flop', section: 'postflop' },
  { id: 'postflop.fold_to_cbet.Turn', label: 'Fold to C-Bet Turn', section: 'postflop' },
  { id: 'postflop.fold_to_cbet.River', label: 'Fold to C-Bet River', section: 'postflop' },
  { id: 'postflop.afq.Flop', label: 'AFq Flop', section: 'postflop' },
  { id: 'postflop.afq.Turn', label: 'AFq Turn', section: 'postflop' },
  { id: 'postflop.afq.River', label: 'AFq River', section: 'postflop' },
  { id: 'postflop.wtsd.Total', label: 'WTSD', section: 'showdown' },
  { id: 'postflop.wsd.Total', label: 'W$SD', section: 'showdown' },
  { id: 'postflop.wwsf.Total', label: 'WWSF', section: 'showdown' },
];

export const FIELD_SECTION_WORDS: Readonly<Record<FieldSection, string>> = {
  preflop: t('Preflop'),
  postflop: t('Postflop'),
  showdown: t('Showdown'),
};

/**
 * Share of a group's seats held by its five biggest players above which a cohort column says its
 * interval understates the spread between players (§4.2). Not checked against Hand2Note: chosen.
 */
export const TOP5_WARN_SHARE = 0.5;

// ── Columns ─────────────────────────────────────────────────────────────────────────────────

/**
 * A column of the table: `all` the whole field, `cohort` the switch's cohort, `others` / `vs_me`
 * the field's decisions not against / against the target, `b` the compare picker's second field,
 * `reference` the bar's loaded file, `you` the target.
 */
export type FieldColumn = 'all' | 'cohort' | 'others' | 'vs_me' | 'b' | 'reference' | 'you';

export interface FieldColumnsInput {
  field: FieldResponse;
  cohort: CohortKey;
  session: SessionType;
  /** The compare picker is on (§12). */
  compare: boolean;
  /** The bar's reference file is the baseline (§12). */
  reference: boolean;
}

/** The columns in order (§4.2). */
export function fieldColumns({ field, cohort, session, compare, reference }: FieldColumnsInput): FieldColumn[] {
  const out: FieldColumn[] = ['all'];
  if (cohort !== 'all' && session === 'cash') out.push('cohort');
  if (field.vs_me === 'ok') out.push('others', 'vs_me');
  if (compare) out.push('b');
  if (reference) out.push('reference');
  out.push('you');
  return out;
}

/** The column the cohort's numbers are read from: the cohort when the switch is not All, else All. */
export function shownColumn(columns: readonly FieldColumn[]): 'all' | 'cohort' {
  return columns.includes('cohort') ? 'cohort' : 'all';
}

// ── Figures ─────────────────────────────────────────────────────────────────────────────────

/** One number of the table. */
export interface FieldFigure {
  /** "23.8" (field) or the Stats tab's text (you); "--" without one. */
  text: string;
  /** 0-100; null without one ("--", or an infinite ratio). */
  value: number | null;
  /** Opportunities behind it; null = not known. */
  sample: number | null;
  level: SampleLevel;
  /** Wilson 95%, 0-100; null without a sample. */
  band: Interval | null;
}

const NO_FIGURE: FieldFigure = { text: '--', value: null, sample: 0, level: 'none', band: null };

const isAction = (cell: Pick<GeneralCell, 'cases' | 'opps'>) => typeof cell.cases === 'number' && typeof cell.opps === 'number';

/**
 * An expression cell's own count and denominator, read from its `inputs` (§4.2): the pair whose
 * ratio is the value. For W$SD the denominator is the number
 * of showdowns following a flop decision, the same sample used in Stats. Null when the
 * inputs are not such a pair (or the cell is an action cell).
 */
export function expressionCounts(cell: Pick<GeneralCell, 'inputs' | 'value'> | undefined): { cases: number; opps: number } | null {
  const inputs = cell?.inputs;
  if (!inputs) return null;
  const nums = Object.values(inputs).filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0);
  if (nums.length !== 2) return null;
  const [cases, opps] = nums[0] <= nums[1] ? nums : [nums[1], nums[0]];
  if (!(opps > 0)) return { cases: 0, opps: 0 };
  const value = typeof cell?.value === 'number' ? cell.value : null;
  if (value === null || Math.abs((cases / opps) * 100 - value) > 0.01) return null;
  return { cases, opps };
}

/** The chances behind a cell: an action cell's opportunities, an expression's denominator, else its sample. */
export function cellSample(cell: GeneralCell): number | null {
  return expressionCounts(cell)?.opps ?? cell.sample ?? cell.opps ?? null;
}

/**
 * A cell's 95% interval (§4.2): Wilson on cases / opps for an action cell and for an expression
 * whose inputs are its count and denominator (WTSD, W$SD, WWSF, AFq); otherwise on round(value ×
 * sample / 100) of the sample. Null without a sample.
 */
export function cellBand(cell: GeneralCell | undefined): Interval | null {
  if (!cell) return null;
  if (isAction(cell)) return (cell.opps ?? 0) > 0 ? wilsonBand(((cell.cases ?? 0) / (cell.opps ?? 1)) * 100, cell.opps ?? 0) : null;
  const counts = expressionCounts(cell);
  if (counts) return counts.opps > 0 ? wilsonBand((counts.cases / counts.opps) * 100, counts.opps) : null;
  const value = cellNumber(cell);
  const sample = cell.sample ?? 0;
  if (!Number.isFinite(value) || !(sample > 0)) return null;
  const hits = Math.round((value * sample) / 100);
  return wilsonBand((hits / sample) * 100, sample);
}

/** "23.1–24.5" */
export function bandWords(band: Interval): string {
  return `${fixed(band[0], 1)}–${fixed(band[1], 1)}`;
}

/** A field cell: one decimal, its sample, level and interval. No colour (§0.5). */
export function fieldFigure(cell: GeneralCell | undefined): FieldFigure {
  if (!cell) return NO_FIGURE;
  const n = cellNumber(cell);
  const sample = cellSample(cell);
  const value = Number.isFinite(n) ? n : null;
  if (value === null || sample === 0) return { ...NO_FIGURE, sample: sample ?? 0 };
  return { text: fixed(value, 1), value, sample, level: sampleLevel(sample), band: cellBand(cell) };
}

/** Counts as a figure (Against you, Against others). */
function countsFigure(cases: number, opps: number): FieldFigure {
  if (!(opps > 0)) return { ...NO_FIGURE, sample: Math.max(opps, 0) };
  return fieldFigure({ cases, opps, sample: opps, value: (cases / opps) * 100 });
}

/** The target's own cell as the Stats tab shows it (its text and Stat Appearance), with its interval for the gaps. */
export function youFigure(cell: GeneralCell | undefined): FieldFigure {
  if (!cell) return NO_FIGURE;
  const display = resolveCellDisplay(cell, 'percent');
  const sample = cellSample(cell);
  const n = cellNumber(cell);
  return { text: display.text, value: Number.isFinite(n) ? n : null, sample, level: sampleLevel(sample), band: cellBand(cell) };
}

/** A reference file's stat (`referenceCompareCells`): its value, else its corridor, as the file gives it. */
export function referenceFigure(cell: CompareCell | undefined): FieldFigure {
  if (!cell || (cell.value === null && cell.band === null)) return NO_FIGURE;
  const text = cell.value !== null ? fixed(cell.value, 1) : cell.band ? bandWords(cell.band) : '--';
  return { text, value: cell.value, sample: cell.sample, level: sampleLevel(cell.sample), band: cell.band };
}

/** Against others (§4.2): the column's action cell minus its against-me counts. Null on an expression cell. */
export function othersFigure(cell: GeneralCell | undefined, vs: FieldVsCell | undefined): FieldFigure | null {
  if (!cell || !isAction(cell)) return null;
  if (!vs) return null;
  return countsFigure((cell.cases ?? 0) - vs.cases, (cell.opps ?? 0) - vs.opps);
}

/** Against you (§4.3): the against-me counts of an action cell. Null on an expression cell (it has none). */
export function vsMeFigure(cell: GeneralCell | undefined, vs: FieldVsCell | undefined): FieldFigure | null {
  if (cell && !isAction(cell)) return null;
  if (!vs) return cell ? countsFigure(0, 0) : null;
  return countsFigure(vs.cases, vs.opps);
}

export interface FieldRow extends FieldRowDef {
  /** Per column: a figure; null = the column doesn't count this stat (an expression against you); absent = loading. */
  figures: Partial<Record<FieldColumn, FieldFigure | null>>;
  /** The shown column against the B side (§12): 'up' = A above B; null = no mark. */
  diff: 'up' | 'down' | null;
}

export interface FieldRowsInput {
  field: FieldResponse;
  cohort: CohortKey;
  columns: readonly FieldColumn[];
  /** The target's General cells; undefined while loading. */
  you: Record<string, GeneralCell> | undefined;
  /** The B side's field; undefined while loading (or off). */
  b?: FieldResponse | undefined;
  /** The reference file's cells by General cell id; null without a file. */
  reference?: Record<string, CompareCell> | null;
}

/** The table's rows with a figure per column. */
export function fieldRows({ field, cohort, columns, you, b, reference = null }: FieldRowsInput): FieldRow[] {
  const all = groupOf(field, 'all');
  const shown = shownColumn(columns) === 'cohort' ? groupOf(field, cohort) : all;
  const bGroup = b ? groupOf(b, shownColumn(columns) === 'cohort' ? cohort : 'all') : null;
  return FIELD_ROWS.map((def) => {
    const figures: Partial<Record<FieldColumn, FieldFigure | null>> = {};
    for (const c of columns) {
      switch (c) {
        case 'all': figures.all = fieldFigure(all.cells[def.id]); break;
        case 'cohort': figures.cohort = fieldFigure(shown.cells[def.id]); break;
        case 'others': figures.others = othersFigure(shown.cells[def.id], shown.vs_me?.[def.id]); break;
        case 'vs_me': figures.vs_me = vsMeFigure(shown.cells[def.id], shown.vs_me?.[def.id]); break;
        case 'b': if (bGroup) figures.b = fieldFigure(bGroup.cells[def.id]); break;
        case 'reference': figures.reference = referenceFigure(reference?.[def.id]); break;
        case 'you': if (you) figures.you = youFigure(you[def.id]); break;
      }
    }
    const a = figures[shownColumn(columns)];
    const bf = figures.b;
    const diff = a && bf ? fieldDifference({ value: a.value, sample: a.sample }, { value: bf.value, sample: bf.sample }) : null;
    return { ...def, figures, diff };
  });
}

// ── Captions ────────────────────────────────────────────────────────────────────────────────

export interface FieldColumnHead {
  column: FieldColumn;
  label: string;
  /** A small line under the label; null = none. */
  sub: string | null;
  /** The header's tooltip. */
  hint: string;
  /** A note under the header (the top-five note); null = none. */
  note: string | null;
}

export interface FieldHeadsInput {
  field: FieldResponse;
  cohort: CohortKey;
  columns: readonly FieldColumn[];
  /** The target's name when it is not the hero (§2.8); null for the hero. */
  targetName: string | null;
  /** The B side's name (§12). */
  bName?: string | null;
  /** The reference file's name and hint. */
  reference?: { name: string; hint: string } | null;
}

/** "from 1,234 players" under a cohort column (§4.2). */
export function fromPlayers(n: number): string {
  return t('from {players}', { players: `${grouped(n)} ${plural(n, 'player')}` });
}

/** The note under a cohort column whose five biggest players hold most seats (§4.2); null otherwise. */
export function top5Note(group: Pick<FieldGroup, 'top5_share' | 'seats'>): string | null {
  return group.seats > 0 && group.top5_share > TOP5_WARN_SHARE
    ? t('Five players hold most of these seats: the interval is narrower than the spread between players.')
    : null;
}

/** The columns' captions, sub-captions, tooltips and notes (§4.2, §2.8). */
export function fieldColumnHeads({ field, cohort, columns, targetName, bName = null, reference = null }: FieldHeadsInput): FieldColumnHead[] {
  const shownKey = shownColumn(columns) === 'cohort' ? cohort : 'all';
  const shown = groupOf(field, shownKey);
  return columns.map((column): FieldColumnHead => {
    switch (column) {
      case 'all':
        return {
          column, label: t('All opponents'),
          sub: targetName ? t('all their decisions, those against {name} included', { name: targetName }) : t('all their decisions, those against you included'),
          hint: targetName
            ? t('Every decision of every opponent seat in these hands, the answers to {name} included: a player with more hands weighs more. Hover a number for its interval.', { name: targetName })
            : t('Every decision of every opponent seat in these hands, the answers to you included: a player with more hands weighs more. Hover a number for its interval.'),
          note: null,
        };
      case 'cohort':
        return { column, label: cohortName(cohort), sub: fromPlayers(shown.players), hint: cohortHint(cohort, field.type_rule.min_hands), note: top5Note(shown) };
      case 'others':
        return {
          column, label: t('Against others'), sub: null,
          hint: targetName
            ? t("Their decisions where {name} was not the one they answered: the column's numbers minus those against {name} (action stats only).", { name: targetName })
            : t("Their decisions where you were not the one they answered: the column's numbers minus those against you (action stats only)."),
          note: null,
        };
      case 'vs_me':
        return {
          column, label: targetName ? t('Against {name}', { name: targetName }) : t('Against you'), sub: null,
          hint: targetName
            ? t('Their decisions where {name} was the one they answered, counted as the Stats tab counts its vs-you values (General rows only).', { name: targetName })
            : t('Their decisions where you were the one they answered, counted as the Stats tab counts its vs-you values (General rows only).'),
          note: null,
        };
      case 'b':
        return {
          column, label: bName ?? t('Second field'), sub: shownKey === 'all' ? null : cohortName(shownKey),
          hint: t('The same numbers over the second field you picked in Compare with…'), note: null,
        };
      case 'reference':
        return { column, label: reference?.name ?? t('Reference'), sub: null, hint: reference?.hint ?? '', note: null };
      case 'you':
        return {
          column, label: targetName ?? t('You'), sub: null,
          hint: targetName
            ? t("The same stat over {name}'s own hands of the filter, as the Stats tab counts it.", { name: targetName })
            : t('The same stat over your own hands of the filter, as the Stats tab counts it.'),
          note: null,
        };
    }
  });
}

/** The line that replaces both Against columns when the target is not a hero (§4.2); null otherwise. */
export function notHeroLine(field: FieldResponse, targetName: string | null): string | null {
  if (field.vs_me !== 'not_hero') return null;
  return t('Against {name}: counted against your accounts only.', { name: targetName ?? t('this player') });
}

// ── Where you differ (§4.4) ─────────────────────────────────────────────────────────────────

/** Rows listed under "Where you differ from the field". Not checked against Hand2Note: chosen, a glance and no more. */
export const FIELD_GAPS_SHOWN = 5;

export interface FieldGap {
  id: string;
  label: string;
  you: string;
  field: string;
  /** You minus the field, in points. */
  gap: number;
  gap_text: string;
}

/**
 * Where the target's own number stands clearly apart from the shown cohort's (All when the switch
 * is All): Focus's rule (lib/focus/rank.ts), at least `FOCUS_MIN_GAP_POINTS` points,
 * `FOCUS_MIN_DECISIONS` chances on each side, and the two Wilson intervals apart. The widest first,
 * at most `shown`. A gap is not good or bad: the field is not a target, so nothing here carries a
 * money colour.
 */
export function fieldGaps(rows: readonly FieldRow[], against: 'all' | 'cohort' = 'all', shown: number = FIELD_GAPS_SHOWN): FieldGap[] {
  const out: FieldGap[] = [];
  for (const r of rows) {
    const you = r.figures.you;
    const field = r.figures[against];
    if (!you || !field || you.value === null || field.value === null || you.sample === null || field.sample === null) continue;
    if (you.sample < FOCUS_MIN_DECISIONS || field.sample < FOCUS_MIN_DECISIONS) continue;
    const gap = you.value - field.value;
    if (Math.abs(gap) < FOCUS_MIN_GAP_POINTS) continue;
    if (!intervalsApart(wilsonBand(you.value, you.sample), wilsonBand(field.value, field.sample))) continue;
    out.push({ id: r.id, label: r.label, you: fixed(you.value, 0), field: fixed(field.value, 0), gap, gap_text: signed(gap, 0) });
  }
  return out.sort((a, b) => Math.abs(b.gap) - Math.abs(a.gap)).slice(0, shown);
}

/** "+10 points" */
export function gapWords(g: Pick<FieldGap, 'gap_text'>): string {
  return t('{gap} points', { gap: g.gap_text });
}
