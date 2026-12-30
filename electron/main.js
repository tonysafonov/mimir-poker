const { app, BrowserWindow, dialog, ipcMain, Menu, net: electronNet, protocol, shell } = require('electron');
const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const net = require('net');
const http = require('http');
const { pathToFileURL } = require('url');
const { chooseUserDataDir, devDataDir } = require('./user-data');
const { watchBackupDownloads } = require('./backup-download');
const { checkForUpdates } = require('./github-release');
const { APP_ORIGIN, DEV_ORIGIN, guardNavigation, handleFromMainFrame, protectPage, trustedContents } = require('./window-security');
const { attachHistoryNavigation } = require('./history-nav');
const { menuTemplate } = require('./app-menu');

// Logging must never take the app down: when whatever launched it is gone (a closed terminal, a
// finished script), writing to stdout/stderr fails with EPIPE, and an unhandled stream error
// becomes an "Uncaught Exception" dialog.
for (const stream of [process.stdout, process.stderr]) {
  stream?.on?.('error', () => {});
}

const isMac = process.platform === 'darwin';
const REPO_OWNER = 'tonysafonov';
const REPO_NAME = 'mimir-poker';
const REPO_URL = `https://github.com/${REPO_OWNER}/${REPO_NAME}`;
const RELEASE_API = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/releases/latest`;

let backendProcess = null;
let backendPort = null;
let mainWindow = null;
let quitting = false; // the backend shutdown on quit is in progress
let appQuitting = false; // any quit has begun: a backend exit is expected, not a startup error

// Lets only this Electron process call POST /api/shutdown
const apiToken = crypto.randomBytes(32).toString('hex');
const brokerToken = crypto.randomBytes(32).toString('hex');
let stopBroker = null;
const shutdownToken = crypto.randomBytes(32).toString('hex');
// How long to wait for the backend to checkpoint and exit before killing it
const BACKEND_SHUTDOWN_TIMEOUT_MS = 15000;
// A start this slow gets a "keep waiting or quit" prompt. Migrations or a WAL replay on a big DB
// can legitimately take minutes, so it never fails on its own while the process is alive.
const BACKEND_SLOW_START_MS = 3 * 60 * 1000;
// Readiness comes from uvicorn's own log line; if that line never shows up (log format change),
// /api/health polling after this delay still finds the backend.
const HEALTH_FALLBACK_AFTER_MS = 2000;
const HEALTH_POLL_MS = 250;
const BACKEND_LOG_LINES = 30;

const isDev = !app.isPackaged;

// Open Holdem Manager -> Mimir Poker moved userData (it follows the app name). Must run before the
// backend spawn below reads it: an existing install keeps its data folder, settings and caches.
{
  const current = app.getPath('userData');
  const { dir, legacy } = chooseUserDataDir(current, app.getPath('appData'));
  if (legacy) app.setPath('userData', dir);
  console.log(legacy ? `userData: legacy folder ${dir} (no data in ${current})` : `userData: ${dir}`);
}

// Packaged mode serves the UI from app://ohm (one fixed origin, so localStorage, IndexedDB and
// Chromium's code cache survive restarts; a random-port http origin lost them on every launch).
// The scheme must be registered before 'ready'. Dev keeps loading Vite on :4242.
if (!isDev) {
  protocol.registerSchemesAsPrivileged([{
    scheme: 'app',
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true },
  }]);
}

function findFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
    server.on('error', reject);
  });
}

function getResourcePath(...parts) {
  if (isDev) {
    return path.join(__dirname, '..', ...parts);
  }
  return path.join(process.resourcesPath, ...parts);
}

// Open the same folder as the backend. Packaged builds set OHM_DATA_DIR themselves.
function getDataDir() {
  if (isDev) return devDataDir(process.env.OHM_DATA_DIR);
  return path.join(app.getPath('userData'), 'data');
}

// --- Backend process ---
// Packaged mode spawns the backend while this script loads, before Electron is ready: its
// Python imports (~0.5 s) run in parallel with Electron's own start and the renderer's boot.
// The renderer gets the startup phase over IPC ('backend-state') to show progress.

let backendState = { phase: isDev ? 'ready' : 'starting', startedAt: Date.now(), error: null };
const backendLog = [];

function setBackendState(patch) {
  backendState = { ...backendState, ...patch };
  trustedContents(mainWindow, isDev)?.send('backend-state', backendState);
}

function rememberBackendLine(line) {
  backendLog.push(line);
  if (backendLog.length > BACKEND_LOG_LINES) backendLog.shift();
}

// Calls onLine once per complete line, however the stream splits its chunks.
function lineSplitter(onLine) {
  let pending = '';
  return (chunk) => {
    pending += chunk.toString();
    let nl;
    while ((nl = pending.indexOf('\n')) >= 0) {
      const line = pending.slice(0, nl).replace(/\r$/, '');
      pending = pending.slice(nl + 1);
      if (line) onLine(line);
    }
  };
}

function healthOk(port) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/api/health', headers: { 'X-OHM-Session': apiToken }, timeout: 1000 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

/**
 * Spawn the backend on a free port. Resolves with the port once it accepts connections; rejects
 * if the process can't start or exits before that. A slow start only prompts (onSlow), it never
 * rejects while the process is alive.
 */
function startBackend(onSlow) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let healthTimer = null;
    let slowTimer = null;

    const settle = (err, port) => {
      if (settled) return;
      settled = true;
      clearTimeout(healthTimer);
      clearTimeout(slowTimer);
      if (err) reject(err);
      else resolve(port);
    };

    findFreePort().then((port) => {
      const backendExe = process.platform === 'win32'
        ? getResourcePath('backend', 'ohm-backend.exe')
        : getResourcePath('backend', 'ohm-backend');

      const env = {
        ...process.env,
        OHM_DATA_DIR: getDataDir(),
        OHM_SESSION_TOKEN: apiToken,
        OHM_DESKTOP_PORT: String(port),
        OHM_SHUTDOWN_TOKEN: shutdownToken,
        MIMIR_BROKER_TOKEN: brokerToken,
        // Part of the data fingerprint the persisted query cache is keyed by (app/data_version.py)
        OHM_APP_VERSION: app.getVersion(),
      };

      backendPort = port;
      backendProcess = spawn(backendExe, ['--port', String(port)], {
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
        // No console window per process on Windows (the backend, and later its import workers)
        windowsHide: true,
      });

      const onLine = (log) => lineSplitter((line) => {
        log(`[backend] ${line}`);
        rememberBackendLine(line);
        if (line.includes('Uvicorn running on')) settle(null, port);
      });
      backendProcess.stdout.on('data', onLine(console.log));
      backendProcess.stderr.on('data', onLine(console.error));

      backendProcess.on('error', (err) => {
        settle(new Error(`Failed to start the backend: ${err.message}`));
      });

      backendProcess.on('exit', (code, signal) => {
        if (code !== 0 && code !== null) {
          console.error(`Backend exited with code ${code}`);
        }
        backendProcess = null;
        // The exception line of the traceback says why (e.g. another process holds the DB file)
        const cause = backendLog.findLast((line) => /(Error|Exception):/.test(line));
        settle(new Error(`The backend stopped during startup (${signal || `exit code ${code}`})`
          + (cause ? `: ${cause.replace(/^\S*?(\w+(Error|Exception):)/, '$1').slice(0, 300)}` : '.')));
      });

      const poll = async () => {
        if (settled) return;
        if (await healthOk(port)) settle(null, port);
        else if (!settled) healthTimer = setTimeout(poll, HEALTH_POLL_MS);
      };
      healthTimer = setTimeout(poll, HEALTH_FALLBACK_AFTER_MS);

      const armSlowTimer = () => {
        slowTimer = setTimeout(async () => {
          if (settled) return;
          if (await onSlow() && !settled) armSlowTimer();
        }, BACKEND_SLOW_START_MS);
      };
      armSlowTimer();
    }).catch((err) => settle(new Error(`No free port for the backend: ${err.message}`)));
  });
}

// Started at load time (packaged only); the API proxy and the window wait on this.
let backendReadyAbort = null;
const backendReady = isDev ? Promise.resolve(4243) : startBackend(promptSlowBackend);
backendReady.then(
  () => setBackendState({ phase: 'ready' }),
  (err) => {
    setBackendState({ phase: 'failed', error: err.message });
    app.whenReady().then(() => showBackendError(err));
  },
);
// Keeps an early failure from being reported as an unhandled rejection before 'ready'
backendReady.catch(() => {});

/** Asked after BACKEND_SLOW_START_MS: true = keep waiting. Closes itself if the backend gets ready. */
async function promptSlowBackend() {
  await app.whenReady();
  backendReadyAbort = new AbortController();
  const minutes = Math.round((Date.now() - backendState.startedAt) / 60000);
  const { response } = await dialog.showMessageBox(mainWindow || undefined, {
    type: 'warning',
    title: 'Mimir Poker',
    message: 'The database is taking unusually long to start',
    detail: `It has been starting for ${minutes} minutes. A large database, or the first start `
      + 'after an update, can take a while.\n\nLast backend output:\n'
      + backendLog.slice(-10).join('\n'),
    buttons: ['Keep waiting', 'Quit'],
    defaultId: 0,
    cancelId: 0,
    signal: backendReadyAbort.signal,
  });
  backendReadyAbort = null;
  if (response === 1 && backendState.phase === 'starting') {
    app.quit();
    return false;
  }
  return true;
}
backendReady.then(() => backendReadyAbort && backendReadyAbort.abort(), () => {});

async function showBackendError(err) {
  console.error('Startup error:', err);
  if (appQuitting) return;
  const { response } = await dialog.showMessageBox(mainWindow || undefined, {
    type: 'error',
    title: 'Mimir Poker - Startup Error',
    message: 'The backend could not start',
    detail: `${err.message}\n\nLast backend output:\n${backendLog.slice(-15).join('\n') || '(none)'}`,
    buttons: ['Restart', 'Quit'],
    defaultId: 0,
    cancelId: 1,
  });
  if (response === 0) app.relaunch();
  app.quit();
}

// --- app://ohm: the built UI from disk, /api/* proxied to the backend ---

const FRONTEND_DIR = getResourcePath('frontend');

function textResponse(status, text) {
  return new Response(text, { status, headers: { 'content-type': 'text/plain; charset=utf-8' } });
}

async function isFile(file) {
  try {
    return (await fs.promises.stat(file)).isFile();
  } catch {
    return false;
  }
}

async function serveFrontend(pathname) {
  let rel;
  try {
    rel = decodeURIComponent(pathname);
  } catch {
    return textResponse(400, 'Bad request');
  }
  const file = path.join(FRONTEND_DIR, rel);
  if (file !== FRONTEND_DIR && !file.startsWith(FRONTEND_DIR + path.sep)) return textResponse(404, 'Not found');
  // A missing hashed asset is a real 404. Other missing paths are client-side routes.
  const found = await isFile(file);
  if (!found && rel.startsWith('/assets/')) return textResponse(404, 'Not found');
  const source = found ? file : path.join(FRONTEND_DIR, 'index.html');
  const response = await electronNet.fetch(pathToFileURL(source).toString());
  return protectPage(response);
}

// Requests made before the backend listens wait here, so the UI boots in parallel with it.
// Method, headers and body pass through; the body streams (multipart uploads), and so does the
// response (NDJSON import progress, file downloads).
async function proxyToBackend(request, url) {
  let port;
  try {
    port = await backendReady;
  } catch (err) {
    return textResponse(503, `Backend unavailable: ${err.message}`);
  }
  const headers = new Headers(request.headers);
  headers.delete('X-OHM-Shutdown-Token');
  headers.delete('X-Mimir-Broker');
  headers.set('X-OHM-Session', apiToken);
  // Only this fixed loopback destination may receive the per-launch credential.
  const init = { method: request.method, headers, redirect: 'error' };
  if (request.method !== 'GET' && request.method !== 'HEAD' && request.body) {
    init.body = request.body;
    init.duplex = 'half';
  }
  try {
    return await electronNet.fetch(`http://127.0.0.1:${port}${url.pathname}${url.search}`, init);
  } catch (err) {
    return textResponse(502, `Backend unreachable: ${err.message}`);
  }
}

