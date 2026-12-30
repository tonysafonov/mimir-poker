/** The bridge `electron/preload.js` exposes as `window.electronAPI` (absent in the browser). */
export interface ElectronAPI {
  onMimirReplay?: (callback: (reference: ReplayRef) => void) => () => void;
  platform: string;
  setupStudyClient?: (client: 'codex' | 'claude-desktop' | 'claude-code' | 'cursor') => Promise<string>;
  studyCommand?: () => Promise<string | { reason: 'appimage' } | null>;
  /** process.arch: arm64, x64 (the feedback form's technical info). */
  arch?: string;
  isElectron?: boolean;
  getAppVersion?: () => Promise<string>;
  openDataFolder?: () => Promise<void>;
  onBackupSaved?: (cb: (backup: { file: string; bytes: number }) => void) => () => void;
  /** Manual metadata lookup. null means there is no newer release. */
  checkForUpdates?: () => Promise<ReleaseInfo | null>;
  /** Native folder dialog; the chosen absolute path, or null when cancelled. */
  pickFolder?: (defaultPath?: string) => Promise<string | null>;
  /** Packaged app: the backend's startup phase (the UI boots before the backend listens). */
  getBackendState?: () => Promise<BackendState>;
  /** Subscribe to startup phase changes; returns the unsubscribe function. */
  onBackendState?: (cb: (state: BackendState) => void) => () => void;
  /** Help › Send Feedback… was chosen; returns the unsubscribe function. */
  onOpenFeedback?: (cb: () => void) => () => void;
}

export type ReplayRef = { token: string; workspace_id: number };

export interface ReleaseInfo {
  version: string;
  releaseNotes: string | null;
}

export interface BackendState {
  phase: 'starting' | 'ready' | 'failed';
  /** Epoch ms when the backend was spawned. */
  startedAt: number;
  error: string | null;
}

/** The one place the GitHub repo is named in the frontend and the landing (electron/main.js has
 *  REPO_OWNER / REPO_NAME). */
export const GITHUB_REPO = 'tonysafonov/mimir-poker';
export const REPO_URL = `https://github.com/${GITHUB_REPO}`;
export const RELEASES_URL = `${REPO_URL}/releases`;

export function getElectronAPI(): ElectronAPI | null {
  return (window as unknown as { electronAPI?: ElectronAPI }).electronAPI ?? null;
}

export function releaseUrl(version: string): string {
  return `${RELEASES_URL}/tag/v${encodeURIComponent(version)}`;
}
