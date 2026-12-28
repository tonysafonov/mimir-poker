const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const { once } = require('node:events');
const { createInterface } = require('node:readline');
const { startBroker } = require('../study-broker');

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
