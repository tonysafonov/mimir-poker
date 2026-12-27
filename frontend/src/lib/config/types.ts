/**
 * Configuration sections contract (frontend ↔ backend).
 *
 * Every section saves on change (no Save button) and most have "Reset to default" (confirm
 * dialog). Generic store for JSON sections: backend/app/config_sections.py +
 * backend/app/api/config.py, rows in the `settings` table under `config.<section>` (global, not per
 * workspace). A missing key = the default.
 *
 *   GET    /api/config/{section}         → ConfigEnvelope<T>
 *   PUT    /api/config/{section}  T      → ConfigEnvelope<T> (full value; validated → 422)
 *   DELETE /api/config/{section}         → ConfigEnvelope<T> (reset to default)
 *
 *   PATCH /api/players/{id}/notes validates color_tag = '' | null | '1' (Fish) | '2' (Reg) (422 otherwise).
 *
 * Sections served by this store: 'stat_appearance' | 'game_types' | 'player_class_rules' | 'auto_import'
 * | 'rooms' | 'rakeback' | 'bonuses' | 'hand_repair'. The retired 'color_markers' section and its id
 * counter (GET /api/config/color_markers/next-id) answer 404.
 * Other sections keep their own APIs:
 *   hero nicknames → /api/sites + /api/workspaces/{id}/heroes (M0)
 *   aliases        → /api/identities (+ new fields and CSV below), no reset
 *   marked tags    → /api/tag-defs (reset = POST /api/tag-defs/reset)
 *   other          → /api/app-settings (reset = DELETE /api/app-settings → defaults of
 *                    session_max_break_minutes and day_start_hour)
 */

export interface ConfigEnvelope<T> {
  value: T;
  default: T;
  is_default: boolean;
  /** Only auto_import after a restore. PUT the unchanged, disabled value with
   * confirm_restore set to this ID to approve the listed paths, or DELETE to discard. */
  restore_review?: string;
}

/** Stat Appearance (the H2N_APPEARANCE constants in lib/format/h2n.ts become these). */
export interface StatAppearance {
  one_decimal_below: number; // 0-100, default 10: one decimal strictly inside (-x, x)
  show_99_for_100: boolean; // legacy wire field, ignored for display
  leading_zero: boolean; // default false: "05" for single digits
  shorten_amounts: boolean; // default true: 1.2k
  show_sample_below: number; // int ≥ 1, default 15: show the small sample number when 0 < sample < x
  dim_below: number; // int ≥ 1, default 10: dim the value when sample < x
  /**
   * Dim small-sample values (default true). Replaces Hand2Note's small-sample opacity setting: we don't
   * fade (DESIGN-TOKENS.md), a dimmed value is drawn in the subtle text level. An older stored
   * `small_sample_opacity` < 1 reads as true, 1 as false.
   */
  dim_small_samples: boolean;
  // Legacy wire fields. Stats always shows overall values, with Vs Hero in the tooltip and detail.
  vs_user_substitute_above: number;
  show_vs_user: boolean;
  show_vs_user_above: number;
  // Not mapped: "Show stat sample in parenthesis", sample font / colour / size and "show stat
  // sample": Hand2Note uses them only in its HUD (not built here).
}

/** "Who is regular?" rule (one profile: OHM is NL Hold'em cash). Inclusive ranges in percent. */
export interface RegRule {
  six_max_profile?: boolean; // Fixed 6-max cash rules. Saved manual ranges stay intact.
  min_hands: number; // default 10: below → fish
  vpip: [number, number]; // default [0, 35]
  pfr: [number, number]; // default [0, 30]
  vpip_minus_pfr: [number, number]; // default [0, 10]
  limp: [number, number]; // default [0, 20]
  auto_reg_hands: number; // default 20000: at or above → reg regardless of stats
}
export interface GameTypesConfig {
  reg_rule: RegRule;
}

/** A player class's colour: the Field's type tokens (DESIGN-TOKENS.md "Player types"). */
export type PlayerClassColor = 'chart-fish' | 'chart-reg';

/**
 * A player class as drawn (Fish or Reg): its id is what `players.color_tag` stores when the class is
 * set by hand. Its colour is the Field's type token; swatches are drawn by id
 * (lib/players/class-colors.ts `classDot`), so an older answer's tag colour draws the same. The
 * classes are fixed (`PLAYER_CLASSES`).
 */
export interface ColorMarker {
  id: number; // 1 = "Fish" (chart-fish, not regular), 2 = "Reg" (chart-reg, regular)
  name: string;
  color: PlayerClassColor;
  is_regular: boolean;
}

