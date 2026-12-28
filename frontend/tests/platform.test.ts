import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assignment, config, review, type Preview } from '../src/lib/platform/connections.ts';

test('client configuration is plain JSON and quotes paths without a shell', () => {
  const command = 'C:\\Program Files\\Mimir Poker\\ohm-backend.exe';
  assert.deepEqual(JSON.parse(config(command)), { mcpServers: { mimir: { command, args: ['mcp'] } } });
});

test('local study links keep the desktop scope and revision, never the external handle', () => {
  const scope = { workspace_id: 2, player_id: 1, site_id: 2, stakes: 'test',
    A: { date_from: '2025-01-01', date_to: '2025-01-31' }, B: { date_from: '2025-02-01', date_to: '2025-02-28' } };
  const rate = { hits: 5, opps: 20, pct: 25, ci: [10, 40], share_pct: 50 };
  const row = { key: 'BTN', A: rate, B: rate, delta_pp: 0, ref: 'allowed' };
  const data: Preview = { scope, revision: 'internal', preview: 'token', expires_at: 1, studies: [{
    description: { demo: true, study: 'external', stat_version: 41 }, sessions: [], spots: [], reports: [
      { metric: 'bb_vs_steal.fold', rows: [row], warnings: [] },
      { metric: 'flop.cbet', rows: [{ ...row, key: 'IP', ref: 'group' }], warnings: [] },
    ],
  }] };
  assert.deepEqual(review(data, 'allowed'), { scope, metric: 'bb_vs_steal.fold', key: 'BTN',
    period: 'B', sample: 'opps', revision: 'internal' });
  assert.equal(review(data, 'group'), null);
  assert.equal(review(data, 'stale'), null);
});

test('drafts use a fixed question and stay within practice limits', () => {
  assert.deepEqual(assignment('SB', 3), { kind: 'mimir-assignment', version: 1, spot: 'vs_open',
    position: 'BB', opener: 'SB', count: 3, question: 'How would you respond to a larger open from SB?' });
  assert.equal(assignment('all', 1), null);
  assert.equal(assignment('BTN', 31), null);
  assert.equal(assignment('BTN', 0), null);
});
