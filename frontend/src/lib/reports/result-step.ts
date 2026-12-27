/**
 * The `result` step (lib/reports/types.ts): a hand-result flag a clicked WTSD / Won Hand stat adds.
 * Keep the original all-showdowns filter available for saved reports.
 */
import type { ResultFlag } from './types';

const RESULT_LABEL: Record<ResultFlag, string> = {
  went_to_showdown: 'Went to Showdown',
  postflop_showdown: 'Showdown after flop action',
  won_hand: 'Won Hand',
};

export function isResultFlag(v: unknown): v is ResultFlag {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(RESULT_LABEL, v);
}

/** Chip text for a result flag. */
export function resultLabel(v: ResultFlag): string {
  return RESULT_LABEL[v];
}
