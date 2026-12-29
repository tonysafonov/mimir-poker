/**
 * Field tab contract (frontend ↔ backend): the field of the filter's hands, how it answers bets,
 * what it shows down and calls with, its make-up over time, the tournament slice, the hero's "worth
 * a look" groups, and the names (markers, dated notes, seat facts).
 *
 * Spec: docs/specs/FIELD.md (the § numbers below). Backend modules cite this file in their
 * docstrings; change both sides together. Hand2Note shows no field: every rule, grouping and
 * threshold here is Mimir Poker's own ("Not checked against Hand2Note: chosen"), except where a
 * number is a General cell, which counts what the same cell counts on the Stats tab, and the
 * postflop / preflop bb size buckets, which are the Bet Sizing buckets the stat popup shows.
 *
 * Endpoints (the reads are all GET, so none needs `data_version.READ_ONLY_POSTS`; the writes are
 * the notes, which move the data-version fingerprint through the middleware):
 *   GET    /api/opponents/field           FieldResponse        app/opponents_field.py     §4
 *   GET    /api/opponents/composition     CompositionResponse  app/field_composition.py   §5
 *   GET    /api/field/responses           ResponsesResponse    app/field_bets.py          §7
 *   GET    /api/field/aggression          AggressionResponse   app/field_bets.py          §8
 *   GET    /api/field/showdowns           ShowdownsResponse    app/field_bets.py          §9
 *   GET    /api/field/name-sizes          NameSizesResponse    app/field_bets.py          §14.6
 *   GET    /api/field/audits              AuditsResponse       app/field_audits.py        §11
 *   GET    /api/field/audits/checkback    AuditCard            app/field_audits.py        §11
 *   GET    /api/field/shoves              ShovesResponse       app/field_shoves.py        §13
 *   GET    /api/names/{id}/card           NameCard             app/player_notes.py        §14.3
 *   GET    /api/names/{id}/notes          PlayerNotesResponse  app/player_notes.py        §14.4
 *   POST   /api/names/{id}/notes          PlayerNote           (body NoteInput)           §14.4
 *   PUT    /api/names/notes/{note_id}     PlayerNote           (body NoteInput)           §14.4
 *   DELETE /api/names/notes/{note_id}     {ok: true}                                      §14.4
 *   GET    /api/names/seat-facts          SeatFactsResponse    app/player_notes.py        §15.1
 *
 * Request parameters of every /api/opponents/* and /api/field/* GET except name-sizes: those of
 * GET /api/general (`FieldParams`: `workspace_id`, `player_id` | `alias_id` | `player_ids`,
 * `session_type` sent only for tournaments, `chain` = JSON of the filter's matrix steps from
 * `matrixChain`), plus the extra parameters named on each query type below. A chain step outside
 * the matrix kinds is a 422; a `session` step arrives as a `date` step with datetime bounds
 * (`matrixChain` does it). A bad `session_type` or extra parameter is a 422, an unknown player /
 * alias a 404.
 *
 * Steps (§2.6 "Pill labels"): every `row`, `betsize`, `line`, `hv` and `faced` step a field
 * endpoint returns carries `label`, plain words the filter pill shows (never a row code, a bucket
 * id, a line's notation or category keys): row and betsize steps the names the Stats tab and the
 * stat popup's Bet Sizing tab give them, `hv` the category names joined as the Reports' hand-value
 * split names its rows, `faced` the Faced Next row's name as the Spots tree gives it, `line` our
 * own words. The labels are English; `stepLabel` (lib/reports/steps.ts) draws all five kinds
 * through `st()`. `pos`, `pot`, `stack`, `covering`, `bounty`, `date` and `result` steps come
 * without one: the frontend's `stepLabel` captions them in the interface language.
 *
 * Who the field is (§1.1): the other seats of the target's hands. When every target id is a hero
 * account, every hero account is left out of the field; otherwise only the target's ids are (the
 * hero is part of an opponent's field). Not checked against Hand2Note: chosen.
 */
import type { GeneralCell, GeneralFilterParams } from '../api-general';
import type { Frequency } from '../focus/types';
import type { SessionType } from '../players/types';
import type { Pos, Step, Street } from '../reports/types';

export type { Frequency } from '../focus/types';

/** The request of every field endpoint (§2.4): the Stats tab's General request for the same target. */
export type FieldParams = GeneralFilterParams;

/** A 95% interval in percent (0-100), `[lo, hi]`; for money, in the money's unit. */
export type Band = [number, number];

// ── §3 Cohorts ──────────────────────────────────────────────────────────────────────────────

