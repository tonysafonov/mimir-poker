import { useSyncExternalStore } from 'react';
import { getElectronAPI, type ReleaseInfo } from '@/lib/electron';

// Settings starts the check. Keep the result in memory for the rail and for revisits to Settings.
interface CheckState {
  status: 'idle' | 'checking' | 'checked' | 'failed';
  release: ReleaseInfo | null;
  dismissed: boolean;
}

let state: CheckState = { status: 'idle', release: null, dismissed: false };
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function publish(next: CheckState) {
  state = next;
  listeners.forEach((notify) => notify());
}

export async function checkForUpdates() {
  const check = getElectronAPI()?.checkForUpdates;
  if (!check || state.status === 'checking') return;
  publish({ ...state, status: 'checking' });
  try {
    const release = await check();
    publish({ status: 'checked', release, dismissed: false });
  } catch {
    publish({ ...state, status: 'failed' });
  }
}

export function useUpdateState() {
  const { status, release, dismissed } = useSyncExternalStore(subscribe, () => state);
  return {
    status,
    version: release?.version ?? null,
    releaseNotes: release?.releaseNotes ?? null,
    dismissed,
    dismiss: () => publish({ ...state, dismissed: true }),
  };
}

export type UpdateState = ReturnType<typeof useUpdateState>;
