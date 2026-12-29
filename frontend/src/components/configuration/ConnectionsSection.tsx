import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Plug, Unplug } from 'lucide-react';
import { toast } from 'sonner';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { getElectronAPI } from '@/lib/electron';
import { t } from '@/lib/i18n';
import { fixed, formatHHMM, grouped, pct } from '@/lib/format';
import {
  ADDITIONAL, CONNECTIONS_PATH, P26, TEMPLATE_KEY, assignment, config, installedTemplate, installTemplate,
  request, review, type AsyncAction, type LocalStudy, type Preview, type Scope, type Status, type Template,
} from '@/lib/platform/connections';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import OptionRow from './OptionRow';
import { useConnections } from './useConnections';

function metricLabel(name: string) {
  switch (name) {
    case 'bb_vs_steal.fold': return t('BB fold');
    case 'bb_vs_steal.call': return t('BB call');
    case 'bb_vs_steal.reraise': return t('BB re-raise');
    case 'flop.cbet': return t('Flop continuation bet');
    case 'field.bb_vs_steal.fold': return t('Field · BB fold');
    default: return name;
  }
}

const clock = (seconds: number) => formatHHMM(new Date(seconds * 1000));

function localDraft(opener: string, count: number) {
  const task = assignment(opener, count);
  return task && { ...task, question: t('How would you respond to a larger open from {opener}?', { opener }) };
}

function errorMessage(error: unknown) {
  switch (error instanceof Error && error.message) {
    case 'study_changed': return t('The study changed. Refresh the comparison and preview it again.');
    case 'scope_denied': return t('Check the import source and both periods. Each nonempty group needs at least 20 opportunities.');
    case 'access_ended': return t('Access ended. Reconnect the client and match the new code.');
    case 'storage_error': return t('Could not update the saved Codex permission. Check the data folder.');
    case 'busy': return t('A request is running. Try again shortly.');
    default: return t('Check that Mimir Poker is running, then try again.');
  }
}

export function ConnectionIndicator() {
  const { data, stop, revokeCodex } = useConnections();
  if (data?.codex && (data.state !== 'active' || data.remembered)) {
    return (
      <div className="flex shrink-0 items-center gap-2 border-b bg-selection px-4 py-1.5 text-sm">
        <Plug aria-hidden className="size-4 text-highlight" />
        <Link className="font-medium hover:underline" to={CONNECTIONS_PATH}>{t('Codex · full read access')}</Link>
        <Button className="ml-auto" size="sm" variant="outline" onClick={() => revokeCodex().catch(e => toast.error(errorMessage(e)))}>
          <Unplug aria-hidden />{t('Revoke Codex access')}
        </Button>
      </div>
    );
  }
  if (data?.state !== 'active') return null;
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-3 border-b bg-selection px-4 py-1.5 text-sm">
      <p role="status" className="flex items-center gap-2">
        <Plug aria-hidden className="size-4 text-highlight" />
        <Link className="font-medium hover:underline" to={CONNECTIONS_PATH}>{data.database ? t('Full access is on') : t('Assistant access is on')}</Link>
        <span className="text-xs text-muted-foreground">{t('Access until {time}', { time: clock(data.expires_at) })}</span>
      </p>
      <Button className="ml-auto" size="sm" variant="outline" onClick={() => stop().catch(e => toast.error(errorMessage(e)))}>
        <Unplug aria-hidden />{t('Stop access')}
      </Button>
    </div>
  );
}

function Configuration() {
  const { data: command } = useQuery({
    queryKey: ['study-command'],
    queryFn: async () => await getElectronAPI()?.studyCommand?.() ?? null,
    retry: false,
  });
  if (!command) return <p className="text-xs text-muted-foreground">{t('The client configuration is available in the installed desktop app.')}</p>;
  if (typeof command !== 'string') return <p className="text-xs text-muted-foreground">
    {t('The AppImage uses a temporary path. To connect a client, extract the AppImage once and start Mimir Poker from squashfs-root/AppRun.')}
  </p>;
  const json = config(command);
  return (
    <details>
      <summary className="cursor-pointer">{t('Set up an MCP client')}</summary>
      <p className="mt-2">{t('Add this entry to your local client. Start it and ask to describe the study.')}</p>
      <pre className="my-2 overflow-x-auto rounded-md bg-muted p-3 text-xs">{json}</pre>
      <Button size="sm" variant="outline" onClick={() => navigator.clipboard.writeText(json)
        .then(() => toast.success(t('Configuration copied'))).catch(() => toast.error(t('Select and copy the configuration above.')))}>
        {t('Copy configuration')}
      </Button>
    </details>
  );
}

