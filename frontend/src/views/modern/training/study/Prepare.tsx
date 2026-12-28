import { reveal } from './focus';
import { useQuery } from '@tanstack/react-query';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { grouped } from '@/lib/format';
import { t } from '@/lib/i18n';
import type { Step } from '@/lib/reports/types';
import { localDateTime } from '@/lib/spots/saved';
import { drawQuery, staleMessage, type Start } from '@/lib/training/api';
import { draw, isAssignment, seatLabel } from '@/lib/training/exercise';
import type { Assignment, Chart, Period, Report } from '@/lib/training/study';
import Recipe from './Recipe';

export interface Draft {
  assignment: Assignment; period: Period; chart: Chart | null;
  target?: string; attachedTo?: string; checkpointId?: string;
}
interface Props {
  draft: Draft; setDraft: React.Dispatch<React.SetStateAction<Draft>>; report: Report;
  busy: boolean; start: (v: Start) => void; presentation: boolean;
}
export default function Prepare({ draft, setDraft, report, busy, start, presentation }: Props) {
  const { assignment: a, chart, period, target = '', checkpointId = 'now' } = draft;
  const { scope } = report;
  const { checkpoints } = useWorkspace();
  const selection = JSON.stringify([scope, period, a.spot, a.position, a.opener, a.count, chart, report.revision]);
  const attach = draft.attachedTo === selection;
  const checkpoint = checkpoints.find(c => String(c.id) === checkpointId);
  const query = useQuery(drawQuery({ scope, period, spot: a.spot, position: a.position, opener: a.opener }, chart));
  const bb = a.position === 'BB' && (a.opener === 'BTN' || a.opener === 'SB');
  const reported = bb ? report.rows.find(r => r.key === a.opener)?.[period].opps : undefined;
  const match = query.data?.revision === report.revision;
  const count = Math.min(query.data?.decisions.length ?? 0, a.count);
  const save = () => {
    if (!query.data || !match || !isAssignment(a) || count <= 0) return;
    const now = new Date();
    const spot_steps: Step[] = [{ k: 'tsize', v: [6] }, { k: 'pos', v: [a.position] },
      a.opener ? { k: 'raiser', v: [a.opener] } : { k: 'faced', street: 'preflop', a: 'unopened' }];
    start({
      target: target.trim(), attach, spot_name: seatLabel(a), spot_steps,
      exercise: {
        id: crypto.randomUUID(), spot_id: null, assignment: a, chart, created_at: now.toISOString(),
        scope: { ...scope, period, revision: report.revision, stat_version: report.stat_version,
          queue: draw(query.data.decisions, count), checkpoint_id: checkpoint?.id ?? null,
          checkpoint_date: checkpoint?.checkpoint_at ?? localDateTime(now) },
      },
    });
  };
  return (
    <div className="grid items-start gap-3 lg:grid-cols-2">
      <div className="brand-panel min-w-0 space-y-3 p-4">
        <h2 ref={reveal} tabIndex={-1} className="scroll-mt-4 text-base font-semibold">{t('Prepare an exercise')}</h2>
        <Recipe assignment={a} chart={chart} change={assignment => setDraft({ ...draft, assignment })} setChart={chart => setDraft(current => ({ ...current, chart }))} />
      </div>
      <div className="brand-panel min-w-0 space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-2">
          {(['A', 'B'] as const).map(p => <Button key={p} size="sm" aria-pressed={p === period}
            variant={period === p ? 'secondary' : 'ghost'} onClick={() => setDraft({ ...draft, period: p })}>{p} · {scope[p].date_from} – {scope[p].date_to}</Button>)}
        </div>
        {query.isPending && <p role="status">{t('Loading…')}</p>}
        {query.error && <p role="alert">{query.error.message}</p>}
        {query.data && (!match ? <p role="alert">{staleMessage()}</p> : (
          <div className="space-y-1" role="status">
            <p className="text-base font-semibold">{t('Eligible decisions')} · {grouped(query.data.eligible)} / {grouped(reported ?? query.data.total)}</p>
            {reported !== undefined && query.data.total < reported &&
              <p>{t('Unavailable or unknown cards')} · {grouped(reported - query.data.total)}</p>}
            {Object.entries(query.data.reasons).map(([reason, n]) => <p key={reason}>{t(reason)} · {grouped(n)}</p>)}
            {!count && <p>{chart && query.data.total ? t('This chart covers no decisions. Replace it or remove it to practise without a chart.')
              : t('No matching decisions. Change the dates or revisit saved hands.')}</p>}
            <p className="text-xs text-muted-foreground">{t('Only hands with known cards enter practice. Folds are included.')}</p>
          </div>
        ))}
        {!presentation && <label className="flex flex-col gap-1 text-xs">{t('Goal')}
          <Input value={target} onChange={e => setDraft({ ...draft, target: e.target.value })} placeholder={t('What will you look for next time?')} maxLength={500} />
        </label>}
        <Select value={checkpointId} onValueChange={id => setDraft({ ...draft, checkpointId: id })}>
          <SelectTrigger aria-label={t('Checkpoint')}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="now">{t('Start tracking now')}</SelectItem>
            {checkpoints.map((c, i) => <SelectItem value={String(c.id)} key={c.id}>{presentation ? t('Checkpoint') + ' ' + (i + 1) : c.name} · {c.checkpoint_at.slice(0, 10)}</SelectItem>)}
          </SelectContent>
        </Select>
        {draft.attachedTo && !attach && <p role="status">{t('The selection changed. Check the attachment option again to include these hands.')}</p>}
        <label className="flex items-center gap-2"><Checkbox checked={attach} onCheckedChange={v => setDraft({ ...draft, attachedTo: v === true ? selection : undefined })} />{t('Attach the practice hands to the saved spot')}</label>
        <p className="text-xs text-muted-foreground">
          {t('Saves the position and first raiser in Spots. The exact rule, dates, chart and shuffled queue stay in your local exercise.')}
        </p>
        <Button disabled={busy || query.isError || query.isFetching || !match || !count || !isAssignment(a) || (checkpointId !== 'now' && !checkpoint)}
          onClick={save}>{t('Save and practise')} · {grouped(Math.max(0, count))}</Button>
      </div>
    </div>
  );
}
