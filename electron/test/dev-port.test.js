const { test } = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { once } = require('node:events');

async function assertPortProtected(t, host) {
  const { checkLocalPort, checkPort } = await import('../../scripts/dev.mjs');
  const listener = net.createServer(socket => socket.end('alive'));
  listener.listen(0, host);
  try {
    await once(listener, 'listening');
  } catch (err) {
    if (host === '::1' && ['EADDRNOTAVAIL', 'EAFNOSUPPORT'].includes(err.code)) {
      return t.skip('IPv6 loopback unavailable');
    }
    throw err;
  }
  const { port } = listener.address();
  try {
    await assert.rejects(checkLocalPort(port), /in use/);
    const client = net.createConnection({ port, host });
    const [reply] = await once(client, 'data');
    assert.equal(reply.toString(), 'alive');
    client.destroy();
  } finally {
    await new Promise(done => listener.close(done));
  }
  await checkPort(port, host);
}

for (const host of ['127.0.0.1', '::1']) {
  test(`dev refuses an occupied port and leaves the listener usable on ${host}`,
    t => assertPortProtected(t, host));
}
