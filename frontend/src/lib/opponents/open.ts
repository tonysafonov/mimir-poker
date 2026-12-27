/**
 * The Field tab's click-through, pure (spec docs/specs/FIELD.md §2.6; tests in
 * tests/field-cohort.test.ts). A Field number was counted over the filter's scope and matrix steps
 * only, so the hands it opens in Hands / Results must be neither narrower nor wider than that count:
 *
 * 1. Keep the filter's scope steps (date, stakes, mode, session) and its plain steps whose kind is a
 *    matrix kind (`MATRIX_KINDS`); drop every other step (spot steps, `pot`, `raiser`, `covering`,
 *    card steps, `result`, ...). The clean view is a field of the filter, not a step: it stays, as
 *    the Field counted it (`matrixChain` applies it).
 * 2. For each step of the cell, in order: a `pos` step is intersected with the filter's `pos` step
 *    (empty → null: nothing opens); a `date` step is clipped to the filter's date range (empty →
 *    null); another plain step replaces the filter's step of the same kind (as `pushStep`); spot
 *    steps (`row`, `line`, `betsize`, `faced`, `next`) are appended in order.
 *
 * Not checked against Hand2Note: chosen (the Field is Mimir Poker's own screen).
 */
import {
  isMatrixStep, isScopeStep, isSpotStep, pushStep, setScope, withSteps, type ModernFilter, type ScopeKind,
} from '@/lib/modern/filter';
import { boundMs, resolvePresets } from '@/lib/reports/steps';
import type { Pos, Step } from '@/lib/reports/types';

type DateStep = Extract<Step, { k: 'date' }>;

/** Date ranges include the last day. An exact second at the next cutoff is outside it. */
function boundKey(bound: string, end: boolean): number {
  return boundMs(bound) + (end && bound.length === 10 ? 86_400_000 - 1 : 0);
}

/** The later of two starts / the earlier of two ends; an absent bound is open. */
function tighter(a: string | undefined, b: string | undefined, end: boolean): string | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  const ka = boundKey(a, end);
  const kb = boundKey(b, end);
  if (ka === kb) return a.length >= b.length ? a : b;
  return (end ? ka < kb : ka > kb) ? a : b;
}

/**
 * The cell's date range inside the filter's: null when they don't meet. The filter's step is read
 * with its preset resolved. Under Last Session the filter's step has no dates here: the cell's own
 * range is taken as it is (the backend clips a cell's range to the filter before sending it).
 */
export function clipDate(filterStep: DateStep | undefined, cell: DateStep, now: Date = new Date()): DateStep | null {
  const [resolved] = filterStep ? (resolvePresets([filterStep], now) as DateStep[]) : [undefined];
  const outer = resolved && !resolved.last_session ? resolved : undefined;
  const from = tighter(outer?.from, cell.from, false);
  const to = tighter(outer?.to, cell.to, true);
  if (from !== undefined && to !== undefined && boundKey(from, false) > boundKey(to, true)) return null;
  return { k: 'date', ...(from !== undefined ? { from } : {}), ...(to !== undefined ? { to } : {}) };
}

/** The cell's positions that the filter keeps: all of them without a filter `pos` step. */
export function intersectPos(filterPos: readonly Pos[] | undefined, cell: readonly Pos[]): Pos[] {
  if (!filterPos) return [...cell];
  const keep = new Set(filterPos);
  return cell.filter((p) => keep.has(p));
}

const SCOPE_KIND_SET: ReadonlySet<string> = new Set<ScopeKind>(['date', 'stakes', 'mode', 'session']);

/**
 * The filter that opens a Field number's hands: the filter's scope and matrix steps plus `steps`
 * (FIELD.md §2.6). Null when the steps can't meet the filter: an empty `pos` intersection, or a
 * date range outside the filter's. The player, the session type, the comparison and the clean view
 * stay as they are.
 */
export function withCellSteps(filter: ModernFilter, steps: readonly Step[], now: Date = new Date()): ModernFilter | null {
  let next = withSteps(filter, filter.steps.filter((s) => isScopeStep(s) || isMatrixStep(s)));
  for (const step of steps) {
    if (isSpotStep(step)) {
      next = { ...next, steps: [...next.steps, step] };
      continue;
    }
    if (step.k === 'pos') {
      const own = next.steps.find((s): s is Extract<Step, { k: 'pos' }> => s.k === 'pos');
      const v = intersectPos(own?.v, step.v);
      if (v.length === 0) return null;
      next = pushStep(next, { k: 'pos', v });
      continue;
    }
    if (step.k === 'date') {
      const own = next.steps.find((s): s is DateStep => s.k === 'date');
      const clipped = clipDate(own, step, now);
      if (!clipped) return null;
      next = setScope(next, 'date', clipped);
      continue;
    }
    next = SCOPE_KIND_SET.has(step.k) ? setScope(next, step.k as ScopeKind, step) : pushStep(next, step);
  }
  return withSteps(filter, next.steps);
}

/** Whether `withCellSteps` opens anything for these steps. */
export function canOpenCell(filter: ModernFilter, steps: readonly Step[], now: Date = new Date()): boolean {
  return withCellSteps(filter, steps, now) !== null;
}
