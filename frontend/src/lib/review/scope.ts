/**
 * Review tab rules (docs/specs/MODERN-UI.md): how the global filter maps onto the sessions list,
 * and which list row is the picked session. Pure.
 *
 * The list is fetched for the scope WITHOUT the session step (else only the picked session would
 * be listed): player or alias + date. GET /api/sessions takes no stakes / game type / table size, so those
 * scope steps only narrow the numbers on the right (`ignoredScope` names them for the list header).
 */
import { targetOf } from '@/lib/players/target';
import type { ReportQuery, Step } from '@/lib/reports/types';
import type { SessionRow, SessionsQuery } from '@/lib/sessions/types';
import { t } from '@/lib/i18n';

export type SessionStep = Extract<Step, { k: 'session' }>;

/** The sessions list request for a (presets resolved) filter query. */
export function sessionsListQueryOf(query: ReportQuery): { q: SessionsQuery; lastOnly: boolean } {
  const date = query.chain.find((s): s is Extract<Step, { k: 'date' }> => s.k === 'date');
  const q: SessionsQuery = { workspace_id: query.workspace_id, ...targetOf(query) };
  // "Last Session" is resolved by the backend: list everything and keep the newest row
  if (date && !date.last_session) {
    if (date.from) q.date_from = date.from;
    if (date.to) q.date_to = date.to;
  }
  return { q, lastOnly: !!date?.last_session };
}

/** Rows to list: newest first; with "Last Session" only the newest one. */
export function listedRows(rows: readonly SessionRow[] | undefined, lastOnly: boolean): SessionRow[] {
  if (!rows) return [];
  const sorted = [...rows].sort((a, b) => (a.start < b.start ? 1 : a.start > b.start ? -1 : 0));
  return lastOnly ? sorted.slice(0, 1) : sorted;
}

/** The list row of the picked session (sessions never overlap: the start identifies it). */
export function rowOfStep(rows: readonly SessionRow[], step: SessionStep | undefined): SessionRow | null {
  if (!step) return null;
  return rows.find((r) => sessionStepOf(r)?.start === step.start) ?? null;
}

/** A row's session step (the backend builds it: start, last hand start, caption label). */
export function sessionStepOf(row: SessionRow): SessionStep | null {
  return row.filter.k === 'session' ? row.filter : null;
}

/**
 * The session Review opens on arrival with none picked: the newest listed one (the live one, when
 * a session is live: only the newest can be). Null when one is picked or none is listed. It is an
 * ordinary pick, so it scopes Review only (`sessionOnArrival`). Not checked against Hand2Note:
 * chosen (its Sessions screen opens on the list).
 */
export function arrivalSession(rows: readonly SessionRow[], step: SessionStep | undefined): SessionRow | null {
  if (step) return null;
  const newest = rows[0];
  return newest && sessionStepOf(newest) ? newest : null;
}

/**
 * When Review opens the newest session again without leaving the tab: another player (or alias)
 * or session type. A date change keeps what is shown, and so does "All sessions" until one of
 * these changes.
 */
export function arrivalKey(query: Pick<ReportQuery, 'session_type' | 'player_id' | 'alias_id' | 'player_ids'>): string {
  return JSON.stringify([query.session_type ?? 'cash', query.player_id ?? null, query.alias_id ?? null, query.player_ids ?? null]);
}

/**
 * The step to store when the list moved under a picked session (a live session's end grows
 * with every auto-import tick); null when it is unchanged or no longer listed.
 */
export function refreshedStep(rows: readonly SessionRow[], step: SessionStep | undefined): SessionStep | null {
  const row = rowOfStep(rows, step);
  const next = row ? sessionStepOf(row) : null;
  if (!step || !next) return null;
  return next.end !== step.end || next.start !== step.start ? next : null;
}

const SCOPE_NAMES: Partial<Record<Step['k'], string>> = { stakes: t('stakes'), mode: t('format'), tsize: t('table size') };

/** Scope steps the sessions list can't apply (it counts every stake and format); `clean`: a clean view is on, which it ignores too. */
export function ignoredScope(chain: readonly Step[], clean = false): string[] {
  const names = chain.flatMap((s) => (SCOPE_NAMES[s.k] ? [SCOPE_NAMES[s.k] as string] : []));
  return [...new Set(clean ? [...names, t('clean view')] : names)];
}

/**
 * What narrows a session's numbers below its whole: the scope the list ignores (`ignoredScope`),
 * and "situation" when other steps are on (positions, actions ...). Empty: the whole session.
 */
export function sessionNarrowing(chain: readonly Step[], clean = false): string[] {
  const names = ignoredScope(chain, clean);
  const situation = chain.some((s) => s.k !== 'session' && s.k !== 'date' && !SCOPE_NAMES[s.k]);
  return situation ? [...names, t('situation')] : names;
}

/** Neighbour of the picked row in the newest-first list: 'older' = next row down. */
export function neighbour(rows: readonly SessionRow[], row: SessionRow | null, dir: 'older' | 'newer'): SessionRow | null {
  if (!row) return null;
  const i = rows.findIndex((r) => r.id === row.id);
  if (i < 0) return null;
  return rows[dir === 'older' ? i + 1 : i - 1] ?? null;
}
