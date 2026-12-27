/**
 * The Import dialog (docs/specs/MODERN-UI.md "Import"): one window from the choice to the result.
 * Sources as tabs (files with drag and drop, a folder, a Hand2Note 4 database),
 * the target workspace and the hands' dates under them, and a start button
 * that says what it imports. While the import runs the dialog shows its progress (also at the foot
 * of the rail, and the dialog can be closed); at the end it shows the counts the toast would.
 * The import itself is ImportContext's (same endpoints, streaming and cancel).
 */
import { useState } from 'react';
import { AlertCircle, CheckCircle2, Info } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Progress } from '@/components/ui/progress';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useImport } from '@/contexts/ImportContext';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { useDayStartHour } from '@/hooks/useDayStart';
import { bytes, count, formatMediumDate, handCount, plural } from '@/lib/format';
import { BUSY_TITLE, int, progressLine, progressPct, stageLabel } from '@/lib/import-ui';
import { isValidFilter, resolveFilter } from '@/lib/import/date-filter';
import {
  choiceSource, findPastImport, IMPORT_TABS, isImportTab, loadPastImports, pastImportNote, pickFiles, resultView, sourceKey, startButton,
  type ImportChoice, type ImportTab, type PickedFiles, type ResultView,
} from '@/lib/import/dialog';
import { openFeedback } from '@/lib/feedback/open';
import { cn } from '@/lib/utils';
import FilesSource from './FilesSource';
import H2NSource from './H2NSource';
import ImportDateRange, { ALL_TIME, type DateRangeValue } from './ImportDateRange';
import { t } from '@/lib/i18n';

type H2NChoice = Extract<ImportChoice, { kind: 'h2n' }>;

export default function ImportDialog() {
  const { importDialog, closeImport } = useImport();
  return (
    <Dialog open={importDialog.open} onOpenChange={(o) => { if (!o) closeImport(); }}>
      <DialogContent className="sm:max-w-xl">
        {/* Mounted per opening: every opening starts on All Time with nothing picked */}
        <ImportBody />
      </DialogContent>
    </Dialog>
  );
}

