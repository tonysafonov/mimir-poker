/**
 * The foot of the rail (redesign trial A): what the app is doing (import, then the database
 * upgrade, then a rebuild; first match wins) with its progress, auto import, an available update and
 * (the version is RailVersion). It replaces the status bar, so the screen's panel runs to the bottom of the window.
 * Folded rail: one icon per row, the text in its tooltip.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowUpCircle, LoaderCircle } from 'lucide-react';
import { Progress } from '@/components/ui/progress';
import { useSidebar } from '@/components/ui/sidebar';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useLocation } from 'react-router-dom';
import { useImport } from '@/contexts/ImportContext';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { getElectronAPI } from '@/lib/electron';
import { Button } from '@/components/ui/button';
import type { ImportProgress } from '@/lib/api';
import { handsPerSec, progressParts, stageLabel } from '@/lib/import-ui';
import { plural } from '@/lib/format';
import AutoImportIndicator from './AutoImportIndicator';
import { modernTabFor } from '@/lib/screens';
import UpdateNotice from './UpdateNotice';
import { useUpdateState } from './useUpdateState';
import { t } from '@/lib/i18n';

/** Exact counts in progress lines (1,234/5,000), not the shortened 1.2k. */
const count = (v: number) => v.toLocaleString();

function percentOf(processed: number | undefined, total: number | undefined): number {
  return total && total > 0 ? Math.round(((processed ?? 0) / total) * 100) : 0;
}

function ActivityBar({ value, label }: { value: number; label: string }) {
  return <Progress value={value} aria-label={label} className="h-1 w-full" />;
}

function ImportActivity({ progress }: { progress: ImportProgress | null }) {
  const { importKind, cancelImport, canCancelImport, cancelling } = useImport();
  const total = progress?.total ?? progress?.total_hands;
  const processed = progress?.processed ?? 0;
  const parts = progressParts(progress);
  const text = cancelling ? t('cancelling…') : parts.length > 0 ? parts.join(', ') : t('preparing…');

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div className="flex min-w-0 items-center gap-1">
        <span className="min-w-0 flex-1 truncate" title={text}>
          <span className="text-foreground">{stageLabel(importKind).replace(/…$/, '')}:</span> {text}
        </span>
        <Button variant="ghost" size="xs" className="shrink-0" disabled={!canCancelImport} onClick={cancelImport}>
          {t('Cancel')}
        </Button>
      </div>
      <ActivityBar value={percentOf(processed, total)} label={t('Import progress')} />
    </div>
  );
}

function RebuildActivity({ progress }: { progress: { processed: number; total: number } | null }) {
  const [hps, setHps] = useState(0);
  const prevRef = useRef<{ processed: number; time: number } | null>(null);

  useEffect(() => {
    if (!progress) return;
    const now = Date.now();
    const prev = prevRef.current;
    if (prev) {
      const dt = (now - prev.time) / 1000;
      const dp = progress.processed - prev.processed;
      if (dt > 0 && dp > 0) setHps(Math.round(dp / dt));
    }
    prevRef.current = { processed: progress.processed, time: now };
  }, [progress]);

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="truncate">
        <span className="text-foreground">{t('Rebuilding statistics:')}</span>{' '}
        {progress ? `${count(progress.processed)}/${count(progress.total)} ${plural(progress.total, 'hand')}` : t('starting…')}
        {hps > 0 && `, ${handsPerSec(hps)}`}
      </span>
      <ActivityBar value={percentOf(progress?.processed, progress?.total)} label={t('Rebuild progress')} />
    </div>
  );
}

function StorageUpgradeActivity({ progress }: { progress: { processed: number; total: number } }) {
  const value = percentOf(progress.processed, progress.total);
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="truncate">
        <span className="text-foreground">{t('Upgrading the database file:')}</span>{' '}
        {progress.total > 0 ? `${value}%` : t('starting…')}
      </span>
      <ActivityBar value={value} label={t('Database upgrade progress')} />
    </div>
  );
}

function useAppVersion(): string {
  const [version, setVersion] = useState(__APP_VERSION__);
  useEffect(() => {
    const get = getElectronAPI()?.getAppVersion;
    if (!get) return;
    get().then((v) => v && setVersion(v)).catch(() => {});
  }, []);
  return version;
}

/** Folded rail: an icon that opens the rail, with the row's text in a tooltip. */
function FoldedRow({ icon, label, busy }: { icon: ReactNode; label: string; busy?: boolean }) {
  const { setOpen } = useSidebar();
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={label}
          className="flex size-8 items-center justify-center rounded-control text-muted-foreground outline-none hover:bg-overlay-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring [&>svg]:size-4"
        >
          {busy ? <LoaderCircle className="animate-spin text-primary" aria-hidden /> : icon}
        </button>
      </TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  );
}

export default function RailStatus() {
  const { phase, progress, autoRebuildProgress, storageUpgradeProgress, importWasEmpty, importWorkspaceId } = useImport();
  const { activeWorkspaceId } = useWorkspace();
  const { pathname } = useLocation();
  const { state, isMobile } = useSidebar();
  const folded = state === 'collapsed' && !isMobile;
  const update = useUpdateState();

  // While importing into an empty workspace, the tabs show the progress in the welcome view; don't
  // repeat it here
  const welcomeShowsProgress = importWasEmpty && importWorkspaceId === activeWorkspaceId && modernTabFor(pathname) !== null;
  const importing = phase === 'uploading' && !welcomeShowsProgress;
  const rebuilding = phase === 'rebuilding' || autoRebuildProgress != null;
  const showUpdate = !!update.version && !update.dismissed;

  let activity: ReactNode = null;
  let activityLabel = '';
  if (importing) {
    activity = <ImportActivity progress={progress} />;
    activityLabel = t('Import progress');
  } else if (storageUpgradeProgress) {
    activity = <StorageUpgradeActivity progress={storageUpgradeProgress} />;
    activityLabel = t('Database upgrade progress');
  } else if (rebuilding) {
    activity = <RebuildActivity progress={autoRebuildProgress} />;
    activityLabel = t('Rebuild progress');
  }

  if (folded) {
    return (
      <div aria-label={t('Status')} className="flex flex-col items-center gap-0.5">
        {activity && <FoldedRow icon={null} label={activityLabel} busy />}
        {showUpdate && <FoldedRow icon={<ArrowUpCircle className="text-primary" aria-hidden />} label={t('Update to v{version}', { version: update.version ?? '' })} />}
      </div>
    );
  }

  return (
    <div aria-label={t('Status')} className="flex flex-col gap-2 px-2 text-xs text-muted-foreground empty:hidden">
      {activity}
      <div className="-mx-1.5 min-w-0 [&_button]:max-w-full [&_span]:truncate">
        <AutoImportIndicator />
      </div>
      {showUpdate && (
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-control border border-border px-2 py-1.5 [&>div]:flex-wrap">
          <UpdateNotice update={update} />
        </div>
      )}
    </div>
  );
}

/** "Mimir Poker v0.1.0" under the workspace; hidden on the folded rail. */
export function RailVersion() {
  const version = useAppVersion();
  return (
    <span className="px-2 text-xs tabular-nums text-subtle-foreground group-data-[collapsible=icon]:hidden">
      {t('Mimir Poker v{version}', { version })}
    </span>
  );
}
