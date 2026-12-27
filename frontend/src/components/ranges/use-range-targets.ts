/**
 * The workspace's target ranges (lib/ranges/target.ts), kept in localStorage per workspace as before.
 * Shared by the grid (the outline) and the target panel (the lists).
 */
import { useEffect, useState } from 'react';
import { NO_TARGETS, parseTargets, serializeTargets, targetsKey, type RangeTargets } from '@/lib/ranges/target';

function readStored(key: string): RangeTargets {
  try {
    return parseTargets(localStorage.getItem(key));
  } catch {
    return NO_TARGETS;
  }
}

function writeStored(key: string, s: RangeTargets) {
  try {
    const raw = serializeTargets(s);
    if (raw === null) localStorage.removeItem(key);
    else localStorage.setItem(key, raw);
  } catch {
    // localStorage unavailable
  }
}

export function useRangeTargets(workspaceId: number) {
  const key = targetsKey(workspaceId);
  const [state, setState] = useState<{ key: string; stored: RangeTargets }>(() => ({ key, stored: readStored(key) }));
  // another workspace: its own targets
  const current = state.key === key ? state.stored : readStored(key);
  if (state.key !== key) setState({ key, stored: current });
  useEffect(() => writeStored(state.key, state.stored), [state]);
  const setStored = (update: (s: RangeTargets) => RangeTargets) => setState((s) => ({ key: s.key, stored: update(s.stored) }));
  return [current, setStored] as const;
}
