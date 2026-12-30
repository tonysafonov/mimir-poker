/**
 * Row model of the player dialog's "Single Player or Alias" tab: players and aliases in one grid,
 * as Hand2Note's player dialog lists them. Pure: the dialog feeds it the players list and the aliases.
 */
import { aliasRoom, aliasTarget, matchesSearch, roomName } from './target';
import type { AliasTarget, PlayerTarget } from './types';

/** Hand2Note's money columns of the dialog (backend PlayerSummary; null for the other session type). */
export interface PickerMoney {
  currency?: string | null;
  /** Cash: Won EV (money), bb/100 EV, Won from Hero (money). */
  won_ev: number | null;
  bb100_ev: number | null;
  won_from_hero: number | null;
  /** Tournament: tournament count, Chip EV per tournament. */
  tournaments: number | null;
  chip_ev_t: number | null;
}

export const NO_MONEY: PickerMoney = { won_ev: null, bb100_ev: null, won_from_hero: null, tournaments: null, chip_ev_t: null };

export interface PickerPlayer extends Partial<PickerMoney> {
  id: number;
  username: string;
  site: string;
  hands: number;
  vpip: number | null;
  pfr: number | null;
  last_seen: string | null;
  /** One of the user's own accounts (badge "You", no pinning). */
  hero: boolean;
  /** Colour marker (dot before the nickname). */
  marker?: { id: number; name: string; color: string } | null;
}

export interface PickerRow extends PickerMoney {
  /** 'p:<player id>' / 'a:<alias id>' (grid row id). */
  key: string;
  kind: 'player' | 'alias';
  name: string;
  /** Aliases: their players in the workspace (shown next to the name). */
  playerCount: number | null;
  /** Players: the site; aliases: the site, or "N poker sites" when they span several. */
  room: string;
  hands: number;
  vpip: number | null;
  pfr: number | null;
  last_seen: string | null;
  hero: boolean;
  marker: { id: number; name: string; color: string } | null;
  target: PlayerTarget;
}

export interface PickerSort {
  id: 'name' | 'room' | 'hands' | 'vpip' | 'pfr' | 'last_seen' | keyof PickerMoney;
  desc: boolean;
}
export const DEFAULT_SORT: PickerSort = { id: 'hands', desc: true };

/**
 * The players endpoint's `search` for a typed text: the trimmed text (undefined when blank). The
 * endpoint applies Hand2Note's rule itself (`matchesSearch`, backend app/api/players.py
 * `_search_sql`) over every player, so its pages and totals hold every hit.
 */
export function serverSearch(query: string): string | undefined {
  const q = query.trim();
  return q || undefined;
}

/**
 * The grid rows: players and aliases together, sorted by the header sort (default Hands
 * descending; nothing pinned, as in Hand2Note; empty cells last; ties by hands, then players
 * before aliases, each in input order). `search` (Hand2Note's rule, `matchesSearch`) matches a
 * player's nickname or an alias's name; an alias is not found by its members' nicknames
 * (as in Hand2Note, where an alias is found by its own name only).
 */
export function pickerRows(
  players: readonly PickerPlayer[], aliases: readonly AliasTarget[], search: string, sort: PickerSort = DEFAULT_SORT,
): PickerRow[] {
  const rows: PickerRow[] = [];
  for (const p of players) {
    if (!matchesSearch(p.username, search)) continue;
    rows.push({
      key: `p:${p.id}`, kind: 'player', name: p.username, playerCount: null, room: roomName(p.site), hands: p.hands,
      vpip: p.vpip, pfr: p.pfr, last_seen: p.last_seen, hero: p.hero, marker: p.marker ?? null,
      currency: p.currency, won_ev: p.won_ev ?? null, bb100_ev: p.bb100_ev ?? null, won_from_hero: p.won_from_hero ?? null,
      tournaments: p.tournaments ?? null, chip_ev_t: p.chip_ev_t ?? null,
      target: { kind: 'player', id: p.id, username: p.username, site: p.site },
    });
  }
  for (const a of aliases) {
    if (!matchesSearch(a.name, search)) continue;
    // the alias list carries no money numbers: those cells stay empty
    rows.push({
      key: `a:${a.id}`, kind: 'alias', name: a.name, playerCount: a.player_count, room: aliasRoom(a.sites), hands: a.hands,
      vpip: a.vpip, pfr: a.pfr, last_seen: a.last_seen, hero: false, marker: null, target: aliasTarget(a), ...NO_MONEY,
    });
  }
  const dir = sort.desc ? -1 : 1;
  const text = (r: PickerRow) => (sort.id === 'name' ? r.name : r.room).toLowerCase();
  const num = (r: PickerRow): number | null => {
    switch (sort.id) {
      case 'hands': return r.hands;
      case 'vpip': case 'pfr': case 'won_ev': case 'bb100_ev': case 'won_from_hero': case 'tournaments': case 'chip_ev_t': return r[sort.id];
      default: return null;
    }
  };
  const cmp = (x: PickerRow, y: PickerRow): number => {
    if (sort.id === 'name' || sort.id === 'room') return text(x) < text(y) ? -dir : text(x) > text(y) ? dir : 0;
    const [vx, vy] = sort.id === 'last_seen' ? [x.last_seen, y.last_seen] : [num(x), num(y)];
    if (vx == null || vy == null) return vx == null && vy == null ? 0 : vx == null ? 1 : -1;   // empty cells last
    return vx < vy ? -dir : vx > vy ? dir : 0;
  };
  // Hand2Note pins nothing: the user's accounts sort like any other row,
  // the "You" badge marks them. Ties keep players before aliases, each in input order.
  return rows
    .map((r, i) => ({ r, i }))
    .sort((x, y) => cmp(x.r, y.r) || y.r.hands - x.r.hands || (x.r.kind === y.r.kind ? x.i - y.i : x.r.kind === 'player' ? -1 : 1))
    .map((x) => x.r);
}

/** The players endpoint's sort_by for a dialog column (the server sorts every player). */
export function serverSortBy(id: PickerSort['id']): string {
  return id === 'name' ? 'username' : id === 'room' ? 'site' : id;
}
