/** Typed client for saved spots and the hands of a spot (contract in ./types.ts). */
import { t } from '@/lib/i18n';
import { queryOptions } from '@tanstack/react-query';
import { handListFilterQuery, type HandListResponse, type HandSummary } from '@/lib/api';
import type { TargetParams } from '@/lib/players/types';
import { queryKeys } from '@/lib/query-keys';
import { handsListQuery } from '@/lib/reports/queries';
import { spotChain } from './saved';
import type { SavedSpot, SavedSpotsDoc } from './types';

const url = (workspaceId: number) => `/api/spots/saved?workspace_id=${workspaceId}`;

async function failure(res: Response): Promise<string> {
  try {
    const j = await res.json();
    if (j?.detail) return typeof j.detail === 'string' ? j.detail : JSON.stringify(j.detail);
  } catch {
    // not JSON
  }
  return res.statusText;
}

export async function getSavedSpots(workspaceId: number, signal?: AbortSignal): Promise<SavedSpotsDoc> {
  const res = await fetch(url(workspaceId), { signal });
  if (!res.ok) throw new Error(t('Saved spots failed: {reason}', { reason: await failure(res) }));
  return res.json();
}

/** Stores the whole document and returns it as stored. */
export async function putSavedSpots(workspaceId: number, doc: SavedSpotsDoc): Promise<SavedSpotsDoc> {
  const res = await fetch(url(workspaceId), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(doc),
  });
  if (!res.ok) throw new Error(t('Saving spots failed: {reason}', { reason: await failure(res) }));
  return res.json();
}

/** Changes only through this screen's own writes, which update the cache. */
export const savedSpotsQuery = (workspaceId: number) =>
  queryOptions({
    queryKey: queryKeys.savedSpots(workspaceId),
    queryFn: ({ signal }) => getSavedSpots(workspaceId, signal),
    staleTime: Infinity,
  });

/** Ids per request: keeps the URL short, and a page holds them even with two rows per hand (an alias). */
const IDS_PER_REQUEST = 100;
const ROWS_PER_REQUEST = 2 * IDS_PER_REQUEST;

/** The rows of these hands for the target, in no particular order; a hand it has no row in is left out. */
export async function getAttachedHands(workspaceId: number, ids: readonly string[], target: TargetParams, signal?: AbortSignal): Promise<HandSummary[]> {
  const rows: HandSummary[] = [];
  for (let i = 0; i < ids.length; i += IDS_PER_REQUEST) {
    const sp = handListFilterQuery(target);
    sp.set('workspace_id', String(workspaceId));
    sp.set('per_page', String(ROWS_PER_REQUEST));
    for (const id of ids.slice(i, i + IDS_PER_REQUEST)) sp.append('hand_ids', id);
    const res = await fetch(`/api/hands?${sp}`, { signal });
    if (!res.ok) throw new Error(t('Hands failed: {reason}', { reason: await failure(res) }));
    rows.push(...((await res.json()) as HandListResponse).hands);
  }
  return rows;
}

/** Under the `hands` head, so imports and mark changes refresh it with every hand list. */
export const attachedHandsQuery = (workspaceId: number, ids: readonly string[], target: TargetParams) =>
  queryOptions({
    queryKey: ['hands', 'spot-attached', workspaceId, target, ids] as const,
    queryFn: ({ signal }) => getAttachedHands(workspaceId, ids, target, signal),
  });

/** Rows of the marked list read at once: the list says when there are more. */
const MARKED_ROWS = 200;

/** The marked hands in the spot's situation, newest first (the Marked view's read: with no player on the bar, every marked row). */
export const markedSpotHandsQuery = (spot: SavedSpot, target: TargetParams) =>
  handsListQuery({ marked: true, chain: spotChain(spot), per_page: MARKED_ROWS, sort: 'played_at', order: 'desc', ...target });
