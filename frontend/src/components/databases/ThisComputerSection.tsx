import { useRef, useState } from 'react';
import { Copy, Download, FolderOpen, RefreshCw, Trash2, Upload } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { useImport } from '@/contexts/ImportContext';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { deleteStorageBackup, getSystemInfo, systemInfoQueryKey } from '@/lib/config/api';
import type { StorageBackup } from '@/lib/config/types';
import { backupAgeDays, OLD_BACKUP_DAYS, readLastBackup, writeLastBackup, type LastBackup } from '@/lib/databases/last-backup';
import { getElectronAPI } from '@/lib/electron';
import { bytes, formatDateTime, grouped, handCount, plural } from '@/lib/format';
import { storageSegments } from '@/lib/databases/data-screen';
import { cn } from '@/lib/utils';
import { BUSY_TITLE } from '@/lib/import-ui';
import { t } from '@/lib/i18n';
import ConfirmDialog from './ConfirmDialog';
import InfoTip from '@/components/configuration/InfoTip';

const storage = () => (typeof localStorage === 'undefined' ? null : localStorage);
const errText = (e: unknown) => (e instanceof Error && e.message ? e.message : t('Unknown error'));

/** "today", "yesterday", "12 days ago". */
function ageText(days: number): string {
  if (days === 0) return t('today');
  if (days === 1) return t('yesterday');
  return t('{n} {days} ago', { n: days, days: plural(days, 'day') });
}

function LastBackupText({ last }: { last: LastBackup | null }) {
  if (!last) return <span className="text-muted-foreground">{t('never on this computer')}</span>;
  const days = backupAgeDays(last.at, new Date());
  return (
    <span title={last.file || undefined}>
      {formatDateTime(last.at)} <span className="text-muted-foreground">({ageText(days)}) · {bytes(last.bytes)}</span>
      {days >= OLD_BACKUP_DAYS && <span className="text-muted-foreground"> · {t('hands imported since are not in it')}</span>}
    </span>
  );
}

/** One "label — what — actions" row. */
function Row({ label, children, action }: { label: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex min-h-row items-center gap-3 border-b border-border-subtle px-cell-x py-1">
      <span className="w-32 shrink-0 text-xs text-muted-foreground">{label}</span>
      <div className="min-w-0 flex-1 truncate text-sm">{children}</div>
      {action && <div className="flex shrink-0 items-center gap-1">{action}</div>}
    </div>
  );
}

/**
 * Data › This computer, as rows: Storage (the data file's size and folder, with the copy the format
 * conversion kept as a second part of the bar and a delete each), Backup (the last one made here,
 * Back up and Restore: the whole file, every database), Rebuild statistics (every database).
 */
