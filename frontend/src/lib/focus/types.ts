/**
 * Focus contract (frontend ↔ backend): the spot tree and the lines of a spot.
 *
 * Backend: `backend/app/reports/spot_tree.py`, `spot_lines.py`, `backend/app/api/spot_tree.py`
 * (POST /api/reports/spot-tree, POST /api/reports/spot-lines). The rules below are stated in full
 * in those module docstrings: change both sides together.
 *
 * Mimir Poker's own analytics. Not checked against Hand2Note: the tree, the intervals, the field
 * and the norm are ours and have no Hand2Note number to match. A node's money is the Reports'
 * (the same hands and the same bb/100 as the node's `steps` give there).
 *
 * Every percent is 0-100. Every `*_ci` / `ci` is a two-sided 95% interval `[low, high]` in the
 * number's own unit (`SpotTreeRules.ci_z`), null without a sample. Money is bb/100, EV is the
 * all-in adjusted win rate.
 *
 * Own past (own numbers before and now): send the same query with the earlier period's chain
 * (`compareQuery`), `field: false` and no `norm`, then join on `SpotNode.id`. Ids depend only on
 * the view, the dims and the keys, so they match between requests. The interval of a difference
 * is sqrt(se² + se²) of the two nodes.
 */
import type { ReportQuery, Step, Street } from '../reports/types';
import type { SessionType } from '../players/types';

/** `start`: how the hand started (hand-start row, then the dims). `pot`: how the preflop ended (pot type, role, place, position pair). */
export type SpotView = 'start' | 'pot';

/** Levels under the top one. `start` takes pos, raiser, stack, vs; `pot` takes role, place, pair, stack, vs. */
export type SpotDim = 'pos' | 'raiser' | 'stack' | 'vs' | 'role' | 'place' | 'pair';

/** Top level of a view (`SpotNode.dim` of a node without a parent). */
export type SpotTopDim = 'spot' | 'pot';

/**
 * Line levels (docs/specs/MODERN-UI.md "Spots" › "Lines"): per street, the player's first decision
 * (`<street>_first`, a group) and his line (`<street>_line`) under it. They hang under the leaves of
 * the chosen levels, one street per request (`SpotTreeQuery.under`), never in `dims`: Focus never asks
 * for them. The `start` view has only the preflop ones; the `pot` view flop, turn and river.
 * Not checked against Hand2Note: our own.
 */
export type SpotLineDim =
  | 'preflop_first' | 'preflop_line' | 'flop_first' | 'flop_line'
  | 'turn_first' | 'turn_line' | 'river_first' | 'river_line';

/** The hand-start rows' display groups, for summing `start` nodes on a screen. */
export type SpotGroup = 'unopened' | 'one_raiser' | 'limped' | 'several' | 'other';

export interface NormOptions {
  /** Hands a regular needs in a game to count for it; default `SpotTreeRules.min_player_hands`. */
  min_player_hands?: number;
  /** Hands a norm needs at a node; default `SpotTreeRules.min_node_hands`. */
  min_node_hands?: number;
}

/**
 * `chain`: plain steps only; a spot step is a 422 (so is a dim of the other view, or a repeated
 * one). Nodes carry their own `steps`: a drill-down needs no new tree.
 */
export interface SpotTreeQuery extends ReportQuery {
  /** Default 'start'. */
  view?: SpotView;
  /**
   * Levels in order; default by format: cash `pos, raiser` (`start`), `role, place, pair` (`pot`);
   * tournaments put `stack` first. `vs` is dropped for tournaments: read the echoed
   * `SpotTreeResponse.dims`.
   */
  dims?: SpotDim[];
  /** Absent = no norm is read. `{}` = the default rule. Tournaments never get one. */
  norm?: NormOptions;
  /** Default true. False leaves out every field baseline: the cheap request for the own past. */
  field?: boolean;
  /**
   * Keys of a leaf of (view, dims), plus the line keys of the streets already open: the response's
   * `nodes` are then only the next street's groups and lines under that node (the base tree is a
   * request without it; its nodes and numbers are unchanged). The leaf's levels come first; each open
   * street adds `<street>_line` (its `<street>_first`, as in a node's `keys`, follows from the line
   * key). 422 when it names a dim outside the view or the dims, is not a leaf, holds 'other', 'more',
   * `pot: 'no_flop'` or a line that ends there (last letter F, a heads-up line's last letter f, 'A',
   * 'none', or the river; a multiway `m…f` opens: someone all in may still be in the hand), or
   * goes past preflop in the `start` view. Our own, not checked against Hand2Note.
   */
  under?: SpotKeys;
  /** How thin lines merge into "Other lines"; only read with `under`. */
  lines?: LineRules;
}

