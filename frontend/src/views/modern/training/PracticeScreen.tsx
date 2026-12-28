/** Local-only study. Router state is a draft or a reference, never authority to write. */
import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { t } from '@/lib/i18n';
import { FOCUS_PATH } from '@/lib/screens';
import { savedSpotsQuery } from '@/lib/spots/api';
import { queryKeys } from '@/lib/query-keys';
import type { Step } from '@/lib/reports/types';
import { journalQuery, optionQuery, reportQuery, saveJournal, startExercise, type Start } from '@/lib/training/api';
import { isAssignment, linkedSpot, scopeOf, seatLabel, suggestedAssignment, TEMPLATES } from '@/lib/training/exercise';
import type { DecisionRef, Exercise, Journal, Metric, Report, Selection, StudyScope } from '@/lib/training/study';
import { useModernFilter } from '../filter/FilterContext';
import Compare from './study/Compare';
import History, { Round } from './study/History';
import Prepare, { type Draft } from './study/Prepare';
import ScopePicker from './study/ScopePicker';

interface Arrival {
  fromStudyLink?: boolean; workspaceId?: number; spotId?: number; spotInstanceId?: string | null; metric?: Metric; steps?: Step[];
  assignment?: unknown; study?: Selection;
}
type Mode = 'compare' | 'prepare' | 'history' | 'round';
type Session = { exercise: Exercise; queue: DecisionRef[] };

export default function PracticeScreen() {
  const { workspaceId } = useModernFilter();
  const { state, key } = useLocation();
  const arrival = (state ?? {}) as Arrival;
  if ((arrival.workspaceId ?? arrival.study?.scope.workspace_id ?? workspaceId) !== workspaceId) {
    return <p role="alert">{t('This study belongs to another workspace.')} <Link to={FOCUS_PATH}>{t('Focus')}</Link></p>;
  }
  return <Study key={key} arrival={arrival} workspaceId={workspaceId} />;
}

