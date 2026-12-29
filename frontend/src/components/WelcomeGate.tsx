import { Link, useLocation } from 'react-router-dom';
import { FOCUS_PATH, MODERN_HOME, PRACTICE_PATH } from '@/lib/screens';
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

  const { pathname, search } = useLocation();
  const stats = pathname === '/explore/stats';
  const busy = phase !== 'idle';
  const busyTitle = busy ? BUSY_TITLE : undefined;

  const state = welcomeState({
    handCount: activeWorkspace ? activeWorkspace.hand_count : null,
    phase,
    importingIntoActive: importWasEmpty && importWorkspaceId === activeWorkspaceId,
  });

  // The formula and worked examples can be read before the first import.
  if (state === 'content' || (state === 'welcome' && stats && new URLSearchParams(search).get('openStat'))) return <>{children}</>;

  return (
    <div className="mx-auto mt-12 flex flex-col items-center gap-4 text-center">
      <img src={logoUrl} alt="" aria-hidden width={112} height={112} className="size-28" draggable={false} />

      {state === 'progress' ? (
        <div className="flex w-full max-w-md flex-col gap-3">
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
          <p className="max-w-lg text-muted-foreground">
            {t('Try the fictional sample or import permitted hand histories for local analysis.')}
          </p>
          <ol className="flex max-w-xl flex-wrap justify-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
            <li>{t('1. Choose a source')}</li>
            <li>{t('2. Check your sessions in Review')}</li>
            <li>{t('3. Open a hand to replay it')}</li>
          </ol>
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
            {stats && !busy && <Button variant="outline" asChild>
              <Link to="/explore/stats?openStat=summary.vpip.Total">{t('Open Stats')}</Link>
            </Button>}
            {(pathname === FOCUS_PATH || pathname === MODERN_HOME) && !busy && <Button variant="outline" asChild>
              <Link to={PRACTICE_PATH} state={{ fromStudyLink: true }}>{t('Study a fictional example · 700 hands')}</Link>
            </Button>}
          </div>
          <div className="max-w-lg space-y-1 text-sm text-muted-foreground">
            <p>{t('You can also drop {kinds} files anywhere.', { kinds: IMPORT_FILE_KINDS })}</p>
            <p>{t('For PokerTracker 4 or Holdem Manager 3, export hand histories as text first.')}</p>
            <p>{t('The sample opens in a separate workspace with 2,000 fictional hands.')}</p>
          </div>
          <p className="max-w-md text-xs text-muted-foreground">
            {t('Keep the GGPoker client closed. Do not import hands from GGPoker tables or PokerCraft with this app or share GGPoker hands.')}
          </p>
        </>
      )}
    </div>
  );
}