function DatabaseNotice({ name }: { name: string }) {
  return (
    <div className="space-y-1 rounded-md border p-3">
      <strong className="wrap-anywhere">{t('Full read access · {name}', { name })}</strong>
      <p>{t('This client can read all cash and tournament hands in this database, across all rooms and dates, including original histories, names, cards, results, notes and exercises. It can send them to its provider. It cannot change the database.')}</p>
    </div>
  );
}

function Disclosure({ preview }: { preview: Preview }) {
  const navigate = useNavigate();
  const { scope, studies } = preview;
  if (!('A' in scope) || !studies.length) return <DatabaseNotice name={preview.database?.name ?? ''} />;
  const spots = studies.flatMap(study => study.spots);
  return (
    <div className="grid min-w-0 grid-cols-1 gap-3">
      {preview.database && <DatabaseNotice name={preview.database.name} />}
      <p>{studies[0].description.demo
        ? t('Fictional hero · PokerStars · cash 6-max · {stakes}', { stakes: scope.stakes })
        : t('Selected report · cash 6-max · {stakes}', { stakes: scope.stakes })}</p>
      <p className="text-xs text-muted-foreground">
        A · {scope.A.date_from} – {scope.A.date_to} · B · {scope.B.date_from} – {scope.B.date_to}
      </p>
      <p>{preview.database ? t('Access includes data outside the comparison below.') : t('The client sees periods A and B without dates, names, stakes, cards or hand histories.')}</p>
      {studies[0].sessions.length > 0 && <div>
        <h4 className="font-medium">{t('Closed sessions · hand counts')}</h4>
        <p className="text-xs">{studies[0].sessions.map(s => `${s.period}${s.number} · ${grouped(s.hands)}`).join('  /  ')}</p>
      </div>}
      {studies.flatMap(study => study.reports).map(report => (
        <section className="min-w-0" key={report.metric}>
          <h4 className="font-medium wrap-anywhere">{metricLabel(report.metric)} <span className="font-normal text-xs text-muted-foreground">{P26.includes(report.metric) || ADDITIONAL.includes(report.metric) ? report.metric : null}</span></h4>
          {report.warnings.includes('mix_explains_gap') && <p>{t('The opener mix accounts for the observed gap.')}</p>}
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('Group')}</TableHead><TableHead>A</TableHead><TableHead>B</TableHead>
                <TableHead>{t('Change (pp)')}</TableHead><TableHead>{t('Local reference')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>{report.rows.map(row => {
              const study = review(preview, row.ref);
              const saved = spots.find(spot => spot.ref === row.ref)?.saved;
              return (
                <TableRow key={row.ref} id={`study-ref-${row.ref}`}>
                  <TableCell>{row.key === 'all' ? t('Total') : row.key}</TableCell>
                  {(['A', 'B'] as const).map(p => {
                    const rate = row[p];
                    return <TableCell key={p} className="tabular-nums">
                      {grouped(rate.hits)}/{grouped(rate.opps)} · {rate.pct == null ? '—' : pct(rate.pct)}
                      {rate.ci && <div className="text-muted-foreground">{fixed(rate.ci[0], 1)}–{fixed(rate.ci[1], 1)}%</div>}
                      {rate.share_pct != null && <div>{t('Share {value}', { value: pct(rate.share_pct) })}</div>}
                    </TableCell>;
                  })}
                  <TableCell>{row.delta_pp === null ? '—' : fixed(row.delta_pp, 2)}</TableCell>
                  <TableCell>{study ? <Button size="xs" variant="link"
                    onClick={() => navigate('/training/practice', { state: { study, fromStudyLink: true } })}>{row.ref}</Button> : row.ref}
                    {saved != null && <div className="text-muted-foreground">{saved ? t('Saved spot') : t('No matching saved spot')}</div>}
                  </TableCell>
                </TableRow>
              );
            })}</TableBody>
          </Table>
        </section>
      ))}
      <details>
        <summary className="cursor-pointer">{t('Exact values, definitions and 95% Wilson intervals')}</summary>
        <pre className="max-h-72 overflow-auto rounded-md bg-muted p-2 text-xs">{JSON.stringify(studies, null, 2)}</pre>
      </details>
    </div>
  );
}

