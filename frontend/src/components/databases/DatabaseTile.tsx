import { useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { queryKeys } from '@/lib/query-keys';
import { ChevronRight, Download, MoreHorizontal, Pencil, Plus, RadioTower, Trash2, Eraser, CircleCheck } from 'lucide-react';
import type { Checkpoint, Workspace } from '@/contexts/WorkspaceContext';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { useImport } from '@/contexts/ImportContext';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useConfigSection } from '@/components/configuration/useConfigSection';
import { getHeroes } from '@/lib/api';
import type { AutoImportConfig } from '@/lib/import/types';
import { autoImportHere, heroNames } from '@/lib/databases/data-screen';
import { BUSY_TITLE } from '@/lib/import-ui';
import {
  deleteUnsupportedHands, getUnsupportedHands, UNSUPPORTED_EXPORT_FILE, unsupportedExportUrl, unsupportedRooms,
} from '@/lib/databases/unsupported-hands';
import { count, formatDayRange, grouped, plural } from '@/lib/format';
import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import ColorDot from './ColorDot';
import MonthStrip from './MonthStrip';
import { damagedSummary, useDamagedHands } from './DamagedHandsSheet';
import ConfirmDialog from './ConfirmDialog';

/** What a database's ⋯ menu can do; the page owns the dialogs. */
export interface DatabaseActions {
  onRename: (ws: Workspace) => void;
  onMakeActive: (ws: Workspace) => void;
  onClear: (ws: Workspace) => void;
  onDelete: (ws: Workspace) => void;
}

/** "226k hands · 999 tournament hands · Jan 1 – Nov 7, 2026", or "No hands yet". */
export function databaseFacts(ws: Workspace): string {
  if (ws.hand_count === 0) return t('No hands yet');
  const parts = [`${count(ws.hand_count)} ${plural(ws.hand_count, 'hand')}`];
  const th = ws.tournament_hand_count ?? 0;
  if (th > 0) parts.push(`${count(th)} ${plural(th, 'tournament hand')}`);
  const range = formatDayRange(ws.date_range.min, ws.date_range.max);
  if (range) parts.push(range);
  return parts.join(' · ');
}

