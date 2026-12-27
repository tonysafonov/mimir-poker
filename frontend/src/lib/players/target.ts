/** Pure helpers of the report target (contract: ./types.ts). */
import { t } from '@/lib/i18n';
import type { AliasRef, AliasTarget, PlayerTarget, TargetParams } from './types';

/** `{player_id}` / `{alias_id}` / `{}` (the hero). */
export function targetParams(t: PlayerTarget | null | undefined): TargetParams {
  if (!t) return {};
  if (t.kind === 'players') return { player_ids: [...t.ids] };
  return t.kind === 'alias' ? { alias_id: t.id } : { player_id: t.id };
}

/** An unnamed multi-select of players (the Multiple Players tab); ids sorted, distinct. */
export function playersTarget(ids: readonly number[], sites: readonly string[]): PlayerTarget {
  return { kind: 'players', ids: [...new Set(ids)].sort((a, b) => a - b), sites: [...new Set(sites)].sort() };
}

/** A multi-select's ids as a stable string (hook deps); '' = none. */
export function idsKey(ids: readonly number[] | undefined): string {
  return ids?.length ? ids.join(',') : '';
}

/** `idsKey` back to ids (undefined for ''). */
export function idsOfKey(key: string): number[] | undefined {
  return key ? key.split(',').map(Number) : undefined;
}

/** `player_ids` as a query-string value (comma-separated). */
export function playerIdsParam(ids: readonly number[]): string {
  return ids.join(',');
}

/** The player ids a target names (an alias's are resolved by the backend: none here). */
export function targetPlayerIds(t: PlayerTarget | null | undefined): number[] {
  if (!t) return [];
  if (t.kind === 'players') return [...t.ids];
  return t.kind === 'player' ? [t.id] : [];
}

const isStr = (v: unknown): v is string => typeof v === 'string';
const isId = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;

/**
 * A stored target: `{kind: 'player' | 'alias', ...}`, or the shape stored before aliases
 * (`{id, username, site}` = a player). Anything else → null (the hero).
 */
export function parseStoredTarget(v: unknown): PlayerTarget | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  if (o.kind === 'players') {
    const ids = Array.isArray(o.ids) ? o.ids.filter(isId) : [];
    if (ids.length === 0) return null;
    return playersTarget(ids, Array.isArray(o.sites) ? o.sites.filter(isStr) : []);
  }
  if (!isId(o.id)) return null;
  if (o.kind === 'alias') {
    if (!isStr(o.name)) return null;
    const sites = Array.isArray(o.sites) ? o.sites.filter(isStr) : [];
    const count = typeof o.player_count === 'number' && o.player_count >= 0 ? o.player_count : 0;
    return { kind: 'alias', id: o.id, name: o.name, player_count: count, sites };
  }
  if (o.kind !== undefined && o.kind !== 'player') return null;
  return isStr(o.username) && isStr(o.site) ? { kind: 'player', id: o.id, username: o.username, site: o.site } : null;
}

/** An alias as a target (from a dialog row or a response's AliasRef). */
export function aliasTarget(a: AliasRef): PlayerTarget {
  return { kind: 'alias', id: a.id, name: a.name, player_count: a.player_count, sites: [...a.sites] };
}

/**
 * A stored target with its alias's current name, player count and sites from the alias list
 * (GET /api/identities/targets), so a renamed or edited alias shows its new caption. Players, an
 * alias missing from the list (deleted: the 404 path drops it) and no list yet: unchanged.
 */
export function freshTarget(t: PlayerTarget, aliases: readonly AliasRef[] | undefined): PlayerTarget;
export function freshTarget(t: PlayerTarget | null, aliases: readonly AliasRef[] | undefined): PlayerTarget | null;
export function freshTarget(t: PlayerTarget | null, aliases: readonly (AliasRef | AliasTarget)[] | undefined): PlayerTarget | null {
  if (!t || t.kind !== 'alias' || !aliases) return t;
  const a = aliases.find((x) => x.id === t.id);
  return a ? aliasTarget(a) : t;
}

/**
 * A room as Hand2Note names it on screen, for display only: stored targets
 * and requests keep our site names. Mirrors backend app/room_names.py (only GG is known from
 * Hand2Note 4.1.261 on screen: "GG Network"). Idempotent.
 */