function Activity({ data }: { data: Extract<Status, { state: 'active' }> }) {
  const navigate = useNavigate();
  return (
    <section className="grid min-w-0 grid-cols-1 gap-1">
      <h4 className="font-medium">{t('Recent requests')}</h4>
      {!data.activity.length && <p>{t('Ask about the change, check the sample or draft an exercise.')}</p>}
      {data.activity.map((item, i) => {
        const study = item.ref && review(data, item.ref);
        const task = item.count && study ? localDraft(study.key, item.count) : null;
        return <div key={i} className="flex flex-wrap items-center gap-2 text-xs">
          {clock(item.time)} · {item.method} · {item.status}
          {item.ref && <Button size="xs" variant="link" onClick={() => study
            ? navigate('/training/practice', { state: { study, fromStudyLink: true } })
            : document.getElementById(`study-ref-${item.ref}`)?.scrollIntoView({ block: 'center' })}>{item.ref}</Button>}
          {task && <Button size="xs" variant="outline" onClick={() => navigate('/training/practice', { state: { assignment: task, study, fromStudyLink: true } })}>
            {t('Review draft')}
          </Button>}
        </div>;
      })}
    </section>
  );
}

function TemplatePicker({ onChange }: { onChange: (value: Template | null) => void }) {
  const navigate = useNavigate();
  const client = useQueryClient();
  const { data, isError } = useQuery({ queryKey: ['platform-template'], queryFn: installedTemplate, retry: false });
  const drill = data?.template.exercise;
  const [enabled, setEnabled] = useState(false);
  function update(template: Template | null) {
    setEnabled(false);
    onChange(null);
    client.setQueryData(['platform-template'], template);
  }
  return (
    <details>
      <summary className="cursor-pointer">{t('Install a study template')}</summary>
      <div className="mt-2 grid gap-2">
        <p>{t('Choose a JSON file up to 16 KiB. A validated template replaces the previous one on this device.')}</p>
        <Input type="file" accept=".json,application/json" aria-label={t('Study template')} onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) installTemplate(file).then(update).catch(() => toast.error(t('Invalid template or unsupported metric.')));
        }} />
        {isError && <p role="alert">{t('Invalid template or unsupported metric.')}</p>}
        <div className="flex flex-wrap items-center gap-2">
          {data && <label className="flex min-w-0 items-center gap-2 wrap-anywhere"><Checkbox checked={enabled} onCheckedChange={v => {
            setEnabled(v === true);
            onChange(v === true ? data : null);
          }} />{t('Include {metric}', { metric: data.metric.metric })}</label>}
          {drill && <Button size="sm" variant="outline" onClick={() => navigate('/training/practice', {
            state: { assignment: localDraft(drill.opener, drill.count) },
          })}>{t('Preview exercise')}</Button>}
          {(data || isError) && <Button size="sm" variant="ghost" onClick={() => {
            localStorage.removeItem(TEMPLATE_KEY);
            update(null);
          }}>{t('Remove template')}</Button>}
        </div>
      </div>
    </details>
  );
}

