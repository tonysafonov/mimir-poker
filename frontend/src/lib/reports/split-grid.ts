/**
 * Pure model of a split-report grid's sorting, as Hand2Note shows it:
 * - rows keep the report's own row order, which is what the first column sorts by (never
 *   alphabetically); the backend sends the rows in that order;
 * - a fresh report is sorted by the first column ascending, shown as
 *   the sorted column;
 * - clicking the sorted column flips it, any other column (the first column included) starts
 *   descending;
 * - a stat with no sample sorts below every number, a stat the row
 *   lacks sorts as 0;
 * - the pinned Summary row exists only for 2+ rows and never takes part in the sort;
 * - a session-type switch resets every tab to the fresh sort (page 0's reports are rebuilt;
 *   `LowerReports` drops its kept sorts when `query.session_type` changes).
 * Where we differ: rows that tie keep the report's row order (Hand2Note keeps the order the rows had
 * before the click).
 */
import { fixed } from '@/lib/format/number';
import { t } from '@/lib/i18n';
import type { SplitColumn, SplitRow } from './types';

export const SUMMARY_KEY = '__summary__';

/** DataGrid column id of the entry column. */
export const ENTRY_COLUMN = 'entry';

/** Like every other column, the entry column sorts descending when it becomes the sorted one. */
export const ENTRY_SORT_DESC_FIRST = true;

/** A fresh split report: entry column ascending. A DataGrid sorting. */
export const SPLIT_DEFAULT_SORTING: { id: string; desc: boolean }[] = [{ id: ENTRY_COLUMN, desc: false }];

export interface SplitGridRow {
  key: string;
  caption: string;
  values: Record<string, number | null>;
  src: SplitRow | null;
  /** A balanced display value only. Sorts and comparisons keep the unrounded ratio. */
  shareText?: string;
  /** Position in the response: the report's own row order (positions BB, SB, BTN ...). */
  order: number;
}

export function splitGridRows(rows: readonly SplitRow[]): SplitGridRow[] {
  const grid: SplitGridRow[] = rows.map((r, order) => ({ key: r.key, caption: r.caption, values: r.values, src: r, order }));
  // Allocate hundredths of a percent by largest remainder within each complete
  // hand-start decision. Never normalize a partial or mixed sample.
  const groups = new Map<string, SplitGridRow[]>();
  for (const row of grid) {
    const step = row.src?.filter;
    if (step?.k !== 'next' || step.street !== 'preflop') continue;
    const group = step.a.split('_vs_')[1];
    if (!['limp', 'bb_limp', 'sb_complete'].includes(group)) continue;
    const members = groups.get(group) ?? [];
    members.push(row);
    groups.set(group, members);
  }
  for (const members of groups.values()) {
    const n = members[0].values.opps;
    if (!n || members.some(r => r.values.opps !== n || r.values.hands == null || r.values.stat_value == null)
      || members.reduce((sum, r) => sum + (r.values.hands ?? 0), 0) !== n) continue;
    const parts = members.map(row => {
      const units = (row.values.hands ?? 0) * 10000;
      return { row, whole: Math.floor(units / n), remainder: units % n };
    });
    const left = 10000 - parts.reduce((sum, p) => sum + p.whole, 0);
    parts.sort((a, b) => b.remainder - a.remainder);
    parts.forEach(({ row, whole }, i) => { row.shareText = fixed((whole + Number(i < left)) / 100, 2); });
  }
  return grid;
}

export function splitSummaryRow(summary: Record<string, number | null> | null | undefined, rowCount: number): SplitGridRow | null {
  return summary && rowCount > 1 ? { key: SUMMARY_KEY, caption: t('Summary'), values: summary, src: null, order: -1 } : null;
}

/**
 * The number a stat column sorts a row by: null when the stat has no sample (its sample key is 0)
 * or no value, 0 when the row has no such stat (a missing stat is
 * 0.0; Sample 0 is null).
 */
export function splitSortValue(values: Record<string, number | null | undefined>, column: Pick<SplitColumn, 'id' | 'sample'>): number | null {
  if (!(column.id in values)) return 0;
  const v = values[column.id];
  if (v === null || v === undefined || Number.isNaN(v)) return null;
  if (column.sample && values[column.sample] === 0) return null;
  return v;
}

/**
 * Ascending comparison of two sort values, null below every number (as Hand2Note sorts a stat
 * with no sample: first ascending, last descending).
 */
export function compareSplitValues(a: number | null, b: number | null): number {
  if (a === b) return 0;
  if (a === null) return -1;
  if (b === null) return 1;
  return a < b ? -1 : a > b ? 1 : 0;
}
