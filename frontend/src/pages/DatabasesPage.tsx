/**
 * Data (route /databases; docs/specs/MODERN-UI.md "Data"): everything that is yours. Databases:
 * the active one as a tile (facts, hands by month, You, Auto import, Checkpoints, Damaged GG hands),
 * the others as rows; Players (aliases, every database); This computer (storage, backup, rebuild).
 * Settings holds how the app reads and shows; this screen holds what has a status. The frame's
 * header names the screen. `#you`, `#import` open the active database's editors, `#aliases` scrolls
 * to the aliases, `#new` opens the form for a new database.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { useHashDialogClose } from '@/hooks/useHashDialogClose';
import { useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { toast } from 'sonner';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import type { Workspace } from '@/contexts/WorkspaceContext';
import { useImport } from '@/contexts/ImportContext';
import { Button } from '@/components/ui/button';
import { ActiveDatabaseTile, DatabaseRow, type DatabaseActions } from '@/components/databases/DatabaseTile';
import WorkspaceFormDialog from '@/components/databases/WorkspaceFormDialog';
import DeleteWorkspaceDialog from '@/components/databases/DeleteWorkspaceDialog';
import CheckpointsDialog from '@/components/databases/CheckpointsDialog';
import ConfirmDialog from '@/components/databases/ConfirmDialog';
import DamagedHandsSheet from '@/components/databases/DamagedHandsSheet';
import { AutoImportDialog, HeroAccountsDialog } from '@/components/databases/EditorDialogs';
import AliasesSection from '@/components/databases/AliasesSection';
import ThisComputerSection from '@/components/databases/ThisComputerSection';
import InfoTip from '@/components/configuration/InfoTip';
import { useConfigSection } from '@/components/configuration/useConfigSection';
import type { AutoImportConfig } from '@/lib/import/types';
import { autoImportTarget } from '@/lib/import/auto-import';
import { grouped, handCount } from '@/lib/format';
import { notifyDataReset } from '@/lib/query-policy';
import { t } from '@/lib/i18n';

/** A part of the screen: its title, a short line on what it covers (with its ⓘ), an action, then its rows. */
function Part({ id, title, line, help, action, children }: {
  id?: string;
  title: string;
  line?: string;
  help?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section id={id} aria-label={title} className="scroll-mt-4">
      <div className="flex min-h-row items-center gap-2 border-b border-border">
        <h2 className="text-base font-semibold">{title}</h2>
        {line && <span className="truncate text-xs text-muted-foreground">{line}</span>}
        {help && <InfoTip label={title} text={help} />}
        {action && <span className="ml-auto">{action}</span>}
      </div>
      {children}
    </section>
  );
}

type Editor = 'you' | 'import' | 'new' | null;

