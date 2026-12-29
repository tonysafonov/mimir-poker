import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Plug, Unplug } from 'lucide-react';
import { toast } from 'sonner';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { getElectronAPI } from '@/lib/electron';
import { currentLocale, t } from '@/lib/i18n';
import { formatHHMM } from '@/lib/format';
import {
  CLIENTS, clientIds, type ClientId, CONNECTIONS_PATH, TEMPLATE_KEY, assignment, config, installedTemplate, installTemplate,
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
    case 'config_conflict': return t('The client configuration is invalid or already has a conflicting mimir entry. Check it or use manual setup.');
    case 'revoke_first': return t('Revoke this client’s previous access before switching databases or game formats.');
    case 'storage_error': return t('Could not save settings. Check file permissions and retry.');
    case 'busy': return t('A request is running. Try again shortly.');
    default: return t('Check that Mimir Poker is running, then try again.');
  }
}

export function ConnectionIndicator() {
  const { data, stop, revoke } = useConnections();
  const approved = clientIds.filter(id => data?.[id]);
  const single = approved.length === 1 ? approved[0] : null;
  if (data && approved.length && (data.state !== 'active' || data.remembered)) {
    return (
      <div className="flex shrink-0 items-center gap-2 border-b bg-selection px-4 py-1.5 text-sm">
        <Plug aria-hidden className="size-4 text-highlight" />
        <Link className="font-medium hover:underline" to={CONNECTIONS_PATH}>
          {t('{client} · read-only SQL', { client: approved.map(id => CLIENTS[id]).join(', ') })}
        </Link>
        {single ? <Button className="ml-auto" size="sm" variant="outline" onClick={() => revoke(single).catch(e => toast.error(errorMessage(e)))}>
          <Unplug aria-hidden />{single === 'codex' ? t('Revoke Codex access') : t('Revoke access')}
        </Button> : <Link className="ml-auto underline" to={CONNECTIONS_PATH}>{t('Manage client access')}</Link>}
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

function QuickSetup() {
  const setup = getElectronAPI()?.setupStudyClient;
  const { activeWorkspaceId, activeWorkspace } = useWorkspace();
  const [session, setSession] = useState<SessionType>(
    activeWorkspace && !activeWorkspace.hand_count && activeWorkspace.tournament_hand_count ? 'tournament' : 'cash');
  const client = useQueryClient();
  const [pending, setPending] = useState<ClientId | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const locale = currentLocale();
  if (!setup) return null;
  const configure = async (id: ClientId) => {
    setPending(id);
    setMessage('');
    setError('');
    try {
      const result = await setup(id, activeWorkspaceId, session, locale);
      if (result === 'cancelled') return;
      if (result !== 'trusted' && result !== 'configured') throw new Error(result);
      const vars = { client: CLIENTS[id] };
      const summary = result === 'trusted' ? t('Read-only SQL access granted to {client}.', vars) : t('{client} is configured. Approve access separately when prompted.', vars);
      setMessage(summary + ' ' + t('Fully quit and reopen {client}. In a new chat, ask it to run connect in Mimir.', vars));
      await client.invalidateQueries({ queryKey: ['platform-status'] });
    } catch (e) {
      setError(errorMessage(e));
    } finally { setPending(null); }
  };
  return (
    <section className="grid min-w-0 gap-2 rounded-md border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="font-medium">{t('Quick setup')}</h4>
        <a className="text-xs text-primary underline" href={locale === 'ru' ? 'https://mimirpoker.com/ru/docs#mcp' : 'https://mimirpoker.com/docs#mcp'} target="_blank" rel="noreferrer">{t('Connection guide')}</a>
      </div>
      <p className="text-xs text-muted-foreground">{t('Choose an app to add Mimir to its user settings. You decide whether to grant access in the next step.')}</p>
      <ToggleGroup type="single" variant="outline" size="sm" value={session} onValueChange={v => {
        if (v === 'cash' || v === 'tournament') { setSession(v); setMessage(''); setError(''); }
      }} aria-label={t('Game format')}>
        <ToggleGroupItem value="cash">{sessionLabel('cash')}</ToggleGroupItem>
        <ToggleGroupItem value="tournament">{sessionLabel('tournament')}</ToggleGroupItem>
      </ToggleGroup>
      <div className="flex flex-wrap gap-2">
        {clientIds.map(id => <Button key={id} size="sm" variant="outline" disabled={!!pending} onClick={() => void configure(id)}>
          <Plug aria-hidden />{CLIENTS[id]}
        </Button>)}
      </div>
      {pending && <p role="status">{t('Saving…')}</p>}
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
    </section>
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
    <>
    <QuickSetup />
    <details>
      <summary className="cursor-pointer">{t('Set up an MCP client')}</summary>
      <p className="mt-2">{t('Add this entry to your client and ask it to connect to Mimir.')}</p>
      <pre className="my-2 overflow-x-auto rounded-md bg-muted p-3 text-xs">{json}</pre>
      <Button size="sm" variant="outline" onClick={() => navigator.clipboard.writeText(json)
        .then(() => toast.success(t('Configuration copied'))).catch(() => toast.error(t('Select and copy the configuration above.')))}>
        {t('Copy configuration')}
      </Button>
    </details>
    </>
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
  const { data, stop, revoke, refetch, isError } = useConnections(open);
  return (
    <div id="settings-connections">
      <OptionRow label={t('Connections')} help={t('Use an MCP client or local script with your database.')}>
        <Button asChild size="sm" variant="outline"><Link to={CONNECTIONS_PATH}>
          {t('Manage connections')}
        </Link></Button>
      </OptionRow>
      <Dialog open={open} onOpenChange={value => { if (!value) navigate('/configuration', { replace: true }); }}>
        <DialogContent className="max-h-[calc(var(--app-h)*0.9)] grid-cols-1 overflow-y-auto text-sm sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>{t('Connections')}</DialogTitle>
            <DialogDescription>{t('Mimir MCP 2.0 · Read-only SQL for post-session analysis')}</DialogDescription>
          </DialogHeader>
          {isError && <p role="alert">{t('Check that Mimir Poker is running, then try again.')}</p>}
          {clientIds.map(id => {
            const permission = data?.[id];
            return permission && (
              <div key={id} className="flex flex-wrap items-center justify-between gap-2">
                <p role="status" className="min-w-0 wrap-anywhere">
                  {t('{client} can read {name} until revoked. Connected sessions: {count}.', { client: CLIENTS[id], name: permission.name + ' · ' + sessionLabel(permission.session_type), count: permission.sessions })}
                </p>
                <Button variant="outline" size="sm" onClick={() => revoke(id).catch(e => toast.error(errorMessage(e)))}>
                  {id === 'codex' ? t('Revoke Codex access') : t('Revoke access') + ' · ' + CLIENTS[id]}
                </Button>
              </div>
            );
          })}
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
              <h4 className="font-medium">{t('Recent requests')}{data.client && ' · ' + CLIENTS[data.client]}</h4>
              {data.activity.map((item, i) => <div key={i} className="text-xs">
                {clock(item.time)} · {item.method} · {item.status}
              </div>)}
            </section>
          </>}
          {data?.state === 'closed' && <p>{t('No client waiting for approval.')}</p>}
          {data?.state !== 'waiting' && <Configuration key={activeWorkspaceId} />}
          {data?.state === 'closed' && <TemplatePicker />}
        </DialogContent>
      </Dialog>
    </div>
  );
}
