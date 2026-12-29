import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { useDayStartHour } from '@/hooks/useDayStart';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { formatDateTime, grouped } from '@/lib/format';
import { t } from '@/lib/i18n';
import { savedSpotsQuery } from '@/lib/spots/api';
import { practiceQuery } from '@/lib/training/api';
import { actionName, decisionKey, exclusion, followUp, isAssignment, isChart, linkedSpot, progress, scopeOf, seatLabel } from '@/lib/training/exercise';
import type { SavedSpot } from '@/lib/spots/types';
import type { Attempt, DecisionRef, Exercise, Journal, StudyScope } from '@/lib/training/study';
import DecisionCard from './DecisionCard';

interface Props {
  workspaceId: number; journal: Journal; busy: boolean; presentation: boolean;
  start: (e: Exercise, queue: DecisionRef[]) => void;
  revisit: (e: Exercise, scope: StudyScope) => void;
  clear: (id: string | null) => void;
  source?: SavedSpot;
}
export default function History({ workspaceId, journal, busy, start, revisit, clear, presentation, source }: Props) {
  const { checkpoints } = useWorkspace();
  const startHour = useDayStartHour();
  const spots = useQuery(savedSpotsQuery(workspaceId));
  const [confirm, setConfirm] = useState<string | null>();
  const exercises = [...journal.exercises].reverse();
  if (!exercises.length) return <p>{t('Save an exercise to come back to it here.')}</p>;
  const remove = (id: string | null) => confirm === id ? (
    <div className="flex flex-wrap items-center gap-2">
      <p>{t('Delete the exercises and answers? Saved spots will remain.')}</p>
      <Button variant="destructive" size="sm" disabled={busy} onClick={() => { clear(id); setConfirm(undefined); }}>{t('Delete')}</Button>
      <Button variant="ghost" size="sm" onClick={() => setConfirm(undefined)}>{t('Cancel')}</Button>
    </div>
  ) : <Button variant="ghost" size="sm" disabled={busy} onClick={() => setConfirm(id)}>{id ? t('Remove exercise') : t('Clear history')}</Button>;
  if (source) exercises.sort((a, b) => Number(linkedSpot(b, source)) - Number(linkedSpot(a, source)));
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <p>{t('Exercises')} · {grouped(exercises.length)} / 250 · {t('Attempts')} · {grouped(journal.attempts.length)} / 5,000</p>
        {remove(null)}
      </div>
      {exercises.map(e => {
        const { scope: s } = e;
        const { history, completed, pending, review } = progress(e, journal.attempts);
        const saved = spots.data?.spots.find(item => linkedSpot(e, item));
        const invalid = !isAssignment(e.assignment) || (e.chart !== null && !isChart(e.chart));
        const lost = e.spot_id !== null && (!saved || saved.work?.checkpoint_id !== s.checkpoint_id);
        const checkpoint = checkpoints.find(c => c.id === s.checkpoint_id);
        const moved = s.checkpoint_id !== null && checkpoint?.checkpoint_at !== s.checkpoint_date;
        const next = !lost && !moved && !invalid ? followUp(s, new Date(), startHour) : null;
        return (
          <article key={e.id} className="brand-panel space-y-2 p-3">
            <h3 className="font-medium wrap-anywhere">{seatLabel(e.assignment)} · {e.assignment.question}</h3>
            <p className="text-xs text-muted-foreground">{formatDateTime(e.created_at)} · {s[s.period].date_from} – {s[s.period].date_to}
              {!presentation && <> · {s.stakes}</>} · {!invalid && (e.chart?.revision ?? t('Without chart'))} · {t('Completed')} {completed}/{s.queue.length}</p>
            {!presentation && !lost && saved?.work?.target && <p>{t('Goal')} · {saved.work.target}</p>}
            {invalid && <p role="alert">{t('This assignment or chart version cannot be used.')}</p>}
            {spots.data && (lost || moved) && <p role="alert">{t('The linked spot or checkpoint changed. Follow-up is unavailable.')}</p>}
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" disabled={busy || invalid} onClick={() => start(e, pending.length ? pending : s.queue)}>
                {pending.length ? t('Continue') : t('Repeat exercise')}</Button>
              <Button size="sm" variant="outline" disabled={busy || invalid || !review.length} onClick={() => start(e, review)}>
                {t('Review again')} · {review.length}</Button>
              {next && <Button size="sm" variant="outline" onClick={() => revisit(e, next)}>{t('Since checkpoint')}</Button>}
              {!invalid && <Button size="sm" variant="outline" onClick={() => revisit(e, scopeOf(s))}>{t('Reuse settings')}</Button>}
              {remove(e.id)}
            </div>
            {s.checkpoint_date && !moved && !lost && <p className="text-xs text-muted-foreground">{t('Only complete days after the checkpoint can be compared with the original period.')}</p>}
            {!presentation && !!history.length && (
              <details>
                <summary className="cursor-pointer">{t('Attempts')} · {grouped(history.length)}</summary>
                <ol className="space-y-1 py-2 text-xs">
                  {history.map((a, i) => <li key={i} className="wrap-anywhere">
                    {formatDateTime(a.answered_at)} · {t('Decision {n}', { n: s.queue.findIndex(d => decisionKey(d) === decisionKey(a)) + 1 })} · {actionName(a.choice)}
                    {a.repeat && <> · {t('Review again')}</>} {a.note}
                  </li>)}
                </ol>
              </details>
            )}
          </article>
        );
      })}
    </div>
  );
}

interface RoundProps {
  exercise: Exercise; queue: DecisionRef[]; presentation: boolean; busy: boolean;
  finish: () => void; record: (a: Attempt) => (Promise<void>);
}
export function Round({ exercise: e, queue, finish, record, presentation, busy }: RoundProps) {
  const [index, setIndex] = useState(0);
  const { assignment: a, scope: s } = e;
  const query = useQuery(practiceQuery({ scope: scopeOf(s), period: s.period, spot: a.spot, position: a.position, opener: a.opener }, queue));
  if (query.error) return <p role="alert">{query.error.message}</p>;
  if (!query.data) return <p role="status">{t('Loading…')}</p>;
  const ref = queue[index];
  const d = query.data.decisions.find(item => decisionKey(item) === decisionKey(ref));
  if (!ref.fingerprint || !d || s.stat_version !== query.data.stat_version || exclusion(d, a, e.chart)) {
    return <p role="alert">{t('The original decision or definition is unavailable. No replacement was made.')}</p>;
  }
  return (
    <section className="max-w-2xl space-y-3">
      <h2 className="text-base font-semibold">{seatLabel(a)} · {index + 1}/{queue.length}</h2>
      {query.data.revision !== s.revision && <p className="text-xs text-muted-foreground">{t('Only matching saved decisions are shown.')}</p>}
      <DecisionCard key={decisionKey(d)} decision={d} position={a.position} playerId={s.player_id} presentation={presentation}
        question={a.question} chart={e.chart} busy={busy}
        onAnswer={answer => record({ ...answer, ...ref, exercise_id: e.id, answered_at: new Date().toISOString() })}
        onNext={() => index + 1 === queue.length ? finish() : setIndex(index + 1)} />
    </section>
  );
}
