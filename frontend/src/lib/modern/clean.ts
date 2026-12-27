/**
 * Clean view and matrix helpers of the Stats tab and the bar's clean view control (pure).
 *
 * A date window is the clean option that needs no field of its own: it is the filter's date step,
 * so the bar's date control always shows it and it can't apply unseen.
 */
import { CLEAN_STACK_CHOICES, isMatrixStep, isScopeStep, pillLabel, type CheckpointRef, type CleanPill, type ModernFilter } from '@/lib/modern/filter';
import { lastPresetId, presetOf, stepOfPeriod } from '@/lib/reports/steps';
import type { Step } from '@/lib/reports/types';
import { t } from '@/lib/i18n';

type DateStep = Extract<Step, { k: 'date' }>;

/** Not checked against Hand2Note: chosen. Old hands show a game the player may no longer play, and a month is a common window to read recent play by. */
export const CLEAN_WINDOW_DAYS = 30;

/** Radio values of the date window choice; a checkpoint is `checkpoint:<id>`. */
export const WINDOW_ALL = 'all';
export const WINDOW_LAST_DAYS = lastPresetId(CLEAN_WINDOW_DAYS, 'days');
/** A date the window choice doesn't list (set in the date control): no radio is on. */
export const WINDOW_OTHER = 'other';

/** A checkpoint the window choice lists (lib/api.ts `Checkpoint`). */
export interface WindowCheckpoint extends CheckpointRef {
  name: string;
}

const since = (point: CheckpointRef) => point.checkpoint_at.slice(0, 19);

export const checkpointWindow = (point: CheckpointRef) => `checkpoint:${point.id}`;

/** The date window a date step is, for the radio group. */
export function windowValue(step: DateStep | undefined, checkpoints: readonly CheckpointRef[]): string {
  if (!step) return WINDOW_ALL;
  if (presetOf(step) === WINDOW_LAST_DAYS) return WINDOW_LAST_DAYS;
  const open = !step.to && !step.last_session;
  const point = open ? checkpoints.find((p) => since(p) === step.from) : undefined;
  return point ? checkpointWindow(point) : WINDOW_OTHER;
}

/** The date step of a window: the last days stay relative, a checkpoint is exact. Null = no date step. */
export function windowStep(value: string, checkpoints: readonly WindowCheckpoint[], now: Date = new Date()): Step | null {
  if (value === WINDOW_LAST_DAYS) return stepOfPeriod({ kind: 'preset', id: WINDOW_LAST_DAYS }, now);
  const point = checkpoints.find((p) => checkpointWindow(p) === value);
  return point ? { k: 'date', from: since(point), label: t('Since {name}', { name: point.name }) } : null;
}

/** The stack caps on offer; a linked cap outside them stays listed, so the choice shows what applies. */
export function stackChoices(current: number | undefined): number[] {
  return [...new Set<number>([...CLEAN_STACK_CHOICES, ...(current === undefined ? [] : [current])])].sort((a, b) => a - b);
}

/** Whether something the user set can be what left the matrix without hands (else nothing is imported yet). */
export function matrixFiltered(f: ModernFilter, clean: readonly CleanPill[]): boolean {
  return f.player != null || clean.length > 0 || f.steps.some(isMatrixStep);
}

/** The steps left once everything the matrix applies is cleared: what it ignores can't be what emptied it. */
export function withoutMatrixSteps(steps: readonly Step[]): Step[] {
  return steps.filter((s) => !isMatrixStep(s));
}

/** Names of the steps that narrow the matrix below a whole scope (the matrix chain, clean view included). */
export function narrowingLabels(chain: readonly Step[]): string[] {
  return chain.filter((s) => !isScopeStep(s)).map(pillLabel);
}
