/**
 * Why Avg. Tables has no number: hands that include fast-fold hands have none (backend
 * app/sessions_h2n.py module docstring), because a fast-fold room names a new table for every
 * hand and the count would be hands per 90 s, not tables. The backend flags it in a split row's
 * values (`FAST_FOLD_TABLES`) and on the Stats tab's stat (`SpotStat.fast_fold`); the screens
 * show "--" with this as the hover.
 */
import { t } from '@/lib/i18n';
import type { SpotStat } from './types';

/** The values key set to 1 when a row's Avg. Tables is null because of fast-fold hands. */
export const FAST_FOLD_TABLES = 'avg_tables_fast_fold';

function fastFoldNote(): string {
  return t('Fast-fold tables change every hand, so they cannot be counted');
}

/** Hover of a split cell: the reason for a fast-fold Avg. Tables, else none. */
export function splitCellHover(columnId: string, values: Record<string, number | null>): string | undefined {
  return columnId === 'avg_tables' && values[FAST_FOLD_TABLES] ? fastFoldNote() : undefined;
}

/** Hover of a Stats tab / session stat: the reason for a fast-fold Avg. Tables, else its full name. */
export function statHover(stat: Pick<SpotStat, 'caption' | 'title' | 'fast_fold'>): string {
  return stat.fast_fold ? fastFoldNote() : (stat.title ?? stat.caption);
}
