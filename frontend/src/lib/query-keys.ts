export const queryKeys = {
  filterOptions: ['filter-options'] as const,
  /** Databases › Damaged hands (lib/damaged-hands.ts); refreshed by every data change */
  damagedHands: (workspaceId: number) => ['damaged-hands', workspaceId] as const,
  /** Data › hands of a room no longer read (lib/databases/unsupported-hands.ts) */
  unsupportedHands: (workspaceId: number) => ['unsupported-hands', workspaceId] as const,
  /** Data › a database's hands by month (lib/databases/months.ts); under 'workspaces', so every data change refreshes it */
  workspaceMonths: (workspaceId: number) => ['workspaces', workspaceId, 'months'] as const,
  /** The poker sites (GET /api/sites): fixed while the app runs */
  sites: ['sites'] as const,
  /** A database's hero accounts (GET /api/heroes) */
  heroes: (workspaceId: number) => ['heroes', workspaceId] as const,

  stats: {
    hero: (filters: Record<string, unknown> | object) => ['stats', 'hero', filters] as const,
    detail: (statKey: string, filters: Record<string, unknown> | object) => ['stats', 'detail', statKey, filters] as const,
  },

  graph: {
    data: (filters: Record<string, unknown> | object) => ['graph', 'data', filters] as const,
    breakdown: (filters: Record<string, unknown> | object) => ['graph', 'breakdown', filters] as const,
  },

  hands: {
    list: (params: Record<string, unknown> | object) => ['hands', 'list', params] as const,
    detail: (id: string) => ['hands', 'detail', id] as const,
  },

  cashDrop: (filters: Record<string, unknown> | object) => ['cash-drop', filters] as const,

  drift: (filters: Record<string, unknown> | object) => ['drift', filters] as const,

  population: {
    overview: (filters: Record<string, unknown> | object) => ['population', 'overview', filters] as const,
    fullStats: (filters: Record<string, unknown> | object) => ['population', 'full-stats', filters] as const,
  },

  players: {
    list: (params: Record<string, unknown> | object) => ['players', 'list', params] as const,
    /** A small read behind a list (one name, the regulars' ids): never a list a screen paints from disk. */
    lookup: (params: Record<string, unknown> | object) => ['players', 'lookup', params] as const,
    detail: (id: number) => ['players', 'detail', id] as const,
    stats: (id: number, filters: Record<string, unknown> | object) => ['players', 'stats', id, filters] as const,
    h2h: (id: number) => ['players', 'h2h', id] as const,
    /** The Field tab's name panel header (GET /api/names/{id}/card; docs/specs/FIELD.md §14.3). */
    card: (params: { workspace_id: number; player_id: number; session_type?: string }) => ['players', 'card', params] as const,
    /** A player's dated notes (GET /api/names/{id}/notes; FIELD.md §14.4). */
    notes: (id: number) => ['players', 'notes', id] as const,
    /** Seat facts of a hand's players (GET /api/names/seat-facts; FIELD.md §15.1). */
    seatFacts: (params: { workspace_id: number; ids: readonly number[] }) => ['players', 'seat-facts', params] as const,
  },

  identities: {
    list: ['identities', 'list'] as const,
    detail: (id: number) => ['identities', 'detail', id] as const,
    stats: (id: number, filters: Record<string, unknown> | object) => ['identities', 'stats', id, filters] as const,
    /** The aliases the player dialog lists (GET /api/identities/targets); per session type. */
    targets: (workspaceId: number, session: 'cash' | 'tournament' = 'cash') =>
      ['identities', 'targets', workspaceId, session] as const,
  },

  /** A target's hands per session type (GET /api/session-types). */
  sessionTypes: (workspaceId: number, target: string) => ['session-types', workspaceId, target] as const,

  /**
   * One part of the Focus screen (`part`: 'overview', 'tree', ...). `params` must carry
   * `workspace_id`, and the target as `targetParams` gives it: the persisted cache and the alias
   * refresh read them (lib/persist/allowlist.ts, lib/query-policy.ts).
   */
  focus: (part: string, params: object) => ['focus', part, params] as const,

  /**
   * One street of the spot map's line levels (POST /api/reports/spot-tree with `under`): the query
   * itself, workspace and target included. Not under `focus`, so the persisted cache never keeps
   * it (lib/persist/allowlist.ts); refreshed like the tree (lib/query-policy.ts).
   */
  spotStreet: (params: object) => ['spot-street', params] as const,

  /**
   * The Opponents field (GET /api/opponents/field), with the General request's params. Under
   * 'general': heavy, refreshed after imports and keyed by the target like the Stats grid.
   */
  opponentsField: (params: object) => ['general', 'opponents-field', params] as const,

  /**
   * One block of the Field tab (docs/specs/FIELD.md §17.3): `part` is 'composition', 'responses',
   * 'aggression', 'showdowns', 'audits', 'audit-checkback', 'shoves' or 'name-sizes'; `params` the
   * request's params (with `cohort` / `by` / `line` / `pot` where the endpoint takes them). Under 'general': heavy, refreshed after
   * imports, keyed by the target for the alias refresh, not persisted.
   */
  field: (part: string, params: object) => ['general', 'field', part, params] as const,

  /** The Home screen's career figures (GET /api/home/career). */
  home: (workspaceId: number, target: object) => ['home', workspaceId, target] as const,

  /** A workspace's saved spots (GET /api/spots/saved). */
  savedSpots: (workspaceId: number) => ['saved-spots', workspaceId] as const,

  /**
   * The money rows (lib/money/api.ts). Under ['reports', 'money']: event-driven and heavy like the
   * other report reads (lib/query-policy.ts matches that prefix).
   */
  money: {
    all: ['reports', 'money'] as const,
    /** POST /api/money/months for one report query; `reportKey` = lib/reports/api `queryKeyOf(q)`. */
    months: (reportKey: string) => ['reports', 'money', reportKey] as const,
    /** The Money tab: GET /api/money/hero (every hero account of the workspace, cash). */
    hero: (workspaceId: number) => ['reports', 'money', 'hero', workspaceId] as const,
  },

  /** One tournament's stored summary text (GET /api/tournaments/{site}/{id}/summary). */
  tournamentSummary: (workspaceId: number, siteId: number, tournamentId: number) =>
    ['tournament-summary', workspaceId, siteId, tournamentId] as const,
};
