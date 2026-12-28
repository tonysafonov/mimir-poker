import { queryOptions } from '@tanstack/react-query';
import { t } from '@/lib/i18n';
import { decisionKey } from './exercise';
import type { Step } from '@/lib/reports/types';
import type { Chart, DecisionRef, DrawResult, Exercise, Journal, Metric, Page, PracticeRequest, Report, Selection, StudyOption, StudyScope } from './study';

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

export const EVIDENCE_PAGE_SIZE = 100;

/** Only fetch the user's current page. Compare its snapshot with the original report. */
export function checkedPage(page: Page, revision: string, total: number, offset: number) {
  if (page.revision !== revision || page.total !== total || page.decisions.length !== Math.min(EVIDENCE_PAGE_SIZE, total - offset)
    || new Set(page.decisions.map(decisionKey)).size !== page.decisions.length) throw Error(staleMessage());
  return page.decisions;
}

export function decisionsQuery(s: Selection, total: number, index: number) {
  const offset = index - index % EVIDENCE_PAGE_SIZE;
  return queryOptions({
    queryKey: ['study', 'evidence', s, total, offset],
    queryFn: async ({ signal }) => checkedPage(await request<Page>('v1/decisions', signal,
      { ...s, offset, limit: EVIDENCE_PAGE_SIZE }), s.revision, total, offset),
    retry: false, staleTime: 0, gcTime: 0,
  });
}

export function drawQuery(s: PracticeRequest, chart: Chart | null) {
  return queryOptions({
    queryKey: ['study', 'draw', s, chart],
    queryFn: ({ signal }) => request<DrawResult>('draw', signal, { ...s, chart }),
    retry: false, staleTime: 0, gcTime: 0,
  });
}

export function practiceQuery(s: PracticeRequest, queue: DecisionRef[]) {
  return queryOptions({
    queryKey: ['study', 'practice', s, queue],
    queryFn: ({ signal }) => request<Page & { stat_version: number }>('practice', signal, { ...s, queue, limit: queue.length }),
    retry: false, staleTime: 0, gcTime: 0,
  });
}

export interface Start {
  exercise: Exercise; target: string; spot_name: string; attach: boolean; spot_steps: Step[];
}
export const startExercise = (id: number, revision: number, draft: Start) =>
  request<Journal>('start?workspace_id=' + id, undefined, { revision, ...draft });
