/**
 * The field endpoints' shared request plumbing (contract ./types.ts, spec docs/specs/FIELD.md §2.4):
 * every /api/opponents/* and /api/field/* GET takes GET /api/general's parameters plus its own. One
 * builder so every client sends the same query string, and the same params object keys the cache.
 */
import { responseError } from '../api-error';
import { playerIdsParam } from '../players/target';
import { chainParam } from '../reports/api';
import type { FieldParams } from './types';

export type ExtraParams = Record<string, string | number | boolean | null | undefined>;

/** The General request's query string (session_type only for tournaments, chain only when not empty) plus `extra`. */
export function fieldSearch(params: FieldParams, extra: ExtraParams = {}): URLSearchParams {
  const sp = new URLSearchParams();
  if (params.workspace_id !== undefined) sp.set('workspace_id', String(params.workspace_id));
  if (params.player_id !== undefined) sp.set('player_id', String(params.player_id));
  if (params.alias_id !== undefined) sp.set('alias_id', String(params.alias_id));
  if (params.player_ids?.length) sp.set('player_ids', playerIdsParam(params.player_ids));
  if (params.session_type === 'tournament') sp.set('session_type', params.session_type);
  if (params.chain && params.chain.length > 0) sp.set('chain', chainParam(params.chain));
  for (const [k, v] of Object.entries(extra)) {
    if (v !== undefined && v !== null) sp.set(k, String(v));
  }
  return sp;
}

/** GET `path` with the field parameters; a failure throws `failed` with the server's reason (`responseError`). */
export async function getFieldJson<T>(
  path: string,
  params: FieldParams,
  extra: ExtraParams,
  failed: string,
  signal?: AbortSignal,
): Promise<T> {
  const res = await fetch(`${path}?${fieldSearch(params, extra)}`, { signal });
  if (!res.ok) throw await responseError(res, failed);
  return res.json() as Promise<T>;
}

/**
 * While the background fill of the bet facts runs (§6.6), the blocks re-ask every `FILL_POLL_MS`
 * so their numbers and the "being filled in" line follow it. The fill reports itself only through
 * the data change counter, which no open screen reads, and the bet-facts queries are never stale on
 * their own (§17.3). Not checked against Hand2Note: chosen (Hand2Note has no such fill).
 */
export const FILL_POLL_MS = 15_000;

/**
 * `refetchInterval` of a bet-facts query: `FILL_POLL_MS` while its cached answer still has hands
 * whose bet facts are not filled in (`unstored > 0`), off otherwise (no answer yet, or 0). The poll
 * stops by itself once an answer says 0; TanStack Query pauses it while the window is hidden.
 */
export function pollWhileUnstored(query: { state: { data?: unknown } }): number | false {
  const data = query.state.data as { unstored?: unknown } | undefined;
  const n = data?.unstored;
  return typeof n === 'number' && n > 0 ? FILL_POLL_MS : false;
}
