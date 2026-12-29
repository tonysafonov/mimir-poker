import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Plug, Unplug } from 'lucide-react';
import { toast } from 'sonner';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { getElectronAPI } from '@/lib/electron';
import { t } from '@/lib/i18n';
import { formatHHMM } from '@/lib/format';
import {
  CONNECTIONS_PATH, TEMPLATE_KEY, assignment, config, installedTemplate, installTemplate,
  request, type Preview, type SessionType, type Status, type Template,
} from '@/lib/platform/connections';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import OptionRow from './OptionRow';
import { useConnections } from './useConnections';

const clock = (seconds: number) => formatHHMM(new Date(seconds * 1000));

function localDraft(opener: string, count: number) {
  const task = assignment(opener, count);
  return task && { ...task, question: t('How would you respond to a larger open from {opener}?', { opener }) };
}

function errorMessage(error: unknown) {
  switch (error instanceof Error && error.message) {
    case 'data_changed': return t('The database changed. Reopen Connections and check the scope again.');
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
        <Link className="font-medium hover:underline" to={CONNECTIONS_PATH}>{t('Codex · read-only SQL')}</Link>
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
        <Link className="font-medium hover:underline" to={CONNECTIONS_PATH}>{t('Assistant access is on')}</Link>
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
      <p className="mt-2">{t('Add this entry to your client and ask it to connect to Mimir.')}</p>
      <pre className="my-2 overflow-x-auto rounded-md bg-muted p-3 text-xs">{json}</pre>
      <Button size="sm" variant="outline" onClick={() => navigator.clipboard.writeText(json)
        .then(() => toast.success(t('Configuration copied'))).catch(() => toast.error(t('Select and copy the configuration above.')))}>
        {t('Copy configuration')}
      </Button>
    </details>
  );
}