function ImportBody() {
  const { importDialog, closeImport, phase, startSource, lastFinished } = useImport();
  const { workspaces, activeWorkspace, activeWorkspaceId, setActiveWorkspaceId } = useWorkspace();
  const dayStart = useDayStartHour();

  const [tab, setTab] = useState<ImportTab>(importDialog.tab);
  const [visited, setVisited] = useState<ReadonlySet<ImportTab>>(() => new Set([importDialog.tab]));
  const [files, setFiles] = useState<PickedFiles | null>(() => (importDialog.files ? pickFiles(importDialog.files) : null));
  const [folder, setFolder] = useState<PickedFiles | null>(null);
  const [h2n, setH2n] = useState<H2NChoice | null>(null);
  const [range, setRange] = useState<DateRangeValue>(ALL_TIME);
  // lastFinished.seq when the import this dialog watches started; null = none
  const [watchFrom, setWatchFrom] = useState<number | null>(null);

  // A drop on the window while the dialog is open: the dropped files on the Files tab
  const [seenId, setSeenId] = useState(importDialog.id);
  if (importDialog.id !== seenId) {
    setSeenId(importDialog.id);
    if (importDialog.files) setFiles(pickFiles(importDialog.files));
    show(importDialog.tab);
  }

  // An import that runs while the dialog is open (also one started elsewhere) is watched to its end
  if (phase === 'uploading' && watchFrom === null) setWatchFrom(lastFinished?.seq ?? 0);

  function show(next: ImportTab) {
    setTab(next);
    if (!visited.has(next)) setVisited(new Set([...visited, next]));
  }

  const finished = watchFrom !== null && phase !== 'uploading' && lastFinished !== null && lastFinished.seq > watchFrom ? lastFinished : null;

  if (phase === 'uploading') return <RunningView onClose={closeImport} />;
  if (finished) {
    return (
      <FinishedView
        view={resultView(finished.result, finished.error)}
        report={!finished.result || (finished.result.errors ?? 0) > 0}
        onClose={closeImport}
        onMore={() => {
          setWatchFrom(null);
          setFiles(null);
          setFolder(null);
        }}
      />
    );
  }

  const choice: ImportChoice | null =
    tab === 'files' ? (files ? { kind: 'files', picked: files } : null)
      : tab === 'folder' ? (folder ? { kind: 'files', picked: folder } : null)
        : h2n;
  const busy = phase !== 'idle';
  const button = startButton({ tab, choice, busy, busyReason: BUSY_TITLE, validRange: isValidFilter(range.filter) });
  const past = choice
    ? findPastImport(loadPastImports(typeof localStorage === 'undefined' ? null : localStorage), sourceKey(choiceSource(choice)), activeWorkspaceId, activeWorkspace?.hand_count ?? 0)
    : null;

  const start = () => {
    if (!choice || button.disabled) return;
    setWatchFrom(lastFinished?.seq ?? 0);
    startSource(choiceSource(choice), resolveFilter(range.filter, new Date(), dayStart));
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t('Import hands')}</DialogTitle>
        <DialogDescription>{t('Choose files, a folder or a Hand2Note 4 database. Hands already stored are skipped.')}</DialogDescription>
      </DialogHeader>

      <Tabs value={tab} onValueChange={(v) => { if (isImportTab(v)) show(v); }} className="min-w-0 gap-3">
        <TabsList variant="line">
          {IMPORT_TABS.map((x) => (
            <TabsTrigger key={x.id} value={x.id}>{x.label}</TabsTrigger>
          ))}
        </TabsList>
        {/* A source stays mounted once visited, so switching tabs keeps what was picked */}
        {IMPORT_TABS.filter((x) => visited.has(x.id)).map(({ id }) => (
          <TabsContent key={id} value={id} forceMount className="min-h-40 data-[state=inactive]:hidden">
            {id === 'files' && (
              <FilesSource mode="files" picked={files} onPick={(l) => setFiles(pickFiles(l))} onClear={() => setFiles(null)} onLeave={closeImport} disabled={busy} />
            )}
            {id === 'folder' && (
              <FilesSource mode="folder" picked={folder} onPick={(l) => setFolder(pickFiles(l))} onClear={() => setFolder(null)} onLeave={closeImport} disabled={busy} />
            )}
            {id === 'h2n' && <H2NSource onChange={setH2n} disabled={busy} />}
          </TabsContent>
        ))}
      </Tabs>

      {past && (
        <p role="status" className="flex items-start gap-2 rounded-control bg-surface-sunken px-cell-x py-2 text-xs text-muted-foreground">
          <Info className="mt-px size-4 shrink-0 text-highlight" aria-hidden />
          <span>
            {pastImportNote(past, activeWorkspace?.name ?? '', formatMediumDate(past.at))}
          </span>
        </p>
      )}

      <div className="grid grid-cols-1 gap-3 border-t border-border-subtle pt-3 sm:grid-cols-2">
        <label className="flex min-w-0 flex-col gap-1.5 text-sm text-muted-foreground">
          {t('Into database')}
          <Select value={String(activeWorkspaceId)} onValueChange={(v) => setActiveWorkspaceId(Number(v))} disabled={busy || workspaces.length < 2}>
            <SelectTrigger className="w-full" aria-label={t('Into database')}>
              <SelectValue placeholder={activeWorkspace?.name ?? '…'} />
            </SelectTrigger>
            <SelectContent>
              {workspaces.map((w) => (
                <SelectItem key={w.id} value={String(w.id)}>
                  {w.name} <span className="text-muted-foreground">{`· ${handCount(w.hand_count, count)}`}</span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </label>
        <div className="flex min-w-0 flex-col gap-1.5 text-sm text-muted-foreground">
          <span>{t('Hands from')}</span>
          <ImportDateRange value={range} onChange={setRange} disabled={busy} />
        </div>
      </div>

      <DialogFooter className="sm:justify-between">
        <Button variant="ghost" onClick={closeImport}>{t('Cancel')}</Button>
        <Button onClick={start} disabled={button.disabled} title={button.reason ?? undefined}>{button.label}</Button>
      </DialogFooter>
    </>
  );
}

/** The import in progress: the same numbers as the rail's foot, with Cancel and a way out. */
function RunningView({ onClose }: { onClose: () => void }) {
  const { importKind, progress, sourceLabel, fileInfo, importWorkspaceId, cancelImport, canCancelImport, cancelling } = useImport();
  const { workspaces } = useWorkspace();
  const into = workspaces.find((w) => w.id === importWorkspaceId)?.name;
  const what = sourceLabel ?? (fileInfo ? `${int(fileInfo.count)} ${plural(fileInfo.count, 'file')} · ${bytes(fileInfo.size)}` : null);

  return (
    <>
      <DialogHeader>
        <DialogTitle>{stageLabel(importKind)}</DialogTitle>
        <DialogDescription>
          {[what, into ? t('into {workspace}', { workspace: into }) : null].filter(Boolean).join(' ')}
        </DialogDescription>
      </DialogHeader>
      <div className="flex flex-col gap-2">
        <Progress value={progressPct(progress)} aria-label={t('Import progress')} className="h-2" />
        <p className="text-sm text-muted-foreground">{cancelling ? t('Cancelling…') : progressLine(progress) || t('Preparing…')}</p>
      </div>
      <p className="text-xs text-muted-foreground">
        {t('You can close this window: the import keeps running, and its progress stays at the foot of the rail.')}
      </p>
      <DialogFooter className="sm:justify-between">
        <Button variant="ghost" disabled={!canCancelImport} onClick={cancelImport}>{t('Cancel import')}</Button>
        <Button variant="outline" onClick={onClose}>{t('Close')}</Button>
      </DialogFooter>
    </>
  );
}

const TONE_ICON = { success: CheckCircle2, info: Info, error: AlertCircle } as const;
const TONE_CLASS = { success: 'text-money-pos', info: 'text-highlight', error: 'text-money-neg' } as const;

/** The end of the import this dialog watched: the toast's counts, one per row. */
function FinishedView({ view, report, onMore, onClose }: {
  view: ResultView;
  report: boolean;
  onMore: () => void;
  onClose: () => void;
}) {
  const Icon = TONE_ICON[view.tone];
  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <Icon className={cn('size-5', TONE_CLASS[view.tone])} aria-hidden />
          {view.title}
        </DialogTitle>
        <DialogDescription className="sr-only">{t('Import result')}</DialogDescription>
      </DialogHeader>
      {view.rows.length > 0 && (
        <dl className="grid grid-cols-[1fr_auto] gap-x-6 gap-y-1 rounded-card bg-surface-sunken px-cell-x py-2 text-sm">
          {view.rows.map((r) => (
            <div key={r.label} className="contents">
              <dt className="text-muted-foreground">{r.label}</dt>
              <dd className="text-right text-foreground">{r.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {view.notes.map((n) => (
        <p key={n} className="text-sm text-muted-foreground">{n}</p>
      ))}
      <DialogFooter className="sm:justify-between">
        <div className="flex gap-2">
          <Button variant="ghost" onClick={onMore}>{t('Import more')}</Button>
          {report && (
            <Button
              variant="ghost"
              onClick={() => {
                onClose();
                openFeedback('import');
              }}
            >
              {t('Report a problem')}
            </Button>
          )}
        </div>
        <Button onClick={onClose}>{t('Done')}</Button>
      </DialogFooter>
    </>
  );
}
