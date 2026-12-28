/**
 * Saved spots contract (frontend ↔ backend/app/api/saved_spots.py).
 *
 *   GET /api/spots/saved?workspace_id=      → SavedSpotsDoc ({ spots: [] } when nothing is saved)
 *   PUT /api/spots/saved?workspace_id=  SavedSpotsDoc → SavedSpotsDoc as stored (the whole document;
 *       422 when it breaks a rule below, 404 for an unknown workspace)
 *
 * One document per workspace in `settings` (`saved_spots.<workspace_id>`): it travels with a
 * database backup and is deleted with the workspace.
 *
 * References only, never numbers: every object refuses unknown keys, so a baseline can't be
 * stored. "Before and since" comes from `work.checkpoint_id` / `work.started_at` each time.
 *
 * States:
 * - No work on a spot: `work` null. Done: `status: 'done'`, the rest kept.
 * - Several spots may be `active` at once; the backend doesn't limit it. The default of one
 *   active item, and saying so when there are more, is the screen's.
 * - A dead reference stays stored, and a PUT accepts it: a deleted checkpoint (`checkpoint_id`
 *   then reads as `started_at`), a hand cleared from the database (skip it when listing).
 * - A spot that no longer validates (a step an older or newer version wrote) is left out of the
 *   GET, and the other spots stay. `unreadable` counts such spots; every PUT keeps them stored as
 *   they are, so an edit of another spot can't lose them, and a version that reads them brings
 *   them back.
 */
import type { SessionType } from '@/lib/players/types';
import type { Step } from '@/lib/reports/types';

/** Limits of the document; a longer value is a 422 (backend constants of the same names). */
export const SAVED_SPOT_LIMITS = {
  MAX_SPOTS: 500,
  MAX_STEPS: 50,
  MAX_HANDS: 500,
  MAX_NAME: 200,
  MAX_TARGET: 500,
  MAX_NOTE: 10_000,
} as const;

/** The work on a saved spot. Text fields are trimmed; blank comes back as null. */
export interface SpotWork {
  /** The checkpoint this work started at (per workspace); null = from `started_at`. */
  checkpoint_id: number | null;
  /** Local datetime without a zone ("2026-10-27T23:05:00"), the exact bound of a date step. A zone or a plain date is a 422. */
  started_at: string;
  status: 'active' | 'done';
  /** The user's own target, as typed. Text, never computed or compared. */
  target: string | null;
  /** The date for it, as typed. Text, not parsed. */
  target_date: string | null;
}

export interface SavedSpot {
  /** Unique in the document, given by the client. */
  id: number;
  /** Server-assigned identity for an exercise link. A numeric id can be reused after deletion. */
  instance_id?: string | null;
  /** Trimmed, 1 to MAX_NAME characters. */
  name: string;
  /**
   * The situation: `pills(filter)` of lib/modern/filter.ts, 1 to MAX_STEPS steps, checked with the
   * Reports chain validator and stored as sent. Scope steps (date, stakes, mode, session) are a
   * 422: opening a spot keeps the scope the user has set.
   */
  steps: Step[];
  session_type: SessionType;
  note: string | null;
  /** Local datetime without a zone, as `started_at`. */
  created_at: string;
  work: SpotWork | null;
  /** Attached hands (hands.id of this workspace), in the order attached; a repeated id is stored once. */
  hand_ids: string[];
}

export interface SavedSpotsDoc {
  spots: SavedSpot[];
  /** In answers only, when above 0: stored spots this version can't read. */
  unreadable?: number;
}

/** Steps that name this database's data: left out of a file or link. `room` stays (site ids are the same everywhere). */
export const LOCAL_STEP_KINDS = ['with', 'table', 'tourn'] as const;

/** One spot of a file: no work, note or hands, which belong to the database it came from. */
export interface SpotFileEntry {
  name: string;
  session_type: SessionType;
  /** The spot's steps without LOCAL_STEP_KINDS. */
  steps: Step[];
}

/** A shared spot (file or link). */
export interface SpotFile extends SpotFileEntry {
  version: 1;
  kind: 'mimir-spot';
}

/** A prepared set of spots in one file. */
export interface SpotSetFile {
  version: 1;
  kind: 'mimir-spot-set';
  name: string;
  spots: SpotFileEntry[];
}
