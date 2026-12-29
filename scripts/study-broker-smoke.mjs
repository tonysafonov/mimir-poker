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
  const { scope, imported } = await desktop('study/v1/sample?workspace_id=1', {});
  assert.equal(imported, 700);
  const local = await desktop('study/v1/compare', { scope, metric: 'bb_vs_steal.fold' });
  stop = await startBroker(backendRequest(port, session, key), home);
  async function approve(message) {
    const { result: waiting } = await desktop('platform/v1/status?workspace_id=1');
    assert.equal(waiting.state, 'waiting');
    assert(message.includes(waiting.code));
    const { result } = await desktop('platform/v1/preview', { scope });
    const approval = await desktop('platform/v1/approve', { workspace_id: 1, code: waiting.code, preview: result.preview });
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
  assert.equal(tools.length, 11);
  assert.ok(tools.includes('read_workspace'));
  const first = await tool('list_studies');
  assert(first.isError);
  await approve(first.content[0].text);
  const { study } = (await tool('describe_study')).structuredContent;
  assert.equal(JSON.parse((await tool('read_workspace', { dataset: 'hands' })).content[0].text).code, 'scope_denied');
  const report = (await tool('compare_stat', { study, metric: local.metric, group_by: 'opener' })).structuredContent;
  const expected = local.rows.map(row => ({
    ...row, A: { ...row.A, eligible: row.A.opps, missing: 0 }, B: { ...row.B, eligible: row.B.opps, missing: 0 },
  }));
  assert.deepEqual(report.rows.map(({ ref, ...row }) => row), expected);
  assert(!JSON.stringify(report).includes('SampleHero'));
  await desktop('platform/v1/stop', {});
  assert((await tool('list_studies')).isError);
  // Only explicit full-database approval can return the fictional hand text.
  const pending = await tool('describe_workspace');
  const { result: waiting } = await desktop('platform/v1/status?workspace_id=1');
  assert(pending.isError && pending.content[0].text.includes(waiting.code));
  assert.equal(waiting.can_remember, true);
  const full = await desktop('platform/v1/preview-database', { workspace_id: 1 });
  const grant = await desktop('platform/v1/approve', {
    workspace_id: 1, code: waiting.code, preview: full.result.preview, full_read_confirmed: true, remember_codex: true,
  });
  assert.ok(grant.result);
  assert((await tool('describe_workspace')).structuredContent.columns.hands.includes('raw_text'));
  const page = await tool('read_workspace', { dataset: 'hands', limit: 1, columns: ['raw_text'] });
  assert(page.structuredContent.rows[0].raw_text.includes('Dealt to SampleHero'));
  const opened = await tool('open_study', {
    player_id: scope.player_id, site_id: scope.site_id, stakes: scope.stakes,
    a_from: scope.A.date_from, a_to: scope.A.date_to, b_from: scope.B.date_from, b_to: scope.B.date_to,
  });
  assert.equal(opened.structuredContent.studies[0].demo, false);
  const original = mcp;
  mcp = guest(executable, [...prefix, 'mcp']);
  await initialize();
  assert.deepEqual((await tool('list_studies')).structuredContent.studies, []);
  assert((await tool('describe_workspace')).structuredContent.columns.hands.includes('raw_text'));
  const second = mcp;
  mcp = original;
  assert.equal((await tool('describe_study')).structuredContent.study, opened.structuredContent.studies[0].study);
  await desktop('platform/v1/revoke-codex', {});
  assert.equal(JSON.parse((await tool('describe_workspace')).content[0].text).code, 'access_ended');
  await original.close();
  mcp = second;
  assert.equal(JSON.parse((await tool('list_studies')).content[0].text).code, 'access_ended');
  await mcp.close();

  // A fresh connection requires a separate grant. Run the actual Python SDK over JSONL.
  const source = [
    'from mimir_poker import Client, StudyError', 'import json, sys',
    'with Client(sys.argv[1:]) as c:',
    '    try: c.list_studies()',
    '    except StudyError as e: print(json.dumps(str(e)), flush=True)',
    '    input()',
    '    study = c.list_studies()[0]["study"]',
    '    print(json.dumps(c.compare_stat(study, "bb_vs_steal.fold", "opener")["rows"]), flush=True)',
    '    input()',
  ].join('\n');
  const sdk = guest(python, ['-c', source, executable, ...prefix]);
  await approve(await sdk.read());
  sdk.write(true);
  assert.deepEqual((await sdk.read()).map(({ ref, ...row }) => row), expected);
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