/** The ⋯ menu of a database: Rename, Make active (not on the active one), Clear hands, Delete (not on the active one). */
export function DatabaseMenu({ ws, active, actions }: { ws: Workspace; active: boolean; actions: DatabaseActions }) {
  const { phase } = useImport();
  const busy = phase !== 'idle';
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" className="shrink-0 text-muted-foreground" aria-label={t('Actions for {name}', { name: ws.name })}>
          <MoreHorizontal aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuLabel className="truncate text-xs font-normal text-muted-foreground">{ws.name}</DropdownMenuLabel>
        <DropdownMenuItem onSelect={() => actions.onRename(ws)}>
          <Pencil aria-hidden />
          {t('Rename…')}
        </DropdownMenuItem>
        {!active && (
          <DropdownMenuItem onSelect={() => actions.onMakeActive(ws)}>
            <CircleCheck aria-hidden />
            {t('Make active')}
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" disabled={busy || ws.hand_count === 0} title={busy ? BUSY_TITLE : undefined} onSelect={() => actions.onClear(ws)}>
          <Eraser aria-hidden />
          {t('Clear hands…')}
        </DropdownMenuItem>
        <DropdownMenuItem variant="destructive" disabled={active} onSelect={() => actions.onDelete(ws)}>
          <Trash2 aria-hidden />
          <span className="flex flex-col">
            <span>{t('Delete database…')}</span>
            {active && <span className="text-2xs text-subtle-foreground">{t('Switch to another database first')}</span>}
          </span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** One "label — what it is — action" row of the tile. */
function TileRow({ id, label, children, action }: { id?: string; label: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div id={id} className="flex min-h-row scroll-mt-4 items-center gap-3 border-t border-border-subtle px-cell-x py-1">
      <span className="w-32 shrink-0 text-xs text-muted-foreground">{label}</span>
      <div className="min-w-0 flex-1 truncate text-sm">{children}</div>
      {action && <div className="flex shrink-0 items-center gap-1">{action}</div>}
    </div>
  );
}

/** The last folder of a path: "~/GG/HandHistory" → "HandHistory". */
const folderName = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p;

function YouRow({ ws, onEdit }: { ws: Workspace; onEdit: () => void }) {
  const heroes = useQuery({ queryKey: queryKeys.heroes(ws.id), queryFn: () => getHeroes(ws.id) });
  const names = heroNames(heroes.data?.accounts ?? []);
  const shown = names.slice(0, 3);
  return (
    <TileRow
      id="you"
      label={t('You')}
      action={(
        <Button variant="ghost" size="xs" className="text-muted-foreground" onClick={onEdit}>
          <Plus aria-hidden />
          {t('nickname')}
        </Button>
      )}
    >
      {heroes.isPending ? (
        <span className="text-muted-foreground">{t('Loading…')}</span>
      ) : names.length === 0 ? (
        <span className="text-muted-foreground">{t('No hero yet: detected on import, or add your nickname')}</span>
      ) : (
        <button type="button" onClick={onEdit} className="max-w-full truncate rounded-control text-left outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
          {shown.map((n, i) => (
            <span key={`${n.site_name}-${n.username}`}>
              {i > 0 && <span className="text-subtle-foreground">, </span>}
              <span>{n.username}</span>
              <span className="text-muted-foreground"> · {n.site_name} · {n.source === 'auto' ? t('auto') : t('added by you')}</span>
            </span>
          ))}
          {shown.length < names.length && <span className="text-muted-foreground"> {t('+{n} more', { n: names.length - shown.length })}</span>}
          {heroes.data && !heroes.data.auto_detect && <span className="text-muted-foreground"> · {t('auto detection off')}</span>}
        </button>
      )}
    </TileRow>
  );
}

function ImportRow({ ws, onEdit }: { ws: Workspace; onEdit: () => void }) {
  const { workspaces, activeWorkspaceId } = useWorkspace();
  const { env, update } = useConfigSection<AutoImportConfig>('auto_import');
  if (!env) return <TileRow id="import" label={t('Auto import')}><span className="text-muted-foreground">{t('Loading…')}</span></TileRow>;
  if (env.restore_review) {
    return (
      <TileRow
        id="import"
        label={t('Auto import')}
        action={<Button variant="outline" size="xs" onClick={onEdit}>{t('Review folders…')}</Button>}
      >
        <span className="text-muted-foreground">{t('Off after restoring a backup')}</span>
      </TileRow>
    );
  }
  const here = autoImportHere(env.value, workspaces.map((w) => w.id), activeWorkspaceId, ws.id);
  if (here.kind === 'elsewhere') {
    const target = workspaces.find((w) => w.id === here.target)?.name ?? '';
    return (
      <TileRow
        id="import"
        label={t('Auto import')}
        action={(
          <Button variant="ghost" size="xs" className="text-muted-foreground" onClick={() => update((c) => ({ ...c, workspace_id: ws.id }))}>
            {t('Import here instead')}
          </Button>
        )}
      >
        <span className="text-muted-foreground">{here.on ? t('Goes to {name}', { name: target }) : t('Off; set to go to {name}', { name: target })}</span>
      </TileRow>
    );
  }
  const folders = here.folders;
  return (
    <TileRow
      id="import"
      label={t('Auto import')}
      action={(
        <Button variant="ghost" size="xs" className="text-muted-foreground" onClick={onEdit}>
          {folders.length === 0 ? <Plus aria-hidden /> : null}
          {folders.length === 0 ? t('folder') : t('Edit…')}
        </Button>
      )}
    >
      <button type="button" onClick={onEdit} className="flex max-w-full items-center gap-2 rounded-control text-left outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
        <span className={cn('flex shrink-0 items-center gap-1 text-xs', here.kind === 'watching' ? 'text-money-pos' : 'text-muted-foreground')}>
          <span aria-hidden className={cn('size-1.5 rounded-pill', here.kind === 'watching' ? 'bg-money-pos' : 'bg-subtle-foreground')} />
          {here.kind === 'watching' ? t('watching') : t('off')}
        </span>
        <span className="min-w-0 truncate" title={folders.join('\n') || undefined}>
          {folders.length === 0
            ? <span className="text-muted-foreground">{t('No folders yet')}</span>
            : <>{folders.slice(0, 2).map(folderName).join(', ')}{folders.length > 2 && <span className="text-muted-foreground"> {t('+{n} more', { n: folders.length - 2 })}</span>}</>}
        </span>
      </button>
    </TileRow>
  );
}

const CHECKPOINTS_SHOWN = 3;

function CheckpointsRow({ checkpoints, onManage }: { checkpoints: Checkpoint[]; onManage: () => void }) {
  const names = checkpoints.slice(0, CHECKPOINTS_SHOWN).map((c) => c.name).join(', ');
  const more = checkpoints.length - CHECKPOINTS_SHOWN;
  return (
    <TileRow
      label={t('Checkpoints')}
      action={(
        <Button variant="ghost" size="xs" className="text-muted-foreground" onClick={onManage}>
          {checkpoints.length === 0 ? <><Plus aria-hidden />{t('Add')}</> : t('Manage')}
        </Button>
      )}
    >
      {checkpoints.length === 0 ? (
        <span className="text-muted-foreground">{t('None: mark the day you changed your game to compare before and after')}</span>
      ) : (
        <span title={checkpoints.map((c) => c.name).join(', ')}>
          {names}
          {more > 0 && <span className="text-muted-foreground"> {t('+{n} more', { n: more })}</span>}
        </span>
      )}
    </TileRow>
  );
}

function DamagedRow({ workspaceId, onOpen }: { workspaceId: number; onOpen: () => void }) {
  const data = useDamagedHands(workspaceId);
  if (!data) return null;
  return (
    <TileRow
      label={t('Damaged GG hands')}
      action={(
        <Button variant="ghost" size="xs" className="text-muted-foreground" onClick={onOpen}>
          {t('Details')}
          <ChevronRight aria-hidden />
        </Button>
      )}
    >
      <span className="text-muted-foreground">{damagedSummary(data)}</span>
    </TileRow>
  );
}

/**
 * Hands of a room no longer read (iPoker; lib/databases/unsupported-hands.ts): shown only when the
 * database keeps some. Export downloads their original texts; Delete drops them for good.
 */
function UnsupportedRow({ workspaceId }: { workspaceId: number }) {
  const qc = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const { data } = useQuery({
    queryKey: queryKeys.unsupportedHands(workspaceId),
    queryFn: () => getUnsupportedHands(workspaceId),
  });
  if (!data || data.count === 0) return null;
  const room = unsupportedRooms(data);
  const hands = { n: grouped(data.count), hands: plural(data.count, 'hand'), room };
  const drop = async () => {
    setConfirming(false);
    try {
      const { deleted } = await deleteUnsupportedHands(workspaceId);
      toast.success(t('{n} {hands} of {room} deleted', { n: grouped(deleted), hands: plural(deleted, 'hand'), room }));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('Could not delete the hands'));
    }
    void qc.invalidateQueries({ queryKey: queryKeys.unsupportedHands(workspaceId) });
  };
  return (
    <TileRow
      label={t('No longer read')}
      action={(
        <>
          <Button variant="ghost" size="xs" className="text-muted-foreground" asChild>
            <a href={unsupportedExportUrl(workspaceId)} download={UNSUPPORTED_EXPORT_FILE}>
              <Download aria-hidden />
              {t('Export')}
            </a>
          </Button>
          <Button variant="ghost" size="xs" className="text-muted-foreground" onClick={() => setConfirming(true)}>
            <Trash2 aria-hidden />
            {t('Delete…')}
          </Button>
          <ConfirmDialog
            open={confirming}
            title={t('Delete the {room} hands?', { room })}
            description={t('{n} {hands} of {room} go for good. No number changes: they are in none. Export them first to keep their texts.', hands)}
            confirmLabel={t('Delete')}
            destructive
            onConfirm={() => void drop()}
            onCancel={() => setConfirming(false)}
          />
        </>
      )}
    >
      <span title={t('Mimir Poker no longer reads {room} hand histories. These hands are kept out of every number; export their texts or delete them.', { room })}>
        {t('{n} {hands} of {room}', hands)}
        <span className="text-muted-foreground"> · {t('kept out of every number')}</span>
      </span>
    </TileRow>
  );
}

/**
 * Data › the active database as a tile: name and menu, its facts and hands by month, then rows:
 * You (its hero accounts), Auto import (which folders feed it, or where auto import goes instead),
 * Checkpoints, Damaged GG hands (when it has any), hands no longer read (when it keeps any). Each
 * row opens its editor.
 */
export function ActiveDatabaseTile({ ws, several, actions, onHeroes, onAutoImport, onCheckpoints, onDamaged }: {
  ws: Workspace;
  /** More than one database: the tile says it is the active one. */
  several: boolean;
  actions: DatabaseActions;
  onHeroes: () => void;
  onAutoImport: () => void;
  onCheckpoints: () => void;
  onDamaged: () => void;
}) {
  const { checkpoints } = useWorkspace();
  const { openImport } = useImport();
  return (
    <section aria-label={ws.name} className="rounded-card border border-border bg-card">
      <div className="flex flex-col gap-2 px-cell-x pt-2 pb-2">
        <div className="flex min-w-0 items-center gap-2">
          <ColorDot color={ws.color} className="size-2.5" />
          <h3 className="truncate text-base font-semibold">{ws.name}</h3>
          {several && <span className="shrink-0 text-xs text-primary">{t('active')}</span>}
          <span className="ml-auto" />
          <DatabaseMenu ws={ws} active actions={actions} />
        </div>
        <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
          <span className="truncate">{databaseFacts(ws)}</span>
          {ws.description && <span className="truncate text-subtle-foreground" title={ws.description}>· {ws.description}</span>}
          {ws.hand_count === 0 && (
            <Button variant="outline" size="xs" className="ml-auto" onClick={() => openImport('files')}>
              <Plus aria-hidden />
              {t('Import hands…')}
            </Button>
          )}
        </div>
        <MonthStrip workspaceId={ws.id} />
      </div>
      <YouRow ws={ws} onEdit={onHeroes} />
      <ImportRow ws={ws} onEdit={onAutoImport} />
      <CheckpointsRow checkpoints={checkpoints} onManage={onCheckpoints} />
      <DamagedRow workspaceId={ws.id} onOpen={onDamaged} />
      <UnsupportedRow workspaceId={ws.id} />
    </section>
  );
}

/** Another database as one row: colour, name, facts, whether auto import feeds it, Open (make it active), the menu. */
export function DatabaseRow({ ws, actions, autoImportHere: fedHere }: { ws: Workspace; actions: DatabaseActions; autoImportHere: boolean }) {
  return (
    <div className="flex min-h-row items-center gap-2 border-b border-border-subtle px-cell-x py-1 last:border-b-0 hover:bg-overlay-hover">
      <ColorDot color={ws.color} className="size-2.5" />
      <span className="min-w-0 shrink truncate text-sm font-medium" title={ws.description ?? undefined}>{ws.name}</span>
      <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{databaseFacts(ws)}</span>
      {fedHere && (
        <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground" title={t('Auto import goes to this database')}>
          <RadioTower className="size-3" aria-hidden />
          {t('auto import')}
        </span>
      )}
      <Button variant="ghost" size="xs" onClick={() => actions.onMakeActive(ws)}>{t('Open')}</Button>
      <DatabaseMenu ws={ws} active={false} actions={actions} />
    </div>
  );
}
