/**
 * The stat popup's last tab per (preflop / postflop, measured action type). Hand2Note remembers
 * it across restarts: here it lives in
 * localStorage as one JSON object (a UI preference, the backend never needs it).
 */

export const POPUP_TAB_MEMORY_KEY = 'ohm.statPopupTabs';

export interface TabStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function defaultStorage(): TabStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function read(store: TabStorage | null): Record<string, string> {
  if (!store) return {};
  try {
    const raw = store.getItem(POPUP_TAB_MEMORY_KEY);
    const v: unknown = raw ? JSON.parse(raw) : null;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, string>) : {};
  } catch {
    return {};
  }
}

/** The remembered tab for `key`, only when it is one of the `allowed` tabs. */
export function recallTab<T extends string>(key: string, allowed: readonly T[], store: TabStorage | null = defaultStorage()): T | undefined {
  const t = read(store)[key];
  return allowed.find((a) => a === t);
}

export function rememberTab(key: string, tab: string, store: TabStorage | null = defaultStorage()): void {
  if (!store) return;
  try {
    store.setItem(POPUP_TAB_MEMORY_KEY, JSON.stringify({ ...read(store), [key]: tab }));
  } catch {
    // storage full or unavailable: the choice lasts until reload
  }
}