/**
 * Which opponents a number counts (§3): `all` (every field seat) or a player class (§3.2, §14.5;
 * one resolution in backend app/player_markers.py, Not checked against Hand2Note: chosen):
 * - `reg` / `fish`: the class set by hand (`players.color_tag` '2' / '1'); else the user's Reg rule,
 *   then his Fish rule (a player both match is a Reg); else the reg rule's verdict
 *   (`player_classifications.is_reg`) when he has at least its `min_hands` valid cash hands in the
 *   workspace (the reg rule calls every shorter name a fish for lack of hands).
 * - `untyped` ("No type"): everyone else: fewer hands than `min_hands` and no rule or hand-set class,
 *   or no classification row. A tournament-only player has a row with `hands` 0, so he is here too.
 * reg + fish + untyped = all. The retired `marker:<id>` keys get a 422.
 */
export type CohortKey = 'all' | 'reg' | 'fish' | 'untyped';

/** A player's class cohort (§3.2): the three that add up to all. */
export type TypeCohort = 'reg' | 'fish' | 'untyped';

/** The cohort switch's four choices (§3.1). */
export type CohortChoice = CohortKey;

/** A player's class as the lists draw it: Fish (id 1) or Reg (id 2), lib/config/types.ts PLAYER_CLASSES (§14.5). */
export interface MarkerRef {
  id: number;
  name: string;
  /** 'chart-fish' / 'chart-reg' ('tag-3' / 'tag-7' from an older backend); drawn by `id` (lib/players/class-colors.ts). */
  color: string;
}

/** Where a player's class came from (§14.5): set by hand, the user's Fish / Reg rule, or the reg rule's verdict. */
export type MarkerSource = 'manual' | 'rule' | 'type';

/** Whether "against me" General counts can be read (§1.3, §4.3). */
export type VsMeState =
  /** Counted: every target id is a hero account, and the stored vs-user bits answer. */
  | 'ok'
  /** The target is an opponent, or an alias / selection with a non-hero player: the stored bits are against the hero only. */
  | 'not_hero';

/** A room (backend `sites`): id as the `room` step takes it, name as the app shows it. */
export interface RoomRef {
  id: number;
  name: string;
}

// ── §4 GET /api/opponents/field ─────────────────────────────────────────────────────────────

/**
 * Against-me counts of one General action cell (§4.3): the field seat's decisions whose stored
 * vs-user bits name the target's seat in that hand (`h2n_vs_seat`). Expression cells have none.
 */
export interface FieldVsCell {
  cases: number;
  opps: number;
  /** cases / opps × 100; null when `opps` is 0. */
  value: number | null;
}

export interface FieldGroup {
  key: CohortKey;
  /** Field seats (hand_players rows) of the group in the target's hands; 0 = none. */
  seats: number;
  /** Distinct players among them. */
  players: number;
  /** The target's hands with at least one seat of the group (`all`: hands with any opponent). */
  hands: number;
  /**
   * Share (0-1) of the group's seats held by its five players with the most seats; 0 without
   * seats. Over 0.5 the frontend says the intervals understate the spread (§4.2, §16).
   */
  top5_share: number;
  /**
   * General cells by id (backend FIELD_CELLS, §4.2): an action cell carries `cases` / `opps`, an
   * expression its `value` and `sample`. No opportunity: `opps` / `sample` 0 and no value (`--`).
   * `vs_user` is never set here: against-me counts are in `vs_me`.
   */
  cells: Record<string, GeneralCell>;
  /** Against-me counts by cell id (action cells only); null when `FieldResponse.vs_me` is not 'ok'. */
  vs_me: Record<string, FieldVsCell> | null;
}

/** What the target's hands of the filter are made of (§4.5), and what the compare picker offers (§12). */
export interface FieldScope {
  /** Rooms of the target's hands under the filter, by hands descending. */
  rooms: RoomRef[];
  /** Stakes (`hands.stakes` as the `stakes` step takes them) of those hands, by hands descending. */
  stakes: string[];
  /** Table sizes (max seats, as the `tsize` step takes them) of those hands, by hands descending. */
  table_sizes: number[];
  /** The same three over every hand of the target of this session type in the workspace (no chain): the picker's lists. */
  all_rooms: RoomRef[];
  all_stakes: string[];
  all_table_sizes: number[];
}

export interface FieldResponse {
  /** The target's hands of the filter: the Stats tab's Hands for the same request. */
  hands: number;
  session_type: SessionType;
  /** `all`, `reg`, `fish`, `untyped`: always, in this order (`seats` 0 when nobody is in one). */
  groups: FieldGroup[];
  vs_me: VsMeState;
  /** Field rows of shared hands whose stored vs-user bits are not against the target (not replayed, not counted). */
  vs_me_unstored: number;
  /** The reg rule's `min_hands` (Settings › Players › Regulars and fish), for the "No type" wording. */
  type_rule: { min_hands: number };
  scope: FieldScope;
}

// ── §5 GET /api/opponents/composition ───────────────────────────────────────────────────────

export type CompositionBy = 'week' | 'month';

