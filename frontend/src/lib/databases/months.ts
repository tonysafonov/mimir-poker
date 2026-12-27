/**
 * Data › a database's "hands by month" strip (docs/specs/MODERN-UI.md "Data"). Contract of
 * GET /api/workspaces/{id}/months (backend/app/api/workspaces.py `workspace_months`): the months of
 * `played_at` (the computer's local time, like the database's date range) that have hands, cash
 * (session type NULL included) and tournament hands apart, in order. Pure apart from the client.
 */

export interface MonthCount {
  /** "2026-03" */
  month: string;
  cash: number;
  tournament: number;
}

export interface WorkspaceMonths {
  months: MonthCount[];
}

export interface MonthBar extends MonthCount {
  total: number;
}

const next = (month: string): string => {
  const [y, m] = month.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
};

/**
 * Every month from the first with hands to the last, the months without hands as zeros, so a gap
 * in the play shows as a gap in the strip. Empty input: no bars.
 */
export function monthSeries(months: readonly MonthCount[]): MonthBar[] {
  if (months.length === 0) return [];
  const sorted = [...months].sort((a, b) => a.month.localeCompare(b.month));
  const byMonth = new Map(sorted.map((m) => [m.month, m]));
  const last = sorted[sorted.length - 1].month;
  const out: MonthBar[] = [];
  for (let m = sorted[0].month; ; m = next(m)) {
    const row = byMonth.get(m);
    const cash = row?.cash ?? 0;
    const tournament = row?.tournament ?? 0;
    out.push({ month: m, cash, tournament, total: cash + tournament });
    if (m === last || out.length > 1200) break;
  }
  return out;
}

/** The smallest bar of a month with hands, px: a small month never looks like an empty one. */
export const MIN_BAR_PX = 4;

/**
 * A month's bar height in px out of `fullPx` (the busiest month). Square-root scale, so a month of
 * 4k hands next to one of 115k still shows, with MIN_BAR_PX as the floor; 0 hands = 0.
 */
export function barHeight(total: number, max: number, fullPx: number): number {
  if (total <= 0 || max <= 0) return 0;
  return Math.max(MIN_BAR_PX, Math.round(Math.sqrt(total / max) * fullPx));
}

/** Whether a bar gets a month label: every month up to 12 bars, else the quarters' first months (Jan, Apr, Jul, Oct). */
export function labelled(bars: readonly Pick<MonthBar, 'month'>[], index: number): boolean {
  if (bars.length <= 12) return true;
  return (Number(bars[index].month.slice(5, 7)) - 1) % 3 === 0;
}

export async function getWorkspaceMonths(workspaceId: number): Promise<WorkspaceMonths> {
  const res = await fetch(`/api/workspaces/${workspaceId}/months`);
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  return res.json();
}
