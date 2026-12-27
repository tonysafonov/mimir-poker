/** Run: cd frontend && npx tsx --test tests/persist-cache.test.ts */
import { after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { QueryClient, QueryObserver, hashKey, type QueryKey } from '@tanstack/query-core';
import { candidateGroup, selectPersisted, type PersistCandidate } from '../src/lib/persist/allowlist.ts';
import { resetDataVersion } from '../src/lib/persist/data-version.ts';
import { memoryStore } from '../src/lib/persist/idb.ts';
import { SIZE_CAP, STORAGE_KEY, busterFor, clearPersistedQueries, enablePersistedQueries, restorePersistedQueries, savePersistedQueries, tagFor, tagOf, versionCandidateQueries } from '../src/lib/persist/query-persist.ts';
import { queryKeys } from '../src/lib/query-keys.ts';
import { notifyDataReset } from '../src/lib/query-policy.ts';

(globalThis as { localStorage?: unknown }).localStorage = { getItem: () => null, setItem: () => undefined, removeItem: () => undefined };
(globalThis as { window?: unknown }).window = undefined;

// ── a fake backend: the fingerprint and a counter of data requests ──────────────────────────────

let backendVersion: string | null = 'F1';
let versionRequests = 0;
globalThis.fetch = (async (url: string) => {
  if (String(url) === '/api/data-version') {
    versionRequests++;
    return new Response(JSON.stringify({ version: backendVersion }));
  }
  return new Promise<Response>(() => undefined); // data requests: the tests use their own queryFn
}) as typeof fetch;

function setBackendVersion(v: string | null) {
  backendVersion = v;
  resetDataVersion();
}

beforeEach(() => {
  setBackendVersion('F1');
  versionRequests = 0;
});

const GRID: QueryKey = ['general', 'grid', { workspace_id: 1 }];
const SESSIONS: QueryKey = ['sessions', { workspace_id: 1 }];

function newClient() {
  const qc = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, gcTime: Infinity, retry: 0 } } });
  versionCandidateQueries(qc);
  return qc;
}

/** Fetch `key` through the versioned path, answering `data`. */
async function fetchAs(qc: QueryClient, key: QueryKey, data: unknown) {
  return qc.fetchQuery({ queryKey: key, queryFn: async () => structuredClone(data) });
}

function persisted(store: ReturnType<typeof memoryStore>) {
  const text = store.data.get(STORAGE_KEY);
  return text ? JSON.parse(text) as { buster: string; clientState: { queries: { queryHash: string; state: { data: unknown } }[] } } : null;
}

// ── allowlist ──────────────────────────────────────────────────────────────────────────────

test('only the arrival requests of the allowlisted screens are candidates', () => {
  assert.equal(candidateGroup(GRID), 'general');
  assert.equal(candidateGroup(SESSIONS), 'sessions');
  assert.equal(candidateGroup(['stats', 'hero', {}]), 'extras');
  assert.equal(candidateGroup(['cash-drop', {}]), 'extras');
  assert.equal(candidateGroup(['population', 'overview', { min_hands: 0 }]), 'extras');
  assert.equal(candidateGroup(['players', 'list', { page: 1 }]), 'extras');
  // a name looked up in a panel must not push the player list out of the snapshot
  assert.equal(candidateGroup(queryKeys.players.lookup({ workspace_id: 1, name: 'x' })), null);
  assert.equal(candidateGroup(['compare', 1, {}]), 'extras');
  // never: popups, graph, report pages, hand lists, details, statics
  assert.equal(candidateGroup(['general', 'cell', 'vpip', {}]), null);
  // the Field: its arrival field only, not the blocks below it
  assert.equal(candidateGroup(queryKeys.opponentsField({ workspace_id: 1 })), 'field');
  assert.equal(candidateGroup(queryKeys.field('responses', { workspace_id: 1, cohort: 'all' })), null);
  assert.equal(candidateGroup(['reports', 'graph', '[1,null,"[]"]']), null);
  assert.equal(candidateGroup(['reports', 'spot', '[1,null,"[]"]']), null);
  assert.equal(candidateGroup(['reports', 'split', 'positions', '[1,null,"[]"]']), null);
  assert.equal(candidateGroup(['reports', 'spot', 'session', '[1,null,"[]"]']), null);
  assert.equal(candidateGroup(['hands', 'list', { page: 1, chain: [] }]), null);
  assert.equal(candidateGroup(['hands', 'detail', 'x']), null);
  assert.equal(candidateGroup(['sessions', 'live', 1]), null);
  assert.equal(candidateGroup(['workspaces']), null);
  assert.equal(candidateGroup(['config', 'game_types']), null);
});

