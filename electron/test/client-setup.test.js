const test = require('node:test');
const assert = require('node:assert/strict');
const { clientSetup } = require('../client-setup');

test('only allowlisted clients and a native choice can register a client', async () => {
  for (const client of ['codex', 'claude-desktop', 'claude-code']) {
    for (const response of [0, 1, 2, -1]) {
      const calls = [];
      const setup = clientSetup({
        async request(op, body) {
          calls.push([op, body]);
          if (op === 'setup-info') return { result: { name: 'Fictional', revision: 'r0' } };
          return { result: { trusted: body.trust } };
        },
        async confirm(opts) {
          assert.ok(opts.detail.includes('Fictional'));
          assert.equal(opts.cancelId, 2);
          assert.equal(opts.buttons[0], 'Подключить и доверять');
          return { response };
        },
      });
      assert.equal(await setup('not-a-client', 1, 'cash', 'ru'), 'invalid_request');
      assert.equal(await setup(client, '../x', 'ru'), 'invalid_request');
      assert.equal(calls.length, 0);
      assert.equal(await setup(client, 1, 'cash', 'ru'), ['trusted', 'configured'][response] ?? 'cancelled');
      assert.deepEqual(calls[0], ['setup-info', { workspace_id: 1, session_type: 'cash' }]);
      if (response === 0 || response === 1) {
        assert.deepEqual(calls[1], ['setup-client', { workspace_id: 1, session_type: 'cash', revision: 'r0', client, trust: response === 0 }]);
      } else assert.equal(calls.length, 1);
    }
  }
});

test('serialize native prompts and discard setup errors containing local data', async () => {
  const setup = clientSetup({
    request: async () => ({ result: { name: 'Game', revision: 'r' } }),
    confirm: async () => { throw new Error('private'); },
  });
  const pending = setup('codex', 1, 'cash', 'en');
  assert.equal(await setup('claude-code', 1, 'cash', 'en'), 'busy');
  assert.equal(await pending, 'storage_error');
});
