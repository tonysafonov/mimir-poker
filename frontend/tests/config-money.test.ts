import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isValidBonus, nextBonusId, parseAmount, withBonus, withoutBonus, withoutRakeback, withRakeback } from '../src/lib/config/money';

test('rakeback: one percent per account, sorted', () => {
  let cfg = withRakeback({ players: [] }, { room: 'PS', username: ' Hero ', percent: 30 });
  cfg = withRakeback(cfg, { room: 'GG', username: 'Hero', percent: 20 });
  cfg = withRakeback(cfg, { room: 'PS', username: 'Hero', percent: 35 });
  assert.deepEqual(cfg.players, [
    { room: 'GG', username: 'Hero', percent: 20 },
    { room: 'PS', username: 'Hero', percent: 35 },
  ]);
  assert.deepEqual(withoutRakeback(cfg, { room: 'GG', username: 'Hero' }).players.map((p) => p.room), ['PS']);
});

test('bonuses: new ids above the largest, newest first', () => {
  const base = { room: 'GG' as const, username: 'Hero', amount: 5, currency: 'USD' as const, description: 'Monthly' };
  let cfg = withBonus({ bonuses: [] }, { ...base, date: '2026-01-02' });
  cfg = withBonus(cfg, { ...base, date: '2026-03-01' });
  assert.deepEqual(cfg.bonuses.map((b) => [b.id, b.date]), [[2, '2026-03-01'], [1, '2026-01-02']]);
  assert.equal(nextBonusId(withoutBonus(cfg, 1)), 3);
  assert.equal(parseAmount('12,5'), 12.5);
  assert.equal(parseAmount('-3'), -3);
  assert.equal(parseAmount('abc'), null);
});

test('a bonus is valid as Hand2Note: amount > 0, description, nickname, room', () => {
  const ok = { room: 'GG' as const, username: 'Hero', amount: 0.01, description: 'Monthly' };
  assert.equal(isValidBonus(ok), true);
  assert.equal(isValidBonus({ ...ok, amount: 0 }), false);
  assert.equal(isValidBonus({ ...ok, amount: -3 }), false);
  assert.equal(isValidBonus({ ...ok, amount: Number.NaN }), false);
  assert.equal(isValidBonus({ ...ok, description: '' }), false);
  assert.equal(isValidBonus({ ...ok, description: '   ' }), false);
  assert.equal(isValidBonus({ ...ok, username: ' ' }), false);
  assert.equal(isValidBonus({ ...ok, room: '' as 'GG' }), false);
});

// ── Rakeback / Bonuses saves reach the open screens (lib/query-policy.ts MONEY_CONFIG_KEY_PREFIXES) ──

test('a Rakeback / Bonuses save invalidates the queries that show them, nothing else', async () => {
  const { QueryClient } = await import('@tanstack/query-core');
  const { MONEY_CONFIG_KEY_PREFIXES, invalidateKeyPrefixes } = await import('../src/lib/query-policy.ts');
  const { preflopRangeQuery, recipeSpotQuery, reportGraphQuery, spotQuery, splitQuery } = await import('../src/lib/reports/queries.ts');
  const { queryKeys } = await import('../src/lib/query-keys.ts');
  const { sessionsQueryKey } = await import('../src/lib/sessions/api.ts');
  const qc = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, gcTime: Infinity } } });
  const q: Parameters<typeof spotQuery>[0] = { workspace_id: 1, chain: [] };
  const shown = {
    spot: spotQuery(q).queryKey, // Stats tab: Rakeback, Bonus
    recipe: recipeSpotQuery(q, 'session').queryKey, // Sessions pages: Rakeback
    split: splitQuery('positions', q).queryKey, // Rakeback column
    graph: reportGraphQuery(q).queryKey, // won with rakeback and bonuses line
    graphPage: queryKeys.graph.data({}),
  };
  const other = {
    range: preflopRangeQuery(q).queryKey,
    general: ['general', { workspace_id: 1 }],
    sessions: sessionsQueryKey({ workspace_id: 1 } as unknown as Parameters<typeof sessionsQueryKey>[0]),
    config: ['config', 'rakeback'],
  };
  for (const key of [...Object.values(shown), ...Object.values(other)]) qc.setQueryData(key, { ok: true });
  await invalidateKeyPrefixes(qc, MONEY_CONFIG_KEY_PREFIXES);
  const invalidated = (key: readonly unknown[]) => qc.getQueryCache().find({ queryKey: key, exact: true })?.state.isInvalidated;
  for (const [name, key] of Object.entries(shown)) assert.equal(invalidated(key), true, name);
  for (const [name, key] of Object.entries(other)) assert.equal(invalidated(key), false, name);
});