/** Extra parameter: `by` (required; 422 otherwise). */
export interface CompositionQuery extends FieldParams {
  by: CompositionBy;
}

/** Seats or players per type cohort (§3). */
export interface TypeCounts {
  reg: number;
  fish: number;
  untyped: number;
}

export interface CompositionBucket {
  /** Stable key: the week's Monday "YYYY-MM-DD" / "YYYY-MM"; 'total'. */
  key: string;
  /** Local naive ISO datetimes, both included: the bucket's first and last hand's start. */
  from: string;
  to: string;
  /**
   * Matrix steps that select the bucket's hands on top of the filter: one `date` step, clipped to
   * the filter's own date range; [] on the total. Whole dates follow the configured day start.
   * An exact timestamp is inclusive on either end.
   */
  steps: Step[];
  /** The target's hands of the filter in the bucket (> 0: empty buckets are not sent). */
  hands: number;
  /** Field seats per type in those hands (`seats.reg / hands` = regs per hand). */
  seats: TypeCounts;
  /** Distinct players per type. */
  players: TypeCounts;
  /** Hands with at least one `fish` cohort seat (enough hands, §3). */
  hands_with_fish: number;
  /** Hands with at least one field seat where every field seat is a `reg`. */
  hands_regs_only: number;
  /** The target's won bb/100 over the bucket's hands; null without a main blind. Tournaments: chips in bb as the Stats tab counts them. */
  bb100: number | null;
  /** Its 95% interval (1.96 × SD of won bb per hand / √hands × 100); null under 2 hands. */
  bb100_ci: Band | null;
  /** The target's all-in EV bb/100; null where not counted (tournaments, no main blind). */
  ev_bb100: number | null;
  /** Its 95% interval, as `bb100_ci` (SD of the all-in EV bb per hand); null when `ev_bb100` is null or under 2 hands. */
  ev_bb100_ci: Band | null;
  /** The target's Rake Paid, bb/100 (cash; null in tournaments and without a main blind). */
  rake_bb100: number | null;
  /** Its 95% interval, as `bb100_ci`; null when `rake_bb100` is null or under 2 hands. */
  rake_bb100_ci: Band | null;
}

export interface CompositionResponse {
  by: CompositionBy;
  session_type: SessionType;
  /** Every hand of the filter added up (key 'total', steps []), not only the kept buckets. */
  total: CompositionBucket;
  /** Oldest first; at most COMPOSITION_MAX_BUCKETS[by], the newest kept. */
  buckets: CompositionBucket[];
  /** True when older buckets were left out by the cap. */
  capped: boolean;
}

// ── §6 Size buckets (shared by §7-§9, §11, §14.6) ──────────────────────────────────────────

/**
 * Postflop bets use the same six price bands as calls and folds (BET-SIZING.md).
 * Even a short all-in bet counts in its band. Field also groups raises by pot fraction,
 * with raises leaving at most 1.5bb in no_room. These raise cells have no betsize step.
 */
export const POST_SIZE_BUCKETS = [
  'bet_le_35', 'bet_35_50', 'bet_50_70', 'bet_70_100', 'bet_100_150', 'bet_gt_150', 'no_room',
] as const;
export type PostSizeBucket = (typeof POST_SIZE_BUCKETS)[number];

/** First preflop raises (open, steal, iso): raise-to in big blinds (the Bet Sizing bb buckets), then `no_room` (all-in or short, §6.2). */
export const PRE_SIZE_BUCKETS = [
  'pre_open_2bb', 'pre_open_2_25bb', 'pre_open_25_3bb', 'pre_open_gt_3bb', 'no_room',
] as const;
export type PreSizeBucket = (typeof PRE_SIZE_BUCKETS)[number];

/**
 * Preflop re-raises (3-bet, squeeze, 4-bet+): raise-to as a multiple of the raise-to it re-raises
 * (Mimir Poker's own buckets, no `betsize` step says them; not checked against Hand2Note: chosen),
 * then `no_room` (all-in or short).
 */
export const RERAISE_SIZE_BUCKETS = ['rr_le_3x', 'rr_3_35x', 'rr_35_4x', 'rr_gt_4x', 'no_room'] as const;
export type ReraiseSizeBucket = (typeof RERAISE_SIZE_BUCKETS)[number];

export type SizeBucket = PostSizeBucket | PreSizeBucket | ReraiseSizeBucket;

/** Extra parameter of §7-§9: `cohort` (default 'all'); an unknown key (a retired `marker:<id>` included) is a 422. */
export interface CohortQuery extends FieldParams {
  cohort?: CohortKey;
}

/** The field side and the against-me side of one number (§1.2, §1.3). */
export interface SidePair {
  /** Against everyone: field seats answering field seats' bets made when the target was no longer in the hand (§1.2). */
  field: Frequency | null;
  /** Against me: the field answering the target. */
  vs_me: Frequency | null;
}

