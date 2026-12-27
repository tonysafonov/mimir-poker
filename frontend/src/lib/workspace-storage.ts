/** The active workspace id, remembered across launches (read before React exists, e.g. by the boot prefetch). */
export const WS_STORAGE_KEY = 'ohm_active_workspace_id';

export function getStoredWorkspaceId(): number {
  try {
    const val = localStorage.getItem(WS_STORAGE_KEY);
    if (val) {
      const parsed = parseInt(val, 10);
      if (!isNaN(parsed)) return parsed;
    }
  } catch {
    // localStorage unavailable
  }
  return 1;
}
