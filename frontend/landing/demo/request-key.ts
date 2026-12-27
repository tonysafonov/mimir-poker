/**
 * Keys of the recorded demo responses. Mirror of `canonical` / `fallback` / `digest` in
 * backend/tools/record_landing_demo.py: keep them identical, or every lookup misses.
 *
 * Key: `METHOD /path?k=v&k=v [body]`, query params sorted, the `chain` param and the body as
 * canonical JSON (sorted object keys, no `label` fields: display text the backend ignores).
 */

function strip(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(strip);
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'label').map(([k, x]) => [k, strip(x)]));
  }
  return v;
}

function sortedJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(sortedJson).join(',')}]`;
  if (v && typeof v === 'object') {
    const keys = Object.keys(v).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${sortedJson((v as Record<string, unknown>)[k])}`).join(',')}}`;
  }
  return JSON.stringify(v);
}

const canonicalJson = (v: unknown) => sortedJson(strip(v));

function param(k: string, v: string): string {
  if (k !== 'chain') return v;
  try {
    return canonicalJson(JSON.parse(v));
  } catch {
    return v;
  }
}

const byPair = (a: [string, string], b: [string, string]) =>
  a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0;

function key(method: string, path: string, params: [string, string][], body: unknown): string {
  const query = params.map(([k, v]) => [k, param(k, v)] as [string, string]).sort(byPair)
    .map(([k, v]) => `${k}=${v}`).join('&');
  const head = `${method.toUpperCase()} ${path}?${query}`;
  return body === undefined ? head : `${head} ${canonicalJson(body)}`;
}

/** The exact key and the chain-less fallback key of one request. */
export function requestKeys(method: string, url: URL, body: unknown): { exact: string; fallback: string } {
  const params = [...url.searchParams.entries()];
  const bodyNoChain = body && typeof body === 'object' && !Array.isArray(body)
    ? Object.fromEntries(Object.entries(body).filter(([k]) => k !== 'chain'))
    : body;
  return {
    exact: key(method, url.pathname, params, body),
    fallback: key(method, url.pathname, params.filter(([k]) => k !== 'chain'), bodyNoChain),
  };
}

/** First 16 hex digits of the key's SHA-1: the response's file name. */
export async function digest(k: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-1', new TextEncoder().encode(k)));
  return Array.from(bytes.slice(0, 8), (b) => b.toString(16).padStart(2, '0')).join('');
}
