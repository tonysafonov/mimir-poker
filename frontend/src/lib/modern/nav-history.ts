/**
 * Back / Forward over the app's own steps (docs/specs/MODERN-UI.md "The frame"). The global filter
 * lives in React state, not in the URL, so every filter step the user takes is made a history entry
 * of its own on the same URL, and this model remembers the filter shown on each entry: Back, Forward,
 * the browser's buttons and the mouse's restore the screen and the filter together.
 *
 * An entry is keyed by the router's location key. What each kind of change does:
 * - a user step on the filter (a pill, a crumb, a row of a map, Apply, a select): a new entry (`push`);
 * - a change nobody asked for (a live session's end moving, a link's `?f=` leaving the URL): the
 *   current entry takes the new filter, no new entry (`replace`);
 * - a router PUSH (a tab, a link): a new entry, after it the forward entries are gone;
 * - a router REPLACE (redirects, a screen's own URL tweaks): the current entry, under its new key;
 * - a router POP (Back, Forward): the entry's filter comes back, if it was taken in this workspace;
 *   a POP to an entry this history doesn't know (one the cap dropped) is placed by the router's
 *   position in the window's history (`idx`) among the known ones, which stay; without one, in front.
 *
 * At most `NAV_HISTORY_CAP` entries are kept (the oldest go). Kept in sessionStorage, so a reload
 * keeps Back working and a new window starts empty. Not checked against Hand2Note: chosen (Hand2Note
 * has no Back over its filters).
 *
 * Pure (no React); tests in tests/nav-history.test.ts.
 */
import { parseFilter, serializeFilter, type ModernFilter } from './filter';

export const NAV_HISTORY_KEY = 'ohm.modern.nav';
export const NAV_HISTORY_CAP = 100;

export interface NavEntry {
  /** The router's location key. */
  key: string;
  /** pathname + search, for matching an entry on a reload. */
  path: string;
  /** The workspace the filter belongs to (each workspace has its own filter). */
  workspace: number;
  filter: ModernFilter;
  /**
   * The router's position of the entry in the window's history (React Router's `history.state.idx`),
   * when known: it places an entry this history has lost (`arrive`). Absent in a MemoryRouter and in
   * histories stored before it was kept.
   */
  idx?: number;
}

export interface NavHistory {
  entries: NavEntry[];
  /** The current entry; -1 while empty. */
  index: number;
}

export const EMPTY_NAV: NavHistory = { entries: [], index: -1 };

export type NavAction = 'PUSH' | 'REPLACE' | 'POP';

/** What a filter change does to the history: a new entry, the current one, or nothing. */
export type FilterChangeKind = 'push' | 'replace' | 'none';

export function sameFilter(a: ModernFilter, b: ModernFilter): boolean {
  return a === b || serializeFilter(a) === serializeFilter(b);
}

/**
 * A filter change that is not a navigation: the user's own step is a new entry, a change nobody
 * asked for updates the current one, an equal filter leaves the history alone.
 */
export function filterChangeKind(prev: ModernFilter, next: ModernFilter, byUser: boolean): FilterChangeKind {
  if (sameFilter(prev, next)) return 'none';
  return byUser ? 'push' : 'replace';
}

function capped(entries: NavEntry[], index: number): NavHistory {
  const drop = Math.max(0, entries.length - NAV_HISTORY_CAP);
  return drop > 0 ? { entries: entries.slice(drop), index: index - drop } : { entries, index };
}

export function current(h: NavHistory): NavEntry | null {
  return h.entries[h.index] ?? null;
}

export function canGoBack(h: NavHistory): boolean {
  return h.index > 0;
}

export function canGoForward(h: NavHistory): boolean {
  return h.index >= 0 && h.index < h.entries.length - 1;
}

/**
 * The history after a location change, and the filter to show there: on a POP to a known entry of the
 * same workspace (and `restorable`, i.e. no `?f=` link overrides it), that entry's filter; otherwise
 * null, and `arrived` (the filter the screen arrives with) is recorded on the entry.
 */
