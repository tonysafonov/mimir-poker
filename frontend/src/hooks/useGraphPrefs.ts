import { useCallback, useSyncExternalStore } from 'react';
import { readStorage, writeStorage } from '@/lib/local-storage';
import { GRAPH_PREFS_KEY, parseGraphPrefs, serializeGraphPrefs, type GraphPrefs } from '@/lib/results/graph-prefs';

const listeners = new Set<() => void>();
let cache: { raw: string | null; value: GraphPrefs } | null = null;

function snapshot(): GraphPrefs {
  const raw = readStorage(GRAPH_PREFS_KEY);
  if (cache && cache.raw === raw) return cache.value;
  cache = { raw, value: parseGraphPrefs(raw) };
  return cache.value;
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

/** The global winnings graph settings (lib/results/graph-prefs.ts); a change reaches every graph. */
export function useGraphPrefs() {
  const prefs = useSyncExternalStore(subscribe, snapshot);
  const set = useCallback((patch: Partial<GraphPrefs>) => {
    writeStorage(GRAPH_PREFS_KEY, serializeGraphPrefs({ ...snapshot(), ...patch }));
    for (const l of listeners) l();
  }, []);
  return { prefs, set };
}
