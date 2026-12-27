/**
 * The backend's durable data fingerprint (`GET /api/data-version`, backend/app/data_version.py),
 * as this window last saw it. `null`: unknown (backend not reachable, or a rebuild is running):
 * nothing is restored or persisted under it.
 */

/** Callers within this window share one request (the requests of a screen start together). */
export const JOIN_MS = 25;

let latest: string | null = null;
let latestSeq = 0;
let seq = 0;
let inflight: { promise: Promise<string | null>; startedAt: number } | null = null;

async function fetchVersion(): Promise<string | null> {
  try {
    const res = await fetch('/api/data-version');
    if (!res.ok) return null;
    const body = (await res.json()) as { version?: unknown };
    return typeof body.version === 'string' && body.version ? body.version : null;
  } catch {
    return null;
  }
}

/**
 * Asks the backend for the fingerprint (or joins a request started less than `JOIN_MS` ago).
 * The backend computed the answer before it resolves, so a request sent after it resolves reads
 * data at least as new as that fingerprint. Never rejects.
 */
export function observeDataVersion(now: number = Date.now()): Promise<string | null> {
  if (inflight && now - inflight.startedAt <= JOIN_MS) return inflight.promise;
  const mine = ++seq;
  const promise = fetchVersion().then((v) => {
    if (inflight?.promise === promise) inflight = null;
    // An older request answering late does not replace a newer answer
    if (mine > latestSeq) {
      latestSeq = mine;
      latest = v;
    }
    return v;
  });
  inflight = { promise, startedAt: now };
  return promise;
}

/** The fingerprint of the last answer (null before the first or after a failed one). */
export function latestDataVersion(): string | null {
  return latest;
}

/** Tests: forget everything. */
export function resetDataVersion(): void {
  latest = null;
  latestSeq = 0;
  seq = 0;
  inflight = null;
}
