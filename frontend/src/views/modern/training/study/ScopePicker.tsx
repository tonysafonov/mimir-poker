import { addDays } from 'date-fns';
import { useDayStartHour } from '@/hooks/useDayStart';
import { useNavigate } from 'react-router-dom';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { createWorkspace } from '@/lib/api';
import { uniqueName } from '@/lib/config/logic';
import { PRACTICE_PATH } from '@/lib/screens';
import { t } from '@/lib/i18n';
import { refreshAfterDataChange } from '@/lib/query-policy';
import { stepLabel } from '@/lib/reports/steps';
import type { ReportQuery } from '@/lib/reports/types';
import { optionQuery, sample } from '@/lib/training/api';
import { availableWindows, outsideData, validWindows, windows, yesterday } from '@/lib/training/exercise';
import type { Assignment, StudyScope } from '@/lib/training/study';

interface Props {
  workspaceId: number; initial?: StudyScope; onApply: (scope: StudyScope) => void;
  query?: ReportQuery; allowSample?: boolean; hideIdentity?: boolean;
  reportScope?: StudyScope; practice?: Assignment | null;
}

export default function ScopePicker({ workspaceId, reportScope, initial = reportScope, practice, query, onApply, allowSample, hideIdentity }: Props) {
  const clock = new Date();
  const now = addDays(clock, clock.getHours() < useDayStartHour() ? -1 : 0);
  const qc = useQueryClient();
  const { activeWorkspace, setActiveWorkspaceId, workspaces, refetchWorkspaces } = useWorkspace();
  const navigate = useNavigate();
  const newWorkspace = useMutation({
    mutationFn: () => createWorkspace({ name: uniqueName(t('Study example'), workspaces.map(w => w.name)) }),
    onSuccess: async ws => {
      await refetchWorkspaces();
      setActiveWorkspaceId(ws.id);
      navigate(PRACTICE_PATH, { state: { workspaceId: ws.id } });
    },
  });
  const options = useQuery(optionQuery(workspaceId));
  const example = useMutation({
    mutationFn: () => sample(workspaceId),
    onSuccess: async ({ scope }) => { await refreshAfterDataChange(qc, 'import'); onApply(scope); },
  });
  const steps = query?.chain ?? [];
  const date = steps.find(s => s.k === 'date');
  const room = steps.find(s => s.k === 'room');
  const stake = steps.find(s => s.k === 'stakes');
  const [bounds, setBounds] = useState(() => initial ? { A: initial.A, B: initial.B }
    : windows(now, date?.from && date.to && date.from.length === 10 && date.to.length === 10
      ? { date_from: date.from, date_to: date.to } : undefined));
  const [choice, setChoice] = useState<string>();
  const [accepted, setAccepted] = useState(false);
  const includeShoves = practice?.spot === 'vs_open'
    && steps.some(s => s.k === 'faced' && s.street === 'preflop' && s.a === 'open_raise');
  const unsupported = steps.filter(s => {
    if (includeShoves && s.k === 'faced' && s.street === 'preflop' && s.a === 'open_raise') return false;
    if (practice && s.k === 'pos' && s.v.length === 1 && s.v[0] === practice.position) return false;
    if (practice && s.k === 'raiser' && s.v.length === 1 && s.v[0] === practice.opener) return false;
    if (practice?.spot === 'rfi' && s.k === 'faced' && s.street === 'preflop' && s.a === 'unopened') return false;
    if (s.k === 'date') return !s.from || !s.to || s.from.length !== 10 || s.to.length !== 10 || s.to > yesterday(now);
    if (s.k === 'stakes' || s.k === 'room') return s.v.length !== 1;
    if (s.k === 'tsize') return s.v.length !== 1 || s.v[0] !== 6;
    return true;
  }).map(s => hideIdentity ? s.k : stepLabel(s));
  if (query?.alias_id || query?.player_ids) unsupported.push(t('Multiple players'));
  const list = options.data?.options ?? [];
  const key = (s: Pick<StudyScope, 'player_id' | 'site_id' | 'stakes'>) => JSON.stringify([s.player_id, s.site_id, s.stakes]);
  const matches = list.filter(o => initial ? key(o) === key(initial) :
    (!query?.player_id || query.player_id === o.player_id) && (!room || room.v.includes(o.site_id)) && (!stake || stake.v.includes(o.stakes)));
  const selected = list.find(o => key(o) === (choice ?? (matches.length === 1 ? key(matches[0]) : '')));
  const valid = validWindows(bounds, now);
  const outside = !!selected && valid && outsideData(bounds, selected);
  const exampleScope = allowSample && options.data?.sample_scope;
  const suggested = outside && selected && (!exampleScope || key(selected) !== key(exampleScope)) ? availableWindows(selected, now) : null;
  const blocked = (includeShoves || !!unsupported.length) && !accepted;
  const createExample = !document.documentElement.hasAttribute('data-demo') && allowSample && !hideIdentity && !exampleScope && (
    <div className="space-y-2 border-t pt-3">
      <p>{t('The 700-hand study example needs an empty database. You can open a new one and confirm the import there.')}</p>
      <Button variant="outline" disabled={newWorkspace.isPending} onClick={() => newWorkspace.mutate()}>{t('Create a database for the example')}</Button>
      {newWorkspace.isError && <p role="alert">{t('Could not save the database')}</p>}
    </div>
  );

  if (options.isPending) return <p role="status">{t('Loading…')}</p>;
  if (options.isError) return <p role="alert">{options.error.message} <Button onClick={() => void options.refetch()}>{t('Try again')}</Button></p>;
  if (!list.length) return (
    <div className="space-y-2">
      <p>{t('No six-max cash hands here. Import hands or choose another workspace.')}</p>
      {allowSample && !hideIdentity && activeWorkspace?.id === workspaceId && !activeWorkspace.hand_count && !activeWorkspace.tournament_hand_count ? (
        <>
          <p>{t('Import 700 fictional hands into the current empty database “{name}” and compare January and February 2025.', { name: activeWorkspace.name })}</p>
          <Button disabled={example.isPending} onClick={() => example.mutate()}>{t('Import fictional study hands here')}</Button>
        </>
      ) : createExample}
      {example.error && <p role="alert">{example.error.message}</p>}
    </div>
  );
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground">{t('Cash')} · 6-max</span>
        <Select value={selected ? key(selected) : ''} onValueChange={setChoice}>
          <SelectTrigger aria-label={t('Player, room and stake')}><SelectValue placeholder={t('Player, room and stake')} /></SelectTrigger>
          <SelectContent>
            {list.map((o, i) => <SelectItem key={key(o)} value={key(o)}>{hideIdentity ? t('Selection {n}', { n: i + 1 }) : [o.username, o.site_name, o.stakes].join(' · ')} · {o.date_from} – {o.date_to}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      <div className="flex flex-wrap gap-3">
        {(['A', 'B'] as const).map(p => (
          <fieldset key={p} className="flex min-w-0 flex-wrap gap-1">
            <legend className="mb-1 text-xs font-medium">{p} · {p === 'A' ? t('Earlier') : t('Recent')}</legend>
            {(['date_from', 'date_to'] as const).map(k => (
              <Input key={k} aria-label={p + ' ' + (k === 'date_from' ? t('From') : t('To'))} type="date"
                className="w-36" max={yesterday(now)} value={bounds[p][k]}
                onChange={e => setBounds({ ...bounds, [p]: { ...bounds[p], [k]: e.target.value } })} />
            ))}
          </fieldset>
        ))}
      </div>
      {!valid && <p role="alert">{t('Choose complete days. A must end before B begins.')}</p>}
      {(includeShoves || !!unsupported.length) && (
        <label className="flex items-start gap-2">
          <Checkbox checked={accepted} onCheckedChange={v => setAccepted(v === true)} />
          <span>
            {includeShoves && t('Include all-in opens in practice. The Open Raise filter excludes them.')}
            {' '}{!!unsupported.length && t('Continue without these filters in Study only — {filters}', { filters: unsupported.join(' · ') })}
          </span>
        </label>
      )}
      {outside && selected && <p role="alert">{t('At least one period falls outside the available dates, {from} – {to}.',
        { from: selected.date_from, to: selected.date_to })}</p>}
      {suggested && <div className="flex flex-wrap items-center gap-2">
        <span>A · {suggested.A.date_from} – {suggested.A.date_to}</span>
        <span>B · {suggested.B.date_from} – {suggested.B.date_to}</span>
        <Button variant="outline" onClick={() => setBounds(suggested)}>{t('Use available dates')}</Button>
      </div>}
      <div className="flex flex-wrap items-center gap-2">
        {reportScope && selected && key(reportScope) === key(selected) && (
          <Button disabled={blocked} onClick={() => onApply(reportScope)}>{t('Use report periods')}</Button>
        )}
        {!reportScope && exampleScope && (!selected || key(selected) === key(exampleScope)) && (
          <>
            <span>A · {exampleScope.A.date_from} – {exampleScope.A.date_to}</span>
            <span>B · {exampleScope.B.date_from} – {exampleScope.B.date_to}</span>
            <Button variant={outside ? 'default' : 'outline'} disabled={blocked} onClick={() => onApply(exampleScope)}>{t('Use example periods')}</Button>
          </>
        )}
        <Button variant={reportScope ? 'outline' : 'default'} disabled={!selected || !valid || outside || blocked} onClick={() => selected && onApply({
          workspace_id: workspaceId, player_id: selected.player_id, site_id: selected.site_id, stakes: selected.stakes, ...bounds,
        })}>{t('Apply to this study')}</Button>
      </div>
      {createExample}
    </div>
  );
}
