/**
 * Stats tab helpers (pure): what a pick in the stat detail shows and what "Explore this spot" puts
 * into the global filter.
 *
 * A stat's chain (`CellDetail.chain`) is the matrix's filter (`matrixChain`: the scope with a
 * session as its date range, the clean view, the other steps the matrix applies) followed by the
 * cell's own steps (position group + quick-filter row). The scope and the clean view stay in the
 * filter as they are, so only the rest (and a sub-selection after it) is pushed.
 */
import { isScopeStep } from '@/lib/modern/filter';
import type { HandsSelection } from '@/lib/api-general';
import type { SplitRow, Step } from '@/lib/reports/types';

/**
 * A pick inside the stat detail whose hands fill the tab: a hand-value category / board / bet size
 * (the stat's own hands list), 13x13 classes or a Next Actions row (hands of a narrower chain).
 */
export type StatPick =
  | { kind: 'cell'; selection: HandsSelection }
  | { kind: 'range'; cells: string[]; chain: Step[] }
  | { kind: 'next'; key: string; label: string; chain: Step[] };

const stepKey = (s: Step) => JSON.stringify({ ...s, label: undefined });

/**
 * The steps of a stat's chain that the situation should hold: no scope steps, and none of the clean
 * view's (`clean`), which would show twice, as its pill and as a situation pill the view can't clear.
 */
export function exploreSteps(detailChain: readonly Step[], clean: readonly Step[] = []): Step[] {
  const own = new Set(clean.map(stepKey));
  return detailChain.filter((s) => !isScopeStep(s) && !own.has(stepKey(s)));
}

/** The stat's chain narrowed to preflop hand classes (13x13 Range tab). */
export function withCells(detailChain: readonly Step[], cells: readonly string[]): Step[] {
  return [...detailChain, { k: 'cells', v: [...cells], label: cells.join(', ') }];
}

/** The stat's chain narrowed to a Next Actions row. */
export function withNextRow(detailChain: readonly Step[], row: Pick<SplitRow, 'caption' | 'filter'>): Step[] {
  return [...detailChain, { ...row.filter, label: row.filter.label ?? row.caption } as Step];
}

/** Title of a pick (the hands view's pill). */
export function pickLabel(pick: StatPick): string {
  if (pick.kind === 'cell') return pick.selection.label;
  if (pick.kind === 'range') return pick.cells.join(', ');
  return pick.label;
}

/** The chain "Explore this spot" uses for a pick; null when no filter step expresses it. */
export function pickChain(pick: StatPick): Step[] | null {
  return pick.kind === 'cell' ? null : pick.chain;
}
