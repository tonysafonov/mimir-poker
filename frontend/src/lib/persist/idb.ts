/**
 * A one-store IndexedDB key/value wrapper (the persisted query cache is a single string). Every
 * call resolves even when IndexedDB is missing or failing (tests, private windows): get → undefined.
 */

export interface KeyValueStore {
  get(key: string): Promise<string | undefined>;
  set(key: string, value: string): Promise<void>;
  del(key: string): Promise<void>;
}

const DB_NAME = 'ohm-cache';
const STORE = 'kv';

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null);
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

function run<T>(mode: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  return openDb().then((db) => new Promise<T | undefined>((resolve) => {
    if (!db) return resolve(undefined);
    try {
      const tx = db.transaction(STORE, mode);
      const req = op(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => resolve(undefined);
      tx.onabort = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  }));
}

export const idbStore: KeyValueStore = {
  get: (key) => run('readonly', (s) => s.get(key) as IDBRequest<string | undefined>).then((v) => (typeof v === 'string' ? v : undefined)),
  set: (key, value) => run('readwrite', (s) => s.put(value, key)).then(() => undefined),
  del: (key) => run('readwrite', (s) => s.delete(key)).then(() => undefined),
};

/** In-memory store with the same interface (tests). */
export function memoryStore(): KeyValueStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    get: async (key) => data.get(key),
    set: async (key, value) => { data.set(key, value); },
    del: async (key) => { data.delete(key); },
  };
}
