import type { ReactNode } from 'react';
import { FolderUp, Database, FlaskConical } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { useImport } from '@/contexts/ImportContext';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { progressLine, BUSY_TITLE, progressPct, stageLabel, welcomeState } from '@/lib/import-ui';
import { appDescription } from '@/lib/brand';
import { IMPORT_FILE_KINDS } from '@/lib/import/files';
import logoUrl from '@/assets/brand/mimir-logo.webp';
import { t } from '@/lib/i18n';

/**
 * Wraps Reports, Statistics and Sessions: shows the welcome view instead of the page while the
 * active workspace has no hands, and the import progress while an import into it is running.
 */
export default function WelcomeGate({ children }: { children: ReactNode }) {
  const { activeWorkspace, activeWorkspaceId } = useWorkspace();
  const { phase, progress, importKind, importWorkspaceId, importWasEmpty, openImport, startSampleImport } = useImport();

  const busy = phase !== 'idle';
  const busyTitle = busy ? BUSY_TITLE : undefined;

  const state = welcomeState({
    handCount: activeWorkspace ? activeWorkspace.hand_count : null,
    phase,
    importingIntoActive: importWasEmpty && importWorkspaceId === activeWorkspaceId,
  });

  if (state === 'content') return <>{children}</>;

  return (
    <div className="mx-auto mt-12 flex flex-col items-center gap-4 text-center">
      <img src={logoUrl} alt="" aria-hidden width={176} height={176} className="size-44" draggable={false} />

      {state === 'progress' ? (
        <div className="flex min-w-[400px] flex-col gap-3">
          <p className="text-lg font-medium">{stageLabel(importKind)}</p>
          <Progress value={progressPct(progress)} className="h-2" />
          <p className="text-sm text-muted-foreground tabular-nums">{progressLine(progress) || t('Preparing…')}</p>
        </div>
      ) : (
        <>
          <div>
            <h1 className="text-2xl font-semibold">{t('Welcome to Mimir Poker')}</h1>
            <p className="mt-1 text-sm text-highlight">{appDescription()}</p>
          </div>
          <p className="text-muted-foreground">
            {t('Try the fictional sample or import permitted hand histories for local analysis.')}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <Button disabled={busy} title={busyTitle} onClick={() => openImport('files')}>
              <FolderUp /> {t('Import hand histories')}
            </Button>
            <Button variant="outline" disabled={busy} title={busyTitle} onClick={() => openImport('h2n')}>
              <Database /> {t('Import from Hand2Note')}
            </Button>
            <Button variant="ghost" disabled={busy} title={busyTitle} onClick={() => void startSampleImport()}>
              <FlaskConical /> {t('Use sample data')}
            </Button>
          </div>
          <p className="text-sm text-muted-foreground">{t('You can also drop {kinds} files anywhere.', { kinds: IMPORT_FILE_KINDS })}</p>
          <p className="max-w-md text-xs text-muted-foreground">
            {t('Keep the GGPoker client closed. Do not import hands from GGPoker tables or PokerCraft with this app or share GGPoker hands.')}
          </p>
        </>
      )}
    </div>
  );
}
