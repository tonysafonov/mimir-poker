/**
 * Client of GET /api/field/shoves, the tournament block "Calling all-ins" (spec
 * docs/specs/FIELD.md §13, contract ./types.ts `ShovesResponse`). The request is the Stats tab's
 * General request for the same target (`FieldParams`, §2.4) with no extra parameter: the
 * tournament field is not split by type, so no cohort is sent (§3.3).
 */
import { queryOptions } from '@tanstack/react-query';
import { t } from '@/lib/i18n';
import { queryKeys } from '../query-keys';
import { HEAVY_QUERY } from '../query-policy';
import { getFieldJson, pollWhileUnstored } from './params';
import type { FieldParams, ShovesResponse } from './types';

export function getShoves(params: FieldParams, signal?: AbortSignal): Promise<ShovesResponse> {
  return getFieldJson<ShovesResponse>('/api/field/shoves', params, {}, t('Calling all-ins failed'), signal);
}

/**
 * The block's query: heavy (refreshed after imports while visible), never stale on its own, and
 * asked only for tournaments: in cash the screen has no such block (§13).
 */
export const shovesQuery = (params: FieldParams) =>
  queryOptions({
    queryKey: queryKeys.field('shoves', params),
    queryFn: ({ signal }) => getShoves(params, signal),
    staleTime: Infinity,
    refetchInterval: pollWhileUnstored,
    ...HEAVY_QUERY,
    enabled: params.session_type === 'tournament',
  });
