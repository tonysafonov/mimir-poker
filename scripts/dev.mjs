/** Start exactly the local processes we own. Never kill a listener to free its port. */
import { createHash, randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import net from 'node:net';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

const root = fileURLToPath(new URL('../', import.meta.url));
const win = process.platform === 'win32';

export async function checkPort(port, host) {
  const probe = net.createServer();
  try {
    probe.listen({ port, host, exclusive: true });
    await once(probe, 'listening');
  } catch (err) {
    if (err.code === 'EADDRINUSE') {
      throw new Error(`Port ${port} is in use. Stop its owner manually or close your other dev session.`);
    }
    throw err;
  } finally {
    if (probe.listening) await new Promise(done => probe.close(done));
  }
}

// A browser and Node can resolve localhost in different orders. Refuse an
// existing listener on either loopback, even if Vite could bind the other.
export async function checkLocalPort(port) {
  await checkPort(port, '127.0.0.1');
  try {
    await checkPort(port, '::1');
  } catch (err) {
    if (!['EADDRNOTAVAIL', 'EAFNOSUPPORT'].includes(err.code)) throw err;
  }
}

// Stable per checkout so the browser keeps its local UI state between previews.
export function worktreePorts(dir) {
  const slot = createHash('sha256').update(dir).digest().readUInt16BE() % 10000;
  const ui = 12000 + slot * 2;
  return { ui, api: ui + 1 };
}

async function main() {
  const parallel = process.argv.includes('--worktree');
  if (parallel && process.argv.includes('--electron')) {
    throw new Error('Worktree previews run in a browser. Start Electron with make electron-dev.');
  }
  const { ui, api } = parallel ? worktreePorts(root) : { ui: 4242, api: 4243 };
  const children = new Set();
  const env = { ...process.env, OHM_SESSION_TOKEN: randomBytes(32).toString('hex') };
  let stopped = false;
  function stop(code) {
    if (stopped) return;
    stopped = true;
    process.exitCode = code;
    for (const child of children) child.kill('SIGTERM');
  }
  function start(cmd, args, cwd) {
    const proc = spawn(cmd, args, { cwd, stdio: 'inherit', env });
    children.add(proc);
    proc.once('error', err => { children.delete(proc); console.error(err.message); stop(1); });
    proc.once('exit', (code, signal) => {
      children.delete(proc);
      stop(code ?? (signal ? 1 : 0));
    });
  }
  await checkLocalPort(api);
  await checkLocalPort(ui);
  delete env.OHM_WORKTREE_API_PORT;
  if (parallel) {
    env.OHM_WORKTREE_API_PORT = String(api);
    env.OHM_DATA_DIR = resolve(root, 'data/codex-sample');
    console.log(`Worktree preview: http://localhost:${ui} (API ${api})`);
  }
  // Resolve the executable before starting either server. An incomplete
  // Electron install can throw or block while downloading the binary.
  const electron = process.argv.includes('--electron') ? (await import('electron')).default : null;
  process.once('SIGINT', () => stop(0));
  process.once('SIGTERM', () => stop(0));
  process.once('SIGHUP', () => stop(0));
  const python = win ? 'Scripts/python.exe' : 'bin/python';
  // Windows terminates the reloader without signalling its server process.
  const reload = win ? [] : ['--reload'];
  try {
    start(resolve(root, 'backend/.venv', python),
      ['-m', 'uvicorn', 'app.main:app', ...reload, '--host', '127.0.0.1', '--port', String(api)], resolve(root, 'backend'));
    start(process.execPath, [resolve(root, 'frontend/node_modules/vite/bin/vite.js'),
      '--host', 'localhost', '--port', String(ui), '--strictPort'], resolve(root, 'frontend'));
    if (!electron) return;
    for (let i = 0; i < 150 && !stopped; i++) {
      const r = await fetch(`http://localhost:${ui}/`, {
        signal: AbortSignal.timeout(500), redirect: 'error',
      }).catch(() => null);
      await r?.body?.cancel();
      if (r?.ok && !stopped) {
        start(electron, ['.'], root);
        return;
      }
      await sleep(200);
    }
    if (!stopped) throw new Error('Timed out waiting for Vite.');
  } catch (err) {
    stop(1);
    throw err;
  }
}
if (import.meta.main ?? (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))) {
  main().catch(err => { console.error(err.message); process.exitCode = 1; });
}