export default function ThisComputerSection() {
  const queryClient = useQueryClient();
  const { phase, exportDatabase, importDatabase, startRebuild } = useImport();
  const { totalHands } = useWorkspace();
  const { data, isError } = useQuery({ queryKey: systemInfoQueryKey, queryFn: getSystemInfo, retry: false });
  const openFolder = getElectronAPI()?.openDataFolder;
  const fileRef = useRef<HTMLInputElement>(null);
  const [last, setLast] = useState<LastBackup | null>(() => readLastBackup(storage()));
  const [backingUp, setBackingUp] = useState(false);
  const [restoring, setRestoring] = useState<File | null>(null);
  const [deleting, setDeleting] = useState<StorageBackup | null>(null);
  const [rebuilding, setRebuilding] = useState(false);
  const busy = phase !== 'idle';
  const busyTitle = busy ? BUSY_TITLE : undefined;
  const hasHands = totalHands > 0;

  const copy = async () => {
    if (!data) return;
    try {
      await navigator.clipboard.writeText(data.data_dir);
      toast.success(t('Path copied'));
    } catch {
      toast.error(t('Could not copy the path'));
    }
  };
  const open = async () => {
    try {
      await openFolder?.();
    } catch (e) {
      toast.error(t('Could not open the folder'), { description: e instanceof Error ? e.message : undefined });
    }
  };
  const backUp = async () => {
    setBackingUp(true);
    try {
      const { file, bytes: size } = await exportDatabase();
      const record = { at: new Date().toISOString(), bytes: size, file };
      writeLastBackup(storage(), record);
      setLast(record);
    } catch (e) {
      toast.error(t('Backup failed'), { description: errText(e) });
    } finally {
      setBackingUp(false);
    }
  };
  const restore = async (file: File) => {
    setRestoring(null);
    try {
      await importDatabase(file);
      toast.success(t('Database restored'));
    } catch (e) {
      toast.error(t('Restore failed'), { description: errText(e) });
    }
  };
  const removeBackup = async (backup: StorageBackup) => {
    setDeleting(null);
    try {
      await deleteStorageBackup(backup.name);
      toast.success(t('Old database copy deleted'), { description: t('{size} freed', { size: bytes(backup.size_bytes) }) });
    } catch (e) {
      toast.error(t('Could not delete the copy'), { description: e instanceof Error ? e.message : undefined });
    }
    void queryClient.invalidateQueries({ queryKey: systemInfoQueryKey });
  };

  const backups = data?.storage_backups ?? [];
  const segments = data ? storageSegments(data.db_size_bytes, backups) : null;

  return (
    <div>
      <Row
        label={t('Storage')}
        action={openFolder ? (
          <Button variant="ghost" size="xs" className="text-muted-foreground" disabled={!data} onClick={() => void open()}>
            <FolderOpen aria-hidden />
            {t('Open Folder')}
          </Button>
        ) : (
          <Button variant="ghost" size="xs" className="text-muted-foreground" disabled={!data} onClick={() => void copy()}>
            <Copy aria-hidden />
            {t('Copy path')}
          </Button>
        )}
      >
        {isError && <span className="text-muted-foreground">{t('The location is not available.')}</span>}
        {data && (
          <span className="flex min-w-0 items-center gap-3">
            {segments && (
              <span
                className="flex h-1.5 w-32 shrink-0 overflow-hidden rounded-pill bg-surface-sunken"
                role="img"
                aria-label={t('Data file {data}, old copy {old}', { data: bytes(segments[0].bytes), old: bytes(segments[1].bytes) })}
              >
                {segments.map((seg) => (
                  <span key={seg.kind} className={cn('h-full', seg.kind === 'data' ? 'bg-primary' : 'bg-subtle-foreground')} style={{ width: `${seg.share * 100}%` }} />
                ))}
              </span>
            )}
            <span className="shrink-0">{bytes(data.db_size_bytes)}</span>
            {segments && <span className="shrink-0 text-muted-foreground">+ {t('{size} old copy', { size: bytes(segments[1].bytes) })}</span>}
            <span className="min-w-0 truncate font-mono text-xs text-muted-foreground" title={data.data_dir}>{data.data_dir}</span>
          </span>
        )}
      </Row>
      {backups.map((b) => (
        <div key={b.name} className="flex min-h-row items-center gap-3 border-b border-border-subtle px-cell-x py-1">
          <span className="w-32 shrink-0" />
          <span className="flex min-w-0 flex-1 items-center gap-1.5 text-xs text-muted-foreground">
            <span className="truncate font-mono" title={b.name}>{b.name}</span>
            <span className="shrink-0">· {bytes(b.size_bytes)}</span>
            <InfoTip
              label={b.name}
              text={t("The database was converted to a new file format. The copy from before can still be opened by older versions of the app (Open Holdem Manager); once you don't plan to go back, delete it.")}
            />
          </span>
          <Button variant="ghost" size="xs" className="text-destructive hover:text-destructive" onClick={() => setDeleting(b)}>
            <Trash2 aria-hidden />
            {t('Delete, free {size}', { size: bytes(b.size_bytes) })}
          </Button>
        </div>
      ))}
      <Row
        label={t('Backup')}
        action={(
          <>
            <Button variant="ghost" size="xs" className="text-muted-foreground" disabled={!hasHands || busy || backingUp} title={busyTitle} onClick={() => void backUp()}>
              <Download aria-hidden />
              {backingUp ? t('Backing up…') : t('Back up')}
            </Button>
            <Button variant="ghost" size="xs" className="text-muted-foreground" disabled={busy || backingUp} title={busyTitle} onClick={() => fileRef.current?.click()}>
              <Upload aria-hidden />
              {phase === 'restoring' ? t('Restoring…') : t('Restore…')}
            </Button>
          </>
        )}
      >
        <LastBackupText last={last} />
      </Row>
      <Row
        label={t('Statistics')}
        action={(
          <Button variant="ghost" size="xs" className="text-muted-foreground" disabled={totalHands === 0 || busy} title={busyTitle} onClick={() => setRebuilding(true)}>
            <RefreshCw aria-hidden />
            {t('Rebuild…')}
          </Button>
        )}
      >
        <span className="text-muted-foreground">{t('Rebuild reads every stored hand again: {hands}', { hands: handCount(totalHands, grouped) })}</span>
      </Row>
      <input
        ref={fileRef}
        type="file"
        accept=".duckdb"
        className="hidden"
        aria-label={t('Backup file')}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) setRestoring(file);
          e.target.value = '';
        }}
      />
      <ConfirmDialog
        open={restoring !== null}
        title={t('Restore from backup')}
        description={restoring
          ? t('Restore only your own trusted backups. Restoring "{name}" replaces all databases and hands. The current file is saved as poker.duckdb.bak. Auto import and archiving turn off. Review the restored folders under Data › Auto import.', { name: restoring.name })
          : ''}
        confirmLabel={t('Restore')}
        destructive
        onConfirm={() => { if (restoring) void restore(restoring); }}
        onCancel={() => setRestoring(null)}
      />
      <ConfirmDialog
        open={deleting !== null}
        title={t('Delete the old database copy?')}
        description={deleting
          ? t("{name} ({size}) is the database as it was before the format conversion. Your current database is not affected, but older versions won't be able to open your data anymore.", { name: deleting.name, size: bytes(deleting.size_bytes) })
          : ''}
        confirmLabel={t('Delete')}
        destructive
        onConfirm={() => { if (deleting) void removeBackup(deleting); }}
        onCancel={() => setDeleting(null)}
      />
      <ConfirmDialog
        open={rebuilding}
        title={t('Rebuild statistics')}
        description={t('Rebuild all stats for {n} stored hands? This re-parses everything with the latest parser.', { n: grouped(totalHands) })}
        confirmLabel={t('Rebuild')}
        onConfirm={() => { setRebuilding(false); startRebuild(); }}
        onCancel={() => setRebuilding(false)}
      />
    </div>
  );
}
