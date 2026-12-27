/**
 * Import contract (frontend ↔ backend), milestone M7.
 *
 * ── 1. Jobs, cancel, date range (every streaming import) ───────────────────────────────────
 * POST /api/import/files/stream and POST /api/import/h2n accept the
 * query params `date_from` / `date_to` (ISO dates, inclusive, day-start hour applied like every
 * other day filter). Hands outside the range are skipped and counted in `out_of_range`.
 * The NDJSON stream's FIRST line is `ImportStart`; progress lines and the final line carry
 * `out_of_range`; the final line has `cancelled`.
 * POST /api/import/jobs/{job_id}/cancel → 204 (404 unknown/finished job). The import stops after
 * the batch in progress; hands already written stay (H2N does the same), finalisation runs, and
 * the stream ends with `{ type: 'done', cancelled: true, ... }`.
 * `tournament_hands` (progress and done lines): how many of `imported` are tournament hands
 * (GGPoker, PokerStars, 888poker, Winamax, partypoker; 0 = none). They are kept out of every
 * cash screen (backend/app/session_scope.py); the import result says where they are.
 * `summaries` / `summary_duplicates` (progress and done lines): tournament summary files stored /
 * already stored (GGPoker, PokerStars, 888poker, Winamax; backend/app/tournament_summaries.py).
 * Summary files are found in an upload (also inside a zip next to the hands; uploads read .txt
 * and .zip). Hand2Note 4 imports only original hand histories. Uploaded summaries are written
 * before the hands, the date range does not apply to them, and a file that does not parse is an
 * error. The description line shows `<n> summaries`, and a
 * duplicate summary counts in `<n> duplicates` like a hand (lib/import-ui.ts allDuplicates).
 * `replaced` (progress and done lines; 0 = none): hands already stored but refused (left out of
 * every number: a GG download damages about one hand in 750) whose new copy reads clean; the clean
 * copy replaces the stored one (backend app/api/import_hands._clean_copy). Not in `imported` or
 * `duplicates`. Hand2Note keeps the first copy instead.
 */
export interface ImportStart {
  type: 'start';
  job_id: string;
  total: number; // hands found in the source (before dedup / date filtering)
}
export interface ImportProgress {
  type: 'progress';
  processed: number;
  total: number;
  imported: number;
  duplicates: number;
  errors: number;
  out_of_range: number;
  tournament_hands: number;
  summaries?: number;
  summary_duplicates?: number;
  replaced?: number;
  hands_per_sec: number;
}
export interface ImportDone {
  type: 'done';
  imported: number;
  duplicates: number;
  errors: number;
  out_of_range: number;
  cancelled: boolean;
  tournament_hands: number;
  summaries?: number;
  summary_duplicates?: number;
  replaced?: number;
  error_details: string[];
  elapsed_ms: number;
  hands_per_sec: number;
}
export type ImportEvent = ImportStart | ImportProgress | ImportDone;

/** The Import dialog's "Hands from" choice (components/import/ImportDateRange.tsx). */
export interface ImportDateFilter {
  /** Relative preset id (re-derived at Apply) or undefined for a custom range / all time. */
  preset?: string;
  from?: string;
  to?: string;
}
// Always opens on All Time, not remembered: a narrower range kept from an earlier import would quietly skip hands. "Last Session" is not offered.

/**
 * ── 2. Auto-import (backend watcher; works in Electron and the browser dev setup) ───────────
 * Config: the generic config store, section 'auto_import' (GET/PUT/DELETE /api/config/auto_import).
 * The watcher (backend/app/auto_import.py) ticks every 0.5 s while enabled with ≥ 1 folder and no
 * other import/rebuild runs: it scans each folder recursively for hand-history files (.txt),
 * reads only what was appended since the last tick (per-file size / mtime / byte offset per target
 * workspace, persisted so a restart does not re-read everything; a file that shrank is re-read
 * from 0; clearing a workspace's hands, deleting it or restoring a DB starts over), imports new
 * hands into `workspace_id` (duplicates skipped), and bumps the data generation. A new file is
 * picked up within 2 s. The last hand of a file is imported once the file is quiet for 1 s AND
 * the hand looks finished for its site (summary section etc.), or after 60 s quiet regardless.
 * A hand that fails to import is skipped and named in `last_error` (the rest go on).
 * Archiving (off by default in OHM — it moves the user's files): every 150 s, files of EARLIER
 * days (newest hand before today's day start), untouched for 5+ minutes, whose hands are all in
 * the DB are copied to `<archive_dir>/<Site>/<YYYY>/<MM>/<DD>/<file name>` (appended if it
 * exists), verified, and removed. PUT rejects (422) an archive folder that is or contains a
 * watched folder. Tournament summary files (GG, PokerStars, 888, Winamax) are stored once quiet
 * for 1 s (`session_summaries`)
 * and archived, once stored, to `<archive_dir>/<Site>/summaries/<file name>` on any day.
 */
export interface AutoImportConfig {
  restore_id?: string; // returned after a restore, echoed on every save to reject edits from an older file
  enabled: boolean; // default false
  workspace_id: number | null; // target workspace; null = the first workspace (UI sets the active one)
  folders: string[]; // absolute paths, de-duplicated (case-insensitive on macOS/Windows)
  archive_enabled: boolean; // default false
  archive_dir: string | null; // default null = `<home>/Documents/OHM Hand Archive`
}
/** GET /api/auto-import/status (polled by the status bar every 2 s while enabled). */
export interface AutoImportStatus {
  enabled: boolean;
  running: boolean; // a tick is importing right now
  workspace_id: number | null;
  session_hands: number; // hands auto-imported since the app started (or since it was re-enabled)
  session_tournament_hands: number; // of session_hands: tournament hands (kept out of cash screens)
  session_summaries?: number; // tournament summary files stored since the app started
  hands_per_hour: number; // over the last 60 min
  last_import_at: string | null; // ISO datetime
  watched_files: number;
  last_error: string | null;
  /** Folders whose hand-history files exceed 50 MB (warning only; OHM keeps importing). */
  large_folders: { path: string; bytes: number }[];
}
// Electron: preload exposes `pickFolder(defaultPath?: string): Promise<string | null>` (native
// folder dialog). In the browser the section offers a path text field instead.
