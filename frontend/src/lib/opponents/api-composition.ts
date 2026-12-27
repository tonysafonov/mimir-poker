/**
 * Client of GET /api/opponents/composition (contract ./types.ts `CompositionResponse`, spec
 * docs/specs/FIELD.md §5.2): the field's make-up per week or month over the Stats tab's request.
 */
import { queryOptions } from '@tanstack/react-query';
import { queryKeys } from '../query-keys';
import { HEAVY_QUERY } from '../query-policy';
import { getFieldJson } from './params';
import type { CompositionBy, CompositionResponse, FieldParams } from './types';
import { t } from '@/lib/i18n';

/** GET /api/opponents/composition: the field per `by` bucket; a failure throws with the server's reason. */
export function getComposition(params: FieldParams, by: CompositionBy, signal?: AbortSignal): Promise<CompositionResponse> {
  return getFieldJson<CompositionResponse>('/api/opponents/composition', params, { by }, t('Who sits with you failed'), signal);
}

/** Heavy (the 'general' head: refreshed after imports while visible), kept until the data changes. */
export const compositionQuery = (params: FieldParams, by: CompositionBy) =>
  queryOptions({
    queryKey: queryKeys.field('composition', { ...params, by }),
    queryFn: ({ signal }) => getComposition(params, by, signal),
    staleTime: Infinity,
    ...HEAVY_QUERY,
  });
