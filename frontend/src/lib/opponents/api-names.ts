/**
 * Typed client of a name's sizes (contract ./types.ts `NameSizesQuery`, `NameSizesResponse`; spec
 * docs/specs/FIELD.md §14.6; backend app/field_bets.py): GET /api/field/name-sizes with
 * `workspace_id`, `player_id` and `session_type` (sent only for tournaments, as every field read).
 * Over the whole workspace, no chain: names are short-lived, so a filter would leave little.
 * Key `queryKeys.field('name-sizes', query)`: heavy, refreshed after imports, never stale on its own
 * (§17.3).
 */
import { queryOptions } from '@tanstack/react-query';
import { responseError } from '../api-error';
import { queryKeys } from '../query-keys';
import { HEAVY_QUERY } from '../query-policy';
import type { SessionType } from '../players/types';
import { pollWhileUnstored } from './params';
import type { NameSizesQuery, NameSizesResponse } from './types';
import { t } from '@/lib/i18n';

/** The query as keyed and sent: cash drops `session_type`. */
export function nameSizesParams(workspaceId: number, playerId: number, session: SessionType = 'cash'): NameSizesQuery {
  return session === 'tournament'
    ? { workspace_id: workspaceId, player_id: playerId, session_type: session }
    : { workspace_id: workspaceId, player_id: playerId };
}

export async function getNameSizes(q: NameSizesQuery, signal?: AbortSignal): Promise<NameSizesResponse> {
  const sp = new URLSearchParams({ workspace_id: String(q.workspace_id), player_id: String(q.player_id) });
  if (q.session_type === 'tournament') sp.set('session_type', q.session_type);
  const res = await fetch(`/api/field/name-sizes?${sp}`, { signal });
  if (!res.ok) throw await responseError(res, t("The name's sizes failed"));
  return res.json();
}

export const nameSizesQuery = (q: NameSizesQuery) => {
  const p = nameSizesParams(q.workspace_id, q.player_id, q.session_type);
  return queryOptions({
    queryKey: queryKeys.field('name-sizes', p),
    queryFn: ({ signal }) => getNameSizes(p, signal),
    staleTime: Infinity,
    refetchInterval: pollWhileUnstored,
    ...HEAVY_QUERY,
  });
};
