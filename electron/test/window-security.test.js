const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { guardNavigation, handleFromMainFrame, protectPage } = require('../window-security');

const repo = 'https://github.com/owner/project';

function fakeWindow(url) {
  const webContents = new EventEmitter();
  webContents.isDestroyed = () => false;
  webContents.mainFrame = { url, isDestroyed: () => false };
  webContents.setWindowOpenHandler = (fn) => { webContents.open = fn; };
  return { webContents, isDestroyed: () => false };
}

for (const [mode, isDev, home, other] of [
  ['packaged', false, 'app://ohm', 'http://localhost:4242'],
  ['development', true, 'http://localhost:4242', 'app://ohm'],
]) {
  test(`${mode} IPC accepts only the active window's own main frame at its UI origin`, () => {
    const win = fakeWindow(`${home}/home`);
    const sender = win.webContents;
    const senderFrame = sender.mainFrame;
    let invoke;
    const ipc = { handle: (_channel, fn) => { invoke = fn; } };
    const handle = handleFromMainFrame(ipc, () => win, isDev);
    const calls = [];
    handle('pick-folder', (arg) => { calls.push(arg); return 'chosen'; });
    assert.equal(invoke({ sender, senderFrame }, 'start'), 'chosen');
    for (const event of [
      { sender: fakeWindow(senderFrame.url).webContents, senderFrame },
      { sender, senderFrame: { url: senderFrame.url } },
      { sender, senderFrame: null },
    ]) assert.throws(() => invoke(event), /Untrusted IPC/);
    for (const url of [`${other}/`, `${home}/api/health`, 'about:blank', 'https://example.test']) {
      senderFrame.url = url;
      assert.throws(() => invoke({ sender, senderFrame }), /Untrusted IPC/);
    }
    senderFrame.url = `${home}/home`;
    senderFrame.detached = true;
    assert.throws(() => invoke({ sender, senderFrame }), /Untrusted IPC/);
    senderFrame.detached = false;
    win.isDestroyed = () => true;
    assert.throws(() => invoke({ sender, senderFrame }), /Untrusted IPC/);
    assert.deepEqual(calls, ['start']);
  });

  test(`${mode} navigation allows UI routes and blocks subframes, remote pages and redirects`, () => {
    const win = fakeWindow(home);
    guardNavigation(win, isDev, repo, () => {});
    for (const name of ['will-navigate', 'will-frame-navigate', 'will-redirect']) {
      const blocked = (url, isMainFrame = true) => {
        let cancelled = false;
        win.webContents.emit(name, { url, isMainFrame, preventDefault: () => { cancelled = true; } });
        return cancelled;
      };
      assert.equal(blocked(`${home}/explore/hands?q=a#details`), false);
      assert.equal(blocked(home, false), true);
      for (const url of [
        other, 'http://localhost:4243/', 'http://user@localhost:4242/', 'app://ohm.example.test',
        'app://user@ohm/home', 'app://ohm:1234/home', 'file:///index.html', 'data:text/html,Hello',
        'https://example.test/', `${home}/api`, `${home}/api/health`, 'invalid',
      ]) assert.equal(blocked(url), true, url);
    }
  });
}

test('new windows are denied and only expected links open in the system browser', () => {
  const win = fakeWindow('app://ohm/home');
  const calls = [];
  guardNavigation(win, false, repo, (url) => calls.push(url));
  const allowed = ['https://mimirpoker.com/stats/3bet-btn', 'https://mimirpoker.com/ru/stats/cbet-flop', 'https://mimirpoker.com/docs#mcp', 'https://mimirpoker.com/ru/docs#mcp', `${repo}/releases/tag/v0.2.0`, `${repo}/issues/new?template=bug`, 'https://t.me/project'];
  for (const url of [...allowed, 'https://mimirpoker.com/stats/cbet-flop?data=x',
    'https://mimirpoker.com/ru/stats/abc/123', 'https://mimirpoker.com/stats/bb#x',
    'https://mimirpoker.com/docs?data=x#mcp', 'https://mimirpoker.com/docs#other', 'https://example.test/', 'file:///tmp/app', `${repo}/releases/download/v1/setup.exe`]) {
    assert.deepEqual(win.webContents.open({ url }), { action: 'deny' });
  }
  win.webContents.mainFrame.url = 'https://example.test';
  win.webContents.open({ url: repo });
  assert.deepEqual(calls, allowed);
});

test('the packaged page policy allows local scripts and the feedback endpoint', async () => {
  const response = protectPage(new Response('<html></html>', { headers: { 'content-type': 'text/html' } }));
  const rules = response.headers.get('content-security-policy').split('; ');
  assert.ok(rules.includes("default-src 'none'"));
  assert.ok(rules.includes("script-src 'self'"));
  assert.ok(rules.includes("connect-src 'self' https://mimirpoker.com/api/feedback"));
  assert.ok(rules.includes("frame-ancestors 'none'"));
  assert.equal(response.headers.get('content-type'), 'text/html');
  assert.equal(await response.text(), '<html></html>');
});

test('the preload exposes a manual check only in the main frame, without download or install IPC', () => {
  const source = require('node:fs').readFileSync(require.resolve('../preload'), 'utf8');
  const calls = [];
  const load = (isMainFrame) => {
    let bridge;
    const contextBridge = { exposeInMainWorld: (_name, api) => { bridge = api; } };
    const ipcRenderer = { invoke: (channel) => calls.push(channel) };
    require('node:vm').runInNewContext(source, {
      process: { isMainFrame },
      require: () => ({ contextBridge, ipcRenderer }),
    });
    return bridge;
  };
  assert.equal(load(false), undefined);
  const api = load(true);
  assert.deepEqual(calls, []);
  assert.equal(api.downloadUpdate, undefined);
  assert.equal(api.installUpdate, undefined);
  assert.equal(api.openExternal, undefined);
  api.checkForUpdates();
  assert.deepEqual(calls, ['check-for-updates']);
});
