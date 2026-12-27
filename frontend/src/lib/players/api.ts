/** Typed client of the alias list the player dialog shows (contract in ./types.ts). */
import { queryOptions } from '@tanstack/react-query';
import { responseError } from '../api-error';
import { setPlayerFilterParams, type PlayerFilterParams } from '../api';
import { queryKeys } from '../query-keys';
import { setTargetParams, targetKey, targetParams } from './target';
import type { AliasTarget, PlayerTarget, SessionType, SessionTypeCounts, TargetParams } from './types';
import { t } from '@/lib/i18n';

/** `session`: the hands counted per alias (absent = cash). */
export async function getAliasTargets(workspaceId: number, signal?: AbortSignal, session?: SessionType): Promise<AliasTarget[]> {
  const sp = new URLSearchParams({ workspace_id: String(workspaceId) });
  if (session === 'tournament') sp.set('session_type', session);
  const res = await fetch(`/api/identities/targets?${sp}`, { signal });
  if (!res.ok) throw await responseError(res, t('Aliases failed'));
  return res.json();
}

/**
 * GET /api/players/ids: every player the players list shows with these filters (at most 1,000,
 * the multi-select limit; `total` tells how many match), Hands descending, with their nicknames
 * (`usernames[i]` is `ids[i]`'s) and sites. The Multiple Players tab's Apply / Create Alias with
 * nothing ticked (Hand2Note uses every filtered player). `search`: the trimmed text, matched with
 * Hand2Note's search rule on the server. `exclude`: players left out before the limit and the
 * total (Apply: the ignored players).
 */
export async function getPlayerIds(
  workspaceId: number,
  params: { search?: string; session?: SessionType; filter?: PlayerFilterParams; min_hands?: number; exclude?: readonly number[] },
  signal?: AbortSignal,
): Promise<{ ids: number[]; usernames: string[]; sites: string[]; total: number }> {
  const sp = new URLSearchParams({ workspace_id: String(workspaceId) });
  if (params.search) sp.set('search', params.search);
  if (params.min_hands !== undefined) sp.set('min_hands', String(params.min_hands));
  if (params.session === 'tournament') sp.set('session_type', params.session);
  setPlayerFilterParams(sp, params.filter);
  if (params.exclude && params.exclude.length > 0) sp.set('exclude_ids', params.exclude.join(','));
  const res = await fetch(`/api/players/ids?${sp}`, { signal });
  if (!res.ok) throw await responseError(res, t('Players failed'));
  return res.json();
}

/** GET /api/session-types: the target's hands per session type and its most relevant one. */
export async function getSessionTypes(workspaceId: number, target: TargetParams, signal?: AbortSignal): Promise<SessionTypeCounts> {
  const sp = new URLSearchParams({ workspace_id: String(workspaceId) });
  setTargetParams(sp, target);
  const res = await fetch(`/api/session-types?${sp}`, { signal });
  if (!res.ok) throw await responseError(res, t('Session types failed'));
  return res.json();
}

/**
 * The session-types query of a target (null = the hero): the screens' selectors (useSessionTypes)
 * and the requests made outside React (the rail's live badge, the Sessions prefetch) share it, so
 * every one resolves "no pick" to the same most relevant type.
 */
export const sessionTypesQuery = (workspaceId: number, target: PlayerTarget | null) =>
  queryOptions({
    queryKey: queryKeys.sessionTypes(workspaceId, targetKey(target)),
    queryFn: ({ signal }) => getSessionTypes(workspaceId, targetParams(target), signal),
    staleTime: 60_000,
  });
