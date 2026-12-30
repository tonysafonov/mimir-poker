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
  type Template,
} from '@/lib/platform/connections';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import OptionRow from './OptionRow';
import { useConnections } from './useConnections';

const clock = (seconds: number) => formatHHMM(new Date(seconds * 1000));

function localDraft(opener: string, count: number) {
  const task = assignment(opener, count);
  return task && { ...task, question: t('How would you respond to a larger open from {opener}?', { opener }) };
}

function errorMessage(error: unknown) {
  switch (error instanceof Error && error.message) {
    case 'config_conflict': return t('The client configuration is invalid or already has a conflicting mimir entry. Check it or use manual setup.');
    case 'storage_error': return t('Could not save settings. Check file permissions and retry.');
    case 'busy': return t('A request is running. Try again shortly.');
    default: return t('Check that Mimir Poker is running, then try again.');
  }
}

export function ConnectionIndicator() {
  const { data, busy, toggle } = useConnections();
  if (!data?.enabled) return null;
  return (
    <div className="flex shrink-0 items-center gap-2 border-b bg-selection px-4 py-1.5 text-sm">
      <Plug aria-hidden className="size-4 text-highlight" />
      <Link className="font-medium hover:underline" to={CONNECTIONS_PATH}>
        {t('MCP is on · {count} connected', { count: data.sessions })}
      </Link>
      <Button className="ml-auto" size="sm" variant="outline" disabled={busy} onClick={() => toggle(false)}>
        <Unplug aria-hidden />{t('Turn off MCP')}
      </Button>
    </div>
  );
}

function QuickSetup() {
  const setup = getElectronAPI()?.setupStudyClient;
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
      const result = await setup(id);
      if (result !== 'configured') throw new Error(result);
      setMessage(t('Fully quit and reopen {client}. In a new chat, ask it to run connect in Mimir.', { client: CLIENTS[id] }));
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
      <p className="text-xs text-muted-foreground">{t('Choose a client to add Mimir to its settings. This leaves the server switch unchanged.')}</p>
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
      <summary className="cursor-pointer">{t('Other MCP clients')}</summary>
      <p className="mt-2">{t('Add this entry to your client and ask it to connect to Mimir.')}</p>
      <pre className="my-2 overflow-x-auto rounded-md bg-muted p-3 text-xs">{json}</pre>
      <Button size="sm" variant="outline" onClick={() => navigator.clipboard.writeText(json)
        .then(() => toast.success(t('Configuration copied'))).catch(() => toast.error(t('Select and copy the configuration above.')))}>
        {t('Copy MCP configuration')}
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

export default function ConnectionsSection() {
  const location = useLocation();
  const navigate = useNavigate();
  const { activeWorkspaceId, activeWorkspace } = useWorkspace();
  const open = location.hash === '#connections';
  const { data, busy, toggle, isError } = useConnections(open);
  const otherWorkspace = data?.enabled && data.workspace_id !== activeWorkspaceId;
  return (
    <div id="settings-connections">
      <OptionRow label={t('Connections')} help={t('Use an MCP client or local script with your database.')}>
        <Button asChild size="sm" variant="outline"><Link to={CONNECTIONS_PATH}>{t('Manage connections')}</Link></Button>
      </OptionRow>
      <Dialog open={open} onOpenChange={value => { if (!value) navigate('/configuration', { replace: true }); }}>
        <DialogContent className="max-h-[calc(var(--app-h)*0.9)] grid-cols-1 overflow-y-auto text-sm sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{t('Connections')}</DialogTitle>
            <DialogDescription>{t('Mimir MCP 2.0 · Read-only SQL for post-session analysis')}</DialogDescription>
          </DialogHeader>
          {isError && <p role="alert">{t('Check that Mimir Poker is running, then try again.')}</p>}
          <section className="grid min-w-0 gap-2 rounded-md border bg-surface-sunken p-3">
            <div className="flex items-center justify-between gap-3">
              <label className="text-base font-semibold" htmlFor="mcp-server">{t('MCP server')}</label>
              <Switch id="mcp-server" checked={!!data?.enabled} disabled={busy || !data || (!data.enabled && (!activeWorkspace || isError))}
                aria-describedby="mcp-access" onCheckedChange={enabled => toggle(enabled)} />
            </div>
            <div id="mcp-access" className="grid gap-1">
              <strong className="wrap-anywhere">{data?.enabled ? data.name : activeWorkspace?.name} · {t('Cash and tournaments')}</strong>
              <p className="text-xs text-muted-foreground">
                {t('While on, any local client under your account can read this database, including new hands, names, known cards and results. Clients may send answers to their providers.')}
              </p>
              <p className="text-xs text-muted-foreground">{t('Original histories, private notes and settings stay outside the SQL catalog.')}</p>
            </div>
            {otherWorkspace && <p>{t('To share the current database instead, turn MCP off and back on.')}</p>}
            {data && <span role="status" className="text-xs font-medium">
              {data.enabled ? t('MCP is on · {count} connected', { count: data.sessions }) : t('MCP is off')}
            </span>}
          </section>
          <Configuration />
          {data?.enabled && data.activity.length > 0 && <details>
            <summary className="cursor-pointer">{t('Recent requests')}</summary>
            {data.activity.map((item, i) => <div key={i} className="text-xs">
              {clock(item.time)} · {item.method} · {item.status}
            </div>)}
          </details>}
          <TemplatePicker />
        </DialogContent>
      </Dialog>
    </div>
  );
}
