/**
 * Persisted query cache: the responses the screens show on arrival (allowlist.ts) are kept in
 * IndexedDB, so the next launch paints the last screen from disk while it revalidates.
 *
 * Numbers must never be wrong, so a response is restored only under the backend's durable data
 * fingerprint (`GET /api/data-version`, backend/app/data_version.py), which changes after every
 * change of anything a response shows and never repeats a value once it moved on:
 *
 * - **Tag.** Every fetch of a candidate key first asks for the fingerprint F (one request shared
 *   by the requests a screen starts together), then sends its request. The backend computed F
 *   before it served the request, so the response holds the data of state F or of a later state.
 *   The response object is tagged "F + active workspace" (keys of some Extras screens don't carry
 *   the workspace).
 * - **Save** (throttled, `THROTTLE_MS`): under the latest F this window saw, only the allowlisted
 *   entries tagged with exactly that F (and the active workspace). Size cap `SIZE_CAP`.
 * - **Restore** (boot): fetch F, read the snapshot in parallel; hydrate only if the snapshot was
 *   saved under F (and this app version). Then every restored entry is marked invalidated: the
 *   visible ones refetch at once, the others when their screen mounts (stale-while-revalidate;
 *   `staleTime: Infinity` keys would otherwise never refetch).
 *
 * Why that is safe: an entry saved under F was fetched after the backend reported F. If the
 * backend reports F again at the next launch, the fingerprint never moved in between, so no
 * change happened after F was computed, and the entry still equals what the backend would answer.
 * With the backend not up yet (app:// boot) the restore waits for F while the shell paints: we
 * never show an entry before its fingerprint is confirmed. During a rebuild F is null: nothing is
 * restored or saved.
 *
 * Rebuild, clear, restore and workspace delete also clear the snapshot (`clearPersistedQueries`);
 * the fingerprint already rules it out, this just frees the space.
 */
import {
  replaceEqualDeep, type Query, type QueryClient, type QueryFunction, type QueryKey,
} from '@tanstack/react-query';
import {
  persistQueryClientRestore, persistQueryClientSave, type PersistedClient, type Persister,
} from '@tanstack/react-query-persist-client';
import { getStoredWorkspaceId } from '@/lib/workspace-storage';
import { onDataReset } from '@/lib/query-policy';
import { candidateGroup, selectPersisted, type PersistCandidate } from './allowlist';
import { latestDataVersion, observeDataVersion } from './data-version';
import { idbStore, type KeyValueStore } from './idb';

export const STORAGE_KEY = 'ohm.queryCache';
/** Bump when the snapshot's shape or the meaning of a persisted key changes. */
export const FORMAT = 2; // cash totals and graph points now carry currency and can be null
export const SIZE_CAP = 2 * 1024 * 1024;
export const THROTTLE_MS = 1000;
/** The fingerprint decides validity; the age limit only drops snapshots nobody comes back to. */
export const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

const APP_VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev';

export const tagFor = (version: string, workspaceId: number) => `${version}|ws${workspaceId}`;
export const busterFor = (tag: string) => `v${FORMAT}|${APP_VERSION}|${tag}`;

// ── tags ────────────────────────────────────────────────────────────────────────────────────

/** Response object → the fingerprint tag it was fetched (or restored) under. */
const tags = new WeakMap<object, string>();

function tagData(data: unknown, tag: string): void {
  if (typeof data === 'object' && data !== null) tags.set(data, tag);
}

export function tagOf(data: unknown): string | undefined {
  return typeof data === 'object' && data !== null ? tags.get(data) : undefined;
}

type AnyQueryFn = QueryFunction<unknown, QueryKey, never>;
const versionedFns = new WeakMap<AnyQueryFn, AnyQueryFn>();

/** The query function, preceded by a fingerprint request; tags what it returns. */
function versioned(fn: AnyQueryFn): AnyQueryFn {
  let w = versionedFns.get(fn);
  if (!w) {
    const wrapper: AnyQueryFn = async (ctx) => {
      const version = await observeDataVersion();
      const workspaceId = getStoredWorkspaceId(); // what the request reads (lib/api.ts)
      const data = await fn(ctx);
      if (version) tagData(data, tagFor(version, workspaceId));
      return data;
    };
    versionedFns.set(fn, wrapper);
    versionedFns.set(wrapper, wrapper);
    w = wrapper;
  }
  return w;
}