function handleAppRequest(request) {
  const url = new URL(request.url);
  if (url.protocol !== 'app:' || url.host !== 'ohm') return textResponse(404, 'Not found');
  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return proxyToBackend(request, url);
  return serveFrontend(url.pathname);
}

function createWindow(url) {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    title: 'Mimir Poker',
    backgroundColor: '#050c14',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });

  guardNavigation(mainWindow, isDev, REPO_URL, (link) => shell.openExternal(link));
  watchBackupDownloads(mainWindow, isDev);
  mainWindow.loadURL(url);

  // Mouse side buttons (Windows, Linux) and three-finger swipes (macOS): Back / Forward in the page
  attachHistoryNavigation(mainWindow);

  if (isDev) {
    mainWindow.webContents.openDevTools();
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function requestBackendShutdown() {
  return new Promise((resolve) => {
    const req = http.request({
      host: '127.0.0.1',
      port: backendPort,
      path: '/api/shutdown',
      method: 'POST',
      headers: { 'X-OHM-Session': apiToken, 'X-OHM-Shutdown-Token': shutdownToken },
      timeout: 2000,
    }, (res) => {
      res.resume();
      resolve();
    });
    req.on('error', resolve);
    req.on('timeout', () => {
      req.destroy();
      resolve();
    });
    req.end();
  });
}

// Ask the backend to exit cleanly so DuckDB checkpoints and closes. Killing it
// outright (TerminateProcess on Windows) can leave a WAL that fails to replay,
// and then the app never starts again. Kill only if it doesn't exit in time.
// A backend that is still starting has no HTTP server to ask: it is killed, as the old
// startup-failure path did.
function stopBackend() {
  const child = backendProcess;
  if (!child || child.exitCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      console.error('Backend did not exit in time, killing it');
      child.kill();
      resolve();
    }, BACKEND_SHUTDOWN_TIMEOUT_MS);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    if (backendState.phase === 'ready') requestBackendShutdown();
    else child.kill();
  });
}

