import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assignment, config } from '../src/lib/platform/connections.ts';

test('client configuration is plain JSON and quotes paths without a shell', () => {
  const command = 'C:\\Program Files\\Mimir Poker\\ohm-backend.exe';
  assert.deepEqual(JSON.parse(config(command)), { mcpServers: { mimir: { command, args: ['mcp'] } } });
});

test('drafts use a fixed question and stay within practice limits', () => {
  assert.deepEqual(assignment('SB', 3), { kind: 'mimir-assignment', version: 1, spot: 'vs_open',
    position: 'BB', opener: 'SB', count: 3, question: 'How would you respond to a larger open from SB?' });
  assert.equal(assignment('all', 1), null);
  assert.equal(assignment('BTN', 31), null);
  assert.equal(assignment('BTN', 0), null);
});