type Sharing = boolean | ((oldData: unknown, newData: unknown) => unknown) | undefined;
const carriers = new WeakSet<object>();

/** Structural sharing that moves the new response's tag onto the object the cache keeps. */
function carrying(sharing: Sharing): (oldData: unknown, newData: unknown) => unknown {
  if (typeof sharing === 'function' && carriers.has(sharing)) return sharing;
  const f = (oldData: unknown, newData: unknown) => {
    const out = sharing === false ? newData : typeof sharing === 'function' ? sharing(oldData, newData) : replaceEqualDeep(oldData, newData);
    const tag = tagOf(newData);
    if (tag !== undefined) tagData(out, tag);
    return out;
  };
  carriers.add(f);
  return f;
}

const patched = new WeakSet<QueryClient>();

/** Every fetch of a candidate key (screens, prefetches, refetches) goes through `versioned`. */
export function versionCandidateQueries(qc: QueryClient): void {
  if (patched.has(qc)) return;
  patched.add(qc);
  const base = qc.defaultQueryOptions.bind(qc);
  qc.defaultQueryOptions = ((options) => {
    const o = base(options);
    if (typeof o.queryFn === 'function' && o.queryKey && candidateGroup(o.queryKey)) {
      o.queryFn = versioned(o.queryFn as AnyQueryFn) as typeof o.queryFn;
      o.structuralSharing = carrying(o.structuralSharing as Sharing);
    }
    return o;
  }) as typeof qc.defaultQueryOptions;
}

// ── storage ─────────────────────────────────────────────────────────────────────────────────

/** IndexedDB persister: one JSON string, trimmed to `SIZE_CAP` (`rank`: lower = kept first). */
function persister(store: KeyValueStore, rank?: ReadonlyMap<string, number>): Persister {
  return {
    persistClient: async (client: PersistedClient) => {
      let text = JSON.stringify(client);
      if (text.length > SIZE_CAP) {
        const queries = [...client.clientState.queries].sort(
          (a, b) => (rank?.get(a.queryHash) ?? Infinity) - (rank?.get(b.queryHash) ?? Infinity));
        while (text.length > SIZE_CAP && queries.length > 0) {
          queries.pop();
          text = JSON.stringify({ ...client, clientState: { ...client.clientState, queries } });
        }
      }
      await store.set(STORAGE_KEY, text);
    },
    restoreClient: async () => {
      const text = await store.get(STORAGE_KEY);
      if (!text) return undefined;
      try {
        return JSON.parse(text) as PersistedClient;
      } catch {
        return undefined;
      }
    },
    removeClient: () => store.del(STORAGE_KEY),
  };
}

// ── restore ─────────────────────────────────────────────────────────────────────────────────

/**
 * Boot: restores the snapshot if it was saved under the backend's current fingerprint, marks the
 * restored entries for revalidation and returns them. Never shows anything unconfirmed.
 */
export async function restorePersistedQueries(qc: QueryClient, store: KeyValueStore = idbStore): Promise<Query[]> {
  const p = persister(store);
  const read = p.restoreClient();          // in parallel with the fingerprint
  const version = await observeDataVersion();
  const persisted = await read;
  if (!version || !persisted) return [];
  const tag = tagFor(version, getStoredWorkspaceId());
  const buster = busterFor(tag);
  try {
    await persistQueryClientRestore({
      queryClient: qc, buster, maxAge: MAX_AGE_MS, persister: { ...p, restoreClient: async () => persisted },
    });
  } catch {
    return [];
  }
  if (persisted.buster !== buster || Date.now() - persisted.timestamp > MAX_AGE_MS) return [];
  const restored: Query[] = [];
  for (const dq of persisted.clientState.queries) {
    const q = qc.getQueryCache().get(dq.queryHash);
    // hydrate skips a query that already holds newer data (a boot prefetch that won the race)
    if (q && q.state.data !== undefined && q.state.data === dq.state.data) {
      tagData(q.state.data, tag);
      restored.push(q);
    }
  }
  if (restored.length > 0) {
    const set = new Set<Query>(restored);
    // Revalidate: visible ones now (a boot prefetch already running is that revalidation), the
    // rest when their screen mounts
    void qc.invalidateQueries({ predicate: (q) => set.has(q) }, { cancelRefetch: false }).catch(() => undefined);
  }
  return restored;
}

