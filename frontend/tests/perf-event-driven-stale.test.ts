/** Run: cd frontend && npx tsx --test tests/perf-event-driven-stale.test.ts */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { QueryClient } from '@tanstack/query-core';
import { queryClient } from '../src/lib/query-client.ts';
import { EVENT_DRIVEN_KEY_PREFIXES, HEAVY_GC_MS, refreshAfterDataChange } from '../src/lib/query-policy.ts';

const src = (rel: string) => readFileSync(new URL(`../src/${rel}`, import.meta.url), 'utf-8');

test('heavy payloads stay cached for 15 minutes', () => {
  assert.equal(HEAVY_GC_MS, 15 * 60_000);
  // gcTime and staleTime share one defaults entry for these keys (a second setQueryDefaults would replace the first)
  const d = queryClient.getQueryDefaults(['reports', 'split', 'results', 'x']);
  assert.equal(d.gcTime, HEAVY_GC_MS);
  assert.equal(d.retry, 0);
  assert.equal(d.staleTime, Infinity);
});

test('hand-derived Reports and hand-list keys never go stale by age; other aggregates keep the default', () => {
  for (const prefix of EVENT_DRIVEN_KEY_PREFIXES) {
    assert.equal(queryClient.getQueryDefaults([...prefix, 'k']).staleTime, Infinity, prefix.join('/'));
  }
  assert.equal(queryClient.getQueryDefaults(['population', 'overview', {}]).staleTime, undefined);
  assert.equal(queryClient.getQueryDefaults(['sessions', 'live', 1]).staleTime, undefined);
  assert.equal(queryClient.getQueryDefaults(['reports', 'quick-filters']).staleTime, undefined);
});

function seeded() {
  const qc = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: 0 } } });
  for (const prefix of EVENT_DRIVEN_KEY_PREFIXES) qc.setQueryDefaults([...prefix], { staleTime: Infinity });
  qc.setQueryData(['reports', 'spot', 'a'], { v: 1 });
  qc.setQueryData(['hands', 'list', { page: 1 }], { v: 1 });
  return qc;
}

test('a fresh cached query is not stale until a data change invalidates it', async () => {
  const qc = seeded();
  const spot = () => qc.getQueryCache().find({ queryKey: ['reports', 'spot', 'a'] })!;
  assert.equal(spot().isStale(), false);
  await refreshAfterDataChange(qc, 'auto-import').catch(() => undefined);
  assert.equal(spot().isStale(), true);
  qc.clear();
});

test('an import, rebuild or clear invalidates the hand lists too', async () => {
  for (const change of ['import', 'all'] as const) {
    const qc = seeded();
    await refreshAfterDataChange(qc, change).catch(() => undefined);
    assert.equal(qc.getQueryCache().find({ queryKey: ['hands', 'list', { page: 1 }] })!.isStale(), true, change);
    qc.clear();
  }
});

test('every other path that changes numbers invalidates the whole cache', () => {
  // workspace switch, hero accounts, app settings (session break, day start), delete workspace
  assert.match(src('contexts/WorkspaceContext.tsx'), /queryClient\.invalidateQueries\(\);/);
  assert.match(src('components/HeroAccountsSection.tsx'), /const refresh = \(\) => queryClient\.invalidateQueries\(\);/);
  assert.match(src('components/configuration/OtherSection.tsx'), /queryClient\.invalidateQueries\(\);/);
  assert.match(src('pages/DatabasesPage.tsx'), /void queryClient\.invalidateQueries\(\);/);
  // imports (upload, Hand2Note, tracker), rebuild, clear and restore all end in refreshAfterDataChange
  const imp = src('contexts/ImportContext.tsx');
  assert.equal((imp.match(/refreshAfterDataChange\(queryClient, '(all|import)'\)/g) ?? []).length, 4);
  assert.match(src('components/shell/AutoImportIndicator.tsx'), /refreshAfterDataChange\(qc, 'auto-import'\)/);
});

// Query caches keep gc timers (15 minutes) alive: don't hold the runner
import { after } from 'node:test';
after(() => { setImmediate(() => process.exit(process.exitCode ?? 0)); });
