/**
 * The Focus checklist: the standard spots in a fixed order, the player's frequency next to the
 * field's, like a dashboard. Rows are the spot tree's `overlaps` (./types.ts), mapped by key; a stat
 * without chances has no overlap and its row is left out. Pure; the numbers are the tree's.
 *
 * Mimir Poker's own analytics: the rows, the gap and the rules are ours, and nothing here has a
 * Hand2Note number to match. A gap says the player differs from the other players in his games, not
 * that one of them is right, so it carries no good or bad colour.
 */
import type { Step } from '@/lib/reports/types';
import { FOCUS_MIN_DECISIONS, FOCUS_MIN_GAP_POINTS, intervalsApart, treeCompareNote, type SpotTreeCompare } from './rank';
import type { FieldFrequency, SpotOverlap, SpotTreeResponse, SpotTreeRules } from './types';
import { t } from '@/lib/i18n';

/** One line on what a stat counts: the row's tooltip. The label comes from the overlap. */
interface ChecklistSpec {
  key: string;
  hint: string;
}

/** Not checked against Hand2Note: chosen: the standard spots, in the order a hand plays them. */
const CHECKLIST_SPECS: readonly { label: string; rows: readonly ChecklistSpec[] }[] = [
  {
    label: t('Preflop'),
    rows: [
      { key: 'V01', hint: t('Calls or raises preflop, of your preflop decisions.') },
      { key: 'V02', hint: t('Raises preflop, of your preflop decisions where a raise was possible.') },
      { key: 'P01', hint: t('The first raise preflop, limpers in front or not, of your turns before any raise.') },
      { key: 'P07', hint: t('A raise facing exactly one raise, squeezes included, of the times you could re-raise.') },
      { key: 'P03', hint: t('Folds to a 3-bet after making the first raise. Squeezes are not counted.') },
      { key: 'P26F', hint: t('Folds in the big blind to an opening raise from the button or the small blind.') },
    ],
  },
  {
    label: t('Postflop'),
    rows: [
      { key: 'C01', hint: t('Flop bets when the first raise preflop was yours and your last preflop action.') },
      { key: 'C02', hint: t('Turn bets after a continuation bet on the flop.') },
      { key: 'C03', hint: t('River bets after a continuation bet on the flop and a bet on the turn.') },
      { key: 'C04', hint: t('Folds to the final preflop raiser’s flop bet after calling the raise.') },
      { key: 'C08', hint: t('Raises a flop bet after calling the first raise preflop.') },
    ],
  },
];

export interface ChecklistRow {
  key: string;
  label: string;
  hint: string;
  /** Steps that open the row: the overlap's own. */
  steps: Step[];
  chances: number;
  /** Percent; null without a value. */
  you: number | null;
  /** Percent; null when the field can't be read here (`readableField`). */
  field: number | null;
  /** You minus field, in points; null on a thin row or without a field. */
  gap: number | null;
  /** Under `FOCUS_MIN_DECISIONS`: drawn muted, with no gap. */
  thin: boolean;
  /** The gap is at least `FOCUS_MIN_GAP_POINTS` and the two intervals do not touch. */
  apart: boolean;
  /** The same stat over the comparison's hands, percent; null without one. */
  compare: number | null;
}

export interface ChecklistGroup {
  label: string;
  rows: ChecklistRow[];
}

/** The field's frequency, unless it covers too little of the sample to stand next to it. */
export function readableField(field: FieldFrequency | null, rules: Pick<SpotTreeRules, 'min_coverage'>): FieldFrequency | null {
  return field !== null && field.pct !== null && field.coverage >= rules.min_coverage ? field : null;
}

function checklistRow(spec: ChecklistSpec, overlap: SpotOverlap, rules: Pick<SpotTreeRules, 'min_coverage'>, compared: SpotOverlap | undefined): ChecklistRow {
  const field = readableField(overlap.field, rules);
  const thin = overlap.opps < FOCUS_MIN_DECISIONS;
  const gap = !thin && field?.pct != null && overlap.pct !== null ? overlap.pct - field.pct : null;
  return {
    key: overlap.key,
    label: overlap.label,
    hint: spec.hint,
    steps: overlap.steps,
    chances: overlap.opps,
    you: overlap.pct,
    field: field?.pct ?? null,
    gap,
    thin,
    apart: gap !== null && Math.abs(gap) >= FOCUS_MIN_GAP_POINTS && intervalsApart(overlap.ci, field?.ci ?? null),
    compare: compared?.pct ?? null,
  };
}

/** The checklist of a tree: the fixed order, without the rows and groups the tree has no sample for. `compared`: a tree over the comparison's hands. */
export function focusChecklist(
  tree: Pick<SpotTreeResponse, 'overlaps' | 'rules'>,
  compared?: Pick<SpotTreeResponse, 'overlaps'>,
): ChecklistGroup[] {
  const overlaps = new Map(tree.overlaps.map((o) => [o.key, o]));
  const others = new Map(compared?.overlaps.map((o) => [o.key, o]));
  return CHECKLIST_SPECS.flatMap(({ label, rows }) => {
    const read = rows.flatMap((spec) => {
      const overlap = overlaps.get(spec.key);
      return overlap ? [checklistRow(spec, overlap, tree.rules, others.get(spec.key))] : [];
    });
    return read.length > 0 ? [{ label, rows: read }] : [];
  });
}

/** Why the checklist has no compare column; null when it has one, or nothing is compared. Regulars and a file carry no frequency per row. */
export function checklistCompareNote(compare: SpotTreeCompare | null): string | null {
  const note = treeCompareNote(compare);
  if (note !== null) return note;
  return compare && (compare.reference || compare.target?.kind === 'regulars') ? t('{name}: see Spots.', { name: compare.source.name }) : null;
}

// ── Stack depth ────────────────────────────────────────────────────────────────────────────

export type FocusStack = 'all' | 'under_20' | '20_40' | '40_plus';

/**
 * The tournament checklist's stack switch, in bb. Not checked against Hand2Note: chosen: the short
 * end of the spot tree's `stack_cuts`. Half-open, like the `stack` step: 20 bb is in 20-40.
 */
export const FOCUS_STACKS: readonly { value: FocusStack; label: string; steps: readonly Step[] }[] = [
  { value: 'all', label: t('All'), steps: [] },
  { value: 'under_20', label: t('Under 20'), steps: [{ k: 'stack', lo: 0, hi: 20 }] },
  { value: '20_40', label: '20-40', steps: [{ k: 'stack', lo: 20, hi: 40 }] },
  { value: '40_plus', label: '40+', steps: [{ k: 'stack', lo: 40, hi: null }] },
];

/** The steps of a switch position. */
export function stackSteps(stack: FocusStack): readonly Step[] {
  return FOCUS_STACKS.find((s) => s.value === stack)?.steps ?? [];
}
