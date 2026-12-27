/** Typed client for /api/sessions (contract in ./types.ts). */
import { responseError } from '../api-error';
import { playerIdsParam } from '../players/target';
import type { SessionsLive, SessionsQuery, SessionsResponse } from './types';
import { t } from '../i18n';

function sessionsParams(q: SessionsQuery): URLSearchParams {
  const sp = new URLSearchParams({ workspace_id: String(q.workspace_id) });
  if (q.player_id !== undefined) sp.set('player_id', String(q.player_id));
  if (q.alias_id !== undefined) sp.set('alias_id', String(q.alias_id));
  if (q.player_ids?.length) sp.set('player_ids', playerIdsParam(q.player_ids));
  if (q.session_type === 'tournament') sp.set('session_type', q.session_type);
  if (q.date_from) sp.set('date_from', q.date_from);
  if (q.date_to) sp.set('date_to', q.date_to);
  return sp;
}

export async function getSessions(q: SessionsQuery, signal?: AbortSignal): Promise<SessionsResponse> {
  const res = await fetch(`/api/sessions?${sessionsParams(q)}`, { signal });
  if (!res.ok) throw await responseError(res, t('Sessions failed'));
  return res.json();
}

/** Live check of the Sessions dashboard's scope: the same player and date bounds as its list. */
export async function getSessionsLive(q: SessionsQuery, signal?: AbortSignal): Promise<SessionsLive> {
  const res = await fetch(`/api/sessions/live?${sessionsParams(q)}`, { signal });
  if (!res.ok) throw new Error(t('Live session check failed: {status}', { status: res.statusText }));
  return res.json();
}

export const sessionsQueryKey = (q: SessionsQuery) => ['sessions', q] as const;
export const sessionsLiveQueryKey = (q: SessionsQuery) => ['sessions', 'live', q] as const;
