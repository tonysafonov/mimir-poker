/** Client of POST /api/money/months and GET /api/money/hero (contract ./types.ts) and their query options. */
import { queryOptions } from '@tanstack/react-query';
import { queryKeys } from '@/lib/query-keys';
import { HEAVY_QUERY } from '@/lib/query-policy';
import { queryKeyOf } from '@/lib/reports/api';
import { stripUiFields } from '@/lib/reports/steps';
import type { ReportQuery } from '@/lib/reports/types';
import type { MoneyMonthsResponse } from './types';

export async function getMoneyMonths(q: ReportQuery, signal?: AbortSignal): Promise<MoneyMonthsResponse> {
  const res = await fetch('/api/money/months', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...q, chain: stripUiFields(q.chain) }),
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
    throw new Error(detail);
  }
  return res.json();
}

/**
 * The money rows are cash only: tournament rows hold no money, and the backend answers a tournament
 * query with 422. A query without a session type is cash.
 */
export function isCashMoneyQuery(q: ReportQuery): boolean {
  return (q.session_type ?? 'cash') === 'cash';
}

/**
 * Keyed under ['reports', 'money'] (queryKeys.money): event-driven and heavy like the other report
 * reads (lib/query-policy.ts). Disabled for a tournament query (`isCashMoneyQuery`): it never asks.
 */
export const moneyMonthsQuery = (q: ReportQuery) =>
  queryOptions({
    queryKey: queryKeys.money.months(queryKeyOf(q)),
    queryFn: ({ signal }) => getMoneyMonths(q, signal),
    enabled: isCashMoneyQuery(q),
    ...HEAVY_QUERY,
  });

export async function getHeroMoney(workspaceId: number, signal?: AbortSignal): Promise<MoneyMonthsResponse> {
  const res = await fetch(`/api/money/hero?workspace_id=${workspaceId}`, { signal });
  if (!res.ok) throw new Error(res.statusText);
  return res.json();
}

/** The Money tab's rows: every hero account of the workspace, cash, no filter (GET /api/money/hero). */
export const heroMoneyQuery = (workspaceId: number) =>
  queryOptions({
    queryKey: queryKeys.money.hero(workspaceId),
    queryFn: ({ signal }) => getHeroMoney(workspaceId, signal),
    ...HEAVY_QUERY,
  });
