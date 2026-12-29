/** Use the production Electron broker and a disposable backend. No app profile, credentials or real hands. */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { createInterface } from 'node:readline';
import { startBroker, backendRequest } from '../electron/study-broker.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const venv = join(root, 'backend/.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
// The release build uses setup-python on PATH. Only the SDK needs Python with a frozen backend.
const python = process.argv[2] && !existsSync(venv) ? 'python' : venv;
// macOS TMPDIR often exceeds the Unix socket path limit before the socket name.
const home = await mkdtemp(join(process.platform === 'darwin' ? '/tmp' : tmpdir(), 'mp-'));
const session = randomBytes(32).toString('hex');
const key = randomBytes(32).toString('hex');
const probe = createServer().listen(0, '127.0.0.1');
await once(probe, 'listening');
const port = probe.address().port;
await new Promise(resolve => probe.close(resolve));
const executable = process.argv[2] ? resolve(process.argv[2]) : python;
const prefix = process.argv[2] ? [] : [join(root, 'backend/run_server.py')];
const backend = spawn(executable, [...prefix, '--port', String(port)], {
  env: { ...process.env, OHM_DATA_DIR: join(home, 'db'), OHM_SESSION_TOKEN: session,
    MIMIR_BROKER_TOKEN: key, OHM_DESKTOP_PORT: String(port) },
  stdio: ['ignore', 'ignore', 'inherit'],
});
const clientEnv = { ...process.env, HOME: home, USERPROFILE: home, PYTHONPATH: join(root, 'sdk/python') };
delete clientEnv.OHM_SESSION_TOKEN;
delete clientEnv.MIMIR_BROKER_TOKEN;
const guests = new Set();
function guest(cmd, args) {
  const child = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'inherit'], env: clientEnv });
  guests.add(child);
  child.on('exit', () => guests.delete(child));
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  return {
    write(value) { child.stdin.write(JSON.stringify(value) + '\n'); },
    async read() {
      const line = await lines.next();
      assert(!line.done, 'Helper exited before replying');
      return JSON.parse(line.value);
    },
    async close() {
      child.stdin.end();
      const [exit] = await once(child, 'exit');
      assert.equal(exit, 0);
    },
  };
}
async function desktop(path, body) {
  const res = await fetch('http://127.0.0.1:' + port + '/api/' + path, {
    headers: { 'Content-Type': 'application/json', 'X-OHM-Session': session },
    method: body ? 'POST' : 'GET', body: JSON.stringify(body), signal: AbortSignal.timeout(15000),
  });
  assert(res.ok, path + ' HTTP ' + res.status);
  return res.json();
}
let stop;
const deadline = setTimeout(() => {
  for (const child of guests) child.kill();
  backend.kill();
  throw Error('Broker smoke test timed out');
}, 90000);
try {
  for (let n = 0; n < 120; n++) {
    assert.equal(backend.exitCode, null);
    if (await desktop('health').catch(() => false)) break;
    await delay(250);
  }
  const { imported } = await desktop('study/v1/sample?workspace_id=1', {});
  assert.equal(imported, 700);
  stop = await startBroker(backendRequest(port, session, key), home);
  async function approve(message, remember = false) {
    const { result: waiting } = await desktop('platform/v1/status?workspace_id=1');
    assert.equal(waiting.state, 'waiting');
    assert(message.includes(waiting.code));
    if (remember) assert.equal(waiting.can_remember, true);
    const { result } = await desktop('platform/v1/preview-database', { workspace_id: 1, session_type: 'cash' });
    const approval = await desktop('platform/v1/approve', {
      workspace_id: 1, code: waiting.code, preview: result.preview, analytics_confirmed: true, remember_codex: remember,
    });
    assert.ok(approval.result);
  }
  clientEnv.MIMIR_CODEX_KEY = randomBytes(32).toString('hex');
  let mcp = guest(executable, [...prefix, 'mcp']);
  let id = 0;
  async function rpc(method, params) {
    mcp.write({ id: ++id, jsonrpc: '2.0', method, params });
    const response = await mcp.read();
    assert.equal(response.id, id);
    assert(!response.error);
    return response.result;
  }
  const tool = (name, args = {}) => rpc('tools/call', { name, arguments: args });
  async function initialize() {
    await rpc('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'smoke', version: '1' } });
    mcp.write({ jsonrpc: '2.0', method: 'notifications/initialized' });
  }
  await initialize();
  const tools = (await rpc('tools/list', {})).tools.map(t => t.name);
  assert.deepEqual(tools.sort(), ['connect', 'describe', 'query']);
  const first = await tool('connect');
  assert(first.isError);
  await approve(first.content[0].text);
  assert.equal((await tool('connect')).structuredContent.session_type, 'cash');
  const catalog = (await tool('describe')).structuredContent;
  assert(catalog.tables.some(t => t.name === 'decisions'));
  const detail = (await tool('describe', { table: 'decisions' })).structuredContent;
  assert(detail.tables[0].columns.some(c => c.name === 'bet_pct_pot'));
  const query = sql => tool('query', { sql });
  const count = 'SELECT count(*) AS hands FROM hands';
  assert.deepEqual((await query(count)).structuredContent.rows, [[700]]);
  const stats = await query(`
    WITH decisions_by_hand AS (
      SELECT hand_id, count(*) AS n FROM decisions WHERE street = 'preflop' GROUP BY hand_id
    )
    SELECT count(*), min(n) FROM decisions_by_hand
  `);
  assert.equal(stats.structuredContent?.rows[0][0], 700, stats.content[0].text);
  assert(stats.structuredContent.rows[0][1] > 0);
  assert.equal(stats.structuredContent.truncated, false);
  assert((await query('SELECT raw_text FROM hands')).isError);
  assert((await query('DELETE FROM hands')).isError);
  await desktop('platform/v1/stop', {});
  const errorCode = reply => JSON.parse(reply.content[0].text).code;
  assert.equal(errorCode(await query(count)), 'access_ended');
  const pending = await tool('connect');
  assert.equal(errorCode(pending), 'approval_required');
  await approve(pending.content[0].text, true);
  assert.equal((await tool('connect')).structuredContent.expires_at, 0);
  const original = mcp;
  mcp = guest(executable, [...prefix, 'mcp']);
  await initialize();
  assert.equal((await tool('connect')).structuredContent.expires_at, 0);
  assert.deepEqual((await query(count)).structuredContent.rows, [[700]]);
  const second = mcp;
  mcp = original;
  assert.deepEqual((await query(count)).structuredContent.rows, [[700]]);
  await desktop('platform/v1/revoke-codex', {});
  assert.equal(errorCode(await query(count)), 'access_ended');
  await original.close();
  mcp = second;
  assert.equal(errorCode(await tool('connect')), 'access_ended');
  await mcp.close();

  // A fresh connection requires a separate grant. Run the actual Python SDK over JSONL.
  const source = [
    'from mimir_poker import Client, MimirError', 'import json, sys',
    'with Client(sys.argv[1:]) as c:',
    '    try: c.connect()',
    '    except MimirError as e: print(json.dumps(str(e)), flush=True)',
    '    input()',
    '    assert c.connect()["connected"]',
    '    assert c.describe("hands")["tables"][0]["columns"]',
    '    print(json.dumps(c.query("SELECT count(*) FROM hands")["rows"]), flush=True)',
    '    input()',
  ].join('\n');
  const sdk = guest(python, ['-c', source, executable, ...prefix]);
  await approve(await sdk.read());
  sdk.write(true);
  assert.deepEqual(await sdk.read(), [[700]]);
  sdk.write(true);
  await sdk.close();
  console.log('Desktop, local broker, MCP and Python SDK agree. Revocation verified.');
} finally {
  clearTimeout(deadline);
  for (const child of guests) child.kill();
  stop?.();
  if (backend.exitCode === null && backend.signalCode === null) {
    const exited = once(backend, 'exit');
    backend.kill();
    await exited;
  }
  await rm(home, { recursive: true, force: true });
}
