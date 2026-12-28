import { queryOptions } from '@tanstack/react-query';
import { t } from '@/lib/i18n';
import { decisionKey } from './exercise';
import type { Step } from '@/lib/reports/types';
import type { Decision, Exercise, Journal, Metric, Page, PracticeRequest, Report, Selection, StudyOption, StudyScope } from './study';

export const staleMessage = () => t('This study changed. Refresh both periods and check the selection.');
async function request<T>(path: string, signal?: AbortSignal, data?: unknown, method = 'POST'): Promise<T> {
  const r = await fetch('/api/study/' + path, {
    signal, ...(data !== undefined ? { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) } : {}),
  });
  if (!r.ok) {
    if (path.startsWith('journal') || path.startsWith('start')) {
      if (r.status === 409 && path.startsWith('start')) throw Error(staleMessage());
      if (r.status === 409) throw Error(t('The journal changed. Reload it before saving.'));
      if (r.status === 413) throw Error(t('The journal is full. Remove an old exercise to continue.'));
      throw Error(t('Could not open or save this journal.'));
    }
    if (path.startsWith('v1/sample')) throw Error(t('Could not load the example. Use an empty workspace.'));
    throw Error(r.status === 409 ? staleMessage() : t('Study unavailable. Check the player, dates and stake.'));
  }
  return r.json();
}

export const optionQuery = (id: number) => queryOptions({
  queryKey: ['study', 'options', id],
  queryFn: ({ signal }) => request<{options: StudyOption[]; sample_scope: StudyScope | null}>('v1/options?workspace_id=' + id, signal),
});
export const sample = (id: number) => request<{scope: StudyScope; imported: number}>('v1/sample?workspace_id=' + id, undefined, {});
export const reportQuery = (scope: StudyScope, metric: Metric) => queryOptions({
  queryKey: ['study', 'compare', scope, metric],
  queryFn: ({ signal }) => request<Report>('v1/compare', signal, { scope, metric }),
  staleTime: 0, retry: false, gcTime: 0,
});

export const journalQuery = (id: number) => queryOptions({
  queryKey: ['study', 'journal', id],
  queryFn: ({ signal }) => request<Journal>('journal?workspace_id=' + id, signal),
  staleTime: 0, gcTime: 0,
});
export const saveJournal = (id: number, journal: Journal) =>
  request<Journal>('journal?workspace_id=' + id, undefined, journal, 'PUT');

/** Reject duplicate or missing decisions, even when the total still matches. */
export async function readPages(get: (offset: number) => Promise<Page>, expected?: { total: number; revision: string }) {
  const decisions: Decision[] = [];
  const seen = new Set<string>();
  let snapshot = expected;
  do {
    const page = await get(decisions.length);
    snapshot ??= { revision: page.revision, total: page.total };
    if (page.revision !== snapshot.revision || page.total !== snapshot.total
      || (page.total > 0 && !page.decisions.length)) throw Error(staleMessage());
    for (const d of page.decisions) {
      const id = decisionKey(d);
      if (seen.has(id) || decisions.length >= snapshot.total) throw Error(staleMessage());
      seen.add(id);
      decisions.push(d);
    }
  } while (decisions.length < snapshot.total);
  return { ...snapshot, decisions };
}

export function decisionsQuery(s: Selection, total: number) {
  return queryOptions({
    queryKey: ['study', 'evidence', s, total],
    queryFn: ({ signal }) => readPages(
      offset => request<Page>('v1/decisions', signal, { ...s, offset, limit: 500 }), { total, revision: s.revision }),
    retry: false, staleTime: 0, gcTime: 0,
  });
}
export function practiceQuery(s: PracticeRequest) {
  return queryOptions({
    queryKey: ['study', 'practice', s],
    queryFn: ({ signal }) => readPages(offset => request<Page>('practice', signal, { ...s, offset, limit: 500 })),
    retry: false, staleTime: 0, gcTime: 0,
  });
}

export interface Start {
  exercise: Exercise; target: string; spot_name: string; attach: boolean; spot_steps: Step[];
}
export const startExercise = (id: number, revision: number, draft: Start) =>
  request<Journal>('start?workspace_id=' + id, undefined, { revision, ...draft });
