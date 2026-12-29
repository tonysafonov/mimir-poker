/** Isolated end-to-end check. Starts only our own backend and Vite on two unused ports. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { connectionsSmoke } from './connections-smoke.mjs';
import { studySmoke } from './study-smoke.mjs';
import { chromium } from 'playwright-core';
import { checkLocalPort, worktreePorts } from './dev.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const dir = await mkdtemp(join(tmpdir(), 'mimir-review-'));
const { ui, api } = worktreePorts(dir);
const base = 'http://127.0.0.1:' + ui;
const env = {
  ...process.env, OHM_DATA_DIR: dir, OHM_WORKTREE_API_PORT: String(api),
  MIMIR_BROKER_TOKEN: randomBytes(32).toString('hex'),
  OHM_SESSION_TOKEN: randomBytes(32).toString('hex'), OHM_IMPORT_WORKERS: '2',
};
const evidence = process.env.MIMIR_SCREENSHOTS;
const children = new Set();
function start(command, args, folder) {
  const child = spawn(command, args, { env, cwd: resolve(root, folder), stdio: ['ignore', 'ignore', 'inherit'] });
  children.add(child);
  child.once('exit', () => children.delete(child));
}
let browser;
try {
  await checkLocalPort(ui);
  await checkLocalPort(api);
  const python = process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python';
  start(resolve(root, 'backend/.venv', python), ['-m', 'uvicorn', 'app.main:app',
    '--host', '127.0.0.1', '--port', String(api), '--log-level', 'warning'], 'backend');
  start(process.execPath, [resolve(root, 'frontend/node_modules/vite/bin/vite.js'),
    '--host', '127.0.0.1', '--port', String(ui), '--strictPort'], 'frontend');
  for (let i = 0; i < 120; i++) {
    assert.equal(children.size, 2, 'Could not start isolated preview');
    const r = await fetch('http://127.0.0.1:' + api + '/api/health', {
      headers: { 'X-OHM-Session': env.OHM_SESSION_TOKEN }, signal: AbortSignal.timeout(1500),
    }).catch(() => null);
    await r?.body?.cancel();
    if (r?.ok && await fetch(base, { method: 'HEAD' }).then(res => res.ok, () => false)) break;
    if (i === 119) throw Error('Backend did not become ready');
    await delay(250);
  }
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1440, height: 950 } });
  page.setDefaultTimeout(30000);
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  const button = name => page.getByRole('button', { name, exact: true });
  await page.goto(base);
  await button('Use sample data').waitFor();
  if (evidence) await page.screenshot({ path: join(evidence, 'welcome.png') });
  await button('Use sample data').click();
  await page.locator('a[href="/explore/stats"]').first().waitFor({ state: 'attached', timeout: 90000 });
  await page.waitForFunction(async () => {
    const response = await fetch('/api/workspaces');
    return response.ok && (await response.json()).some(w => w.hand_count === 2000);
  }, null, { polling: 400, timeout: 90000 });
  await page.getByRole('progressbar', { name: 'Winning sessions' }).waitFor({ timeout: 90000 });
  await page.locator('a[href="/explore/stats"]').first().click();
  await page.getByRole('button', { name: /^VPIP ·/ }).click();
  const detail = page.getByRole('region', { name: /^Stat detail: VPIP/ });
  await detail.getByRole('tab', { name: 'Hands' }).click();
  await detail.getByRole('tabpanel', { name: 'Hands' }).waitFor();
  await page.locator('a[href="/explore/hands"]').first().click();
  const hand = page.getByRole('region', { name: 'Hand', exact: true });
  await hand.getByRole('button', { name: 'Mark', exact: true }).click();
  await page.getByRole('switch', { name: 'Not marked' }).click();
  await page.getByRole('switch', { name: 'Marked', checked: true }).waitFor();
  await page.keyboard.press('Escape');
  const note = 'Review this decision';
  await hand.getByRole('textbox', { name: 'Notes' }).fill(note);
  await hand.getByRole('button', { name: 'Save', exact: true }).click();
  await hand.locator('button:disabled').filter({ hasText: /^Save$/ }).waitFor();
  await hand.getByRole('radio', { name: 'Table', exact: true }).click();
  await page.getByLabel('Hand progress').first().waitFor();
  if (evidence) await page.screenshot({ path: join(evidence, 'replay.png') });
  await hand.getByRole('radio', { name: 'Text', exact: true }).click();
  const handsUrl = page.url();
  await page.locator('a[href="/databases"]').first().click();
  const [backup] = await Promise.all([page.waitForEvent('download'), button('Back up').click()]);
  assert.equal(await backup.failure(), null);
  // The browser UI cannot tell if the user saved the download.
  assert.equal(await page.evaluate(() => localStorage.getItem('ohm.lastBackup')), null);
  const restored = await page.request.post(base + '/api/import/database', {
    multipart: { file: { name: 'fictional.duckdb', mimeType: 'application/octet-stream', buffer: await readFile(await backup.path()) } },
  });
  assert.equal(restored.status(), 200);
  await page.goto(handsUrl);
  await hand.getByRole('button', { name: 'Marked', exact: true }).waitFor();
  assert.equal(await hand.getByRole('textbox', { name: 'Notes' }).inputValue(), note);
  await page.evaluate(() => localStorage.setItem('ohm.locale', 'ru'));
  await page.reload();
  assert.equal(await page.getByRole('textbox', { name: 'Заметки', exact: true }).inputValue(), note);
  await studySmoke(page, base, evidence);
  await connectionsSmoke(page, base, evidence, env.MIMIR_BROKER_TOKEN);
  assert.deepEqual(errors, []);
  console.log('Review smoke check passed.');
} finally {
  await browser?.close();
  await Promise.all([...children].map(async child => {
    const exited = once(child, 'exit');
    child.kill();
    await exited;
  }));
  await rm(dir, { recursive: true, force: true });
}