/**
 * The merge of thin lines under one first-decision group (`more`). Rates are computed before it;
 * groups, 'A' and 'none' never merge. Two exceptions: a single line that would merge stays its own
 * row, and when every line of the group's top `max_rows` is thin none of them merges (only lines
 * past the top do). Not checked against Hand2Note: chosen.
 */
export interface LineRules {
  /** Lines with fewer hands merge; default `LINE_MIN_HANDS`, 20. */
  min_hands?: number;
  /** Lines beyond this many per group (by hands) merge; default `LINE_MAX_ROWS`, 12. */
  max_rows?: number;
  /**
   * The comparison: the line keys the shown subtree kept as their own rows; every other line merges,
   * whatever its hands, so the two requests' rows join by id. Overrides `min_hands` / `max_rows`.
   */
  keep?: string[];
}

/** A hit count over its sample. */
export interface Frequency {
  hits: number;
  opps: number;
  pct: number | null;
  ci: [number, number] | null;
}

/**
 * The same frequency of the other players in the same spot and games, on every stake the
 * target's rows are in: rows, not players, so it needs no stable names. Standardised on the
 * target's own samples per game, so `pct` is not `hits / opps`.
 */
export interface FieldFrequency extends Frequency {
  /** Share (0-1) of the target's sample whose games the field has rows in. */
  coverage: number;
}

/** One action or line of a node, next to the field's. */
export interface SpotAction extends Frequency {
  key: string;
  label: string;
  street: Street;
  field: FieldFrequency | null;
}

export type NormSource = 'regs' | 'regs_parent' | 'pool';

/**
 * A norm in EV bb/100. Always show its `source`: `regs` regulars at this node; `regs_parent`
 * regulars at the parent node, for a thin node; `pool` every other player: "average player, after
 * rake", not a target to reach.
 */
export interface SpotNorm {
  ev_bb100: number;
  se: number | null;
  ci: [number, number] | null;
  hands: number;
  /** Share (0-1) of the target's node hands in games the norm has rows in. */
  coverage: number;
  source: NormSource;
}

/**
 * Keys of a node: its path by level, e.g. `{spot: 'open_raise', pos: 'BB', raiser: 'BTN'}`; a line
 * node adds its line levels, e.g. `{pot: 'single_raised', role: 'raiser', place: 'ip', pair:
 * 'BTN_vs_BB', flop_first: 'xB', flop_line: 'xBf'}`.
 */
export type SpotKeys = Partial<Record<SpotTopDim | SpotDim | SpotLineDim, string>>;

/**
 * A line node's rate (`SpotNode.rate`, `first`): how often the rated side did the node's last
 * action, over the hands that share everything before it. Not checked against Hand2Note: our own.
 *
 * - A group (`<street>_first`): `who` 'you', over the groups with the same leading group of the
 *   opponents ("you: 48% after their check"); `of` '' = the first decision with nobody before it
 *   (preflop always: the leading group is dropped there), said "of all hands here".
 * - A line ending with your action (`XbF`, `bC`, `xX`): `who` 'you', `of` the line without that
 *   action (`XbF` over `Xb*`).
 * - A line ending with their answer (`xBf`, `Xx`, `XbRc`): `who` 'they', `of` the line through your
 *   last action (`xBf` over `xB*`).
 *
 * `hits` the node's hands, `opps` the prefix's; `pct` under `FOCUS_MIN_DECISIONS` (200) opps gets the
 * thin marker on screen. `field`: the other players' same rate at the node, standardised over the
 * cohorts like every `FieldFrequency`; its prefix sums count lines the player never took.
 */
export interface LineRate extends Frequency {
  /** The shared prefix, a display key ('' = all hands here). */
  of: string;
  /** Whose action is rated. */
  who: 'you' | 'they';
  field: FieldFrequency | null;
}

