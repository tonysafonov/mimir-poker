/** Review tab API (contracts in ./types.ts). */
import { queryOptions } from '@tanstack/react-query';
import { handListFilterQuery } from '@/lib/api';
import { HEAVY_QUERY } from '@/lib/query-policy';
import type { BiggestCallsParams, BiggestCallsResponse } from './types';
import { t } from '@/lib/i18n';

export async function getBiggestCalls(workspaceId: number, params: BiggestCallsParams, signal?: AbortSignal): Promise<BiggestCallsResponse> {
  const { limit, ...filters } = params;
  const sp = handListFilterQuery(filters);
  sp.set('workspace_id', String(workspaceId));
  sp.set('limit', String(limit));
  const res = await fetch(`/api/hands/biggest-calls?${sp}`, { signal });
  if (!res.ok) throw new Error(t('Biggest calls failed: {status}', { status: res.statusText || String(res.status) }));
  return res.json();
}

/** Under the `hands` head, so imports and auto-import ticks refresh it with the hand lists. */
export const biggestCallsQuery = (workspaceId: number, params: BiggestCallsParams) =>
  queryOptions({
    queryKey: ['hands', 'biggest-calls', workspaceId, params] as const,
    queryFn: ({ signal }) => getBiggestCalls(workspaceId, params, signal),
    ...HEAVY_QUERY,
  });
