const test = require('node:test');
const assert = require('node:assert/strict');
const { clientSetup } = require('../client-setup');

test('quick setup only registers the selected client without an access prompt or paths', async () => {
  const calls = [];
  const setup = clientSetup({ request: async (op, body) => {
    calls.push([op, body]);
    return { result: { configured: true } };
  } });
  assert.equal(await setup('../x'), 'invalid_request');
  for (const client of ['codex', 'claude-desktop', 'claude-code', 'cursor']) {
    assert.equal(await setup(client, '/other'), 'configured');
    assert.deepEqual(calls.shift(), ['setup-client', { client }]);
  }
});

test('serialize setup writes and discard errors containing local data', async () => {
  const setup = clientSetup({ request: async () => { throw new Error('private'); } });
  const pending = setup('cursor');
  assert.equal(await setup('claude-code'), 'busy');
  assert.equal(await pending, 'storage_error');
});