// --- IPC handlers ---

const handle = handleFromMainFrame(ipcMain, () => mainWindow, isDev);
handle('get-app-version', () => app.getVersion());

// Settings is the only trigger. Installation stays outside the app until builds can be verified.
handle('check-for-updates', () => checkForUpdates(RELEASE_API, app.getVersion()));

// Native folder picker for auto-import folders. The renderer may suggest a start folder; it only
// gets back the path the user chose (or null).
handle('pick-folder', async (defaultPath) => {
  const options = { properties: ['openDirectory'] };
  if (typeof defaultPath === 'string' && defaultPath) options.defaultPath = defaultPath;
  const result = await dialog.showOpenDialog(mainWindow, options);
  return result.canceled || result.filePaths.length === 0 ? null : result.filePaths[0];
});

// Opens the app's own data folder; the renderer never supplies a path.
handle('open-data-folder', async () => {
  const dir = getDataDir();
  try { fs.mkdirSync(dir, { recursive: true }); } catch (_e) { /* ignore */ }
  await shell.openPath(dir);
});

// Startup phase of the backend ('starting' | 'ready' | 'failed'), for the renderer's progress notice
handle('get-backend-state', () => backendState);

const studyBroker = isDev ? Promise.resolve(null) : backendReady.then(async port => {
  const { studyCommand, startBroker, backendRequest } = require('./study-broker');
  const command = studyCommand(process.resourcesPath);
  if (typeof command !== 'string') return command;
  const close = await startBroker(backendRequest(port, apiToken, brokerToken), undefined, ref => {
    const contents = trustedContents(mainWindow, isDev);
    if (!contents || contents.isLoadingMainFrame() || appQuitting) return false;
    contents.send('mimir-replay', ref);
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    return true;
  });
  if (appQuitting) { close(); return null; }
  stopBroker = close;
  return command;
}).catch(() => { console.warn('Study connections unavailable'); return null; });
handle('study-command', () => studyBroker);

