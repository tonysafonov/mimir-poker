/**
 * Save / Load of a page filter as a file (Hand2Note's Save Filter / Load Filter in the filter
 * dialog). Hand2Note saves a .h2nfilter file, which we can't read; ours is JSON with a
 * version tag. Like Hand2Note, a bad file is ignored (null), no error.
 */
import { restoreStrengthStep } from '@/lib/reports/strength-filter';
import { sanitizeLineStep } from '@/lib/lines/step';
import { isStep } from './step-guard';
import type { Step } from './types';

export const FILTER_FILE_VERSION = 1;
/** Hand2Note's save dialog suggests "my filter"; ours adds the .json extension. */
export const FILTER_FILE_NAME = 'my filter.json';

export function serializeFilter(steps: readonly Step[]): string {
  return JSON.stringify({ version: FILTER_FILE_VERSION, steps });
}

/** The steps of a filter file, unknown or malformed steps dropped; null when the file is not a filter. */
export function parseFilter(text: string): Step[] | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object') return null;
  const f = raw as { version?: unknown; steps?: unknown };
  if (f.version !== FILTER_FILE_VERSION || !Array.isArray(f.steps)) return null;
  return f.steps.filter(isStep).map(sanitizeLineStep).map(restoreStrengthStep);
}
