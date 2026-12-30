/**
 * Offline fallback only. Deployed builds use live.ts.
 * The demo's backend: `fetch('/api/...')` answered from the responses recorded on the synthetic
 * 20k-hand fixture (backend/tools/record_landing_demo.py → public/demo/). Imported first in
 * demo/main.tsx, before any app module.
 *
 * - A recorded request gets its recording.
 * - A drill-down that wasn't recorded gets the same request without its filter chain (the
 *   nearest real answer) and the landing is told (MISS_MESSAGE), so it can say so. Never for a
 *   session: that would show another session's numbers.
 * - Writes (mark a hand, save a dashboard) succeed and change nothing.
 * - Anything else is a 404, logged in dev as a line for demo/extra-requests.txt.
 */
import { liveDemo } from './mode';
import { live } from './live';
import { requestKeys, digest } from './request-key';
import { MISS_MESSAGE } from './messages';
import { PERSONAL_RANGES_KEY } from '../../src/lib/statistics/range-storage';

interface DemoIndex {
  hashes: string[];
  fallbacks: Record<string, string>;
}

/** POSTs that only read: answered from the recording, never echoed. Mirror of the backend's
 *  data_version.READ_ONLY_POSTS (minus the import and shutdown ones the demo never sends). */
const READS = new Set([
  '/api/reports/spot',
  '/api/reports/split',
  '/api/reports/preflop-range',
  '/api/reports/hand-strength',
  '/api/reports/spot-tree',
  '/api/reports/spot-lines',
  '/api/tournaments/focus',
  '/api/money/months',
]);

const originalFetch = window.fetch.bind(window);
let index: Promise<{ hashes: Set<string>; fallbacks: Record<string, string> }> | null = null;

function loadIndex() {
  index ??= originalFetch('/demo/index.json')
    .then((r) => r.json() as Promise<DemoIndex>)
    .then((d) => ({ hashes: new Set(d.hashes), fallbacks: d.fallbacks }));
  return index;
}

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

function parseBody(init?: RequestInit): unknown {
  if (typeof init?.body !== 'string') return undefined;
  try {
    return JSON.parse(init.body);
  } catch {
    return undefined;
  }
}

/** The request's filter chain: the `chain` query param or the body's `chain`. */
function chainOf(url: URL, body: unknown): { k?: string }[] {
  const raw = url.searchParams.get('chain');
  if (raw) {
    try {
      return JSON.parse(raw) as { k?: string }[];
    } catch {
      return [];
    }
  }
  const c = (body as { chain?: unknown } | undefined)?.chain;
  return Array.isArray(c) ? (c as { k?: string }[]) : [];
}

/**
 * A session's numbers are never stood in for: the chain-less fallback of a session request is
 * another session's (or every hand's) answer under this session's header. Unrecorded sessions
 * get the 404, and the screen says it can't load.
 */
const noNearest = (url: URL, body: unknown) => chainOf(url, body).some((s) => s.k === 'session');

function tellLanding(kind: 'nearest' | 'missing', path: string) {
  if (window.parent !== window) window.parent.postMessage({ type: MISS_MESSAGE, kind, path }, window.location.origin);
}

async function answer(url: URL, init?: RequestInit): Promise<Response> {
  const method = (init?.method ?? 'GET').toUpperCase();
  const body = parseBody(init);

  if (url.pathname.startsWith('/api/study/') || url.pathname.startsWith('/api/platform/')) {
    return json({ detail: document.documentElement.lang === 'ru' ? 'Доступно в приложении' : 'Available in the desktop app' }, 404);
  }

  if (url.pathname === '/api/system/info') {
    return json({ data_dir: '', db_path: '', db_size_bytes: 0, storage_backups: [] });
  }
  if (method !== 'GET' && !READS.has(url.pathname)) {
    // A write: pretend it worked. Marking answers a MarkState, the rest echo their body.
    const mark = url.pathname.match(/^\/api\/hands\/([^/]+)\/mark$/);
    if (mark && method === 'PUT') {
      return json({ hand_id: decodeURIComponent(mark[1]), player_id: 1, marked: true, tags: [] });
    }
    return body === undefined ? new Response(null, { status: 204 }) : json(body);
  }

  const { hashes, fallbacks } = await loadIndex();
  const keys = requestKeys(method, url, body);
  let hash = await digest(keys.exact);
  if (!hashes.has(hash)) {
    const near = noNearest(url, body) ? undefined : fallbacks[await digest(keys.fallback)];
    if (import.meta.env.DEV) {
      const line = `${method} ${url.pathname}${url.search}${body === undefined ? '' : ` ${JSON.stringify(body)}`}`;
      console.info(`[demo] not recorded${near ? ' (nearest shown)' : ''}: ${line}`);
    }
    tellLanding(near ? 'nearest' : 'missing', url.pathname);
    if (!near) return json({ detail: document.documentElement.lang === 'ru' ? 'Нет записи в демо' : 'Not part of the demo' }, 404);
    hash = near;
  }
  const r = await originalFetch(`/demo/r/${hash}.json`);
  return new Response(r.body, { status: r.status, headers: { 'Content-Type': 'application/json' } });
}

window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = new URL(input instanceof Request ? input.url : String(input), window.location.origin);
  // The app uses an absolute feedback URL, even in local previews. Never submit from the demo.
  if (url.pathname === '/api/feedback') return json({ error: 'unavailable' }, 503);
  if (url.origin !== window.location.origin || !url.pathname.startsWith('/api/')) {
    return originalFetch(input, init);
  }
  const req = input instanceof Request && !init ? { method: input.method, body: await input.clone().text() || undefined } : init;
  return liveDemo ? live(url, req) : answer(url, req);
};

// A fresh demo every visit: the app keeps its screen state (filters, last screen)
// under `ohm*` keys, and the landing shares this origin.
for (const k of Object.keys(localStorage)) {
  if (k.startsWith('ohm') && k !== PERSONAL_RANGES_KEY) localStorage.removeItem(k);
}