const setupClient = require('./client-setup').clientSetup({
  request: (operation, body) => require('./study-broker').backendRequest(backendPort, apiToken, brokerToken)(operation, body),
});
handle('setup-study-client', async client => {
  if (isDev || typeof await studyBroker !== 'string') return 'unavailable';
  return setupClient(client);
});

app.whenReady().then(() => {
  if (!isDev) protocol.handle('app', handleAppRequest);
  // Dev: the Vite dev server should already be running (make electron-dev). Packaged: the UI
  // boots from disk right away; its API calls wait in the proxy until the backend listens.
  createWindow(isDev ? DEV_ORIGIN : `${APP_ORIGIN}/`);
  Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate({
    isMac,
    repoUrl: REPO_URL,
    openFeedback: () => {
      if (!mainWindow) return;
      mainWindow.show();
      trustedContents(mainWindow, isDev)?.send('open-feedback');
    },
    openUrl: (url) => shell.openExternal(url),
  })));
});

app.on('window-all-closed', () => {
  app.quit();
});

app.on('before-quit', (event) => {
  appQuitting = true;
  stopBroker?.();
  stopBroker = null;
  if (quitting || !backendProcess) return;
  // Hold the quit until the backend has shut down, then quit for real
  event.preventDefault();
  quitting = true;
  stopBackend().finally(() => app.quit());
});

// macOS: re-create window when dock icon clicked
app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0 && !isDev) {
    // Would need to track the port — for now just quit+relaunch
  }
});
