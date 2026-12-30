// The same origin policy applies to page navigation and every call into the preload bridge.
// URL.origin alone is "null" for custom schemes in Node, so compare protocol and host explicitly.
const APP_ORIGIN = 'app://ohm';
const DEV_ORIGIN = 'http://localhost:4242';

function isAppPage(value, isDev) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return !url.username && !url.password
    && `${url.protocol}//${url.host}` === (isDev ? DEV_ORIGIN : APP_ORIGIN)
    && url.pathname !== '/api' && !url.pathname.startsWith('/api/');
}

function trustedContents(win, isDev) {
  if (!win || win.isDestroyed()) return null;
  const contents = win.webContents;
  if (contents.isDestroyed()) return null;
  const frame = contents.mainFrame;
  if (frame.isDestroyed() || frame.detached || !isAppPage(frame.url, isDev)) return null;
  return contents;
}

function handleFromMainFrame(ipcMain, getWindow, isDev) {
  return (channel, handler) => {
    ipcMain.handle(channel, (event, ...args) => {
      const contents = trustedContents(getWindow(), isDev);
      if (!contents || event.sender !== contents || event.senderFrame !== contents.mainFrame) {
        throw new Error('Untrusted IPC sender');
      }
      return handler(...args);
    });
  };
}

// Only destinations linked from the UI. A release description never supplies a URL.
function externalLink(value, repoUrl) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
  const page = url.origin + url.pathname;
  if (url.origin === 'https://mimirpoker.com' && !url.search && !url.hash
    && /^\/(?:ru\/)?stats\/[a-z0-9]+(?:-[a-z0-9]+)*$/.test(url.pathname)) return url.href;
  const tagPrefix = `${repoUrl}/releases/tag/`;
  if ((page === 'https://mimirpoker.com/docs' || page === 'https://mimirpoker.com/ru/docs')
    && !url.search && url.hash === '#mcp') return url.href;
  if (page === repoUrl || page === `${repoUrl}/issues` || page === `${repoUrl}/issues/new`
    || page === `${repoUrl}/releases`
    || (page.startsWith(tagPrefix) && /^v\d+\.\d+\.\d+$/.test(page.slice(tagPrefix.length)))
    || page === 'https://ggpoker.com/network/security-ecology-policy/'
    || page === 'https://www.pokerstars.com/poker/room/prohibited/'
    || url.host === 't.me') return url.href;
  return null;
}

function guardNavigation(win, isDev, repoUrl, openExternal) {
  const contents = win.webContents;
  const guard = (event) => {
    if (!event.isMainFrame || !isAppPage(event.url, isDev)) event.preventDefault();
  };
  contents.on('will-frame-navigate', guard);
  contents.on('will-navigate', guard);
  contents.on('will-redirect', guard);
  contents.setWindowOpenHandler(({ url }) => {
    const link = externalLink(url, repoUrl);
    if (link && trustedContents(win, isDev)) openExternal(link);
    return { action: 'deny' };
  });
}

// Production only. React and Radix use inline styles for geometry. The feedback form is
// the renderer's only remote request. Release metadata is fetched by the main process.
const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  "img-src 'self' data: blob:",
  "connect-src 'self' https://mimirpoker.com/api/feedback",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

function protectPage(response) {
  const headers = new Headers(response.headers);
  headers.set('Content-Security-Policy', CSP);
  headers.set('X-Content-Type-Options', 'nosniff');
  return new Response(response.body, { status: response.status, headers });
}

module.exports = { APP_ORIGIN, DEV_ORIGIN, guardNavigation, handleFromMainFrame, protectPage, trustedContents };
