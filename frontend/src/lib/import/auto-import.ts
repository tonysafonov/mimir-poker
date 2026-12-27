/** Auto-import: client and pure helpers (contract: ./types.ts §2). */
import type { AutoImportConfig, AutoImportStatus } from './types';
import { t } from '@/lib/i18n';
import { plural } from '@/lib/format/number';

export const AUTO_IMPORT_STATUS_KEY = ['auto-import', 'status'] as const;
export const AUTO_IMPORT_POLL_MS = 2000;
/** Screens refresh at most this often while auto-import adds hands. */
export const AUTO_IMPORT_REFRESH_GAP_MS = 5000;

export async function getAutoImportStatus(): Promise<AutoImportStatus> {
  const res = await fetch('/api/auto-import/status');
  if (!res.ok) throw new Error(t('Auto import status failed: {status}', { status: res.status }));
  return res.json();
}

/** The settings value when the config store gave no value (landing mock, old backend). */
export const AUTO_IMPORT_DEFAULTS: AutoImportConfig = {
  enabled: false,
  workspace_id: null,
  folders: [],
  archive_enabled: false,
  archive_dir: null,
};

/**
 * The workspace auto import writes to, as the Settings screen must show it: the stored one; with none
 * stored, the one the backend uses while it is on (the lowest workspace id, auto_import._resolve_workspace),
 * else the one turning it on will store (the active workspace). Null when there is no workspace.
 */
export function autoImportTarget(
  cfg: Pick<AutoImportConfig, 'enabled' | 'workspace_id'>,
  workspaceIds: readonly number[],
  activeWorkspaceId: number | null,
): number | null {
  if (cfg.workspace_id != null) return cfg.workspace_id;
  if (cfg.enabled) return workspaceIds.length > 0 ? Math.min(...workspaceIds) : null;
  return activeWorkspaceId ?? (workspaceIds.length > 0 ? Math.min(...workspaceIds) : null);
}

export const isAbsolutePath = (p: string) => p.startsWith('/') || /^[A-Za-z]:[\\/]/.test(p) || p.startsWith('\\\\');

function normalizePath(p: string): string {
  const t = p.trim();
  const stripped = t.replace(/[\\/]+$/, '');
  return stripped === '' || /^[A-Za-z]:$/.test(stripped) ? t : stripped;
}

const sameFolder = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Add a folder; an already listed one (case-insensitive) is ignored. */
export function addFolder(folders: readonly string[], path: string): { folders: string[]; added: boolean } {
  const p = normalizePath(path);
  if (!p || folders.some((f) => sameFolder(f, p))) return { folders: [...folders], added: false };
  return { folders: [...folders, p], added: true };
}

/** Replace the folder at `index` in place; a path already listed elsewhere just removes nothing and changes nothing. */
export function replaceFolder(folders: readonly string[], index: number, path: string): string[] {
  const p = normalizePath(path);
  if (!p || index < 0 || index >= folders.length) return [...folders];
  if (folders.some((f, i) => i !== index && sameFolder(f, p))) return [...folders];
  return folders.map((f, i) => (i === index ? p : f));
}

export const removeFolder = (folders: readonly string[], index: number): string[] => folders.filter((_, i) => i !== index);

/**
 * How long to wait before refreshing the screens after the status poll: null when no hands were added,
 * 0 when the refresh may run now, else the remaining part of the gap.
 */
export function refreshDelay(prevHands: number | null, hands: number, lastRefreshAt: number, now: number, gapMs = AUTO_IMPORT_REFRESH_GAP_MS): number | null {
  if (prevHands === null || hands <= prevHands) return null;
  return Math.max(0, lastRefreshAt + gapMs - now);
}

/** "Auto import: 1,234 hands, 56/h" */
export function statusText(s: Pick<AutoImportStatus, 'session_hands' | 'hands_per_hour'>, fmt: (n: number) => string): string {
  return t('Auto import: {n} {hands}, {rate}/h', { n: fmt(s.session_hands), hands: plural(s.session_hands, 'hand'), rate: fmt(Math.round(s.hands_per_hour)) });
}

/** Tooltip line for the session's tournament hands (not on the cash screens); null when none. */
export function tournamentText(s: Pick<AutoImportStatus, 'session_tournament_hands'>, fmt: (n: number) => string): string | null {
  const n = s.session_tournament_hands ?? 0;
  if (n <= 0) return null;
  return t('{n} tournament {hands} stored (switch a screen to Tournaments to see them)', { n: fmt(n), hands: plural(n, 'hand') });
}

/** Size in MB for the large-folder warning. */
export function megabytes(bytes: number): number {
  return Math.round(bytes / (1024 * 1024));
}