export function arrive(
  h: NavHistory,
  action: NavAction,
  arrived: NavEntry,
  restorable = true,
): { history: NavHistory; restore: ModernFilter | null } {
  if (action === 'PUSH') {
    return { history: capped([...h.entries.slice(0, h.index + 1), arrived], h.index + 1), restore: null };
  }
  if (action === 'REPLACE') {
    if (h.index < 0) return { history: { entries: [arrived], index: 0 }, restore: null };
    return { history: { entries: h.entries.map((e, i) => (i === h.index ? arrived : e)), index: h.index }, restore: null };
  }
  const i = h.entries.findIndex((e) => e.key === arrived.key);
  // An entry this history doesn't know: one the cap dropped (a mouse's or a swipe's Back goes by the
  // window's own history, which has no cap), or one lost some other way. The known ones stay, so
  // Back / Forward still bring each back with its filter
  if (i < 0) return { history: placeUnknown(h, arrived), restore: null };
  const known = h.entries[i];
  const restore = restorable && known.workspace === arrived.workspace ? known.filter : null;
  const entry: NavEntry = restore ? { ...known, path: arrived.path, ...(arrived.idx !== undefined ? { idx: arrived.idx } : {}) } : arrived;
  return { history: { entries: h.entries.map((e, j) => (j === i ? entry : e)), index: i }, restore };
}

/**
 * An unknown entry among the known ones: by `idx`, after every known entry before it in the window's
 * history and before every one after it (a Forward to an entry the history lost lands after the
 * current one, so Back stays possible). Without an `idx` on both sides, in front of the known ones.
 * Over the cap, the entry farthest from it goes.
 */
function placeUnknown(h: NavHistory, arrived: NavEntry): NavHistory {
  const at = arrived.idx;
  const placed = at !== undefined && h.entries.some((e) => e.idx !== undefined);
  let pos = 0;
  if (placed) {
    const after = h.entries.findIndex((e) => e.idx !== undefined && e.idx > at);
    pos = after < 0 ? h.entries.length : after;
  }
  const entries = [...h.entries.slice(0, pos), arrived, ...h.entries.slice(pos)];
  if (entries.length <= NAV_HISTORY_CAP) return { entries, index: pos };
  // drop from the far end: the newest when the entry is the oldest, else the oldest
  return pos === 0 ? { entries: entries.slice(0, NAV_HISTORY_CAP), index: 0 } : capped(entries, pos);
}

/** The router's key for a page loaded fresh (a typed URL, the first load): no entry of its own yet. */
export const FRESH_KEY = 'default';

/**
 * The history when the frame mounts (a load, a reload, a workspace switch): the stored entry of this
 * location becomes current and takes the filter the frame starts with (a reload's filter is the
 * workspace's stored one, a switch brings the other workspace's). An unknown location starts over.
 *
 * `freshLoad`: the page was loaded by a new navigation (a typed URL, a first start), not a reload or
 * the browser's Back / Forward into it. The window then has no entries after it in this app, so the
 * stored history starts over. A reload of the tab's first entry has the same router key
 * (`FRESH_KEY`) but keeps the window's forward entries, and so do the stored ones.
 */
export function mount(h: NavHistory, entry: NavEntry, freshLoad = false): NavHistory {
  if (freshLoad) return { entries: [entry], index: 0 };
  const i = h.entries.findIndex((e) => e.key === entry.key && e.path === entry.path);
  if (i < 0) return { entries: [entry], index: 0 };
  return { entries: h.entries.map((e, j) => (j === i ? entry : e)), index: i };
}

/**
 * What the frame does once a changed filter is on screen: `none` (the current entry has it), `record`
 * (the current entry takes it, `replace`), `push` (the user's step: a new entry on the same URL), or
 * `wait` (the same click also started a navigation: `handOff` is the key of the location it leaves,
 * still `key` here). A router may render the new location after the filter (React Router renders it
 * in a transition, the memory router of the landing's demo included), so the entry it arrives with
 * takes the filter (`arrive`); a push of our own here would land back on the screen being left.
 * Nothing is recorded on the entry being left meanwhile: Back brings it back as it was.
 */
export type FilterCommit = 'none' | 'record' | 'push' | 'wait';

export function afterFilterChange(
  h: NavHistory,
  filter: ModernFilter,
  byUser: boolean,
  at: { key: string; handOff: string | null },
): FilterCommit {
  const entry = current(h);
  if (!entry || entry.filter === filter) return 'none';
  if (at.handOff !== null && at.handOff === at.key) return 'wait';
  return filterChangeKind(entry.filter, filter, byUser) === 'push' ? 'push' : 'record';
}

/** The parts of a link's click that say whether the router opens it in this window. */
export interface LinkClick {
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  defaultPrevented: boolean;
}