// ── §7 GET /api/field/responses ─────────────────────────────────────────────────────────────

export type ResponseRowKey =
  | 'open' | 'steal_co' | 'steal_btn' | 'steal_sb' | 'iso'
  | 'three_bet_ip' | 'three_bet_oop' | 'squeeze' | 'four_bet'
  | 'flop_cbet_srp_ip' | 'flop_cbet_srp_oop' | 'flop_cbet_3bp_ip' | 'flop_cbet_3bp_oop'
  | 'flop_cbet_multiway' | 'flop_bet_vs_check'
  | 'turn_barrel' | 'turn_delayed' | 'turn_probe'
  | 'river_barrel' | 'river_after_check' | 'river_lead';

/** `RESPONSE_ROWS` order (§7.2). */
export const RESPONSE_ROWS: readonly ResponseRowKey[] = [
  'open', 'steal_co', 'steal_btn', 'steal_sb', 'iso',
  'three_bet_ip', 'three_bet_oop', 'squeeze', 'four_bet',
  'flop_cbet_srp_ip', 'flop_cbet_srp_oop', 'flop_cbet_3bp_ip', 'flop_cbet_3bp_oop',
  'flop_cbet_multiway', 'flop_bet_vs_check',
  'turn_barrel', 'turn_delayed', 'turn_probe',
  'river_barrel', 'river_after_check', 'river_lead',
];

/**
 * How one side's bets of a cell were answered, per bet (§7.1): `fold` = every responder folded
 * (the bet took the pot at once unless another player was all-in, FIELD.md §6.4), `call` = called
 * and nobody raised, `raise` = someone raised. The three share `opps` (= `bets`) and add up to
 * 100%.
 */
export interface BetAnswers {
  bets: number;
  fold: Frequency | null;
  call: Frequency | null;
  raise: Frequency | null;
}

export interface ResponseCell {
  bucket: SizeBucket;
  /** Against everyone: bets by field seats made when the target was no longer in the hand (§1.2). Null when the side has no bets. */
  field: BetAnswers | null;
  /** Against me: the target's bets, answered by the field. Null when the side has no bets. */
  vs_me: BetAnswers | null;
  /** Bets in the cell, both sides (field + target), under the cohort. */
  bets: number;
  /**
   * The target's bets of the cell whatever the cohort, that `steps` opens (only those the
   * `betsize` step selects); 0 when `steps` is null. What "Open your N bets" says (§2.6).
   */
  open_bets: number;
  /**
   * The target's bets of the cell whatever the cohort (all his bets of the row and size, no_room
   * included): the cohort never changes it. What "Your sizes" reads (§7.3); equal to `vs_me.bets`
   * under the `all` cohort.
   */
  my_bets: number;
  /**
   * Fold share a bet of the cell needs to break even with nothing behind it, percent: the 10th-90th
   * percentile band of risk / (pot + risk) × 100 over every bet of the cell, both sides, any
   * cohort (the cohort does not change it). Arithmetic, not a norm, not a confidence interval.
   * Null without bets and on `no_room` (it mixes raises of every size; a
   * sized all-in bet is in its bucket's band, §6.2).
   */
  required: Band | null;
  /** The median of the same; null when `required` is. */
  required_mid: number | null;
  /**
   * Steps that open the target's bets of this cell in Hands / Results: the row's `steps` + a
   * `betsize` step. Null when the row has none, on `no_room`, and on re-raise rows.
   */
  steps: Step[] | null;
}

export interface ResponseRow {
  key: ResponseRowKey;
  street: Street;
  /** Cells in the row's bucket order, every bucket present: `PRE_SIZE_BUCKETS` (open, steal_*, iso), `RERAISE_SIZE_BUCKETS` (three_bet_*, squeeze, four_bet), `POST_SIZE_BUCKETS` (postflop). */
  cells: ResponseCell[];
  /** Every size together. */
  total: {
    field: BetAnswers | null;
    vs_me: BetAnswers | null;
    bets: number;
    /** The target's bets of the row whatever the cohort (= the cells' `my_bets` added up): "Your sizes"' "N bets" and the shares' sample (§7.3). */
    my_bets: number;
    required: Band | null;
    required_mid: number | null;
  };
  /** Steps that select the target's bets of the row; null when no step says it exactly (§7.2). */
  steps: Step[] | null;
}

export interface ResponsesResponse {
  session_type: SessionType;
  cohort: CohortKey;
  /** The target's hands of the filter. */
  hands: number;
  /** In `RESPONSE_ROWS` order (§7.2), every row present, tournaments too. */
  rows: ResponseRow[];
  /** Target hands whose bet facts are not filled in yet (the background fill, §6.6): not counted. */
  unstored: number;
}