test('selection: the last General grid and sessions list, the active workspace, priority order', () => {
  const c = (queryKey: QueryKey, lastUsed: number): PersistCandidate => ({ queryKey, queryHash: hashKey(queryKey), lastUsed });
  const entries = [
    c(['stats', 'hero', {}], 5),
    c(['stats', 'hero', { stakes: 'x' }], 6),
    c(['stats', 'hero', { stakes: 'y' }], 7),
    c(['general', 'grid', { workspace_id: 1, chain: [] }], 1),
    c(GRID, 9),
    c(['general', 'grid', { workspace_id: 2 }], 99),
    c(SESSIONS, 3),
    c(['sessions', { workspace_id: 1, date_from: 'a' }], 4),
    c(['compare', 2, {}], 50),
    c(['reports', 'spot', '[1,null,"[]"]'], 100),
  ];
  const out = selectPersisted(entries, { workspaceId: 1 });
  assert.deepEqual(out.map((e) => e.queryKey), [
    GRID,
    ['sessions', { workspace_id: 1, date_from: 'a' }],
    ['stats', 'hero', { stakes: 'y' }],
    ['stats', 'hero', { stakes: 'x' }],
  ]);
});

test('Focus: the part keys are candidates, each part keeps its last request, first in priority', () => {
  assert.equal(candidateGroup(queryKeys.focus('overview', { workspace_id: 1 })), 'focus');
  assert.equal(candidateGroup(['focus']), null);
  assert.equal(candidateGroup(['focus', 'overview']), null);
  assert.equal(candidateGroup(['focus', 'overview', 'x']), null);
  assert.equal(candidateGroup(['focus', 'overview', {}, 1]), null);
  assert.equal(candidateGroup(queryKeys.savedSpots(1)), null);
  const c = (queryKey: QueryKey, lastUsed: number): PersistCandidate => ({ queryKey, queryHash: hashKey(queryKey), lastUsed });
  const overview = queryKeys.focus('overview', { workspace_id: 1, chain: [] });
  const tree = queryKeys.focus('tree', { workspace_id: 1 });
  const entries = [
    c(GRID, 9),
    c(queryKeys.focus('overview', { workspace_id: 1, chain: [1] }), 1),
    c(overview, 2),
    c(tree, 3),
    c(queryKeys.focus('tree', { workspace_id: 2 }), 99),
  ];
  const out = selectPersisted(entries, { workspaceId: 1 });
  assert.deepEqual(out.map((e) => e.queryKey), [overview, tree, GRID]);
});

test('the Field: its last field, of the active workspace, right after the Stats grid', () => {
  const c = (queryKey: QueryKey, lastUsed: number): PersistCandidate => ({ queryKey, queryHash: hashKey(queryKey), lastUsed });
  const older = queryKeys.opponentsField({ workspace_id: 1, chain: [1] });
  const field = queryKeys.opponentsField({ workspace_id: 1 });
  const entries = [
    c(SESSIONS, 3),
    c(older, 1),
    c(field, 2),
    c(queryKeys.opponentsField({ workspace_id: 2 }), 99),
    c(GRID, 0),
  ];
  const out = selectPersisted(entries, { workspaceId: 1 });
  assert.deepEqual(out.map((e) => e.queryKey), [GRID, field, SESSIONS]);
});

// ── tagging and saving ────────────────────────────────────────────────────────────────────────

test('a candidate fetch asks for the fingerprint first and is tagged with it; others are not', async () => {
  const qc = newClient();
  const grid = await fetchAs(qc, GRID, { rows: [1] });
  assert.equal(tagOf(grid), tagFor('F1', 1));
  assert.equal(versionRequests, 1);
  const other = await qc.fetchQuery({ queryKey: ['general', 'cell', 'vpip', {}], queryFn: async () => ({ x: 1 }) });
  assert.equal(tagOf(other), undefined);
  assert.equal(versionRequests, 1);
  // A refetch with equal data keeps the cached object (structural sharing) and moves the tag
  setBackendVersion('F2');
  await qc.refetchQueries({ queryKey: GRID });
  assert.equal(qc.getQueryData(GRID), grid);
  assert.equal(tagOf(grid), tagFor('F2', 1));
});

test('save keeps only entries fetched under the latest fingerprint', async () => {
  const store = memoryStore();
  await clearPersistedQueries(store);
  const qc = newClient();
  await fetchAs(qc, GRID, { rows: [1] });
  setBackendVersion('F2');                              // data changed after the grid was fetched
  await fetchAs(qc, SESSIONS, { sessions: [] });
  await savePersistedQueries(qc, store);
  const snap = persisted(store)!;
  assert.equal(snap.buster, busterFor(tagFor('F2', 1)));
  assert.deepEqual(snap.clientState.queries.map((q) => q.queryHash), [hashKey(SESSIONS)]);
});

test('no fingerprint (backend down or rebuilding): nothing is tagged or saved', async () => {
  const store = memoryStore();
  await clearPersistedQueries(store);
  setBackendVersion(null);
  const qc = newClient();
  const grid = await fetchAs(qc, GRID, { rows: [1] });
  assert.equal(tagOf(grid), undefined);
  await savePersistedQueries(qc, store);
  assert.equal(persisted(store), null);
});

