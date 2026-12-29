/**
 * The last backup made on this computer (Data › This computer, docs/specs/MODERN-UI.md "Data"):
 * written by the app when a backup download finishes, kept in localStorage (`ohm.lastBackup`), so it
 * says nothing about copies made another way (Finder, another computer). Pure helpers + storage
 * access through a passed Storage; unit-tested (tests/last-backup.test.ts).
 */

export const LAST_BACKUP_KEY = 'ohm.lastBackup';

export interface LastBackup {
  /** Older versions recorded a download request even when the save was cancelled. */
  confirmed?: true;
  /** When the download finished, ISO 8601 with offset. */
  at: string;
  /** Size of the downloaded file in bytes. */
  bytes: number;
  /** Saved file name, or the suggested name if the path is unavailable. */
  file: string;
}

/** The stored record, or null when there is none or it is unreadable. */
export function parseLastBackup(raw: string | null | undefined): LastBackup | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<LastBackup>;
    if (typeof v.at !== 'string' || Number.isNaN(Date.parse(v.at))) return null;
    return {
      ...(v.confirmed === true ? { confirmed: true } : {}),
      at: v.at,
      bytes: typeof v.bytes === 'number' && Number.isFinite(v.bytes) && v.bytes >= 0 ? v.bytes : 0,
      file: typeof v.file === 'string' ? v.file : '',
    };
  } catch {
    return null;
  }
}

export function readLastBackup(storage: Pick<Storage, 'getItem'> | null | undefined): LastBackup | null {
  try {
    return parseLastBackup(storage?.getItem(LAST_BACKUP_KEY));
  } catch {
    return null;
  }
}

export function writeLastBackup(storage: Pick<Storage, 'setItem'> | null | undefined, backup: LastBackup): void {
  try {
    storage?.setItem(LAST_BACKUP_KEY, JSON.stringify(backup));
  } catch {
    // localStorage unavailable: the date lasts until the page reloads
  }
}

/** Whole calendar days (local) from the backup to `now`: 0 = today; never negative. */
export function backupAgeDays(at: string, now: Date): number {
  const then = new Date(at);
  const a = Date.UTC(then.getFullYear(), then.getMonth(), then.getDate());
  const b = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.max(0, Math.round((b - a) / 86_400_000));
}

/** Days after which the screen says the backup is old. Product choice, not checked against anything. */
export const OLD_BACKUP_DAYS = 30;
