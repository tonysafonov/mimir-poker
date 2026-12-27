/**
 * Report target contract (frontend ↔ backend): one player or an alias. Backend: app/targets.py.
 *
 * Hand2Note reports on a player or an alias (a named group of accounts, nickname + room, that
 * reports treat as one player; Configuration › Aliases). Every report over an alias reads all of
 * its players' rows in the workspace (one per player per hand). Sessions put the hands of all its
 * accounts in one timeline, on one clock (every room's times converted to the computer's local
 * time, backend app/clock.py), and split it with the max-break rule, so tables of rooms that write
 * their histories in different time zones line up.
 *
 * Requests: every endpoint that takes the target `player_id` also takes `alias_id`
 * (player_identities.id) and `player_ids` (an unnamed multi-select, below); `alias_id` wins, then
 * `player_ids`; none = the active hero. GET /api/sessions,
 * /api/sessions/live, POST /api/reports/* (ReportQuery.alias_id), GET /api/hands (+ /export),
 * GET /api/reports/graph, GET /api/general, GET /api/general/cell/{id}/detail and /hands.
 *
 * States:
 * - unknown alias (deleted) → 404 `{detail: "Alias not found"}` (sessions/live: not live); the
 *   screens drop the stored target and fall back to the hero, as for a gone player;
 * - alias without players in the workspace → empty results (no hands);
 * - alias of one player → the same numbers as that player (caption "<alias>, Room");
 * - alias of several players (one site or more) → all their hands (caption "<alias>, (N players)",
 *   also for 2 players on one site).
 */

/** An alias as responses echo it (SessionsResponse.alias, GeneralResponse.alias, CellDetail.alias). */
export interface AliasRef {
  id: number;
  name: string;
  /** Its players in the request's workspace. */
  player_count: number;
  /** Distinct site names of those players, A–Z. */
  sites: string[];
}

/**
 * GET /api/identities/targets?workspace_id= → AliasTarget[]: every alias with at least one player in
 * the workspace (the player dialog's alias rows), hands descending then name.
 */
export interface AliasTarget extends AliasRef {
  /** Hands of its players in the workspace (one per player per hand, as the reports count). */
  hands: number;
  vpip: number | null;
  pfr: number | null;
  last_seen: string | null;
  players: { id: number; username: string; site: string | null }[];
}

/**
 * The target a screen reports on (stored per screen; null there = the active hero).
 *
 * `players`: an unnamed multi-select (the player dialog's Multiple Players tab; Hand2Note's
 * alias without a name). Reports like an alias of those
 * players (every row of each, one timeline for sessions) except that it has no per-hour stats:
 * the Stats tab's Won headline is Won + Won EV + Win Rate EV, and Duration / Hands / h / EV Won / h /
 * Avg. Tables have no value. Never stored as an alias (not in Configuration › Aliases). Requests
 * carry `player_ids` (comma-separated in a query string, a list in a POST body); any unknown id →
 * 404 "Player not found", an empty or malformed list → 422. Responses echo it as an `alias` with
 * id 0 and name '' (captions: "Alias, (N players)", or "Alias, Room" for one player).
 */
export type PlayerTarget =
  | { kind: 'player'; id: number; username: string; site: string }
  | { kind: 'alias'; id: number; name: string; player_count: number; sites: string[] }
  | { kind: 'players'; ids: number[]; sites: string[] };

/**
 * Session type a screen reports on (cash / tournament, as Hand2Note splits them; backend app/session_scope.py): every
 * Hand2Note screen (General, Reports, Sessions, Statistics, hand lists, graphs, the player dialog)
 * reads the hands of one session type, never both. Requests carry `session_type`; absent = cash,
 * so every older request reads what it read before. Any other value → 422. A tournament hand's
 * amounts are chips: tournament responses format money stats as `chips` (lib/reports/types.ts
 * `ValueFormat`). Mimir Poker's own Extras screens stay cash-only.
 */
export type SessionType = 'cash' | 'tournament';

/** The request params of a target (spread into a query / body). */
export interface TargetParams {
  player_id?: number;
  alias_id?: number;
  /** An unnamed multi-select (PlayerTarget `players`); `alias_id` wins over it, it over player_id. */
  player_ids?: number[];
  /** Absent = cash (lib/session-type.ts `sessionParam` only sets it for tournaments). */
  session_type?: SessionType;
}

/**
 * GET /api/session-types?workspace_id=&player_id=|alias_id= → SessionTypeCounts: the target's hands
 * per session type (one per player per hand) and the most relevant one, the screens' default when
 * the user has not picked a type. Hand2Note opens on the session type of the player's most
 * played game; we compare the session types' totals, ties → cash (not checked against
 * Hand2Note: chosen). No hands → cash (Hand2Note shows Tournament; we keep the cash empty state
 * and its import button). Unknown player / alias → 404 as on every target endpoint.
 */
export interface SessionTypeCounts {
  cash_hands: number;
  tournament_hands: number;
  most_relevant: SessionType;
}
