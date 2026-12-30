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
  let received;
  stop = await startBroker(backendRequest(port, session, key), home, ref => {
    received = ref;
    return true;
  });
  async function setServer(enabled) {
    const { result } = await desktop('platform/v1/switch', { workspace_id: 1, enabled });
    assert.equal(result.enabled, enabled);
  }
  const errorCode = reply => JSON.parse(reply.content[0].text).code;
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
  assert.deepEqual(tools.sort(), ['connect', 'describe', 'query', 'show']);
  const { resources } = await rpc('resources/list', {});
  const { contents } = await rpc('resources/read', { uri: resources[0].uri });
  assert.equal(contents[0].mimeType, 'text/html;profile=mcp-app');
  assert(contents[0].text.includes('ui/notifications/tool-result'));
  const first = await tool('connect');
  assert.equal(errorCode(first), 'mcp_disabled');
  await setServer(true);
  assert.equal((await tool('connect')).structuredContent.session_type, 'cash');
  const catalog = (await tool('describe')).structuredContent;
  assert(catalog.tables.some(t => t.name === 'decisions'));
  const detail = (await tool('describe', { table: 'decisions' })).structuredContent;
  assert(detail.tables[0].columns.some(c => c.name === 'bet_pct_pot'));
  const query = sql => tool('query', { sql });
  const count = 'SELECT count(*) AS hands FROM hands';
  assert.deepEqual((await query(count)).structuredContent.rows, [[700]]);
  const target = await query("SELECT hand_id, action_index FROM decisions WHERE is_hero AND street='flop' AND facing_action='bet' ORDER BY hand_id LIMIT 1");
  const [hand_id, before_action] = target.structuredContent.rows[0];
  const args = { hand_id, before_action, mode: 'quiz' };
  const inline = await tool('show', { ...args, surface: 'inline' });
  assert.equal(received, undefined);
  assert.equal(inline.structuredContent.board.length, 3);
  const view = inline._meta['mimir/replay'];
  assert(view.quiz && view.hand.actions.length === before_action - 1 && view.hand.id === '');
  assert(!JSON.stringify(inline.content).includes(view.token));
  assert(!JSON.stringify(inline.structuredContent).includes('won_bb'));
  if (process.env.MIMIR_TEST_INLINE) {
    const { checkInline } = await import('./inline-replay-smoke.mjs');
    await checkInline(contents[0].text, inline, tool);
  }
  const replay = await tool('show', args);
  assert(received.token && !JSON.stringify(replay).includes(received.token));
  assert.deepEqual(replay.structuredContent, { ...inline.structuredContent, surface: 'desktop' });
  const quiz = (await desktop('platform/v1/replay', received)).result;
  assert(quiz.quiz && quiz.hand.actions.length === before_action - 1);
  assert.equal(quiz.hand.actions.at(-1).action, 'bet');
  const revealed = (await desktop('platform/v1/replay', { ...received, reveal: true })).result;
  assert(!revealed.quiz && revealed.hand.actions.length >= before_action);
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
  assert.equal((await tool('connect', { session_type: 'tournament' })).structuredContent.session_type, 'tournament');
  assert.deepEqual((await query(count)).structuredContent.rows, [[0]]);
  assert.equal((await tool('connect')).structuredContent.session_type, 'cash');
  const original = mcp;
  mcp = guest(executable, [...prefix, 'mcp']);
  await initialize();
  assert.equal((await tool('connect')).structuredContent.expires_at, 0);
  assert.deepEqual((await query(count)).structuredContent.rows, [[700]]);
  const second = mcp;
  mcp = original;
  assert.deepEqual((await query(count)).structuredContent.rows, [[700]]);
  await setServer(false);
  assert.equal(errorCode(await query(count)), 'access_ended');
  await original.close();
  mcp = second;
  await setServer(true);
  // A still-running client can reconnect on its first explicit attempt.
  assert.equal((await tool('connect')).structuredContent.session_type, 'cash');
  await setServer(false);
  await mcp.close();

  // The Python SDK follows the same switch over JSONL.
  const source = [
    'from mimir_poker import Client, MimirError', 'import json, sys',
    'with Client(sys.argv[1:]) as c:',
    '    try: c.connect()',
    '    except MimirError as e: print(json.dumps(e.code), flush=True)',
    '    input()',
    '    assert c.connect()["connected"]',
    '    assert c.describe("hands")["tables"][0]["columns"]',
    '    print(json.dumps(c.query("SELECT count(*) FROM hands")["rows"]), flush=True)',
    '    input()',
  ].join('\n');
  const sdk = guest(python, ['-c', source, executable, ...prefix]);
  assert.equal(await sdk.read(), 'mcp_disabled');
  await setServer(true);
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
