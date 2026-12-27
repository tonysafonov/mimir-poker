/**
 * Typed client for the spot tree and the lines of a spot (contract in ./types.ts). Query keys go
 * through `queryKeys.focus`: one `part` per request a screen makes, so the persisted cache keeps
 * each part's last answer (lib/persist/allowlist.ts). The refresh rules are in lib/query-policy.ts.
 */
import { queryOptions } from '@tanstack/react-query';
import { queryKeys } from '@/lib/query-keys';
import { HEAVY_QUERY } from '@/lib/query-policy';
import { stripUiFields } from '@/lib/reports/steps';
import type { SpotLinesQuery, SpotLinesResponse, SpotTreeQuery, SpotTreeResponse } from './types';
import { t } from '@/lib/i18n';

async function post<T>(path: string, body: { chain: SpotTreeQuery['chain'] }, signal?: AbortSignal): Promise<T> {
  const res = await fetch(`/api/reports/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...body, chain: stripUiFields(body.chain) }),
    signal,
  });
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const j = await res.json();
      if (j?.detail) detail = typeof j.detail === 'string' ? j.detail : JSON.stringify(j.detail);
    } catch {
      // not JSON
    }
    throw new Error(detail || t('Could not load {path}', { path }));
  }
  return res.json();
}

export function getSpotTree(q: SpotTreeQuery, signal?: AbortSignal): Promise<SpotTreeResponse> {
  return post('spot-tree', q, signal);
}

export function getSpotLines(q: SpotLinesQuery, signal?: AbortSignal): Promise<SpotLinesResponse> {
  return post('spot-lines', q, signal);
}

/** The key's params: the query itself (workspace and target included), without the steps' UI fields. */
const keyParams = <Q extends { chain: SpotTreeQuery['chain'] }>(q: Q): Q => ({ ...q, chain: stripUiFields(q.chain, false) });

export const spotTreeOptions = (part: string, q: SpotTreeQuery) =>
  queryOptions({
    queryKey: queryKeys.focus(part, keyParams(q)),
    queryFn: ({ signal }) => getSpotTree(q, signal),
    ...HEAVY_QUERY,
  });

/**
 * One street of a map's line levels (`SpotTreeQuery.under`), under its own key head
 * (`queryKeys.spotStreet`): refreshed like the tree (lib/query-policy.ts), never persisted.
 */
export const spotStreetOptions = (q: SpotTreeQuery) =>
  queryOptions({
    queryKey: queryKeys.spotStreet(keyParams(q)),
    queryFn: ({ signal }) => getSpotTree(q, signal),
    ...HEAVY_QUERY,
  });

export const spotLinesOptions = (part: string, q: SpotLinesQuery) =>
  queryOptions({
    queryKey: queryKeys.focus(part, keyParams(q)),
    queryFn: ({ signal }) => getSpotLines(q, signal),
    ...HEAVY_QUERY,
  });
