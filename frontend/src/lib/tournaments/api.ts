/** Typed client for tournament endpoints (contract in ./types.ts; query key queryKeys.tournamentSummary). */
import { queryOptions } from '@tanstack/react-query';
import { queryKeys } from '../query-keys';
import { HEAVY_QUERY } from '../query-policy';
import { stripUiFields } from '../reports/steps';
import type { ReportQuery } from '../reports/types';
import type { TournamentFocusResponse, TournamentSummaryText } from './types';
import { t } from '../i18n';

export async function getTournamentSummary(workspaceId: number, siteId: number, tournamentId: number): Promise<TournamentSummaryText> {
  const res = await fetch(`/api/tournaments/${siteId}/${tournamentId}/summary?workspace_id=${workspaceId}`);
  if (!res.ok) throw new Error(res.statusText || t('Could not load the tournament summary'));
  return res.json();
}

export async function getTournamentFocus(q: ReportQuery, signal?: AbortSignal): Promise<TournamentFocusResponse> {
  const res = await fetch('/api/tournaments/focus', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...q, chain: stripUiFields(q.chain) }),
    signal,
  });
  if (!res.ok) throw new Error(res.statusText || t('Could not load the tournament numbers'));
  return res.json();
}

/** The tournament Focus response: Focus's money and the tournament rows Home's curve reads. */
export const tournamentFocusQuery = (q: ReportQuery) =>
  queryOptions({
    queryKey: queryKeys.focus('tournament', { ...q, chain: stripUiFields(q.chain, false) }),
    queryFn: ({ signal }) => getTournamentFocus(q, signal),
    ...HEAVY_QUERY,
  });
