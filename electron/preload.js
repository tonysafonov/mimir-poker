const { contextBridge, ipcRenderer } = require('electron');

if (process.isMainFrame) contextBridge.exposeInMainWorld('electronAPI', {
  platform: process.platform,
  arch: process.arch,
  isElectron: true,

  onMimirReplay: callback => {
    const listener = (_event, ref) => callback(ref);
    ipcRenderer.on('mimir-replay', listener);
    return () => ipcRenderer.removeListener('mimir-replay', listener);
  },
  studyCommand: () => ipcRenderer.invoke('study-command'),
  setupStudyClient: client => ipcRenderer.invoke('setup-study-client', client),

  // App info
  getAppVersion: () => ipcRenderer.invoke('get-app-version'),
  openDataFolder: () => ipcRenderer.invoke('open-data-folder'),
  pickFolder: (defaultPath) => ipcRenderer.invoke('pick-folder', defaultPath),
  onBackupSaved: (callback) => {
    const listener = (_event, backup) => callback(backup);
    ipcRenderer.on('backup-saved', listener);
    return () => ipcRenderer.removeListener('backup-saved', listener);
  },

  // Backend startup phase: { phase: 'starting' | 'ready' | 'failed', startedAt, error }.
  // The UI boots before the backend listens; this drives the "starting" notice.
  getBackendState: () => ipcRenderer.invoke('get-backend-state'),
  onBackendState: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('backend-state', listener);
    return () => ipcRenderer.removeListener('backend-state', listener);
  },

  // Help › Send Feedback… (the app menu): opens the feedback window
  onOpenFeedback: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('open-feedback', listener);
    return () => ipcRenderer.removeListener('open-feedback', listener);
  },

  checkForUpdates: () => ipcRenderer.invoke('check-for-updates'),
});
