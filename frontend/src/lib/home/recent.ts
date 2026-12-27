/**
 * Home's "after a session" figures (docs/specs/MODERN-UI.md "Home"): the last session and the last
 * 30 days beside the career. Each number comes from an endpoint another screen reads: the session
 * from Review's sessions list (GET /api/sessions), its curve from the results graph, the 30 days
 * from `reports/spot` (cash) or `tournaments/focus` (tournaments) with a date step. Pure.
 */
import { findPreset, lastPresetId } from '@/lib/reports/steps';
import type { ReportQuery, Step } from '@/lib/reports/types';
import type { SessionType } from '@/lib/players/types';
import type { SessionRow } from '@/lib/sessions/types';

/** The recent window beside the career. Not checked against Hand2Note: chosen (a month of play). */
export const RECENT_DAYS = 30;

/** The newest session of a list (the list comes newest first; sorted here all the same). */
export function lastSession(rows: readonly SessionRow[] | undefined): SessionRow | null {
  if (!rows?.length) return null;
  return rows.reduce((a, b) => (b.start > a.start ? b : a));
}

/** The session's step as the list built it; null when the row carries none. */
export function sessionStep(row: SessionRow): Extract<Step, { k: 'session' }> | null {
  return row.filter.k === 'session' ? row.filter : null;
}

/**
 * The date step of the last `RECENT_DAYS` days (the date filter's "Last 30 days"): from the same
 * minute 30 days before `now`, open at the end, so a hand imported while Home is open counts.
 */
export function recentStep(now: Date = new Date()): Step | null {
  const p = findPreset(lastPresetId(RECENT_DAYS, 'days'), now);
  return p?.from ? { k: 'date', from: p.from, label: p.label } : null;
}

/** A query of the whole career narrowed to the recent window; null when there is none. */
export function recentQuery(career: ReportQuery, now: Date = new Date()): ReportQuery | null {
  const step = recentStep(now);
  return step ? { ...career, chain: [...career.chain, step] } : null;
}

/** A query of the career narrowed to one session (its curve). */
export function sessionQuery(career: ReportQuery, row: SessionRow): ReportQuery | null {
  const step = sessionStep(row);
  return step ? { ...career, chain: [...career.chain, step] } : null;
}

/**
 * What "Review this session" changes in the global filter before it opens Review: the session
 * type, when the filter shows the other one (Review lists one type's sessions), then the session
 * step. Review keeps a session on arrival (`sessionOnArrival`), so no link state is needed.
 */
export function reviewChanges(filterType: SessionType, rowType: SessionType, row: SessionRow): { sessionType: SessionType | null; step: Extract<Step, { k: 'session' }> } | null {
  const step = sessionStep(row);
  if (!step) return null;
  return { sessionType: filterType === rowType ? null : rowType, step };
}