/**
 * One node. Flat list, parents first; siblings by hands, "other" last. Siblings partition their
 * parent: shares and `contribution_bb100` sum to the parent's. `key` 'other' is the visible rest:
 * hands in no row (walks, a squeeze in front), never drop it, or the rows stop adding up to the
 * win rate. A level that does not exist under a node is skipped (no raiser under `unopened`).
 *
 * Key values: `spot` a hand-start `FacedAction` or 'other'; `pot` 'no_flop' | 'limped' |
 * 'single_raised' | 'three_bet' | 'four_bet_plus' | 'other'; `pos` / `raiser` a `Pos`; `stack`
 * '0-20' | '20-40' | '40-60' | '60-100' | '100+' (bb, `SpotTreeRules.stack_cuts`); `vs` 'fish' |
 * 'regs' | 'other'; `role` 'raiser' | 'caller'; `place` 'ip' | 'oop' | 'middle'; `pair`
 * '<own>_vs_<opponent>' (two `Pos`) or 'multiway'.
 *
 * Line levels (a response to `SpotTreeQuery.under`; docs/specs/MODERN-UI.md "Spots" › "Lines"), keys
 * in display form (lib/spots/lines.ts): `<street>_first` the opponents' leading group and your first
 * action ('X', 'B', 'xX', 'xB', 'bF', 'bC', 'bR', `m` first when 3+ players started a postflop street;
 * preflop without the leading group: 'F', 'C', 'R', 'X'), 'A' (in the hand with no decision: you
 * or everyone else is all in) or 'none' (a preflop walk); nothing opens under 'A' / 'none'.
 * `<street>_line` the whole line on that street ('XbC', 'xBf', 'mXbC'), under its group, or 'more'
 * (the merged thin lines, "Other lines"). 'other' at a line level: hands without a stored line
 * (`unstored_hands`) or an anomaly; no steps, as at every level. Groups sum to their parent and
 * lines to their group (hands, shares, contributions). A line node: `group` null, `actions` [],
 * `norm` and `gain_*` null, `label` the letters (the screen writes its own words). Its money is
 * selected by how the hand ended (`XbF` always loses): the screen mutes it and reads money on the
 * group rows.
 */
export interface SpotNode {
  /**
   * Path of keys, e.g. 'open_raise/BB/BTN'. Stable between requests of one view and dims. A line
   * node's id is its parent's id + '/' + its key.
   */
  id: string;
  parent: string | null;
  dim: SpotTopDim | SpotDim | SpotLineDim;
  key: string;
  keys: SpotKeys;
  /** `start` view only, else null. */
  group: SpotGroup | null;
  label: string;
  /** Every level's label, ' · ' between them. */
  title: string;
  /**
   * Steps that add this node to the filter chain (append them), for Reports, Hands and saved
   * spots; null when no chain says exactly this node (an 'other' on its path). A `start` node's
   * first step is a hand-start `faced`.
   */
  steps: Step[] | null;
  hands: number;
  /** Of `SpotTreeResponse.total_hands`, 0-1. */
  share: number;
  bb100: number | null;
  bb100_se: number | null;
  bb100_ci: [number, number] | null;
  ev_bb100: number | null;
  ev_se: number | null;
  ev_ci: [number, number] | null;
  /**
   * share x EV bb/100: what this node adds to the total win rate, in bb/100 of all hands. The
   * ranked spots (lib/focus/rank.ts) set it against folding (lib/focus/fold-cost.ts); it needs no norm.
   */
  contribution_bb100: number;
  contribution_se: number | null;
  contribution_ci: [number, number] | null;
  /**
   * `start`: the first preflop decision (fold, check, call, raise; a sample is a decision where it
   * was possible, so they need not sum to 100). `pot`: the node's lines (`SpotLine.key`). Sample 0
   * is left out; `field` is null when the query had `field: false` or the chain blocks it.
   */
  actions: SpotAction[];
  norm: SpotNorm | null;
  /**
   * share x (norm - EV bb/100), set only for a `regs` norm with at least
   * `SpotTreeRules.min_gain_hands` hands, else null. A secondary column, never the ranking.
   */
  gain_bb100: number | null;
  gain_se: number | null;
  gain_ci: [number, number] | null;
  /**
   * A line level's rate (`LineRate`): a group's first-decision rate, a line's own rate. Null at the
   * other levels, on 'more' and 'other' (no one prefix), and on 'A' / 'none' (no decision).
   */
  rate?: LineRate | null;
  /**
   * On a `<street>_line` node: its group's first-decision rate (the group's `rate`), so a group drawn
   * as its one line shows both figures. Null elsewhere.
   */
  first?: LineRate | null;
}