function TemplatePicker() {
  const navigate = useNavigate();
  const client = useQueryClient();
  const { data, isError } = useQuery({ queryKey: ['platform-template'], queryFn: installedTemplate, retry: false });
  const drill = data?.template.exercise;
  function update(template: Template | null) {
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
          {data && <span className="text-xs">{data.metric.metric}</span>}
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

type Pending = Extract<Status, { state: 'waiting' }>;
const sessionLabel = (session: SessionType) => session === 'cash' ? t('Cash') : t('Tournaments');

function Consent({ pending, session, refresh }: { pending: Pending; session: SessionType; refresh: () => void }) {
  const { activeWorkspaceId } = useWorkspace();
  const [confirmed, setConfirmed] = useState(false);
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  // The server binds this token to the waiting socket, database revision and selected game.
  const preview = useQuery<Preview>({
    queryKey: ['analytics-preview', activeWorkspaceId, pending.code, session],
    queryFn: (): Promise<Preview> => request('preview-database', { workspace_id: activeWorkspaceId, session_type: session }),
    retry: false, staleTime: Infinity, gcTime: 0,
  });
  const data = preview.data;
  async function approve() {
    if (!data || busy || !confirmed) return;
    setBusy(true);
    try {
      await request('approve', { workspace_id: activeWorkspaceId, code: pending.code,
        preview: data.preview, analytics_confirmed: confirmed, remember_codex: !!pending.can_remember && remember });
      refresh();
    } catch (e) {
      setConfirmed(false);
      setRemember(false);
      toast.error(errorMessage(e));
      void preview.refetch();
      refresh();
    } finally {
      setBusy(false);
    }
  }
  if (preview.error) return <p role="alert">{errorMessage(preview.error)}</p>;
  if (!data || preview.isFetching) return <p role="status">{t('Loading…')}</p>;
  return (
    <fieldset disabled={busy} className="grid min-w-0 gap-3">
      <div className="space-y-2 rounded-md border bg-surface-sunken p-3">
        <strong className="wrap-anywhere">{data.database.name} · {sessionLabel(session)}</strong>
        <p>{t('The client can query all rooms and dates in this selection, including player names, identifiers, known cards, actions and results. It may send answers to its provider.')}</p>
        <p className="text-xs text-muted-foreground">{t('Queries run locally. Original histories, private notes and settings stay outside the SQL catalog.')}</p>
      </div>
      {pending.can_remember && <div className="space-y-1">
        <label className="flex items-start gap-2">
          <Checkbox checked={remember} onCheckedChange={value => { setRemember(value === true); setConfirmed(false); }} />
          {t('Remember this Codex key until I revoke access')}
        </label>
        {remember && <p className="text-xs text-muted-foreground">
          {t('All sessions with this key can read new hands in this selection after restart without another code.')}
        </p>}
      </div>}
      {!remember && <p className="text-xs text-muted-foreground">
        {t('Access ends at {time} or when the connection, data or workspace changes.', { time: clock(data.expires_at) })}
      </p>}
      <label className="flex items-start gap-2">
        <Checkbox checked={confirmed} onCheckedChange={value => setConfirmed(value === true)} />
        {t('I verified the code and can share these poker records with this client.')}
      </label>
      <Button className="justify-self-start" disabled={!confirmed || busy} onClick={approve}>
        {remember ? t('Trust Codex · {code}', { code: pending.code }) : t('Allow client {code}', { code: pending.code })}
      </Button>
    </fieldset>
  );
}

function Pairing({ pending, refresh }: { pending: Pending; refresh: () => void }) {
  const { activeWorkspace } = useWorkspace();
  const [session, setSession] = useState<SessionType>(
    activeWorkspace && !activeWorkspace.hand_count && activeWorkspace.tournament_hand_count ? 'tournament' : 'cash');
  return (
    <section className="grid min-w-0 gap-3">
      <h4 className="text-base font-semibold text-highlight">{t('Client waiting · match code {code} in your client', { code: pending.code })}</h4>
      <ToggleGroup type="single" variant="outline" size="sm" value={session} onValueChange={v => {
        if (v === 'cash' || v === 'tournament') setSession(v);
      }} aria-label={t('Game format')}>
        <ToggleGroupItem value="cash">{sessionLabel('cash')}</ToggleGroupItem>
        <ToggleGroupItem value="tournament">{sessionLabel('tournament')}</ToggleGroupItem>
      </ToggleGroup>
      <Consent key={session} session={session} pending={pending} refresh={refresh} />
    </section>
  );
}

export default function ConnectionsSection() {
  const location = useLocation();
  const navigate = useNavigate();
  const { activeWorkspaceId } = useWorkspace();
  const open = location.hash === '#connections';
  const { data, stop, revokeCodex, refetch, isError } = useConnections(open);
  return (
    <div id="settings-connections">
      <OptionRow label={t('Connections')} help={t('Use an MCP client or local script with your database.')}>
        <Button asChild size="sm" variant="outline"><Link to={CONNECTIONS_PATH}>
          {data?.codex ? t('Codex · read-only SQL') : data?.state === 'active' ? t('Assistant access is on') : t('Manage connections')}
        </Link></Button>
      </OptionRow>
      <Dialog open={open} onOpenChange={value => { if (!value) navigate('/configuration', { replace: true }); }}>
        <DialogContent className="max-h-[calc(var(--app-h)*0.9)] grid-cols-1 overflow-y-auto text-sm sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{t('Connections')}</DialogTitle>
            <DialogDescription>{t('Mimir MCP 2.0 · Read-only SQL for post-session analysis')}</DialogDescription>
          </DialogHeader>
          {isError && <p role="alert">{t('Check that Mimir Poker is running, then try again.')}</p>}
          {data?.codex && <div className="flex flex-wrap items-center justify-between gap-2">
            <p role="status" className="min-w-0 wrap-anywhere">
              {t('Codex can read {name} until revoked. Connected sessions: {count}.', {
                name: data.codex.name + ' · ' + sessionLabel(data.codex.session_type), count: data.codex.sessions })}
            </p>
            <Button onClick={() => revokeCodex().catch(e => toast.error(errorMessage(e)))}>{t('Revoke Codex access')}</Button>
          </div>}
          {data?.state === 'waiting' && !isError && <>
            <Pairing key={activeWorkspaceId + '-' + data.code} pending={data} refresh={() => void refetch()} />
            <Button className="justify-self-start" variant="outline" size="sm"
              onClick={() => stop().catch(e => toast.error(errorMessage(e)))}>{t('Reject connection')}</Button>
          </>}
          {data?.state === 'active' && <>
            {!data.remembered && <div className="flex flex-wrap items-center justify-between gap-2">
              <div role="status" className="min-w-0 wrap-anywhere">
                <strong>{data.database.name} · {sessionLabel(data.scope.session_type)}</strong>
                <p>{t('Access until {time}', { time: clock(data.expires_at) })}</p>
              </div>
              <Button onClick={() => stop().catch(e => toast.error(errorMessage(e)))}>{t('Stop access')}</Button>
            </div>}
            <p>{t('The client may send these results to a remote service. Stopping access cannot recall earlier answers.')}</p>
            <section className="grid min-w-0 gap-1">
              <h4 className="font-medium">{t('Recent requests')}</h4>
              {data.activity.map((item, i) => <div key={i} className="text-xs">
                {clock(item.time)} · {item.method} · {item.status}
              </div>)}
            </section>
          </>}
          {data?.state === 'closed' && <p>{t('No client waiting for approval.')}</p>}
          <Configuration />
          {data?.state === 'closed' && <TemplatePicker />}
        </DialogContent>
      </Dialog>
    </div>
  );
}