const ROOM_DISPLAY: Readonly<Record<string, string>> = { GGPoker: 'GG Network' };

export function roomName(site: string): string {
  return ROOM_DISPLAY[site] ?? site;
}

/** The muted ", Room" after a player's name (null without a site). */
export function roomDetail(site: string | null | undefined): string | null {
  return site ? `, ${roomName(site)}` : null;
}

/**
 * The player button caption: a player "nickname" + ", Room"; an alias of one player
 * "alias" + ", Room"; an alias of several "alias" + ", (N players)". `detail` is drawn muted.
 */
export function targetCaption(target: PlayerTarget): { name: string; detail: string | null } {
  if (target.kind === 'player') return { name: target.username, detail: roomDetail(target.site) };
  // Hand2Note's unnamed alias: "Alias", then the one player's room or the player count
  if (target.kind === 'players') {
    if (target.ids.length === 1) return { name: t('Alias'), detail: target.sites.length === 1 ? roomDetail(target.sites[0]) : null };
    return { name: t('Alias'), detail: t(', ({n} players)', { n: target.ids.length }) };
  }
  const name = target.name.trim() || t('Alias');
  if (target.player_count === 1) return { name, detail: roomDetail(target.sites[0]) };
  return { name, detail: t(', ({n} players)', { n: target.player_count }) };
}

/** One-line caption (tooltips, toasts). */
export function targetLabel(t: PlayerTarget): string {
  const c = targetCaption(t);
  return c.detail ? `${c.name}${c.detail}` : c.name;
}

/** Stable key: 'p:12' / 'a:3' / 'hero' (React keys, query-key parts). */
export function targetKey(t: PlayerTarget | null | undefined): string {
  if (!t) return 'hero';
  if (t.kind === 'players') return `m:${t.ids.join('-')}`;
  return `${t.kind === 'alias' ? 'a' : 'p'}:${t.id}`;
}

/** The Room cell of an alias row: its site, or "N poker sites" when it spans several. */
export function aliasRoom(sites: readonly string[]): string {
  if (sites.length <= 1) return sites[0] ? roomName(sites[0]) : '';
  return t('{n} poker sites', { n: sites.length });
}

/** The words of a search that count on their own (as Hand2Note: longer than 1 character), when there are two or more; else []. */
export function searchWords(query: string): string[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter((w) => w.length > 1);
  return words.length > 1 ? words : [];
}

/**
 * Hand2Note's search: the trimmed text as a case-insensitive substring, or,
 * when it has more than one word longer than 1 character, every such word contained ("big 99"
 * finds "BigFish99"; "fish a" only as a whole).
 */
export function matchesSearch(text: string, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const t = text.toLowerCase();
  if (t.includes(q)) return true;
  const words = searchWords(q);
  return words.length > 0 && words.every((w) => t.includes(w));
}

/** Only the target fields of a query (`alias_id` wins) and its session type, e.g. for a hand list's fixed params. */
export function targetOf(q: TargetParams): TargetParams {
  const s = q.session_type === 'tournament' ? { session_type: q.session_type } : {};
  if (q.alias_id != null) return { alias_id: q.alias_id, ...s };
  if (q.player_ids != null && q.player_ids.length > 0) return { player_ids: [...q.player_ids], ...s };
  if (q.player_id != null) return { player_id: q.player_id, ...s };
  return s;
}

/** Whether target params name someone other than the hero (a player, an alias or a multi-select). */
export function hasTarget(q: TargetParams): boolean {
  return q.player_id != null || q.alias_id != null || (q.player_ids != null && q.player_ids.length > 0);
}

/** Set the target fields of `q` on a query string (`alias_id` wins, then `player_ids`). */
export function setTargetParams(sp: URLSearchParams, q: TargetParams): void {
  if (q.alias_id != null) sp.set('alias_id', String(q.alias_id));
  else if (q.player_ids != null && q.player_ids.length > 0) sp.set('player_ids', playerIdsParam(q.player_ids));
  else if (q.player_id != null) sp.set('player_id', String(q.player_id));
}