test('the snapshot is capped, dropping the least important entries', async () => {
  const store = memoryStore();
  await clearPersistedQueries(store);
  const qc = newClient();
  const big = 'x'.repeat(Math.ceil(SIZE_CAP * 0.6));
  await fetchAs(qc, GRID, { blob: big });
  await fetchAs(qc, ['stats', 'hero', {}], { blob: big });
  await savePersistedQueries(qc, store);
  const snap = persisted(store)!;
  assert.ok(store.data.get(STORAGE_KEY)!.length <= SIZE_CAP);
  assert.deepEqual(snap.clientState.queries.map((q) => q.queryHash), [hashKey(GRID)]);
});

// ── restore ─────────────────────────────────────────────────────────────────────────────────

async function snapshotUnder(version: string) {
  const store = memoryStore();
  await clearPersistedQueries(store);
  setBackendVersion(version);
  const qc = newClient();
  await fetchAs(qc, GRID, { rows: [1, 2, 3] });
  await fetchAs(qc, SESSIONS, { sessions: [{ id: 1 }] });
  await savePersistedQueries(qc, store);
  qc.clear();
  return store;
}

test('fingerprint mismatch: nothing is restored and the snapshot is dropped', async () => {
  const store = await snapshotUnder('F1');
  setBackendVersion('F2');
  const qc = newClient();
  const restored = await restorePersistedQueries(qc, store);
  assert.equal(restored.length, 0);
  assert.equal(qc.getQueryData(GRID), undefined);
  assert.equal(qc.getQueryCache().getAll().length, 0);
  assert.equal(store.data.has(STORAGE_KEY), false);
});

test('fingerprint unknown at boot (backend not answering): nothing is restored, the snapshot stays', async () => {
  const store = await snapshotUnder('F1');
  setBackendVersion(null);
  const qc = newClient();
  assert.equal((await restorePersistedQueries(qc, store)).length, 0);
  assert.equal(qc.getQueryData(GRID), undefined);
  assert.equal(store.data.has(STORAGE_KEY), true);
});

test('fingerprint match: restored, marked stale, the visible one refetches in the background', async () => {
  const store = await snapshotUnder('F1');
  const qc = newClient();
  let fetches = 0;
  const restored = await restorePersistedQueries(qc, store);
  assert.equal(restored.length, 2);
  assert.deepEqual(qc.getQueryData(GRID), { rows: [1, 2, 3] });
  for (const q of restored) assert.equal(q.state.isInvalidated, true);
  // Restored entries stay persistable under the same fingerprint (tagged at restore)
  assert.equal(tagOf(qc.getQueryData(GRID)), tagFor('F1', 1));
  // A screen mounting shows the restored data at once and refetches it (staleTime Infinity)
  const obs = new QueryObserver(qc, { queryKey: GRID, queryFn: async () => { fetches++; return { rows: [1, 2, 3, 4] }; } });
  const first = obs.getOptimisticResult(qc.defaultQueryOptions({ queryKey: GRID }));
  assert.deepEqual(first.data, { rows: [1, 2, 3] });
  const unsubscribe = obs.subscribe(() => undefined);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(fetches, 1);
  assert.deepEqual(qc.getQueryData(GRID), { rows: [1, 2, 3, 4] });
  unsubscribe();
});

test('restore into a query the boot prefetch is fetching: shows the snapshot, keeps the fetch', async () => {
  const store = await snapshotUnder('F1');
  const qc = newClient();
  let resolve!: (v: unknown) => void;
  const pending = qc.prefetchQuery({ queryKey: GRID, queryFn: () => new Promise((r) => { resolve = r; }) });
  const restored = await restorePersistedQueries(qc, store);
  assert.equal(restored.length, 2);
  const q = qc.getQueryCache().find({ queryKey: GRID })!;
  assert.deepEqual(q.state.data, { rows: [1, 2, 3] });
  assert.equal(q.state.fetchStatus, 'fetching');
  resolve({ rows: [9] });
  await pending;
  assert.deepEqual(qc.getQueryData(GRID), { rows: [9] });
  assert.equal(q.state.isInvalidated, false);
});

test('a reset (rebuild, clear, restore, workspace delete) drops the snapshot', async () => {
  const store = await snapshotUnder('F1');
  const qc = new QueryClient();
  await enablePersistedQueries(qc, store);
  notifyDataReset();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(store.data.has(STORAGE_KEY), false);
  qc.clear();
});

test('end to end: the cache follows fetches (throttled) and the next launch restores it', async () => {
  const store = memoryStore();
  await clearPersistedQueries(store);
  const qc = new QueryClient();
  await enablePersistedQueries(qc, store);
  await qc.fetchQuery({ queryKey: GRID, queryFn: async () => ({ rows: [7] }) });
  assert.equal(store.data.has(STORAGE_KEY), false);       // throttled
  await new Promise((r) => setTimeout(r, 1100));
  assert.equal(persisted(store)?.buster, busterFor(tagFor('F1', 1)));
  qc.clear();
  const next = new QueryClient();
  resetDataVersion();
  const restored = await enablePersistedQueries(next, store);
  assert.equal(restored.length, 1);
  assert.deepEqual(next.getQueryData(GRID), { rows: [7] });
  next.clear();
});

after(() => { setImmediate(() => process.exit(process.exitCode ?? 0)); });