// ── §8 GET /api/field/aggression ────────────────────────────────────────────────────────────

export type RaiseRowKey =
  | 'vs_flop_cbet_check_raise' | 'vs_flop_cbet_raise'
  | 'vs_turn_barrel' | 'vs_turn_delayed' | 'vs_turn_probe'
  | 'vs_river_barrel' | 'vs_river_after_check' | 'vs_river_lead';

export const RAISE_ROWS: readonly RaiseRowKey[] = [
  'vs_flop_cbet_check_raise', 'vs_flop_cbet_raise',
  'vs_turn_barrel', 'vs_turn_delayed', 'vs_turn_probe',
  'vs_river_barrel', 'vs_river_after_check', 'vs_river_lead',
];

/** One size of a raise row: of the field's answers to bets of the size, the share that raised (per answer). */
export interface RaiseCell extends SidePair {
  bucket: PostSizeBucket;
}

export interface RaiseRow {
  key: RaiseRowKey;
  street: Street;
  /** `POST_SIZE_BUCKETS` order, every bucket present. */
  cells: RaiseCell[];
  total: SidePair;
}

/**
 * The field's answers to a first raise (open, steal, iso) by the answering seat's position (§8.2);
 * answers by players who had already put chips in on the street (limpers facing an iso) are left
 * out. `opener` = the raiser's position, or 'any' for all openers together.
 */
export interface VsOpenRow {
  pos: Pos;
  opener: Pos | 'any';
  /** Re-raised with nobody calling the raise in front (opps = answers from this position). */
  three_bet: SidePair;
  /** Re-raised after at least one call of the raise. */
  squeeze: SidePair;
  call: SidePair;
  fold: SidePair;
}

/** A blind's answers to a steal, by the steal's size (§8.3): `PRE_SIZE_BUCKETS` order, every bucket present. */
export interface VsStealCell {
  bucket: PreSizeBucket | 'all';
  fold: SidePair;
  call: SidePair;
  three_bet: SidePair;
}

export interface VsStealRow {
  /** The answering blind ('SB' / 'BB'; heads-up blinds are not steals' defenders here). */
  defender: 'SB' | 'BB';
  /** The stealer's position. */
  stealer: 'CO' | 'BTN' | 'SB';
  cells: VsStealCell[];
  total: VsStealCell;
}

/** The raiser's answer to a re-raise of his raise, by his position (§8.4): a 3-bet (`vs_3bet`) or a 4-bet (`vs_4bet`). */
export interface ReraiseAnswerRow {
  pos: Pos;
  fold: SidePair;
  call: SidePair;
  /** He raised again (a 4-bet against a 3-bet, a 5-bet against a 4-bet). */
  raise: SidePair;
}

export interface AggressionResponse {
  session_type: SessionType;
  cohort: CohortKey;
  hands: number;
  /** In `RAISE_ROWS` order, every row present. */
  raises: RaiseRow[];
  /**
   * Positions in EP, MP, CO, BTN, SB, BB, SBHU, BBHU order; per position first its 'any' row, then
   * one row per opener position with answers. A position without answers on both sides is left out.
   */
  vs_open: VsOpenRow[];
  /** SB then BB, stealer CO, BTN, SB; a pair without answers on both sides is left out (BB vs SB only for SB). */
  vs_steal: VsStealRow[];
  vs_3bet: ReraiseAnswerRow[];
  vs_4bet: ReraiseAnswerRow[];
  unstored: number;
}

// ── §9 GET /api/field/showdowns ─────────────────────────────────────────────────────────────

/**
 * Plain-word groups of a shown hand's value on the bet's street (§9.3), from the stored hand-value
 * category keys. Neutral words on purpose: they say what the hand was, not whether the play was
 * right. `draw` exists on the flop and turn only (a missed river draw is `nothing`). `other`: the
 * category list's Other. Not checked against Hand2Note: chosen.
 */
export type StrengthGroup = 'nothing' | 'draw' | 'pair_below_top' | 'top_pair' | 'two_pair_plus' | 'other';

export const STRENGTH_GROUPS: readonly StrengthGroup[] = [
  'nothing', 'draw', 'pair_below_top', 'top_pair', 'two_pair_plus', 'other',
];

/** Which bets a showdown mix reads (§9.1): extra parameter `line` (default 'all'). */
export type ShowdownLine = 'all' | 'barrel' | 'after_check' | 'lead' | 'raise';

/** The bettor's pot (§9.1): extra parameter `pot` (default 'all'). */
export type ShowdownPot = 'all' | 'srp' | '3bp' | 'multiway';

/** Extra parameters of GET /api/field/showdowns. */
export interface ShowdownsQuery extends CohortQuery {
  line?: ShowdownLine;
  pot?: ShowdownPot;
}