/**
 * A rule of the user's own for one player class (docs/specs/FIELD.md §14.5): a player with at least
 * `min_hands` valid cash hands in the workspace whose every given stat lies inside its inclusive
 * [lo, hi] range (percent) is put in the class. An absent / null range is not checked; at least one
 * range must be given (422 otherwise). The stats are the classification pass's (General rows V01, V02,
 * P07, P22, P26F, WTSD and won bb), so a rule needs no rebuild. Tournament hands are not read: in
 * tournaments a rule's class comes from the player's cash hands.
 */
export interface MarkerRule {
  min_hands: number;
  vpip?: [number, number] | null;
  pfr?: [number, number] | null;
  vpip_minus_pfr?: [number, number] | null;
  three_bet?: [number, number] | null;
  limp?: [number, number] | null;
  /** Fold to Steal from the big blind (row P26F). */
  fold_to_steal?: [number, number] | null;
  /** Showdowns among hands with a flop action (Stats §4.7). No range matches an empty sample. */
  wtsd?: [number, number] | null;
  /** Won bb/100 over his cash hands; range -1000..1000 (the other ranges 0..100, vpip_minus_pfr -100..100). */
  bb100?: [number, number] | null;
}

/** The two player classes by key. */
export type PlayerClass = 'fish' | 'reg';

/**
 * Section 'player_class_rules' (FIELD.md §14.5): the user's rule for each class; null = none (the
 * default for both: Mimir Poker ships no rule). Unknown keys are refused (422). Not in the rebuild
 * fingerprint.
 */
export interface PlayerClassRules {
  fish: MarkerRule | null;
  reg: MarkerRule | null;
}

/**
 * The two player classes (backend app/config_sections.py DEFAULT_MARKERS): fixed. A class set by
 * hand stores its id in `players.color_tag`.
 */
export const PLAYER_CLASSES: readonly ColorMarker[] = [
  { id: 1, name: 'Fish', color: 'chart-fish', is_regular: false },
  { id: 2, name: 'Reg', color: 'chart-reg', is_regular: true },
];

/** The class of a key, as drawn. */
export function playerClass(key: PlayerClass): ColorMarker {
  return PLAYER_CLASSES[key === 'fish' ? 0 : 1];
}

// A player's class (docs/specs/FIELD.md §3.2, §14.5; one resolution in backend
// app/player_markers.py; Not checked against Hand2Note: chosen): the class set by hand
// (players.color_tag '1' / '2', from the player dialog, the Field's Names panel, the replayer's seat or
// the Extras player page) wins; else the user's Reg rule, then his Fish rule (a player both match is a
// Reg); else the reg rule's verdict when the player has at least its `min_hands` cash hands; else none
// (the Field's No type). Player lists (GET /api/players, PlayerDialog, the players split rows, the name
// card, the seat facts) return `reg: boolean | null` (the reg rule's verdict; null = no hands) and
// `marker: { id, name, color } | null` (the class; null = No type).

/**
 * Room codes (GET /api/sites `code`). 'IP' (iPoker) is no longer read and GET /api/sites leaves it
 * out; the code stays valid so a stored section that names it still reads (backend RoomCode).
 */
export type RoomCode = 'GG' | 'PS' | '888' | 'WPN' | 'WMX' | 'IP' | 'PP';

/**
 * Poker Sites (section 'rooms'): Hand2Note's "Time zone shift, hours (requires rebuilding stats)"
 * per room. Hours are added to the room's hand start times (UTC, backend app/clock.py) before
 * they are shown on the computer's clock. Integer -23..+23; a missing room = 0, zeros are
 * dropped on save (the canonical value lists only the shifted rooms). Default `{ time_zone_shift: {} }`.
 * An unknown room code or a value out of range answers 422. Saving does NOT rebuild: GET /api/health
 * reports `rebuild_required` (reason 'settings') until a rebuild applies it; until then imports keep
 * the shifts the stored times use, so all hands stay on one clock. When only the shifts changed, the
 * rebuild rewrites the hand times alone (seconds). Hand2Note's other half of the section (preferred
 * seat per table size) is HUD / replayer placement: not built.
 */
export interface RoomsConfig {
  time_zone_shift: Partial<Record<RoomCode, number>>;
}

/**
 * Rakeback (section 'rakeback'): Hand2Note's Configuration › Rakeback, a rakeback percent per account
 * (nickname + room). The Reports' Rakeback stat = rake paid ×
 * the account's percent / 100 (an account without a percent: 0); the Stats tab hides it while the
 * list is empty. Percent 0-100; an account listed twice → 422. Default `{ players: [] }`. Saving needs
 * no rebuild: the reports read it on every request. Cash only (a tournament's rakeback needs its fee).
 */
export interface RakebackEntry {
  room: RoomCode;
  username: string;
  percent: number;
}
export interface RakebackConfig {
  players: RakebackEntry[];
}

