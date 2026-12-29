const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const { once } = require('node:events');
const { createInterface } = require('node:readline');
const { studyCommand, startBroker } = require('../study-broker');

test('Linux offers only a persistent helper path across desktop launches', () => {
  for (const mount of ['.mount_MimirA', '.mount_MimirB']) {
    const env = { APPIMAGE: '/opt/Mimir-Poker.AppImage', APPDIR: '/tmp/' + mount };
    assert.deepEqual(studyCommand(env.APPDIR + '/resources', 'linux', env), { reason: 'appimage' });
  }
  const resources = '/opt/Mimir Poker/squashfs-root/resources';
  assert.equal(studyCommand(resources, 'linux', {}), path.join(resources, 'backend', 'ohm-backend'));
  assert.equal(studyCommand(resources, 'win32', {}), path.join(resources, 'backend', 'ohm-backend.exe'));
  assert.equal(studyCommand(resources, 'darwin', {}), path.join(resources, 'backend', 'ohm-backend'));
});

test('a socket must authenticate and cannot choose the backend channel or operation', async t => {
  const dir = await fs.mkdtemp(path.join(process.platform === 'darwin' ? '/tmp' : os.tmpdir(), 'mp-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const calls = [];
  let disconnected;
  const done = new Promise(resolve => { disconnected = resolve; });
  const close = await startBroker(async (op, payload) => {
    calls.push([op, payload]);
    if (op === 'disconnect') disconnected();
    return { result: {} };
  }, dir);
  t.after(close);
  const file = path.join(dir, '.mimir-poker', 'study.json');
  const { endpoint, secret } = JSON.parse(await fs.readFile(file, 'utf8'));
  if (process.platform !== 'win32') assert.equal((await fs.stat(file)).mode & 0o077, 0);
  for (const line of ['{}\n', 'x'.repeat(16400), '{"secret":"incorrect"}\n']) {
    const bad = net.connect(endpoint);
    bad.write(line);
    await once(bad, 'close');
    assert.equal(calls.length, 0);
  }
  const socket = net.connect(endpoint);
  const lines = createInterface({ input: socket })[Symbol.asyncIterator]();
  socket.write(JSON.stringify({ secret }) + '\n');
  await lines.next();
  socket.write(JSON.stringify({ method: 'list_studies', params: {}, channel: 'foreign', path: '/api/shutdown' }) + '\n');
  await lines.next();
  socket.end();
  await done;
  const channel = calls[0][1].channel;
  assert.match(channel, /^[0-9a-f]{32}$/);
  assert.deepEqual(calls, [
    ['connect', { channel }], ['call', { channel, method: 'list_studies', params: {} }],
    ['disconnect', { channel }],
  ]);
});

test('Codex key is bound only during handshake and never reaches the desktop API in clear text', async t => {
  const dir = await fs.mkdtemp(path.join(process.platform === 'darwin' ? '/tmp' : os.tmpdir(), 'mp-'));
  const calls = [];
  const close = await startBroker(async (op, body) => {
    calls.push({ op, body });
    return { result: {} };
  }, dir);
  t.after(async () => { close(); await fs.rm(dir, { recursive: true, force: true }); });
  const { endpoint, secret } = JSON.parse(await fs.readFile(path.join(dir, '.mimir-poker', 'study.json')));
  const socket = net.connect(endpoint);
  const lines = createInterface({ input: socket })[Symbol.asyncIterator]();
  const codexKey = require('node:crypto').randomBytes(32).toString('hex');
  socket.write(JSON.stringify({ secret, codexKey, codex_id: 'forged' }) + '\n');
  await lines.next();
  socket.write(JSON.stringify({ method: 'list_studies', params: {}, codexKey: 'spoof' }) + '\n');
  await lines.next();
  socket.end();
  assert.equal(calls[0].body.codex_id, require('node:crypto').createHash('sha256').update(codexKey).digest('hex'));
  assert.equal(calls[1].body.codex_id, undefined);
  assert.ok(!JSON.stringify(calls).includes(codexKey));
});
