/**
 * App routes: the pages without a tab, old-URL redirects and the remembered start screen key.
 * Pure (no React), covered by tests/routes.test.ts.
 */

/** The pages without a tab: the rail's Databases and Settings, and the legacy Extras (by URL only). */
export const RAIL_PATHS = [
  '/extras/stats',
  '/extras/compare',
  '/extras/cash-drop',
  '/extras/population',
  '/extras/players',
  '/databases',
  '/configuration',
] as const;

export type RailPath = (typeof RAIL_PATHS)[number];

/**
 * Extras: Mimir Poker's first, pre-Hand2Note-compatible screens (own stats engine, own numbers).
 * Legacy: kept as a reference, not extended; each screen says so.
 */
export function isLegacyRail(path: RailPath | null): boolean {
  return path !== null && path.startsWith('/extras/');
}

/** localStorage key holding the last tab the user visited (the key predates the single layout). */
export const LAST_ROUTE_KEY = 'ohm.modern.lastRoute';

function isPrefixPath(pathname: string, base: string): boolean {
  return pathname === base || pathname.startsWith(base + '/');
}

/** The page a pathname belongs to (`/extras/stats/vpip` → `/extras/stats`), or null. */
export function railPathFor(pathname: string): RailPath | null {
  const clean = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  return RAIL_PATHS.find((p) => isPrefixPath(clean, p)) ?? null;
}

/** Old URLs that still work (bookmarks, links in other tracks' screens). */
export const LEGACY_PATHS = [
  '/graph',
  '/range',
  '/hands',
  '/general',
  '/stats',
  '/stats/:statKey',
  '/cash-drop',
  '/compare',
  '/population',
  '/players',
  '/players/:playerId',
  '/players/identity/:identityId',
  '/settings',
  '/settings/workspaces',
] as const;

export type LegacyPath = (typeof LEGACY_PATHS)[number];

type Params = Readonly<Record<string, string | undefined>>;

const seg = (v: string | undefined) => encodeURIComponent(v ?? '');

/** Where each old URL lives now. */
const LEGACY_TARGETS: Record<LegacyPath, (p: Params) => string> = {
  '/graph': () => '/explore/results',
  '/range': () => '/explore/spots',
  '/hands': () => '/explore/hands',
  '/general': () => '/explore/stats',
  '/stats': () => '/extras/stats',
  '/stats/:statKey': (p) => `/extras/stats/${seg(p.statKey)}`,
  '/cash-drop': () => '/extras/cash-drop',
  '/compare': () => '/extras/compare',
  '/population': () => '/extras/population',
  '/players': () => '/extras/players',
  '/players/:playerId': (p) => `/extras/players/${seg(p.playerId)}`,
  '/players/identity/:identityId': (p) => `/extras/players/identity/${seg(p.identityId)}`,
  '/settings': () => '/databases',
  '/settings/workspaces': () => '/databases',
};

/** The new URL for an old one: route params carry over, the query string and hash are kept. */
export function legacyRedirect(from: LegacyPath, params: Params, search = '', hash = ''): string {
  return `${LEGACY_TARGETS[from](params)}${search}${hash}`;
}
