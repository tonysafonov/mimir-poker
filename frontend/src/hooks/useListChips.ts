import { useCallback, useSyncExternalStore } from 'react';
import { readStorage, writeStorage } from '@/lib/local-storage';
import { LEGACY_LIST_OPTIONS_KEY, LIST_CHIPS_KEY, readListChips, serializeListChips, type ListChips } from '@/lib/hands/list-chips';

const listeners = new Set<() => void>();
let cache: { raw: string | null; legacy: string | null; value: ListChips } | null = null;

function snapshot(): ListChips {
  const raw = readStorage(LIST_CHIPS_KEY);
  const legacy = raw === null ? readStorage(LEGACY_LIST_OPTIONS_KEY) : null;
  if (cache && cache.raw === raw && cache.legacy === legacy) return cache.value;
  cache = { raw, legacy, value: readListChips(raw, legacy) };
  return cache.value;
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

/** The Hands tab's stored list chips (lib/hands/list-chips.ts). */
export function useListChips() {
  const chips = useSyncExternalStore(subscribe, snapshot);
  const set = useCallback((patch: Partial<ListChips>) => {
    writeStorage(LIST_CHIPS_KEY, serializeListChips({ ...snapshot(), ...patch }));
    for (const l of listeners) l();
  }, []);
  return { chips, set };
}
