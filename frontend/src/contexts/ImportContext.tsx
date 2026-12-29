import { createContext, useContext, useState, useCallback, useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { uploadFilesStream, importH2NStream, cancelImportJob, rebuildHands, getSettings, getHealth, clearDatabase, exportDb, importDb } from '@/lib/api';
import type { ImportResult, ImportProgress, Settings, HealthResponse } from '@/lib/api';
import { useQueryClient } from '@tanstack/react-query';
import { refreshAfterDataChange } from '@/lib/query-policy';
import type { ImportRange } from '@/lib/import/date-filter';
import { IMPORT_FILE_KINDS, isImportFile } from '@/lib/import/files';
import { loadPastImports, recordPastImport, savePastImports, sourceKey, type ImportSource, type ImportTab } from '@/lib/import/dialog';
import { toast } from 'sonner';
import { useWorkspace, type Workspace } from '@/contexts/WorkspaceContext';
import { createWorkspace, getWorkspaces } from '@/lib/api';
import {
  importCompletedMessage, importFailedMessage, importStartedMessage, rebuildCompletedMessage, rebuildFailedMessage, storageUpgradedMessage,
  type ImportKind, type ImportPhase as Phase, claimImportSlot, isZipBytes, totalHands,
} from '@/lib/import-ui';
import { t } from '@/lib/i18n';
import { recordError } from '@/lib/feedback/errors';
import { openFeedback } from '@/lib/feedback/open';
import { getElectronAPI } from '@/lib/electron';
import { readLastBackup, writeLastBackup, type LastBackup } from '@/lib/databases/last-backup';

const SAMPLE_WORKSPACE_NAME = 'Sample data';

function backupStorage() {
  try { return window.localStorage; } catch { return null; }
}

/** "Report" on a failed import or rebuild toast: the feedback window, the error already in its log. */
function reportAction() {
  return { label: t('Report'), onClick: () => openFeedback() };
}
const BUSY_TOAST = t('An import is already running');

interface RebuildProgress {
  processed: number;
  total: number;
}

interface ImportState {
  lastBackup: LastBackup | null;
  phase: Phase;
  fileInfo: { count: number; size: number } | null;
  /** Set when importing from somewhere other than uploaded files, e.g. a Hand2Note database */
  sourceLabel: string | null;
  progress: ImportProgress | null;
  result: ImportResult | null;
  error: string | null;
  handCount: number;
  settings: Settings | null;
  autoRebuildProgress: RebuildProgress | null;
  /** The one-time database file format conversion at startup or after a restore (bytes). */
  storageUpgradeProgress: RebuildProgress | null;
  /** What the running import reads from (drives the welcome view's stage line) */
  importKind: ImportKind;
  /** Workspace the running import writes into, null when no import is running */
  importWorkspaceId: number | null;
  /** True when that workspace had no hands when the import started */
  importWasEmpty: boolean;
}

/** The Import dialog (components/import/ImportDialog.tsx): open or not, and what it was opened for. */
export interface ImportDialogState {
  open: boolean;
  /** The source tab it opens on */
  tab: ImportTab;
  /** Files dropped on the window, picked up by the Files tab; null = none */
  files: File[] | null;
  /** Bumped by every openImport, so a drop while the dialog is open still reaches it */
  id: number;
}

/** The end of an import, kept for the dialog that started it (and was still open at the end). */
export interface FinishedImport {
  /** Counts up from 1 with every finished import */
  seq: number;
  result: ImportResult | null;
  error: string | null;
}

interface ImportActions {
  importDialog: ImportDialogState;
  /** Opens the Import dialog on a source; `files` (a drop) go to the Files tab. */
  openImport: (tab?: ImportTab, files?: File[]) => void;
  closeImport: () => void;
  /** Starts a manual import picked in the dialog (one of the start functions below). */
  startSource: (source: ImportSource, range: ImportRange) => void;
  lastFinished: FinishedImport | null;
  /** Stop the running import after its current batch (needs the start line's job id). */
  cancelImport: () => void;
  canCancelImport: boolean;
  cancelling: boolean;
  startImport: (files: File[], range?: ImportRange) => void;
  startH2NImport: (path: string, name: string, range?: ImportRange) => void;
  /** Switch to (or create) the sample workspace and import the bundled sample hands. */
  startSampleImport: () => Promise<void>;
  startRebuild: () => void;
  /** Removes the hands of one database (the active one when none is named). */
  clearDb: (workspaceId?: number) => Promise<void>;
  dismiss: () => void;
  refreshHandCount: () => Promise<void>;
  /** Starts the download for every workspace. */
  exportDatabase: () => Promise<void>;
  importDatabase: (file: File) => Promise<void>;
  /** The rail's Import button: opens (on Files) or closes the dialog. */
  setShowImportOverlay: (open: boolean) => void;
}

type ImportContextValue = ImportState & ImportActions;

const ImportContext = createContext<ImportContextValue | null>(null);

function useImport() {
  const ctx = useContext(ImportContext);
  if (!ctx) throw new Error('useImport must be used within ImportProvider');
  return ctx;
}

function ImportProvider({ children }: { children: ReactNode }) {
  const [phase, setPhase] = useState<Phase>('idle');
  const [fileInfo, setFileInfo] = useState<{ count: number; size: number } | null>(null);
  const [sourceLabel, setSourceLabel] = useState<string | null>(null);
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [handCount, setHandCount] = useState(0);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [importDialog, setImportDialog] = useState<ImportDialogState>({ open: false, tab: 'files', files: null, id: 0 });
  const dialogOpenRef = useRef(false);
  const [lastFinished, setLastFinished] = useState<FinishedImport | null>(null);
  // The database source of the running import, remembered when it ends (lib/import/dialog.ts)
  const runningSourceRef = useRef<{ key: string; workspaceId: number } | null>(null);
  const [autoRebuildProgress, setAutoRebuildProgress] = useState<RebuildProgress | null>(null);
  const [storageUpgradeProgress, setStorageUpgradeProgress] = useState<RebuildProgress | null>(null);
  // Whether the running poll saw a stats rebuild (a format conversion alone gets its own toast)
  const sawRebuildRef = useRef(false);
  const rebuildPollRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stoppedRef = useRef(false);
  const rebuildTotalRef = useRef(0);
  const importInFlightRef = useRef(false);
  const phaseRef = useRef<Phase>('idle');
  const [importKind, setImportKind] = useState<ImportKind>('files');
  const [target, setTarget] = useState<{ id: number; wasEmpty: boolean } | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);

  const queryClient = useQueryClient();
  const { workspaces, activeWorkspace, activeWorkspaceId, setActiveWorkspaceId, refetchWorkspaces } = useWorkspace();
  // Latest workspace state for callbacks that must not re-create on every change
  const workspacesRef = useRef<Workspace[]>(workspaces);
  const activeRef = useRef({ id: activeWorkspaceId, handCount: activeWorkspace?.hand_count ?? 0 });
  const setActiveRef = useRef(setActiveWorkspaceId);
  const refetchWorkspacesRef = useRef(refetchWorkspaces);
  useLayoutEffect(() => {
    phaseRef.current = phase;
    workspacesRef.current = workspaces;
    activeRef.current = { id: activeWorkspaceId, handCount: activeWorkspace?.hand_count ?? 0 };
    setActiveRef.current = setActiveWorkspaceId;
    refetchWorkspacesRef.current = refetchWorkspaces;
    dialogOpenRef.current = importDialog.open;
  });

  const startRebuildPolling = useCallback((initialProgress?: RebuildProgress, upgradingStorage = false) => {
    setPhase('rebuilding');
    sawRebuildRef.current = !upgradingStorage;
    if (upgradingStorage) {
      setStorageUpgradeProgress(initialProgress ?? { processed: 0, total: 0 });
    } else if (initialProgress) {
      setAutoRebuildProgress(initialProgress);
      rebuildTotalRef.current = initialProgress.total;
    }

    if (rebuildPollRef.current) clearTimeout(rebuildPollRef.current);
    stoppedRef.current = false;
    // setTimeout chain: the next tick is only scheduled after the previous one finished,
    // so two ticks can never both observe "done".
    const tick = async () => {
      let again = true;
      try {
        const h = await getHealth();
        if (stoppedRef.current) return;
        setHandCount(h.hands);
        if (h.upgrading_storage) {
          setStorageUpgradeProgress(h.storage_upgrade_progress ?? { processed: 0, total: 0 });
        } else if (h.rebuilding) {
          // A STAT_VERSION rebuild can follow the conversion in the same start
          sawRebuildRef.current = true;
          setStorageUpgradeProgress(null);
          if (h.rebuild_progress) rebuildTotalRef.current = h.rebuild_progress.total;
          setAutoRebuildProgress(h.rebuild_progress ?? null);
        } else {
          again = false;
          rebuildPollRef.current = null;
          setPhase('idle');
          setAutoRebuildProgress(null);
          setStorageUpgradeProgress(null);
          void refreshAfterDataChange(queryClient, 'all').catch(() => {});
          if (sawRebuildRef.current && h.rebuild_error) {
            const m = rebuildFailedMessage(h.rebuild_error);
            recordError('rebuild');
            toast.error(m.title, { description: m.description, action: reportAction() });
          } else {
            const m = sawRebuildRef.current
              ? rebuildCompletedMessage(rebuildTotalRef.current || totalHands(workspacesRef.current) || h.hands)
              : storageUpgradedMessage();
            toast.success(m.title, { description: m.description });
          }
        }
      } catch {
        // ignore transient errors
      }
      if (again && !stoppedRef.current) rebuildPollRef.current = setTimeout(tick, 1000);
    };
    rebuildPollRef.current = setTimeout(tick, 1000);
  }, [queryClient]);

  useEffect(() => {
    getSettings().then(setSettings).catch(() => {});
    getHealth().then((h: HealthResponse) => {
      setHandCount(h.hands);
      if (h.upgrading_storage) {
        startRebuildPolling(h.storage_upgrade_progress, true);
      } else if (h.rebuilding) {
        startRebuildPolling(h.rebuild_progress ?? undefined);
      }
    }).catch(() => {});

    return () => {
      stoppedRef.current = true;
      if (rebuildPollRef.current) clearTimeout(rebuildPollRef.current);
      rebuildPollRef.current = null;
    };
  }, [startRebuildPolling]);

  const refreshHandCount = useCallback(async () => {
    const h = await getHealth();
    setHandCount(h.hands);
  }, []);

  /** Common tail of every import: refresh counts + workspaces, toast, back to idle. */
  const finishImport = useCallback(async (res: ImportResult | null, err: unknown) => {
    if (res) setResult(res);
    else {
      setError(err instanceof Error ? err.message : t('Import failed'));
      recordError('import');
    }
    await refreshHandCount().catch(() => {});
    // The visible screen refetches; Sessions pages follow their refreshed list (lib/query-policy.ts).
    // Waits for fresh per-workspace hand counts so the welcome view doesn't flash back.
    await refreshAfterDataChange(queryClient, 'import').catch(() => {});
    setPhase('idle');
    setProgress(null);
    setFileInfo(null);
    setTarget(null);
    setJobId(null);
    setCancelling(false);
    const ran = runningSourceRef.current;
    runningSourceRef.current = null;
    if (ran && res && !res.cancelled) {
      const store = typeof localStorage === 'undefined' ? null : localStorage;
      savePastImports(store, recordPastImport(loadPastImports(store), { ...ran, at: new Date().toISOString(), imported: res.imported }));
    }
    setLastFinished((prev) => ({ seq: (prev?.seq ?? 0) + 1, result: res, error: res ? null : (err instanceof Error ? err.message : null) }));
    // The open Import dialog shows the result itself
    if (dialogOpenRef.current) return;
    const msg = res ? importCompletedMessage(res) : importFailedMessage(err instanceof Error ? err.message : null);
    if (msg.kind === 'error') toast.error(msg.title, { description: msg.description, action: reportAction() });
    else if (msg.kind === 'success') toast.success(msg.title, { description: msg.description });
    else toast(msg.title, { description: msg.description });
  }, [refreshHandCount, queryClient]);

  const beginImport = useCallback((kind: ImportKind, ws: { id: number; handCount: number }, started: string | null) => {
    setImportKind(kind);
    setTarget({ id: ws.id, wasEmpty: ws.handCount === 0 });
    setPhase('uploading');
    setError(null);
    setResult(null);
    setProgress(null);
    setJobId(null);
    setCancelling(false);
    // The open Import dialog shows the start itself
    if (ws.handCount > 0 && started && !dialogOpenRef.current) toast(importStartedMessage(kind, 0).title, { description: started });
  }, []);

  /** Progress sink of a streamed import: keeps the job id of the start line for Cancel. */
  const onStreamEvent = useCallback((p: ImportProgress) => {
    if (p.type === 'start' && p.job_id) setJobId(p.job_id);
    setProgress(p);
  }, []);

  /** Runs an upload. The caller already owns importInFlightRef. */
  const runFileImport = useCallback(async (files: File[], ws: { id: number; handCount: number }, kind: ImportKind, range?: ImportRange) => {
    const validFiles = files.filter((f) => isImportFile(f.name));
    if (validFiles.length === 0) {
      setPhase('idle');
      toast.error(t('Import failed'), { description: t('Please upload {kinds} hand history files', { kinds: IMPORT_FILE_KINDS }) });
      return;
    }

    const totalSize = validFiles.reduce((sum, f) => sum + f.size, 0);
    setFileInfo({ count: validFiles.length, size: totalSize });
    setSourceLabel(kind === 'sample' ? t('sample data') : null);
    beginImport(kind, ws, importStartedMessage(kind, validFiles.length).description);

    try {
      const res = await uploadFilesStream(validFiles, onStreamEvent, range);
      await finishImport(res, null);
    } catch (e) {
      await finishImport(null, e);
    }
  }, [beginImport, finishImport, onStreamEvent]);

  /** Claims the single import slot synchronously; false (with a toast) if one is running. */
  const claimImport = useCallback((): boolean => {
    if (!claimImportSlot(importInFlightRef, phaseRef.current)) {
      toast(BUSY_TOAST);
      return false;
    }
    return true;
  }, []);

  const startImport = useCallback(async (files: File[], range?: ImportRange) => {
    if (!claimImport()) return;
    setPhase('uploading');
    try {
      await runFileImport(files, activeRef.current, 'files', range);
    } finally {
      importInFlightRef.current = false;
    }
  }, [claimImport, runFileImport]);

  const startSampleImport = useCallback(async () => {
    if (!claimImport()) return;
    setPhase('uploading');
    setProgress(null);
    let started = false;
    try {
      // Fetch and validate first: nothing is created or switched if the bundle is missing.
      const url = new URL('sample/ohm-sample-hands.zip', new URL(import.meta.env.BASE_URL, window.location.origin));
      let blob: Blob | null = null;
      let ws = workspacesRef.current.find((w) => w.name === SAMPLE_WORKSPACE_NAME);
      if (!ws) {
        // The list may be stale (e.g. created in another session)
        ws = (await getWorkspaces()).find((w) => w.name === SAMPLE_WORKSPACE_NAME);
      }
      if (!ws || ws.hand_count === 0) {
        const resp = await fetch(url);
        const ct = resp.headers.get('content-type') ?? '';
        const head = resp.ok && !ct.includes('text/html') ? await resp.blob() : null;
        if (!head || !isZipBytes(new Uint8Array(await head.slice(0, 2).arrayBuffer()))) {
          toast.error(t('Sample data not found'), { description: t('The bundled sample hands could not be loaded.') });
          setPhase('idle');
          return;
        }
        blob = head;
      }
      if (!ws) {
        ws = await createWorkspace({ name: SAMPLE_WORKSPACE_NAME, description: 'Bundled sample: 2,000 GGPoker hands' });
      }
      // Writes the id to localStorage synchronously: the upload below picks it up as workspace_id.
      setActiveRef.current(ws.id);
      await refetchWorkspacesRef.current();
      if (!blob) {
        setPhase('idle');
        toast(t('Switched to sample data'));
        return;
      }
      started = true;
      const file = new File([blob], 'ohm-sample-hands.zip', { type: 'application/zip' });
      await runFileImport([file], { id: ws.id, handCount: 0 }, 'sample');
    } catch (e) {
      if (!started) setPhase('idle');
      toast.error(t('Sample data failed'), { description: e instanceof Error ? e.message : t('Unknown error') });
    } finally {
      importInFlightRef.current = false;
    }
  }, [claimImport, runFileImport]);

  const startH2NImport = useCallback(async (path: string, name: string, range?: ImportRange) => {
    if (!claimImport()) return;
    const ws = activeRef.current;
    setFileInfo(null);
    setSourceLabel(t('Hand2Note database "{name}"', { name }));
    beginImport('h2n', ws, importStartedMessage('h2n', 0, t('Hand2Note database "{name}"', { name })).description);
    try {
      const res = await importH2NStream(path, onStreamEvent, range);
      await finishImport(res, null);
    } catch (e) {
      await finishImport(null, e);
    } finally {
      importInFlightRef.current = false;
    }
  }, [claimImport, beginImport, finishImport, onStreamEvent]);

  const openImport = useCallback((tab: ImportTab = 'files', files?: File[]) => {
    setImportDialog((d) => ({ open: true, tab: files ? 'files' : tab, files: files ?? null, id: d.id + 1 }));
  }, []);

  const closeImport = useCallback(() => setImportDialog((d) => ({ ...d, open: false, files: null })), []);

  const setShowImportOverlay = useCallback((open: boolean) => {
    if (open) openImport();
    else closeImport();
  }, [openImport, closeImport]);

  const startSource = useCallback((src: ImportSource, range: ImportRange) => {
    if (importInFlightRef.current || phaseRef.current !== 'idle') {
      toast(BUSY_TOAST);
      return;
    }
    const key = sourceKey(src);
    runningSourceRef.current = key != null ? { key, workspaceId: activeRef.current.id } : null;
    if (src.kind === 'files') void startImport(src.files, range);
    else if (src.kind === 'h2n') void startH2NImport(src.path, src.name, range);
  }, [startImport, startH2NImport]);

  const cancelImport = useCallback(() => {
    if (!jobId || cancelling) return;
    setCancelling(true);
    cancelImportJob(jobId).catch((e) => {
      setCancelling(false);
      toast.error(t('Could not cancel the import'), { description: e instanceof Error ? e.message : undefined });
    });
  }, [jobId, cancelling]);

  const startRebuild = useCallback(async () => {
    if (rebuildPollRef.current || !claimImportSlot(importInFlightRef, phaseRef.current)) {
      toast(BUSY_TOAST);
      return;
    }

    try {
      const res = await rebuildHands();
      if (res.status === 'already_running' || res.status === 'started') {
        startRebuildPolling(res.total ? { processed: 0, total: res.total } : undefined);
      }
      // 'empty' — nothing to do
    } catch (e) {
      recordError('rebuild');
      toast.error(t('Rebuild failed'), { description: e instanceof Error ? e.message : t('Unknown error'), action: reportAction() });
    } finally {
      importInFlightRef.current = false;
    }
  }, [startRebuildPolling]);

  const clearDb = useCallback(async (workspaceId?: number) => {
    await clearDatabase(workspaceId);
    await refreshHandCount();
    setResult(null);
    void refreshAfterDataChange(queryClient, 'all').catch(() => {});
  }, [refreshHandCount, queryClient]);

  const dismiss = useCallback(() => {
    setPhase('idle');
    setProgress(null);
    setFileInfo(null);
    setResult(null);
    setError(null);
  }, []);

  // Downloads can finish after the user leaves Data.
  const [lastBackup, setLastBackup] = useState(() => readLastBackup(backupStorage()));
  useEffect(() => getElectronAPI()?.onBackupSaved?.(({ file, bytes }) => {
    const record: LastBackup = { file, bytes, at: new Date().toISOString(), confirmed: true };
    writeLastBackup(backupStorage(), record);
    setLastBackup(record);
  }), []);

  const importDatabase = useCallback(async (file: File) => {
    if (rebuildPollRef.current || !claimImportSlot(importInFlightRef, phaseRef.current)) {
      throw new Error(BUSY_TOAST);
    }
    setPhase('restoring');
    try {
      const res = await importDb(file);
      setHandCount(res.hands);
      void refreshAfterDataChange(queryClient, 'all').catch(() => {});
      // Hand off to rebuild polling without an idle window between operations.
      const h = await getHealth().catch(() => null);
      if (h?.rebuilding) startRebuildPolling(h.rebuild_progress ?? undefined);
    } finally {
      importInFlightRef.current = false;
      if (!rebuildPollRef.current) setPhase('idle');
    }
  }, [queryClient, startRebuildPolling]);

  return (
    <ImportContext.Provider
      value={{
        phase, fileInfo, sourceLabel, progress, result, error, handCount, settings,
        autoRebuildProgress, storageUpgradeProgress, importKind,
        importWorkspaceId: target?.id ?? null, importWasEmpty: target?.wasEmpty ?? false,
        importDialog, openImport, closeImport, startSource, lastFinished, cancelImport,
        canCancelImport: phase === 'uploading' && jobId != null && !cancelling, cancelling,
        startImport, startH2NImport, startSampleImport, startRebuild, clearDb, dismiss, refreshHandCount,
        lastBackup, exportDatabase: exportDb, importDatabase, setShowImportOverlay,
      }}
    >
      {children}
    </ImportContext.Provider>
  );
}

export { useImport, ImportProvider };