function Study({ arrival, workspaceId }: { arrival: Arrival; workspaceId: number }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { query, sessionType } = useModernFilter();
  const journal = useQuery(journalQuery(workspaceId));
  const spots = useQuery(savedSpotsQuery(workspaceId));
  const options = useQuery(optionQuery(workspaceId));
  const source = spots.data?.spots.find(s => s.id === arrival.spotId && s.instance_id === arrival.spotInstanceId);
  const assignment = isAssignment(arrival.assignment) ? arrival.assignment : null;
  const suggested = suggestedAssignment(arrival.steps ?? []);
  const [requested, setMode] = useState<Mode>();
  const linked = !!source && journal.data?.exercises.some(e => linkedSpot(e, source));
  const mode = requested ?? (linked ? 'history' : assignment || suggested ? 'prepare' : 'compare');
  const [scope, setScope] = useState(assignment ? undefined : arrival.study?.scope);
  const [draftRevision, setDraftRevision] = useState(assignment ? arrival.study?.revision : undefined);
  const [editing, setEditing] = useState(false);
  const [metric, setMetric] = useState<Metric>(arrival.study?.metric ?? arrival.metric ?? 'bb_vs_steal.fold');
  const [selection, setSelection] = useState(assignment ? undefined : arrival.study);
  const [presentation, setPresentation] = useState(false);
  const [draft, setDraft] = useState<Draft>({ assignment: assignment ?? suggested ?? TEMPLATES[0], period: arrival.study?.period ?? 'B', chart: null });
  const [session, setSession] = useState<Session>();
  const showHistory = () => { setMode('history'); setSession(undefined); };
  const begin = (exercise: Exercise, queue: DecisionRef[]) => {
    setDraftRevision(undefined);
    setScope(scopeOf(exercise.scope));
    setSession({ exercise, queue });
    setMode('round');
    setSelection(undefined);
    setEditing(false);
  };
  const save = useMutation({
    scope: { id: `saved-spots-${workspaceId}` },
    mutationFn: async (value: Journal | Start) => {
      if (!journal.data) throw Error(t('Could not open or save this journal.'));
      return 'exercise' in value ? startExercise(workspaceId, journal.data.revision, value) : saveJournal(workspaceId, value);
    },
    onSuccess: async (result, value) => {
      await qc.cancelQueries({ queryKey: journalQuery(workspaceId).queryKey });
      qc.setQueryData(journalQuery(workspaceId).queryKey, result);
      if ('exercise' in value) {
        void qc.invalidateQueries({ queryKey: queryKeys.savedSpots(workspaceId) });
        const added = result.exercises.find(e => e.id === value.exercise.id);
        if (added) begin(added, added.scope.queue);
      }
    },
  });
  const current = options.data?.options.find(o => o.site_id === scope?.site_id && o.player_id === scope.player_id && o.stakes === scope.stakes);
  const choose = (s: StudyScope) => {
    setScope(s);
    setSelection(undefined);
    setEditing(false);
    if (s !== arrival.study?.scope) setDraftRevision(undefined);
  };
  const refresh = () => {
    setDraftRevision(undefined);
    setSelection(undefined);
    void qc.invalidateQueries({ queryKey: ['study'] });
    save.reset();
  };
  const busy = save.isPending;
  if (arrival.spotId && (spots.isPending || journal.isPending)) return <p role="status">{t('Loading…')}</p>;
  if (arrival.spotId && !source) return <p role="alert">{t('The linked spot or checkpoint changed. Follow-up is unavailable.')}</p>;
  if (arrival.assignment !== undefined && !assignment) return <p role="alert">{t('This assignment or chart version cannot be used.')}</p>;
  const record = journal.data;
  const extra = source?.steps ?? arrival.steps ?? [];
  const chain = [...query.chain, ...extra.filter(step => !query.chain.some(s => JSON.stringify(step) === JSON.stringify(s)))];
  const kept = mode === 'prepare' && suggested && seatLabel(suggested) === seatLabel(draft.assignment) ? suggested : null;
  return (
    <div className="flex max-w-5xl flex-col gap-4 text-sm" data-study-presentation={presentation || undefined}>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={busy} variant="ghost" onClick={() => arrival.fromStudyLink ? navigate(-1) : navigate(FOCUS_PATH)}>
          <ChevronLeft aria-hidden />{arrival.fromStudyLink ? t('Back') : t('Focus')}
        </Button>
        <h1 className="text-lg font-semibold">{t('Study & practice')}</h1>
        <label className="ml-auto flex items-center gap-2">
          <Checkbox checked={presentation} onCheckedChange={v => setPresentation(v === true)} />{t('Presentation mode')}
        </label>
      </div>
      {presentation && <p role="status" className="text-xs text-muted-foreground">
        {t('Presentation mode ends when you leave Study. Stop sharing before you leave.')}
      </p>}
      {mode !== 'round' && (
        <div className="flex flex-wrap gap-1" role="group" aria-label={t('Study & practice')}>
          {([['compare', t('Compare periods')], ['prepare', t('Practice')], ['history', t('Saved exercises')]] as const).map(([id, title]) => (
            <Button key={id} variant={mode === id ? 'secondary' : 'ghost'} aria-pressed={mode === id} size="sm" onClick={() => setMode(id)}>{title}</Button>
          ))}
        </div>
      )}
      {sessionType === 'tournament' && <p role="status">{t('Exercises use cash hands only. Tournament filters remain unchanged.')}</p>}
      {(save.error || journal.error) && <p role="alert">{(save.error ?? journal.error)?.message} <Button variant="outline" size="sm" onClick={refresh}>{t('Reload')}</Button></p>}
      {mode === 'history' ? (
        record && <History workspaceId={workspaceId} journal={record} presentation={presentation} busy={busy} start={begin} source={source}
          revisit={(e, s) => {
            choose(s);
            setDraft({ assignment: e.assignment, period: s.B.date_from === e.scope.B.date_from ? e.scope.period : 'B', chart: e.chart });
            setMode(s.B.date_from !== e.scope.B.date_from && e.assignment.position === 'BB' && ['BTN', 'SB'].includes(e.assignment.opener ?? '') ? 'compare' : 'prepare');
          }}
          clear={id => save.mutate({ ...record, exercises: record.exercises.filter(e => id && e.id !== id),
            attempts: record.attempts.filter(a => id && a.exercise_id !== id) })} />
      ) : (
        <>
          {assignment && mode === 'prepare' && !scope && (
            <div className="brand-panel space-y-2 p-3">
              <h2 className="font-semibold">{t('Assignment preview')}</h2>
              <p className="wrap-anywhere">{seatLabel(assignment)} · {assignment.count} · {assignment.question}</p>
              <p>{t('Choose local dates and review before saving. Nothing is sent back.')}</p>
            </div>
          )}
          {mode === 'round' && <div><Button size="sm" variant="outline" disabled={busy} onClick={showHistory}>{t('Pause exercise')}</Button></div>}
          {!scope || editing ? (
            <div className="brand-panel space-y-3 p-4">
              <p>{t('Choose one player and stake for two periods. Your global filter stays unchanged.')}</p>
              {kept && <p>{t('Practice keeps {spot} and uses all matching preflop decisions with known cards.', { spot: seatLabel(kept) })}</p>}
              <ScopePicker workspaceId={workspaceId} initial={scope} onApply={choose} allowSample hideIdentity={presentation}
                reportScope={!scope && assignment ? arrival.study?.scope : undefined} practice={kept}
                query={{ ...query, chain }} />
              {scope && <Button variant="ghost" onClick={() => setEditing(false)}>{t('Cancel')}</Button>}
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2 rounded-control bg-muted p-2 text-xs" aria-live="polite">
                <strong>{t('Cash')} · 6-max</strong>
                {!presentation && <span>{current?.username} · {current?.site_name} · {scope.stakes}</span>}
                <span>A · {scope.A.date_from} – {scope.A.date_to}</span><span>B · {scope.B.date_from} – {scope.B.date_to}</span>
                {mode !== 'round' && (
                  <>
                    <Button size="xs" variant="outline" onClick={() => setEditing(true)}>{t('Edit scope')}</Button>
                    <Button size="xs" variant="outline" onClick={refresh}>{t('Refresh')}</Button>
                  </>
                )}
              </div>
              {mode === 'round' ? session && record && (
                <Round {...session} presentation={presentation} finish={showHistory} busy={busy}
                  record={async a => { await save.mutateAsync({ ...record, attempts: [...record.attempts, a] }); }} />
              ) : <ReportPanel scope={scope} metric={metric}>
                {report => mode === 'compare' ? (
                  <Compare report={report} initial={selection} key={JSON.stringify([selection, metric, report.revision])}
                    onMetric={m => { setMetric(m); setSelection(undefined); }} presentation={presentation}
                    restoreFocus={!!selection && selection !== arrival.study}
                    onPractice={(a, selected) => {
                      setSelection(selected);
                      setDraft({ ...draft, assignment: seatLabel(draft.assignment) === seatLabel(a) ? draft.assignment : a, period: selected.period });
                      setMode('prepare');
                    }} />
                ) : draftRevision && draftRevision !== report.revision ? (
                  <p role="alert">{t('This study changed. Refresh both periods and check the selection.')}</p>
                ) : (
                  <Prepare report={report} draft={draft} setDraft={setDraft} busy={busy || !record || journal.isError}
                    start={v => save.mutate(v)} presentation={presentation} />
                )}
              </ReportPanel>}
            </>
          )}
        </>
      )}
    </div>
  );
}

function ReportPanel({ scope, metric, children }: {
  scope: StudyScope; metric: Metric; children: (report: Report) => React.ReactNode;
}) {
  const report = useQuery(reportQuery(scope, metric));
  if (report.error) return <p role="alert">{report.error.message}</p>;
  if (!report.data) return <p role="status">{t('Loading…')}</p>;
  return children(report.data);
}
