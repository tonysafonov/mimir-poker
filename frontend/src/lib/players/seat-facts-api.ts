/**
 * Typed client of the replayer's seat facts (contract lib/opponents/types.ts `SeatFactsResponse`;
 * spec docs/specs/FIELD.md §15.1; backend app/api/names.py, app/player_notes.py `seat_facts`):
 *
 *   GET /api/names/seat-facts?workspace_id&ids=1,2   SeatFactsResponse (ids 1..10, else 422)
 *
 * One cheap read by id, no backend cache. Key `queryKeys.players.seatFacts` with the ids sorted, so
 * the same hand's players share one entry whatever their seat order; default policy (refreshed
 * after imports) and invalidated after every note or marker write (`invalidateNameData`, §14.4).
 */
import { queryOptions } from '@tanstack/react-query';
import { responseError } from '../api-error';
import { queryKeys } from '../query-keys';
import type { SeatFactsResponse } from '../opponents/types';
import { t } from '@/lib/i18n';

export interface SeatFactsParams {
  workspace_id: number;
  ids: readonly number[];
}

/** The params as keyed and sent: the ids unique and sorted. */
export function seatFactsParams(workspaceId: number, ids: readonly number[]): SeatFactsParams {
  return { workspace_id: workspaceId, ids: [...new Set(ids)].sort((a, b) => a - b) };
}

/** GET /api/names/seat-facts: one entry per asked id that exists, in the asked order. */
export async function getSeatFacts(params: SeatFactsParams, signal?: AbortSignal): Promise<SeatFactsResponse> {
  const sp = new URLSearchParams({ workspace_id: String(params.workspace_id), ids: params.ids.join(',') });
  const res = await fetch(`/api/names/seat-facts?${sp}`, { signal });
  if (!res.ok) throw await responseError(res, t('Seat facts failed'));
  return res.json();
}

/** Seat facts change only with a note, a marker or an import: a minute is fresh enough. */
export const SEAT_FACTS_STALE_MS = 60_000;

export const seatFactsQuery = (workspaceId: number, ids: readonly number[]) => {
  const p = seatFactsParams(workspaceId, ids);
  return queryOptions({
    queryKey: queryKeys.players.seatFacts(p),
    queryFn: ({ signal }) => getSeatFacts(p, signal),
    staleTime: SEAT_FACTS_STALE_MS,
    // Nothing is drawn on an error (the landing demo answers unrecorded requests with one): one try
    retry: false,
  });
};