/** Currencies a bonus can be entered in (the rooms' cash currencies). */
export type BonusCurrency = 'USD' | 'EUR' | 'GBP' | 'CNY' | 'INR' | 'CAD';

/**
 * Bonuses (section 'bonuses'): Hand2Note's Configuration › Bonuses, dated amounts received by an
 * account (each with an id, amount, account, date, currency, description). The Reports' Bonus stat (Stats tab
 * only) sums the bonuses of the report player's accounts dated from the first to the last hand's day
 * of the report (amounts summed as entered); hidden while the list is empty. The day filter is ours on
 * purpose: Hand2Note counts every bonus of the accounts whatever its date,
 * so a report of one month would show every bonus ever entered. Ids are unique (→ 422) and new ones
 * are the largest + 1. A bonus is valid as Hand2Note's
 * Bonuses dialog accepts it (it saves only these): `amount` > 0, a
 * non-blank `description`, a non-blank `username` and a room (→ 422 otherwise; the description is
 * required, stored trimmed). Saving needs no rebuild.
 * Default `{ bonuses: [] }`.
 */
export interface BonusEntry {
  id: number;
  room: RoomCode;
  username: string;
  /** YYYY-MM-DD */
  date: string;
  amount: number;
  currency: BonusCurrency;
  description: string;
  /**
   * Mimir Poker's payout fields (the Money tab, lib/money/types.ts `Payout`), optional: what the
   * amount is, the month it is for ('YYYY-MM'), the games it is for. Absent = a cash bonus of the
   * date's month; the backend stores an entry without them exactly as before. The Bonus stat reads
   * amount and date only, so a payout counts there as a bonus of the same day and amount would.
   */
  kind?: 'rakeback' | 'bonus';
  for_month?: string;
  game?: 'cash' | 'mtt' | 'both';
}
export interface BonusesConfig {
  bonuses: BonusEntry[];
}

/**
 * Hand repair (section 'hand_repair'): read damaged GGPoker cash hands repaired (backend
 * app/hand_repair.py). Default `{ enabled: false }`: a hand the H2N rules refuse stays out of every
 * number, as Hand2Note leaves it. On: a refused GG cash hand whose damage can be undone is read
 * repaired ("Bet & Muck folds" as a fold, ...); `hands.raw_text` keeps the download. Changing it
 * needs a rebuild (part of the fingerprint while on). Not Hand2Note's behaviour.
 */
export interface HandRepairConfig {
  enabled: boolean;
}

// ── Rebuild fingerprint ──────────────────────────────────────────────────────────────────
// The backend fingerprints every input that stored stats/classifications depend on
// (STAT_VERSION + game_types + hand_repair while on), plus the room time zone shifts the stored hand times were built
// with. The fingerprint of the last rebuild is stored; GET /api/health adds
// `rebuild_required: boolean` (true when they differ and the DB has hands). RebuildBanner shows
// "Rebuilding stats is required" + a "Rebuild stats" button (confirm, then the existing rebuild)
// on Reports / Statistics / Sessions / Configuration. A rebuild (and the startup auto-rebuild)
// stores the new fingerprint. Changing game_types or a shift does NOT rebuild on its own.

// ── Aliases (identities) additions ───────────────────────────────────────────────────────
// player_identities gains `is_single_person BOOLEAN DEFAULT FALSE`, `pinned BOOLEAN DEFAULT FALSE`
// (PATCH /api/identities/{id} accepts both; GET returns them + `player_count`).
// GET  /api/identities/export.csv               → text/csv, no header, one line per member:
//      `alias name, nickname, site, True|False`
// POST /api/identities/import-csv?workspace_id=  multipart `file` → { aliases: n, players: m,
//      skipped_lines: k }. Lines need ≥ 3 fields (name, nickname, site); unknown site/nickname in
//      this workspace → skipped; grouped by alias name; existing alias with that name → members
//      added (merge); single person if any line says True.

// ── System info (Databases › Data folder) ───────────────────────────────────────────────
// GET /api/system/info → { data_dir: string; db_path: string; db_size_bytes: number;
//                          storage_backups: StorageBackup[] }
// DELETE /api/system/storage-backups/{name} → { status, storage_backups }
// Electron: preload exposes `openDataFolder()` (main process opens ITS OWN data dir with
// shell.openPath; the renderer never passes a path).
export interface SystemInfo {
  data_dir: string;
  db_path: string;
  db_size_bytes: number;
  /** Pre-2.0 copies of the database the format conversion kept (poker.duckdb.v1-<date>.bak). */
  storage_backups: StorageBackup[];
}

export interface StorageBackup {
  name: string;
  size_bytes: number;
  /** Unix seconds */
  modified: number;
}