function Prepare({ initial, code, canRemember, refresh }: { initial?: LocalStudy; code?: string; canRemember: boolean; refresh: () => void }) {
  const client = useQueryClient();
  const { activeWorkspaceId, activeWorkspace } = useWorkspace();
  const [template, setTemplate] = useState<Template | null>(null);
  const [metrics, setMetrics] = useState(initial ? [initial.metric] : P26);
  const [display, setDisplay] = useState<Preview | null>(null);
  const [saved, setSaved] = useState(false);
  const [full, setFull] = useState(false);
  const [remember, setRemember] = useState(false);
  const [confirmPersonal, setConfirmPersonal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { data, isError, isPending } = useQuery({
    queryKey: ['platform-sample', activeWorkspaceId],
    queryFn: async () => {
      const res = await fetch(`/api/study/v1/options?workspace_id=${activeWorkspaceId}`);
      if (!res.ok) throw new Error('unavailable');
      return (await res.json()) as { sample_scope: Scope | null };
    },
    retry: false,
  });
  const scope = initial?.scope ?? data?.sample_scope;
  async function perform(fn: AsyncAction) {
    setBusy(true);
    setError('');
    try { await fn(); }
    catch (e) { setError(errorMessage(e)); }
    finally { setBusy(false); }
  }

  return (
    <div className="grid min-w-0 grid-cols-1 gap-3">
      <Configuration />
      <p role="status" className="font-medium">{code
        ? t('Client waiting · match code {code} in your client', { code })
        : t('No client connected. You can preview the fictional study first.')}</p>
      <fieldset disabled={busy} className="grid min-w-0 grid-cols-1 gap-3">
        <label className="flex items-center gap-2 font-medium">
          <Checkbox checked={full} onCheckedChange={v => {
            setFull(v === true); setRemember(false); setConfirmPersonal(false); setDisplay(null); setError('');
          }} />
          {t('Full database access')}
        </label>
        {full ? <>
          <Button className="justify-self-start" variant="outline" size="sm" onClick={() => perform(async () => {
            setDisplay(null);
            setConfirmPersonal(false);
            setDisplay(await request<Preview>('preview-database', { workspace_id: activeWorkspaceId, scope: initial?.scope }));
          })}>{t('Review full database access')}</Button>
        </> : <>
        {!initial && <Link className="justify-self-start text-primary underline" to="/training/practice" state={{ fromStudyLink: true }}>
          {t('Choose a personal report in Practice')}
        </Link>}
        <TemplatePicker onChange={value => { setTemplate(value); setDisplay(null); }} />
        {initial && initial.scope.site_id !== 2 ? <p>{t('Limited personal reports require direct PokerStars uploads. Full read access also supports other rooms and older databases.')}</p> : scope ? <>
          {initial && <p>{t('The field and session breakdowns are available for fictional data only.')}</p>}
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {[...P26, ...ADDITIONAL].map(name => (
              <label key={name} className="flex items-center gap-1.5 text-xs">
                <Checkbox checked={metrics.includes(name)} onCheckedChange={v => {
                  setDisplay(null);
                  setMetrics(v ? [...metrics, name] : metrics.filter(m => m !== name));
                }} />{metricLabel(name)}
              </label>
            ))}
          </div>
          <label className="flex items-center gap-2 text-xs">
            <Checkbox checked={saved} onCheckedChange={v => { setSaved(v === true); setDisplay(null); }} />
            {t('Show whether each BB row matches a saved spot. Keep names and notes private.')}
          </label>
          <Button className="justify-self-start" variant="outline" size="sm" disabled={!metrics.length && !template}
            onClick={() => perform(async () => {
              setDisplay(null);
              setConfirmPersonal(false);
              const preview = await request<Preview>('preview', {
                scope, revision: initial?.revision, metrics, template: template?.template, include_saved: saved,
              });
              setDisplay(preview);
            })}>{t('Preview shared data')}</Button>
        </> : isPending ? <p>{t('Loading…')}</p> : isError ? <p>{t('Study data unavailable.')}</p>
          : activeWorkspace?.hand_count === 0
            ? <Button className="justify-self-start" variant="outline" size="sm" onClick={() => perform(async () => {
              const res = await fetch(`/api/study/v1/sample?workspace_id=${activeWorkspaceId}`, { method: 'POST' });
              if (!res.ok) throw new Error('sample');
              await client.invalidateQueries();
            })}>{t('Load the fictional study into this empty database')}</Button>
            : <p>{t('Open an empty database to load the fictional study.')} <Link className="underline" to="/databases#new">{t('New database…')}</Link></p>}
        </>}
        {display && <>
          <Disclosure preview={display} />
          {code && <div className="grid min-w-0 grid-cols-1 gap-2 rounded-md border p-3">
            <p>{t('The client may send these results to a remote service. Stopping access cannot recall earlier answers.')}</p>
            {display.database && canRemember && (
              <label className="flex items-start gap-2 font-medium">
                <Checkbox checked={remember} onCheckedChange={v => { setRemember(v === true); setConfirmPersonal(false); }} />
                {t('Remember this Codex key until I revoke access')}
              </label>
            )}
            {remember && canRemember
              ? <p>{t('All sessions using this key can read this database, including new hands, after restart and without another code. Revoke access here at any time.')}</p>
              : <p>{t('Access ends at {time} or when the connection, data or workspace changes.', { time: clock(display.expires_at) })}</p>}
            {display.database ? <label className="flex items-start gap-2">
              <Checkbox checked={confirmPersonal} onCheckedChange={value => setConfirmPersonal(value === true)} />
              {t('I understand that this client can read all poker data in this database and may send it to a remote service.')}
            </label> : !display.studies[0].description.demo && <>
              <p>{t('For personal reports, review the current PokerStars rules before connecting.')} <a className="underline" href="https://www.pokerstars.com/poker/room/prohibited/" target="_blank" rel="noreferrer">{t('PokerStars rules')}</a></p>
              <label className="flex items-start gap-2">
                <Checkbox checked={confirmPersonal} onCheckedChange={value => setConfirmPersonal(value === true)} />
                {t('I own these hand histories, have closed the poker client and can share these aggregates with this service.')}
              </label>
            </>}
            <Button className="justify-self-start" disabled={(!!display.database || !display.studies[0].description.demo) && !confirmPersonal} onClick={() => perform(async () => {
              await request('approve', {
                preview: display.preview, workspace_id: activeWorkspaceId, code,
                personal_rights_confirmed: !display.database && confirmPersonal,
                full_read_confirmed: !!display.database && confirmPersonal,
                remember_codex: !!display.database && canRemember && remember,
              });
              refresh();
            })}>{remember && canRemember ? t('Trust Codex · {code}', { code }) : display.database ? t('Grant full read access · {code}', { code }) : t('Allow client {code}', { code })}</Button>
          </div>}
        </>}
      </fieldset>
      {busy && <p role="status">{t('Loading…')}</p>}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

export default function ConnectionsSection() {
  const location = useLocation();
  const navigate = useNavigate();
  const { activeWorkspaceId } = useWorkspace();
  const open = location.hash === '#connections';
  const { data, stop, revokeCodex, refetch, isError } = useConnections(open);
  const state = location.state?.study as LocalStudy | undefined;
  const code = data?.state === 'waiting' ? data.code : undefined;
  return (
    <div id="settings-connections">
      <OptionRow label={t('Connections')} help={t('Use an MCP client or local script with your database.')}>
        <Button asChild size="sm" variant="outline"><Link to={CONNECTIONS_PATH}>
          {data?.codex ? t('Codex · full read access') : data?.state === 'active' ? t('Assistant access is on') : t('Manage connections')}
        </Link></Button>
      </OptionRow>
      <Dialog open={open} onOpenChange={value => { if (!value) navigate('/configuration', { replace: true }); }}>
        <DialogContent key={data?.state === 'active' ? 'active' : 'prepare'}
          className="max-h-[calc(var(--app-h)*0.9)] grid-cols-1 overflow-y-auto text-sm sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>{t('Connections')}</DialogTitle>
            <DialogDescription>{t('Check the code when you first connect a client. You can remember a Codex key for full read access.')}</DialogDescription>
          </DialogHeader>
          {isError && <p role="alert">{t('Study data unavailable.')}</p>}
          {data?.codex && (
            <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 bg-background py-2">
              <p role="status" className="min-w-0 wrap-anywhere">
                {t('Codex can read {name} until revoked. Connected sessions: {count}.', { name: data.codex.name, count: data.codex.sessions })}
              </p>
              <Button onClick={() => revokeCodex().catch(e => toast.error(errorMessage(e)))}>
                {t('Revoke Codex access')}
              </Button>
            </div>
          )}
          {data?.state === 'active' ? <>
            {!data.remembered && <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 bg-background py-1">
              <p role="status">{t('Access until {time}', { time: clock(data.expires_at) })}</p>
              <Button onClick={() => stop().catch(e => toast.error(errorMessage(e)))}>{t('Stop access')}</Button>
            </div>}
            <Activity data={data} />
            <Disclosure preview={data} />
          </> : <>
            {code && <Button className="justify-self-start" variant="outline" size="sm"
              onClick={() => stop().catch(e => toast.error(errorMessage(e)))}>{t('Reject connection')}</Button>}
            {data?.codex && !code ? <p>{t('No client waiting for approval.')}</p> :
            <Prepare canRemember={data?.state === 'waiting' && !!data.can_remember} key={`${activeWorkspaceId}-${code ?? ''}`} code={code} refresh={() => void refetch()}
              initial={state?.scope?.workspace_id === activeWorkspaceId ? state : undefined} />}
          </>}
        </DialogContent>
      </Dialog>
    </div>
  );
}