export interface ShowdownCell {
  bucket: PostSizeBucket | 'all';
  /** Bets of this size on the street by the counted bettors (`bettors`) / answered by the counted callers (`callers`: calls, not bets). */
  bets: number;
  /** Bettors: bets someone called. Callers: calls. */
  called: number;
  /** Of the called ones, the counted player showed his cards (known hole cards, went to showdown). */
  shown: number;
  /** Shown hands per group; adds up to `shown`. Every group key present. */
  groups: Record<StrengthGroup, number>;
  /** Shown hands per hand-value category key of the street (`hv` step keys, 'other' too); zero keys left out. */
  cats: Record<string, number>;
  /**
   * Bettors only: the share of bluffs at which a call of this size breaks even, percent band
   * (10th-90th percentile of ratio / (1 + 2 × ratio) × 100 over the cell's bets). Null on callers,
   * on 'no_room' and without bets.
   */
  call_needed: Band | null;
  /** Steps that open the hands in Hands / Results: on `vs_me` totals only. Null otherwise. */
  steps: Step[] | null;
}

export interface ShowdownSide {
  /** `POST_SIZE_BUCKETS` order, every bucket present. */
  cells: ShowdownCell[];
  total: ShowdownCell;
}

export interface ShowdownStreet {
  street: 'turn' | 'river';
  /** What bettors showed (§9.1): `field` = field seats' bets made when the target was no longer in the hand (§1.2); `vs_me` = field seats' bets the target called. Cohort = the bettor's. */
  bettors: { field: ShowdownSide; vs_me: ShowdownSide };
  /** What callers showed: `field` = field seats calling field seats' bets made when the target was no longer in the hand; `vs_me` = field seats calling the target's bets. Cohort = the caller's. */
  callers: { field: ShowdownSide; vs_me: ShowdownSide };
}

export interface ShowdownsResponse {
  session_type: SessionType;
  cohort: CohortKey;
  line: ShowdownLine;
  pot: ShowdownPot;
  hands: number;
  /** Turn, then river. */
  streets: ShowdownStreet[];
  unstored: number;
}

// ── §11 GET /api/field/audits, GET /api/field/audits/checkback ──────────────────────────────

export type AuditKey = 'river_nothing_bets_vs_fish' | 'river_checkback_top_pair' | 'river_calls_by_size' | 'folds_to_delayed';

/** Display order of the four cards. `river_checkback_top_pair` comes from its own request (§11.3). */
export const AUDIT_KEYS: readonly AuditKey[] = [
  'river_nothing_bets_vs_fish', 'river_checkback_top_pair', 'river_calls_by_size', 'folds_to_delayed',
];

export interface AuditRow {
  /**
   * `river_nothing_bets_vs_fish`: a postflop size bucket id (`POST_SIZE_BUCKETS`);
   * `river_calls_by_size`: the faced-bet class id of the Bet Sizing call buckets (`call_vs_le_35`,
   * `call_vs_35_50`, `call_vs_50_70`, `call_vs_70_100`, `call_vs_100_150`, `call_vs_gt_150`); `folds_to_delayed`: 'ip' / 'oop';
   * `river_checkback_top_pair`: 'all'.
   */
  key: string;
  /** The target's decisions in the row (one per hand); `folds_to_delayed`: his opportunities. */
  hands: number;
  /**
   * The card's frequency (§11.1 per card): `river_nothing_bets_vs_fish` = won the pot at once
   * (every responder folded and no all-in player behind, §6.4); `river_calls_by_size` and
   * `river_checkback_top_pair` = won at showdown; `folds_to_delayed` = folded.
   */
  share: Frequency | null;
  /** Summed won bb over the row's hands; null without hands. */
  won_bb: number | null;
  /** won_bb / hands; null without hands. */
  bb_per_hand: number | null;
  /** Its 95% interval (1.96 × sample SD of won bb per hand / √n); null under 2 hands. */
  bb_per_hand_ci: Band | null;
  /** Arithmetic reference where the card has one (§11.1), percent band; null otherwise. */
  required: Band | null;
  /**
   * Steps that open the row's hands (`folds_to_delayed`: the opportunities, every answer); null
   * when no step says it exactly (no_room: the betsize step sizes none of its bets, §6.2).
   */
  steps: Step[] | null;
  /**
   * The target's hands `steps` open in Hands / Results (§11.1 "Open counts"): what "Open these N
   * hands" says. Null when `steps` is null. It can differ from `hands` by design, and the card then
   * says both: `river_nothing_bets_vs_fish` opens every such river bet of the size whoever was
   * still to answer it (more than `hands`). The river calls card includes overcalls.
   * Rounding the stored price near an edge can put a hand in a different row on replay.
   * `folds_to_delayed` and `river_checkback_top_pair` open
   * exactly the hands they count.
   */
  open_hands: number | null;
}