/**
 * Whether a `<Link>`'s click navigates this window, as React Router decides it: the main button, no
 * modifier (those open a new tab or window, which the desktop app refuses), no other `target`.
 * A click that doesn't is no hand-off: its filter step would otherwise wait for a location that
 * never comes, and every later step on that screen with it.
 */
export function routerTakesClick(e: LinkClick, target?: string | null): boolean {
  return e.button === 0 && !e.defaultPrevented && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey
    && (!target || target === '_self');
}

/** The current entry takes a filter changed without a navigation (`replace`). */
export function record(h: NavHistory, filter: ModernFilter): NavHistory {
  const at = current(h);
  if (!at || at.filter === filter) return h;
  return { entries: h.entries.map((e, i) => (i === h.index ? { ...at, filter } : e)), index: h.index };
}

// ── The pane's scroll ─────────────────────────────────────────────────────────────────────

/** Remember an entry's scroll (`key`: the entry's); the oldest go past `cap` entries. */
export function rememberScroll(positions: Map<string, number>, key: string, top: number, cap = NAV_HISTORY_CAP * 2): void {
  positions.delete(key);
  positions.set(key, top);
  while (positions.size > cap) {
    const oldest = positions.keys().next().value;
    if (oldest === undefined) break;
    positions.delete(oldest);
  }
}

/** A restore is done once the pane stands within a pixel of the remembered scroll. */
export function scrollReached(top: number, target: number): boolean {
  return Math.abs(top - target) <= 1;
}

// ── sessionStorage ────────────────────────────────────────────────────────────────────────

interface StoredEntry { key: string; path: string; workspace: number; filter: string; idx?: number }

export function serializeNav(h: NavHistory): string {
  const entries: StoredEntry[] = h.entries.map((e) => ({
    key: e.key, path: e.path, workspace: e.workspace, filter: serializeFilter(e.filter), ...(e.idx !== undefined ? { idx: e.idx } : {}),
  }));
  return JSON.stringify({ entries, index: h.index });
}

/** A stored history; anything malformed is the empty history. */
export function parseNav(raw: string | null | undefined): NavHistory {
  if (!raw) return EMPTY_NAV;
  try {
    const v = JSON.parse(raw) as { entries?: unknown; index?: unknown };
    if (!Array.isArray(v.entries)) return EMPTY_NAV;
    const entries: NavEntry[] = [];
    for (const x of v.entries as Partial<StoredEntry>[]) {
      if (!x || typeof x.key !== 'string' || typeof x.path !== 'string' || !Number.isInteger(x.workspace) || typeof x.filter !== 'string') return EMPTY_NAV;
      if (x.idx !== undefined && !(Number.isInteger(x.idx) && (x.idx as number) >= 0)) return EMPTY_NAV;
      const e: NavEntry = { key: x.key, path: x.path, workspace: x.workspace as number, filter: parseFilter(x.filter) };
      if (x.idx !== undefined) e.idx = x.idx;
      entries.push(e);
    }
    const index = Number.isInteger(v.index) ? (v.index as number) : -1;
    if (entries.length === 0 || index < 0 || index >= entries.length) return EMPTY_NAV;
    return capped(entries, index);
  } catch {
    return EMPTY_NAV;
  }
}

// ── Shortcuts ─────────────────────────────────────────────────────────────────────────────

export interface NavKey {
  key: string;
  /** The physical key: brackets on a layout that types other letters there. */
  code?: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

/**
 * Back / Forward from the keyboard: ⌘[ / ⌘] on a Mac (Ctrl+[ / Ctrl+] elsewhere) and Alt+← / Alt+→.
 * Never while the user types in a field (`typing`).
 */
export function navCommand(e: NavKey, mac: boolean, typing: boolean): -1 | 1 | null {
  if (typing || e.shiftKey) return null;
  const mod = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  if (mod && !e.altKey) {
    if (e.key === '[' || e.code === 'BracketLeft') return -1;
    if (e.key === ']' || e.code === 'BracketRight') return 1;
  }
  if (e.altKey && !e.metaKey && !e.ctrlKey) {
    if (e.key === 'ArrowLeft') return -1;
    if (e.key === 'ArrowRight') return 1;
  }
  return null;
}

/** The shortcut as the tooltips name it. */
export function navShortcut(direction: -1 | 1, mac: boolean): string {
  const bracket = direction < 0 ? '[' : ']';
  return mac ? `⌘${bracket}` : `Ctrl+${bracket}`;
}
