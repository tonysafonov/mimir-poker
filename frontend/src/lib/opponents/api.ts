/**
 * Typed client of GET /api/opponents/field (contract `FieldResponse` in ./types.ts, spec
 * docs/specs/FIELD.md §4). The request is the Stats tab's General request for the same target
 * (`FieldParams`), sent through the shared field plumbing (./params.ts `fieldSearch`), so every
 * field endpoint builds the same query string. Kept under its v1 names: the Field frame, the Names
 * part and Review's "Who was at the tables" import them.
 */
import { queryOptions } from '@tanstack/react-query';
import { queryKeys } from '../query-keys';
import { HEAVY_QUERY } from '../query-policy';
import { getFieldJson } from './params';
import type { FieldParams, FieldResponse } from './types';
import { t } from '@/lib/i18n';

/** GET /api/opponents/field with the General screen's parameters (a `chain` of matrix steps, the target, the session type). */
export function getOpponentField(params: FieldParams, signal?: AbortSignal): Promise<FieldResponse> {
  return getFieldJson<FieldResponse>('/api/opponents/field', params, {}, t("The field's numbers failed"), signal);
}

/**
 * The field's query: heavy (refreshed after imports, visible screens only), keyed under 'general'
 * so an alias edit refetches it, and persisted as the Field part's arrival read (FIELD.md §17.4).
 */
export const opponentFieldQuery = (params: FieldParams) =>
  queryOptions({
    queryKey: queryKeys.opponentsField(params),
    queryFn: ({ signal }) => getOpponentField(params, signal),
    staleTime: Infinity,
    ...HEAVY_QUERY,
  });