export interface AuditCard {
  key: AuditKey;
  /** False: the card can't be read for this request; `reason` says why. */
  available: boolean;
  reason: 'tournament' | null;
  /**
   * The rows' hands added up. Each hand is in at most one row, so this is also the sample of the
   * card totals below (§11.1 "Card totals").
   */
  hands: number;
  rows: AuditRow[];
  /** Steps of the whole card; null when none (`folds_to_delayed`: no one step opens both rows). */
  steps: Step[] | null;
  /** As `AuditRow.open_hands`, for the card's steps (every row, All-in / short included); null when `steps` is null. */
  open_hands: number | null;
  /**
   * Card totals over every row's hands, pooled per hand (never averaged from the rows), so a card
   * of several rows has a bb per hand with its interval (§11.1 "Card totals"). `share`: the card's
   * frequency over `hands` (`river_checkback_top_pair`: over the showdowns, as its row); null
   * without hands, and on an unavailable card.
   */
  share: Frequency | null;
  /** Summed won bb over the card's hands; null without hands. */
  won_bb: number | null;
  /** won_bb / hands; null without hands. */
  bb_per_hand: number | null;
  /** Its 95% interval (1.96 × sample SD of won bb per hand over the card's hands / √hands); null under 2 hands. */
  bb_per_hand_ci: Band | null;
}

/** GET /api/field/audits: the three SQL cards in `AUDIT_KEYS` order without the check-back card. */
export interface AuditsResponse {
  session_type: SessionType;
  hands: number;
  cards: AuditCard[];
  unstored: number;
}

// ── §13 GET /api/field/shoves ───────────────────────────────────────────────────────────────

/** Call share facing an all-in (§13): an open shove, or a re-shove over the seat's own raise. */
export interface ShoveRow {
  /** 'all'; `covers` | `covered` | `equal`; a stack bucket '0-20' | '20-40' | '40-60' | '60-100' | '100+'; `bounty` | `no_bounty`. */
  key: string;
  /** The target's own calls facing an all-in by anyone. */
  you: Frequency | null;
  /** Field seats facing an all-in by someone other than the target. */
  field: Frequency | null;
  /** Field seats facing the target's all-in. */
  vs_me: Frequency | null;
  /** Steps that open the target's own hands of the row (`covering`, `stack`, `bounty` + `faced`); null for 'all', 'equal' and re-shove rows. */
  steps: Step[] | null;
}

export interface ShovesResponse {
  session_type: SessionType;
  hands: number;
  /** Facing an open shove (the first raise in front of the seat's first decision was all-in). */
  total: ShoveRow;
  by_cover: ShoveRow[];
  /** By the answering seat's own starting stack in bb (`STACK_CUTS`): the stage proxy. */
  by_depth: ShoveRow[];
  /** Tournaments only; [] in cash and when no hand is in a bounty event. */
  by_bounty: ShoveRow[];
  /** The opener facing an all-in re-raise of his first raise: total, then by his own depth. */
  reshove_total: ShoveRow;
  reshove_by_depth: ShoveRow[];
  unstored: number;
}

// ── §14 Names ───────────────────────────────────────────────────────────────────────────────

/**
 * A player's base stats from the classification pass (§14.2): cash hands only, valid hands, whole
 * workspace, "as of now". Frequencies carry their Wilson interval (`ci`, percent).
 */
export interface NameStats {
  hands: number;
  vpip: Frequency | null;
  pfr: Frequency | null;
  three_bet: Frequency | null;
  limp: Frequency | null;
  /** Fold to Steal from the big blind (General row P26F). */
  fold_to_steal: Frequency | null;
  /** Showdowns among hands with a flop action (Stats §4.7). Null without a sample. */
  wtsd: Frequency | null;
  /** Won bb/100 over his cash hands; null without a main blind. */
  bb100: number | null;
}

/** The newest note, shortened to NOTE_PREVIEW_CHARS (§14.4). */
export interface NoteSummary {
  count: number;
  latest: { text: string; updated_at: string | null } | null;
}

/** One dated note (§14.4). Notes belong to the player (room + name), not to a workspace. */
export interface PlayerNote {
  id: number;
  player_id: number;
  text: string;
  /** Local naive ISO datetimes; null on the one note carried over from the old undated text. */
  created_at: string | null;
  updated_at: string | null;
  /** The hand it was written from ("Add to player note", the replayer's seat); null otherwise,
   * and null also after that workspace was deleted or its hands cleared (no link to open). */
  hand_id: string | null;
  /** The workspace it was written in (information only); null when unknown, and null also after
   * the workspace was deleted or its hands cleared. */
  workspace_id: number | null;
  /** The note carried over from the player's old single note text (kept in step with the Extras page). */
  legacy: boolean;
}

export interface PlayerNotesResponse {
  player_id: number;
  /** Newest first by `updated_at` (nulls last). */
  notes: PlayerNote[];
}

