/**
 * The Data screen's models (docs/specs/MODERN-UI.md "Data"): what the active database's You and
 * Import rows say, and the storage bar of This computer. Pure: unit-tested in tests/data-screen.test.ts.
 */
import type { HeroAccount } from '@/lib/api';
import type { AutoImportConfig } from '@/lib/import/types';
import { autoImportTarget } from '@/lib/import/auto-import';

/** Auto import seen from one database: it writes to one database only ("Import into"). */
export type AutoImportHere =
  /** On and writing here. */
  | { kind: 'watching'; folders: string[] }
  /** Off; turning it on writes here (the stored target, or this one when none is stored and it is the active one). */
  | { kind: 'off'; folders: string[] }
  /** It writes, or would write, to another database. `on`: it is running. */
  | { kind: 'elsewhere'; target: number; on: boolean };

export function autoImportHere(
  cfg: Pick<AutoImportConfig, 'enabled' | 'workspace_id' | 'folders'>,
  workspaceIds: readonly number[],
  activeWorkspaceId: number | null,
  workspaceId: number,
): AutoImportHere {
  const target = autoImportTarget(cfg, workspaceIds, activeWorkspaceId);
  if (target !== null && target !== workspaceId) return { kind: 'elsewhere', target, on: cfg.enabled };
  return cfg.enabled ? { kind: 'watching', folders: [...cfg.folders] } : { kind: 'off', folders: [...cfg.folders] };
}

/** One hero account as the You row names it. */
export interface HeroName {
  username: string;
  site_name: string;
  source: 'manual' | 'auto';
}

/**
 * The accounts the You row names: typed nicknames first (in their order), then the detected ones
 * with the most hands first; a nickname both typed and detected once, as typed.
 */
export function heroNames(accounts: readonly HeroAccount[]): HeroName[] {
  const key = (a: Pick<HeroAccount, 'site' | 'username'>) => `${a.site}\u0000${a.username}`;
  const manual = accounts.filter((a) => a.source === 'manual');
  const typed = new Set(manual.map(key));
  const auto = accounts
    .filter((a) => a.source === 'auto' && !typed.has(key(a)))
    .sort((a, b) => b.hand_count - a.hand_count);
  return [...manual, ...auto].map(({ username, site_name, source }) => ({ username, site_name, source }));
}

/** One part of the storage bar: the live data file, or the copy kept from before the format change. */
export interface StorageSegment {
  kind: 'data' | 'old-copy';
  bytes: number;
  /** Share of the bar, 0..1. */
  share: number;
}

/**
 * The storage bar: the data file and, when the format conversion kept one, the old copies after
 * it. Null when there is nothing to compare (no old copy): a bar of one part says nothing.
 */
export function storageSegments(dataBytes: number, oldCopies: readonly { size_bytes: number }[]): StorageSegment[] | null {
  const old = oldCopies.reduce((s, b) => s + Math.max(0, b.size_bytes), 0);
  const total = Math.max(0, dataBytes) + old;
  if (old === 0 || total === 0) return null;
  return [
    { kind: 'data', bytes: dataBytes, share: dataBytes / total },
    { kind: 'old-copy', bytes: old, share: old / total },
  ];
}
