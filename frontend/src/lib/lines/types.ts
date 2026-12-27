/**
 * Line builder model (M8). A line is an ordered list of actions per street; `toDsl` (lib/lines/dsl.ts)
 * turns it into the matcher notation carried by the Reports `line` step (filter dialog: the
 * Actions tab and Custom Filter).
 *
 * Matching (backend matcher, same as every General/Reports stat): on each street the actions must
 * appear in this order; between two listed actions only folds/checks may be skipped; every listed
 * street must match; `villain` actions with `same` bind one villain across the line (V1).
 */
import type { Pos, Street } from '../reports/types';

export type LineActor = 'hero' | 'villain';
export type LineActionType = 'fold' | 'check' | 'call' | 'bet' | 'raise';
/** Raise kinds the matcher can express directly. */
export type RaiseKind = 'any' | 'open' | '3bet';

export interface LineAction {
  id: string; // stable UI key
  street: Street;
  who: LineActor;
  a: LineActionType;
  raise?: RaiseKind; // only for 'raise' (open = first raise "fr", 3bet = "3b")
  pos?: Pos[]; // actor's position group(s); empty/undefined = any
  /** villain only: the same villain as the line's other bound villain actions (V1). Default true. */
  same?: boolean;
  /** Hand2Note's "First player's action on street": matcher flag `first` */
  first?: boolean;
  /** "was the last action of this player on this street" */
  last?: boolean;
  /**
   * Hand2Note's "Position postflop to VPIPed players" / "Position postflop to active players"
   * (In / Out of Position): in or out of position to every other active player who
   * VPIP'd / to every other active player (matcher flags ipv / oopv, ipl / oopl). Undefined = any.
   */
  vsVpip?: Relative;
  vsActive?: Relative;
  /**
   * Call / bet / raise: the action's size in bb (Hand2Note "{Action} size", in big blinds:
   * the raise-to amount of a raise, the chips put in otherwise), both ends included; hi null = no
   * upper end (matcher `amt=lo-hi`).
   */
  size?: { lo: number; hi: number | null };
}

export type Relative = 'ip' | 'oop';

export interface Line {
  actions: LineAction[];
}

/**
 * Filter-dialog Actions tab (H2N's per-street "action rows"): rows on one street are OR'd, streets
 * AND'd; a row is hero's whole action on that street, e.g. "Bet Call" = hero bets, a villain raises,
 * hero calls. Converted to the same `line` step (rows joined with "|").
 */
export type StreetRow =
  | 'raise' | 'raise_fold' | 'raise_call' | 'raise_raise' | 'fold'
  | 'call' | 'call_fold' | 'call_call' | 'call_raise'
  | 'bet' | 'bet_fold' | 'bet_call' | 'bet_raise'
  | 'check' | 'check_fold' | 'check_call' | 'check_raise';

export interface ActionRows {
  streets: Partial<Record<Street, StreetRow[]>>; // preflop: no bet_* / check_* rows
  /** per street: "Selected action was the last action on this street" */
  last: Partial<Record<Street, boolean>>;
  /**
   * Faced preflop (OR'd): what hero faced before his first preflop action (3-Bet / 4-Bet / 5-Bet:
   * the re-raise of his own raise; Hand2Note counts it when any of hero's decisions faced it).
   * Only the situations the matcher can express (see `FACED_PREFLOP` in lib/lines/dsl.ts);
   * UI-only like the rows.
   */
  faced?: FacedPreflop[];
}

export type FacedPreflop =
  | 'unopened' | 'one_limp' | 'two_plus_limps' | 'limp_raise'
  | 'open_raise' | 'open_3bet' | 'raise_call' | 'raise_calls'
  | 'three_bet' | 'four_bet' | 'five_bet';

// ── Hand export (M8) ─────────────────────────────────────────────────────────────────────
// GET /api/hands/export?<every /api/hands filter param, incl. chain, marked, tag_ids, player_id>
//     &sort=&order=&format=txt  → text/plain attachment "Mimir Poker hands.txt": the original hand
//     histories of the whole filtered list (not just the page), in list order, separated by two
//     blank lines; at most 100,000 hands (header `X-OHM-Truncated: 1` when capped).
// Copy Hand History uses the hand detail's `raw_text` (GET /api/hands/{id}).