/** POST / PUT body. `text`: 1..NOTE_MAX_CHARS characters after trimming (422 otherwise). */
export interface NoteInput {
  text: string;
  hand_id?: string | null;
  workspace_id?: number | null;
}

/** GET /api/names/{id}/card?workspace_id&session_type: the panel's header (§14.3). */
export interface NameCard {
  id: number;
  username: string;
  site_id: number;
  site: string | null;
  /** The room hides names (GG Network: `UNSTABLE_NAME_ROOMS`). */
  unstable_name: boolean;
  /** The player is one of the workspace's hero accounts (the panel hides "against you" parts). */
  is_hero: boolean;
  /** Valid hands of the session type in the workspace ("hands in this workspace"). */
  hands: number;
  /** Valid cash hands at six-seat tables, only with an active, rebuilt 6-max profile. */
  six_max_hands?: number | null;
  first_seen: string | null;
  last_seen: string | null;
  /** The reg rule's verdict (`player_classifications.is_reg`); null = no verdict. */
  reg: boolean | null;
  /** His class (§3.2, §14.5), for "his numbers next to his cohort". */
  cohort: TypeCohort;
  /** The class as drawn (Fish / Reg); null = No type. Always the class of `cohort`. */
  marker: MarkerRef | null;
  marker_source: MarkerSource | null;
  /** The class set by hand as stored (players.color_tag: '1' Fish, '2' Reg); null = none. */
  color_tag: string | null;
  /** Cash, whole workspace (§14.2); null without a classification row or with its `hands` 0 (no valid cash hand: a tournament-only player has a row with 0). */
  stats: NameStats | null;
  /** Hands of the session type he shared with a hero account (the sample of `won_from_you`); 0 = none. */
  hands_with_you: number;
  /**
   * What he won from the hero accounts over the session type's hands of the workspace, in
   * `won_from_you_unit` (stored rows only, §14.3): money in cash, chips in tournaments, as the
   * names list's Won from you column counts it for the same session type. Null for a hero account
   * or without shared hands.
   */
  won_from_you: number | null;
  /** Its 95% interval (1.96 × SD per shared hand × √n, in `won_from_you_unit`); null under 2 shared hands. */
  won_from_you_ci: Band | null;
  /** The unit of `won_from_you` and its interval: `money` (cash: the tables' currency) or `chips` (tournaments), always the request's session type's. */
  won_from_you_currency?: string | null;
  won_from_you_unit: 'money' | 'chips';
  notes: NoteSummary;
}

// ── §14.6 GET /api/field/name-sizes ─────────────────────────────────────────────────────────

/** Parameters: `workspace_id`, `player_id` (the name), `session_type`. The whole workspace, no chain. */
export interface NameSizesQuery {
  workspace_id: number;
  player_id: number;
  session_type?: SessionType;
}

/** His own bets of one size (§14.6). */
export interface NameSizeCell {
  bucket: PostSizeBucket | 'all';
  bets: number;
  /** Everyone folded to his bets of the size. */
  all_fold: Frequency | null;
  called: number;
  shown: number;
  /** Every group key present. */
  groups: Record<StrengthGroup, number>;
}

/** His answers to other players' bets of one size (§14.6): per answer, the three share `faced`. */
export interface NameAnswerCell {
  bucket: PostSizeBucket | 'all';
  faced: number;
  fold: Frequency | null;
  call: Frequency | null;
  raise: Frequency | null;
}

export interface NameSizesResponse {
  player_id: number;
  session_type: SessionType;
  hands: number;
  /** Flop, turn, river. */
  streets: {
    street: 'flop' | 'turn' | 'river';
    cells: NameSizeCell[];
    total: NameSizeCell;
    answers: NameAnswerCell[];
    answers_total: NameAnswerCell;
  }[];
  unstored: number;
}

// ── §15.1 GET /api/names/seat-facts ─────────────────────────────────────────────────────────

/** Parameters: `workspace_id`, `ids` (comma-separated player ids, 1..SEAT_FACTS_MAX_IDS, 422 otherwise). */
export interface SeatFacts {
  player_id: number;
  username: string;
  reg: boolean | null;
  /** His class, as NameCard's. */
  cohort: TypeCohort;
  marker: MarkerRef | null;
  marker_source: MarkerSource | null;
  /** The class set by hand as stored (the seat's class picker); null = none. */
  color_tag: string | null;
  /** Cash numbers (§14.2); null without a classification row or with its `hands` 0 (no valid cash hand). */
  stats: NameStats | null;
  notes: NoteSummary;
}

export interface SeatFactsResponse {
  /** When the facts were read (local naive ISO): "as of now", not as of the hand. */
  as_of: string;
  /** One per asked id that exists, in the asked order. */
  players: SeatFacts[];
}
