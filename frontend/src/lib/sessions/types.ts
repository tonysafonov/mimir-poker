/**
 * Sessions contract (frontend ↔ backend): sessions built with Hand2Note's rule (backend
 * app/sessions_h2n.py).
 *
 * A session is built over ALL of the player's hands (every stake/site/table of the workspace):
 * each hand covers [start, start + 180 s] (GG has no end time); sorted by start, a hand joins the
 * current session when it starts LESS than `max break` (app setting, default 10 min) after the
 * session's end, and the end becomes max(end, start + 180 s). Session end = last start + 180 s,
 * duration = end − start. Effective GG rule: a gap of ≥ 13 min between starts opens a new session.
 *
 * The date filter only picks which sessions are listed (any hand in range) and what the row's
 * Hands / Won count (in-range hands); Duration is always the whole session. Session pages use the
 * row's `filter` step and ignore the date filter.
 *
 * Times are naive local ISO datetimes on the computer's clock: every room's hand times are
 * converted to it at import (backend app/clock.py, plus the room's time zone shift setting).
 *
 * Session type (`SessionsQuery.session_type`, lib/players/types.ts): the sessions are built over
 * the hands of one session type (Hand2Note lists them per type). A tournament list's
 * Won / Won EV are chips and its rows carry `tournaments` and `chipev_t`; both are null on cash
 * rows. Hand2Note's tournament Won is the net won from tournament summaries (prizes minus buy-ins),
 * which are not imported yet: the list shows the chips won instead.
 */
import type { AliasRef, SessionType } from '../players/types';
import type { Step } from '../reports/types';

export interface SessionRow {
  /** Stable key: the session start as epoch seconds of the naive local time (hand ids are
   *  strings; a player's sessions never overlap, so starts are unique). Hand2Note renumbers;
   *  OHM needs stable URLs. Changes only if an earlier hand later joins the session. */
  id: number;
  /** 1..n in chronological order over all of the player's sessions (display only). */
  number: number;
  start: string; // local naive ISO datetime of the first hand
  last_hand_at: string; // start of the last hand
  end: string; // last_hand_at + 180 s
  duration_s: number; // end − start
  is_live: boolean; // now − end ≤ max break (an end ahead of now is live too, as in Hand2Note)
  hands: number; // in-range hands
  /** Null when cash currencies differ. Absent on tournaments and old USD recordings. */
  currency?: string | null;
  won: number | null; // hero net won in the hand currency, in-range hands
  won_ev: number | null; // all-in EV adjusted
  won_bb: number;
  won_ev_bb: number;
  /** Tournament list: tournaments of the in-range hands (each id once); null for cash. */
  tournaments: number | null;
  /** Tournament list: chips won EV / tournaments (the ChipEV/T stat in Hand2Note); null for cash or 0 tournaments. */
  chipev_t: number | null;
  /** Page 0 chain step: { k: 'session', start, end: last_hand_at }. */
  filter: Step;
}

export interface SessionsSummary {
  hands: number;
  duration_s: number; // sum of the rows' spans
  /** Null when cash currencies differ. Absent on tournaments and old USD recordings. */
  currency?: string | null;
  won: number | null;
  won_ev: number | null;
  won_bb: number;
  won_ev_bb: number;
  /** Tournament list: distinct tournaments of the listed sessions' in-range hands; else null. */
  tournaments: number | null;
  chipev_t: number | null;
}

export interface SessionsResponse {
  player: { id: number; username: string; site: string } | null; // null = no hero / no hands / an alias
  /** The alias the sessions are built for (all its players' hands of every room, merged into one
   *  time-ordered stream and split by the max-break rule); null for a player or without sessions. */
  alias: AliasRef | null;
  /** Newest first (start descending). */
  sessions: SessionRow[];
  summary: SessionsSummary | null; // only when sessions.length > 1
  max_break_minutes: number;
  /** The request's session type (cash when absent). */
  session_type: SessionType;
}

export interface SessionsQuery {
  workspace_id: number;
  player_id?: number; // default: the active hero
  alias_id?: number; // an alias instead (wins over player_id; lib/players/types.ts)
  // an unnamed multi-select (lib/players/types.ts `players`; only the modern layout's shared filter
  // sends one: Hand2Note's Sessions dialog has no Multiple Players tab)
  player_ids?: number[];
  session_type?: SessionType; // absent = cash
  date_from?: string; // ISO date, inclusive (local day)
  date_to?: string;
}

/**
 * GET /api/sessions/live?workspace_id=&player_id=|alias_id=&date_from=&date_to= (the sessions
 * list request of Review) → whether that dashboard has a live session:
 * the rail badge (Hand2Note lights it when any session of the dashboard is
 * live, i.e. of the player picked there, listed under its date filter). Only the newest session
 * can be live; it counts when it has a hand in the date range. A player id gone from the database
 * (clear, restore) or a deleted alias answers not live rather than 404 (the rail polls it from every screen).
 */
export interface SessionsLive {
  live: boolean;
  session_id: number | null;
  /** Start of the live session (for "Live 14:05 - ..."). */
  start: string | null;
}