// ── save ────────────────────────────────────────────────────────────────────────────────────

const lastUsed = new Map<string, number>();
let lastSignature = '';

/** Writes the snapshot now (if anything changed since the last write). */
export async function savePersistedQueries(qc: QueryClient, store: KeyValueStore = idbStore): Promise<void> {
  const version = latestDataVersion();
  if (!version) return;
  const workspaceId = getStoredWorkspaceId();
  const tag = tagFor(version, workspaceId);
  const now = Date.now();
  const candidates: (PersistCandidate & { query: Query })[] = [];
  for (const q of qc.getQueryCache().getAll()) {
    if (q.state.status !== 'success' || tagOf(q.state.data) !== tag || !candidateGroup(q.queryKey)) continue;
    const used = q.getObserversCount() > 0 ? now : lastUsed.get(q.queryHash) ?? q.state.dataUpdatedAt;
    candidates.push({ queryKey: q.queryKey, queryHash: q.queryHash, lastUsed: used, query: q });
  }
  const chosen = selectPersisted(candidates, { workspaceId });
  if (chosen.length === 0) return;
  const buster = busterFor(tag);
  const signature = buster + '\n' + chosen.map((c) => `${c.queryHash}@${c.query.state.dataUpdatedAt}`).join('\n');
  if (signature === lastSignature) return;
  const rank = new Map(chosen.map((c, i) => [c.queryHash, i]));
  await persistQueryClientSave({
    queryClient: qc, buster, persister: persister(store, rank),
    dehydrateOptions: { shouldDehydrateQuery: (q) => rank.has(q.queryHash) && tagOf(q.state.data) === tag },
  });
  lastSignature = signature;
}

/** Drops the snapshot (rebuild, clear, restore, workspace delete). */
export function clearPersistedQueries(store: KeyValueStore = idbStore): Promise<void> {
  lastSignature = '';
  return store.del(STORAGE_KEY);
}

/** Saves `THROTTLE_MS` after the first change of a burst; one write at a time. */
function saveScheduler(qc: QueryClient, store: KeyValueStore) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running: Promise<void> = Promise.resolve();
  const flush = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    running = running.then(() => savePersistedQueries(qc, store)).catch(() => undefined);
    return running;
  };
  const schedule = () => {
    if (timer === null) timer = setTimeout(flush, THROTTLE_MS);
  };
  return { schedule, flush };
}

/**
 * Turns the persisted cache on for `qc` (main.tsx, before the boot prefetch): candidate fetches
 * get tagged, the snapshot follows the cache, and the last one is restored if it is still valid.
 */
export function enablePersistedQueries(qc: QueryClient, store: KeyValueStore = idbStore): Promise<Query[]> {
  versionCandidateQueries(qc);
  const { schedule, flush } = saveScheduler(qc, store);
  qc.getQueryCache().subscribe((event) => {
    const q = event.query;
    if (!candidateGroup(q.queryKey)) return;
    if (event.type === 'observerAdded' || event.type === 'observerRemoved') {
      lastUsed.set(q.queryHash, Date.now());
      schedule();
    } else if (event.type === 'updated' && event.action.type === 'success') {
      lastUsed.set(q.queryHash, Date.now());
      schedule();
    } else if (event.type === 'removed') {
      lastUsed.delete(q.queryHash);
    }
  });
  onDataReset(() => void clearPersistedQueries(store));
  if (typeof window !== 'undefined') {
    // Best effort on quit: the throttled write may not have run yet
    window.addEventListener('pagehide', () => void flush());
  }
  return restorePersistedQueries(qc, store);
}