/**
 * A stat listed beside the tree. Its opportunities cut across the nodes, so it is never added to
 * them. `vs_me`: the other players' same stat against the target, in the chain's hands (their
 * stored bits; none = no such sample).
 */
export interface SpotOverlap extends Frequency {
  /** The General row key. */
  key: string;
  label: string;
  street: Street;
  /** Opportunities over `total_hands`, 0-1. */
  share: number;
  /** Over the opportunity hands. */
  ev_bb100: number;
  ev_se: number | null;
  ev_ci: [number, number] | null;
  steps: Step[];
  field: FieldFrequency | null;
  vs_me: Frequency | null;
}

/** A game of the target with the rows the baselines read in it. */
export interface CohortGame {
  room: string;
  site_id: number;
  bb: number | null;
  mode: 'fast' | 'regular';
  tsize: number | null;
  /** The target's hands. */
  hands: number;
  reg_hands: number;
  field_hands: number;
}

/** The regulars behind the norm. Set when a norm was asked for and could be read. */
export interface NormCohort {
  /** Regulars meeting the hands rule in at least one of the target's games. */
  players: number;
  hands: number;
  /** False: too few such players (`SpotTreeRules.min_players`), the regulars were not read. */
  used: boolean;
  games: CohortGame[];
}

/** The rules a response was built with: show them, don't repeat them on the client. */
export interface SpotTreeRules {
  ci_z: number;
  stack_cuts: number[];
  min_player_hands: number;
  min_node_hands: number;
  min_players: number;
  /** A norm covering less of the target's hands than this (0-1) is not used. */
  min_coverage: number;
  min_gain_hands: number;
}

/**
 * Empty target or chain: `total_hands` 0, every number null, `nodes` and `overlaps` empty.
 *
 * With `under` (one street of line levels): `nodes` are that street's groups and lines only;
 * `bb100` / `ev_*` / `norm` / `cohort` are null, `overlaps` is [], `norm_source` is 'none', and
 * `total_hands` is the chain's (so shares and contributions stay of all hands); `unstored_hands`
 * counts that street's rows without a stored line under the node.
 */
export interface SpotTreeResponse {
  view: SpotView;
  /** The dims the tree was built on. */
  dims: SpotDim[];
  session_type: SessionType;
  /** The chain's hands: the answer to "is it real?" with the five numbers below. */
  total_hands: number;
  bb100: number | null;
  bb100_se: number | null;
  bb100_ci: [number, number] | null;
  ev_bb100: number | null;
  ev_se: number | null;
  ev_ci: [number, number] | null;
  /**
   * Hands without the stored spot columns (a rebuild in progress): they sit in 'other'. With
   * `under`: the node's hands without a stored line on the requested street (`line_<street>` NULL).
   */
  unstored_hands: number;
  /**
   * The request's `under`, echoed; null without one. Absent: a backend older than line levels, which
   * ignored `under` and sent the base tree ("Update the app to see lines").
   */
  under?: SpotKeys | null;
  /** The best source any node uses: 'regs' covers `regs_parent`. Tournaments: 'none'. */
  norm_source: 'regs' | 'pool' | 'none';
  /** All the chain's hands against the norm, on the same gate (`regs` or `pool`). */
  norm: SpotNorm | null;
  cohort: NormCohort | null;
  /** Step kinds the field and the norm leave out, for sample size: the time steps. Say so on screen. */
  ignored_steps: string[];
  /** Step kinds that block the field and the norm (steps on cards: an opponent's cards are his showdowns only). */
  blocked_steps: string[];
  rules: SpotTreeRules;
  nodes: SpotNode[];
  overlaps: SpotOverlap[];
}

