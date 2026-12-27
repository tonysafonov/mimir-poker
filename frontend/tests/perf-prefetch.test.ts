/** Run: cd frontend && npx tsx --test tests/perf-prefetch.test.ts */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { QueryClient } from '@tanstack/query-core';
import { idleChunkLoaders, prefetchLowerTab } from '../src/lib/prefetch.ts';
import { MODERN_TABS, MODERN_TAB_SCREENS } from '../src/lib/screens.ts';

globalThis.fetch = (() => new Promise<Response>(() => undefined)) as typeof fetch; // never answers: only the keys matter
(globalThis as { localStorage?: unknown }).localStorage = { getItem: () => null, setItem: () => undefined, removeItem: () => undefined };
(globalThis as { window?: unknown }).window = undefined;

const keys = (qc: QueryClient) => qc.getQueryCache().getAll().map((q) => JSON.stringify(q.queryKey));

test('intent prefetch skips heavy split reports but takes cheap ones and the hands page', () => {
  const qc = new QueryClient();
  const q = { workspace_id: 1, chain: [] };
  prefetchLowerTab(qc, 'next_actions', q);
  prefetchLowerTab(qc, 'faced_next', q);
  prefetchLowerTab(qc, 'bet_sizing', q);
  assert.deepEqual(keys(qc), []);
  prefetchLowerTab(qc, 'positions', q);
  prefetchLowerTab(qc, 'hands', q);
  assert.equal(keys(qc).length, 2);
  qc.clear();
});

// Prefetched queries keep gc timers of up to 15 minutes (HEAVY_GC_MS) alive: don't hold the runner
after(() => { setImmediate(() => process.exit(process.exitCode ?? 0)); });

test('idle chunks: the tabs, then Databases and Configuration (not the Extras)', () => {
  const all = idleChunkLoaders();
  assert.equal(all.length, MODERN_TABS.length + 2);
  assert.deepEqual(all.slice(0, MODERN_TABS.length), MODERN_TABS.map((t) => MODERN_TAB_SCREENS[t.id]));
  assert.equal(idleChunkLoaders('/databases').length, MODERN_TABS.length + 1);
});
