/**
 * Clients of the Field's "What they show down" and "Worth a look" blocks (docs/specs/FIELD.md §9,
 * §11; contract ./types.ts): GET /api/field/showdowns, /api/field/audits, /api/field/audits/checkback,
 * and the response grid's data the audit cards' context lines read (§11.2). Every request goes
 * through `getFieldJson` (./params.ts); keys are `queryKeys.field(part, params)` (§17.3: heavy,
 * refreshed after imports, never stale on their own).
 */
import { queryOptions } from '@tanstack/react-query';
import { t } from '@/lib/i18n';
import { queryKeys } from '../query-keys';
import { HEAVY_QUERY } from '../query-policy';
import { getFieldJson, pollWhileUnstored } from './params';
import type {
  AuditCard,
  AuditsResponse,
  CohortKey,
  FieldParams,
  ResponsesResponse,
  ShowdownLine,
  ShowdownPot,
  ShowdownsResponse,
} from './types';

/** The showdown mix's extra parameters (§9): the cohort, the line and the pot, each sent. */
export interface ShowdownsExtra {
  cohort: CohortKey;
  line: ShowdownLine;
  pot: ShowdownPot;
}

/** GET /api/field/showdowns. */
export function getShowdowns(params: FieldParams, extra: ShowdownsExtra, signal?: AbortSignal): Promise<ShowdownsResponse> {
  return getFieldJson<ShowdownsResponse>(
    '/api/field/showdowns',
    params,
    { cohort: extra.cohort, line: extra.line, pot: extra.pot },
    t('The showdown numbers failed'),
    signal,
  );
}

export const showdownsQuery = (params: FieldParams, extra: ShowdownsExtra) =>
  queryOptions({
    queryKey: queryKeys.field('showdowns', { ...params, cohort: extra.cohort, line: extra.line, pot: extra.pot }),
    queryFn: ({ signal }) => getShowdowns(params, extra, signal),
    staleTime: Infinity,
    refetchInterval: pollWhileUnstored,
    ...HEAVY_QUERY,
  });

/** GET /api/field/audits: the three SQL cards (§11.1), without the check-back card. */
export function getAudits(params: FieldParams, signal?: AbortSignal): Promise<AuditsResponse> {
  return getFieldJson<AuditsResponse>('/api/field/audits', params, {}, t('The worth-a-look cards failed'), signal);
}

export const auditsQuery = (params: FieldParams) =>
  queryOptions({
    queryKey: queryKeys.field('audits', params),
    queryFn: ({ signal }) => getAudits(params, signal),
    staleTime: Infinity,
    refetchInterval: pollWhileUnstored,
    ...HEAVY_QUERY,
  });

/** GET /api/field/audits/checkback: the check-back card on its own (§11.3: it decodes, so it can be slow). */
export function getCheckback(params: FieldParams, signal?: AbortSignal): Promise<AuditCard> {
  return getFieldJson<AuditCard>('/api/field/audits/checkback', params, {}, t('The check-back card failed'), signal);
}

export const checkbackQuery = (params: FieldParams) =>
  queryOptions({
    queryKey: queryKeys.field('audit-checkback', params),
    queryFn: ({ signal }) => getCheckback(params, signal),
    staleTime: Infinity,
    ...HEAVY_QUERY,
  });

/**
 * GET /api/field/responses with cohort 'all', for the audit cards' context lines (§11.2). The key
 * is exactly the response grid's request for the All cohort (`queryKeys.field('responses',
 * {...params, cohort: 'all'})`), so the two share one cache entry and one request.
 */
export const responsesForContext = (params: FieldParams) =>
  queryOptions({
    queryKey: queryKeys.field('responses', { ...params, cohort: 'all' as CohortKey }),
    queryFn: ({ signal }) =>
      getFieldJson<ResponsesResponse>('/api/field/responses', params, { cohort: 'all' }, t('The response numbers failed'), signal),
    staleTime: Infinity,
    refetchInterval: pollWhileUnstored,
    ...HEAVY_QUERY,
  });
