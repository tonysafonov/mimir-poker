/**
 * Clients of the Field tab's bet-facts blocks (contract ./types.ts, spec docs/specs/FIELD.md §7, §8,
 * §17.3): GET /api/field/responses (Response to your bets) and GET /api/field/aggression (How they
 * fight back). Both take GET /api/general's parameters plus `cohort`, through `getFieldJson`.
 *
 * Cache keys: `queryKeys.field(part, { ...params, cohort })`. The 'general' head makes them heavy
 * (refreshed after imports, refetched after alias edits). The Worth a look cards read the responses
 * with `cohort: 'all'` under the very same key shape (lib/opponents/api-showdowns.ts
 * `responsesForContext`), so the two blocks share one cache entry: keep this shape.
 */
import { queryOptions } from '@tanstack/react-query';
import { queryKeys } from '../query-keys';
import { HEAVY_QUERY } from '../query-policy';
import { getFieldJson, pollWhileUnstored } from './params';
import type { AggressionResponse, CohortKey, FieldParams, ResponsesResponse } from './types';
import { t } from '@/lib/i18n';

/** GET /api/field/responses (§7): the response grid's rows for the target's hands under the cohort. */
export function getResponses(params: FieldParams, cohort: CohortKey, signal?: AbortSignal): Promise<ResponsesResponse> {
  return getFieldJson<ResponsesResponse>('/api/field/responses', params, { cohort }, t('The response to bets failed to load'), signal);
}

/** GET /api/field/aggression (§8): raises by size, answers to a first raise, blinds against a steal, answers to a re-raise. */
export function getAggression(params: FieldParams, cohort: CohortKey, signal?: AbortSignal): Promise<AggressionResponse> {
  return getFieldJson<AggressionResponse>('/api/field/aggression', params, { cohort }, t('How the field fights back failed to load'), signal);
}

/** The responses query of one side (A or B) and one cohort. */
export const responsesQuery = (params: FieldParams, cohort: CohortKey) =>
  queryOptions({
    queryKey: queryKeys.field('responses', { ...params, cohort }),
    queryFn: ({ signal }) => getResponses(params, cohort, signal),
    staleTime: Infinity,
    refetchInterval: pollWhileUnstored,
    ...HEAVY_QUERY,
  });

/** The aggression query of one side (A or B) and one cohort. */
export const aggressionQuery = (params: FieldParams, cohort: CohortKey) =>
  queryOptions({
    queryKey: queryKeys.field('aggression', { ...params, cohort }),
    queryFn: ({ signal }) => getAggression(params, cohort, signal),
    staleTime: Infinity,
    refetchInterval: pollWhileUnstored,
    ...HEAVY_QUERY,
  });