export default function DatabasesPage() {
  const queryClient = useQueryClient();
  const { workspaces, activeWorkspace, activeWorkspaceId, setActiveWorkspaceId, refetchWorkspaces } = useWorkspace();
  const { clearDb } = useImport();
  const autoImport = useConfigSection<AutoImportConfig>('auto_import');
  const [form, setForm] = useState<{ workspace: Workspace | null } | null>(null);
  const [deleting, setDeleting] = useState<Workspace | null>(null);
  const [clearing, setClearing] = useState<Workspace | null>(null);
  const [checkpointsFor, setCheckpointsFor] = useState<Workspace | null>(null);
  const [damagedOpen, setDamagedOpen] = useState(false);
  const [editor, setEditor] = useState<Editor>(null);

  // `#you`, `#import`, `#new` (links from Settings, the import dialog, the rail) open their editor;
  // `#aliases` scrolls to the aliases
  const { hash } = useLocation();
  const closeHash = useHashDialogClose();
  const linked: Editor = hash === '#you' || hash === '#import' || hash === '#new' ? hash.slice(1) as Editor : null;
  const open = editor ?? linked;
  const closeEditor = () => {
    setEditor(null);
    setForm(null);
    // Back over the entry the app's link pushed, in place for a typed or linked one
    if (linked) closeHash();
  };
  useEffect(() => {
    if (hash === '#aliases') document.getElementById('aliases')?.scrollIntoView({ block: 'start' });
  }, [hash]);

  const several = workspaces.length > 1;
  const others = workspaces.filter((w) => w.id !== activeWorkspaceId);
  const cfg = autoImport.env?.value;
  const fedId = cfg?.enabled ? autoImportTarget(cfg, workspaces.map((w) => w.id), activeWorkspaceId) : null;

  const actions: DatabaseActions = {
    onRename: (ws) => setForm({ workspace: ws }),
    onMakeActive: (ws) => setActiveWorkspaceId(ws.id),
    onClear: setClearing,
    onDelete: setDeleting,
  };

  const clear = async (ws: Workspace) => {
    setClearing(null);
    try {
      await clearDb(ws.id);
      toast.success(t('Hands cleared'), { description: ws.name });
    } catch (e) {
      toast.error(t('Clearing hands failed'), { description: e instanceof Error && e.message ? e.message : t('Unknown error') });
    }
  };

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-8 pb-gutter">
      <Part
        title={t('Databases')}
        help={t('Each database is a separate set of hands and stats. Switching is instant.')}
        action={(
          <Button variant="ghost" size="sm" onClick={() => setEditor('new')}>
            <Plus aria-hidden />
            {t('New database')}
          </Button>
        )}
      >
        <div className="flex flex-col gap-2 pt-2">
          {activeWorkspace && (
            <ActiveDatabaseTile
              ws={activeWorkspace}
              several={several}
              actions={actions}
              onHeroes={() => setEditor('you')}
              onAutoImport={() => setEditor('import')}
              onCheckpoints={() => setCheckpointsFor(activeWorkspace)}
              onDamaged={() => setDamagedOpen(true)}
            />
          )}
          {others.length > 0 && (
            <div role="list" aria-label={t('Other databases')}>
              {others.map((ws) => (
                <div role="listitem" key={ws.id}>
                  <DatabaseRow ws={ws} actions={actions} autoImportHere={fedId === ws.id} />
                </div>
              ))}
            </div>
          )}
        </div>
      </Part>

      <Part id="aliases" title={t('Players')} line={t('all databases')} help={t('Group the nicknames of one person, or one shared account, under a single name.')}>
        <AliasesSection />
      </Part>

      <Part
        title={t('This computer')}
        line={t('the whole data file')}
        help={t('Every database lives in one data file on this computer. Back up and Restore take the whole file. Nothing is uploaded.')}
      >
        <ThisComputerSection />
      </Part>

      {(form || open === 'new') && (
        <WorkspaceFormDialog
          key={form?.workspace?.id ?? 'new'}
          workspace={form?.workspace ?? null}
          onClose={closeEditor}
          onSaved={refetchWorkspaces}
        />
      )}
      {open === 'you' && activeWorkspace && <HeroAccountsDialog ws={activeWorkspace} onClose={closeEditor} />}
      {open === 'import' && <AutoImportDialog onClose={closeEditor} />}
      {deleting && (
        <DeleteWorkspaceDialog
          workspace={deleting}
          onClose={() => setDeleting(null)}
          onDeleted={async () => { notifyDataReset(); await refetchWorkspaces(); void queryClient.invalidateQueries(); }}
        />
      )}
      <ConfirmDialog
        open={clearing !== null}
        title={t('Clear hands in {name}', { name: clearing?.name ?? '' })}
        description={clearing
          ? t('Removes {hands} from {name}; the database stays. Other databases keep theirs. It cannot be undone, except by restoring a backup.', { hands: handCount(clearing.hand_count, grouped), name: clearing.name })
          : ''}
        confirmLabel={t('Clear hands')}
        destructive
        requireText={clearing?.name ?? ''}
        onConfirm={() => { if (clearing) void clear(clearing); }}
        onCancel={() => setClearing(null)}
      />
      {checkpointsFor && <CheckpointsDialog workspace={checkpointsFor} onClose={() => setCheckpointsFor(null)} />}
      <DamagedHandsSheet open={damagedOpen} onOpenChange={setDamagedOpen} />
    </div>
  );
}