/**
 * `chain`: the filter chain, plain steps only. `node`: `SpotNode.keys` of the spot.
 *
 * A group or line node (`node` with line levels: the `pot` view's flop, turn, river, the `start`
 * view's preflop) whose last street has your bet or raise: one `bet` line per such action, its sizes
 * read over the line through that action (`XbR*`, `m` kept: a `…c` node alone holds only called
 * bets), the fold from the line keys, the field from the other seats with the same prefix (the
 * Overview's "Your bet", `LineSizes`). A line node without a bet or raise on its last street: no
 * lines (the regular lines below are read only for nodes without line levels). 422 for a skipped
 * street, a level under a group or under a line that ends, or a key no line shows. Not checked
 * against Hand2Note: our own.
 */
export interface SpotLinesQuery extends ReportQuery {
  view?: SpotView;
  node: SpotKeys;
}

/**
 * One bet size of a line. `bet` line: `count` the target's bets of the size, `fold` how often
 * everyone folded to them, `field_fold` the same for other players' bets of that size in this
 * spot. `answer` line: `count` the bets of the size he faced, `fold` his folds, `field_fold` other
 * players' folds to such bets.
 */
export interface SpotSize {
  /**
   * A Bet Sizing bucket id (`betsize` step). A line node's postflop raises use buckets of their own
   * (`line_raise_*`: raise-to as a multiple of the bet raised, up to 2.5x / 2.5-3.5x / 3.5-5x /
   * over 5x, all-ins included; backend `spot_lines.LINE_RAISE_BUCKETS`), which no step reads.
   * Not checked against Hand2Note: chosen.
   */
  bucket: string;
  label: string;
  count: number;
  /** Share of the sized actions, 0–100. Each preflop raise belongs to one unit. */
  share: number | null;
  /**
   * The fold share at which such a bet breaks even with nothing behind it, as the band the bets
   * of the bucket span: chips risked / (chips risked + the pot before them), no rake, no later
   * street. Arithmetic on stated amounts, not a norm.
   */
  required_fold: [number, number] | null;
  fold: Frequency | null;
  field_fold: Frequency | null;
}

/**
 * On a line node (`SpotLinesQuery`) every line is a `bet` line for one of your bets or raises: `key`
 * and `label` the display key through it (`xB`, `XbR`, `mxB`, preflop `RrR`); the frequency the fold
 * it got, from the line keys: `hits` the hands whose line goes on with everyone folding (`XbRf`),
 * `opps` every hand through the bet (`XbR*`); `field` the same over the other players' rows with
 * that prefix; `vs_me` null; `steps` the prefix's `sline` (`XbR*`); `sizes` decoded from the most
 * recent rows, `fold` there being the same "everyone folded", `share` of the bets read (a bet in no
 * bucket, such as a postflop bet with too little behind it, is in no row; postflop raises are read
 * in the `line_raise_*` buckets, which cover every size).
 */
export interface SpotLine extends Frequency {
  /**
   * `start`: fold, check, call, raise. `pot`: cbet, check_cbet, barrel2, barrel3, fold_cbet,
   * call_cbet, raise_cbet, donk, flop_aggression. A line node: the display key through the bet.
   */
  key: string;
  label: string;
  street: Street;
  /** The kind of size table: `bet` his bet or raise, `answer` his fold to one; null: none. */
  sized: 'bet' | 'answer' | null;
  /** Against anyone: the other players in the same spot and games. */
  field: FieldFrequency | null;
  /**
   * The same rows, only where the raiser in front of them (`start`) or the one opponent left
   * (`pot`) was the target, in the chain's hands. Null where there is no such player (an unopened
   * or a multiway spot) or no such hand.
   */
  vs_me: Frequency | null;
  /** Steps that open the line, after the node's `steps`; null when none says it exactly. */
  steps: Step[] | null;
  sizes: SpotSize[];
}

/**
 * An 'other' or a 'more' (merged lines, whose keys `node` does not hold) in `node`, or a spot
 * without hands: `hands` 0 and no lines. A line node: `hands` the node's own.
 */
export interface SpotLinesResponse {
  view: SpotView;
  node: SpotKeys;
  hands: number;
  lines: SpotLine[];
  /** A size table read only the most recent rows (the rest of the line is complete). */
  sizes_capped: boolean;
  ignored_steps: string[];
  blocked_steps: string[];
}
