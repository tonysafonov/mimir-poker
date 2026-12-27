/**
 * Which queries the persisted cache keeps (pure; tests/persist-cache.test.ts).
 *
 * Only what the screens show on arrival, so a launch paints the last screen from disk:
 * - the General grid of the Stats tab (the one used last);
 * - the Field tab's field (`queryKeys.opponentsField`, the one used last): the Field part's
 *   arrival read (docs/specs/FIELD.md §17.4); its other blocks load as they scroll in;
 * - the sessions list (the one used last);
 * - the Extras screens' main query (Stats, Cash Drop, Compare, Population, Players; the ones
 *   used last);
 * - the modern Focus screen (`queryKeys.focus`; each part's last request): the modern home.
 * Never stat popups, Graph, hand details or anything keyed by a session window (a session
 * page's chain): those are large, or not what a launch paints first.
 */
import type { QueryKey } from '@tanstack/react-query';

export type PersistGroup = 'focus' | 'general' | 'field' | 'sessions' | 'extras';

/** Groups in the order they are kept when the snapshot is over its size cap. */
export const GROUP_PRIORITY: readonly PersistGroup[] = ['focus', 'general', 'field', 'sessions', 'extras'];

/** Entries kept per Extras head (Statistics' hero stats are asked by Stats and by Population). */
const EXTRAS_PER_HEAD = 2;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Extras head of a key ('stats/hero', 'cash-drop', ...), or null. */
function extrasHead(key: QueryKey): string | null {
  const [a, b, c] = key;
  if (a === 'stats' && b === 'hero' && isObj(c)) return 'stats/hero';
  if (a === 'cash-drop' && isObj(b)) return 'cash-drop';
  if (a === 'population' && (b === 'overview' || b === 'full-stats') && isObj(c)) return `population/${b}`;
  if (a === 'players' && b === 'list' && isObj(c)) return 'players/list';
  if (a === 'compare' && typeof b === 'number' && isObj(c)) return 'compare';
  return null;
}

/**
 * The group a key could be persisted in, or null for keys that never are. Decides which fetches
 * record the data version they were made under (lib/persist/query-persist.ts).
 */
export function candidateGroup(key: QueryKey): PersistGroup | null {
  const [a, b, c] = key;
  if (a === 'focus') return typeof b === 'string' && isObj(c) && key.length === 3 ? 'focus' : null;
  if (a === 'general' && b === 'grid' && isObj(c)) return 'general';
  if (a === 'general' && b === 'opponents-field' && isObj(c) && key.length === 3) return 'field';
  if (a === 'sessions' && isObj(b) && key.length === 2) return 'sessions';
  return extrasHead(key) !== null ? 'extras' : null;
}

export interface PersistCandidate {
  queryKey: QueryKey;
  queryHash: string;
  /** Last time a screen used it (observer added, or data arrived). */
  lastUsed: number;
}

export interface PersistContext {
  workspaceId: number;
}

function workspaceOf(key: QueryKey): number | undefined {
  const [a, b, c] = key;
  if ((a === 'general' || a === 'focus') && isObj(c)) return typeof c.workspace_id === 'number' ? c.workspace_id : undefined;
  if (a === 'sessions' && isObj(b)) return typeof b.workspace_id === 'number' ? b.workspace_id : undefined;
  if (a === 'compare' && typeof b === 'number') return b;
  return undefined;
}

/**
 * The entries to persist, most important first (the size cap drops from the end). Entries of
 * keys that carry a workspace must belong to the active one; the others are checked by the
 * workspace recorded with their data version.
 */
export function selectPersisted<T extends PersistCandidate>(entries: readonly T[], ctx: PersistContext): T[] {
  const byGroup = new Map<PersistGroup, T[]>();
  const extrasByHead = new Map<string, T[]>();
  const focusByPart = new Map<string, T[]>();
  for (const e of entries) {
    const group = candidateGroup(e.queryKey);
    if (!group) continue;
    const ws = workspaceOf(e.queryKey);
    if (ws !== undefined && ws !== ctx.workspaceId) continue;
    if (group === 'focus') {
      const part = String(e.queryKey[1]);
      focusByPart.set(part, [...(focusByPart.get(part) ?? []), e]);
      continue;
    }
    if (group === 'extras') {
      const head = extrasHead(e.queryKey)!;
      extrasByHead.set(head, [...(extrasByHead.get(head) ?? []), e]);
      continue;
    }
    byGroup.set(group, [...(byGroup.get(group) ?? []), e]);
  }
  const recent = (list: T[], n: number) => [...list].sort((x, y) => y.lastUsed - x.lastUsed).slice(0, n);
  const out: T[] = [];
  for (const group of GROUP_PRIORITY) {
    if (group === 'focus') out.push(...[...focusByPart.values()].flatMap((list) => recent(list, 1)));
    else if (group === 'extras') {
      const kept = [...extrasByHead.values()].flatMap((list) => recent(list, EXTRAS_PER_HEAD));
      out.push(...recent(kept, kept.length));
    } else out.push(...recent(byGroup.get(group) ?? [], 1));
  }
  return out;
}
