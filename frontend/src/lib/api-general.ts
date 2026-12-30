import type { TagRef } from '@/lib/marked/types';
import type { AliasRef } from '@/lib/players/types';
import type { PreflopRangeResponse } from '@/lib/reports/types';
/**
 * API client + types for the General screen.
 *
 * GET /api/general?{filters}&workspace_id= → GeneralResponse. Cell ids come
 * from lib/h2n-layout.ts (GENERAL_CELL_IDS).
 *
 * The page always reads the real backend. The mock data (the numbers from
 * the reference screenshot) is only used when VITE_GENERAL_MOCK=1 is set
 * explicitly, e.g. to look at the layout without a database. Responses built
 * from mock data carry `mock: true` so the page can label them.
 *
 * Stat popup (page 1) and hands list (page 2):
 *   GET /api/general/cell/{cell_id}/detail → CellDetail
 *   GET /api/general/cell/{cell_id}/next-actions → CellNextActions
 *   GET /api/general/cell/{cell_id}/no-allin → NoAllinStat | null
 *   GET /api/general/cell/{cell_id}/hands  → CellHands
 * Shapes mirror backend/app/api/general_popup.py.
 */

import { chainParam } from './reports/api';
import { playerIdsParam } from './players/target';
import type { Step } from './reports/types';
import type { H2NCellInput, WireNumber } from './h2n-format';
import { GENERAL_CELL_IDS, SUMMARY_CELL_IDS } from './h2n-layout';
import { t } from '@/lib/i18n';

const BASE = '/api';

export const GENERAL_FORCE_MOCK = import.meta.env.VITE_GENERAL_MOCK === '1';

/**
 * One cell. Either raw counters (`cases`/`opps`, value = cases / opps * 100
 * computed client-side in that order) or a precomputed `value` + `sample`
 * (expressions; `sample` = the sample defined by that formula, or null when the
 * stat has none). `value: null` means NaN ("--"); infinity is 'inf'/'-inf'.
 */
export interface GeneralCell extends H2NCellInput {
  value?: WireNumber;
  sample?: number | null;
  cases?: number;
  opps?: number;
  /** An expression's inputs by name (e.g. WTSD: went_to_showdown, flop_action_hands); null on action cells. */
  inputs?: Record<string, number | null> | null;
  /** Same stat restricted to hands vs. the user; only relevant for opponents. */
  vs_user?: { value?: WireNumber; sample: number; cases?: number; opps?: number } | null;
}

export interface GeneralResponse {
  hands: number;
  /** Win rate in bb/100; null when there are no hands. */
  bb100: number | null;
  /** Selected player name and site, when the backend knows them. */
  player?: string | null;
  site?: string | null;
  /** The player the numbers are for (the workspace hero when none was asked for). */
  player_id?: number | null;
  /** The alias the numbers are for (then `player` = its name, `player_id` null, `site` its one site or
   *  null, `is_hero` = the hero is one of its players); null/absent for a player. */
  alias?: AliasRef | null;
  is_hero?: boolean;
  cells: Record<string, GeneralCell>;
  /** True when the numbers are the built-in sample data, not the user's hands. */
  mock?: boolean;
}

export interface GeneralFilterParams {
  stakes?: string;
  game_mode?: string;
  date_from?: string;
  date_to?: string;
  workspace_id?: number;
  /** Defaults to the workspace hero on the backend. */
  player_id?: number;
  /** An alias instead of a player (wins over player_id; lib/players/types.ts). */
  alias_id?: number;
  /** An unnamed multi-select of players (lib/players/types.ts `players`; alias_id wins). */
  player_ids?: number[];
  /** Session type; absent = cash (lib/players/types.ts). */
  session_type?: 'cash' | 'tournament';
  /** Plain Reports steps used as the filter instead of the fields above, sent as JSON: date / stakes /
   *  mode for Statistics dashboards, any matrix kind for the modern Stats tab (lib/modern/filter.ts
   *  `MATRIX_KINDS`). */
  chain?: Step[];
}

function filterSearchParams(params: GeneralFilterParams): URLSearchParams {
  const sp = new URLSearchParams();
  if (params.stakes) sp.set('stakes', params.stakes);
  if (params.game_mode !== undefined && params.game_mode !== '') {
    sp.set('game_mode', params.game_mode === '__reg__' ? '' : params.game_mode);
  }
  if (params.date_from) sp.set('date_from', params.date_from);
  if (params.date_to) sp.set('date_to', params.date_to);
  if (params.workspace_id !== undefined) sp.set('workspace_id', String(params.workspace_id));
  if (params.player_id !== undefined) sp.set('player_id', String(params.player_id));
  if (params.alias_id !== undefined) sp.set('alias_id', String(params.alias_id));
  if (params.player_ids?.length) sp.set('player_ids', playerIdsParam(params.player_ids));
  if (params.session_type === 'tournament') sp.set('session_type', params.session_type);
  if (params.chain && params.chain.length > 0) sp.set('chain', chainParam(params.chain));
  return sp;
}

async function errorText(res: Response, what: string): Promise<string> {
  try {
    const body = await res.json();
    if (body && typeof body.detail === 'string') return `${what}: ${body.detail}`;
  } catch {
    // not JSON
  }
  return `${what}: ${res.status} ${res.statusText}`;
}

export function generalQueryKey(params: GeneralFilterParams) {
  return ['general', 'grid', params] as const;
}

export async function getGeneral(params: GeneralFilterParams = {}, signal?: AbortSignal): Promise<GeneralResponse> {
  if (GENERAL_FORCE_MOCK) return getGeneralMock();
  const res = await fetch(`${BASE}/general?${filterSearchParams(params)}`, { signal });
  if (!res.ok) throw new Error(await errorText(res, t('General stats failed')));
  return res.json();
}

// ── Stat popup (page 1) ─────────────────────────────────────────────

/** cases / opps * 100; `value` null when opps == 0. */
export interface Ratio {
  value: number | null;
  cases: number;
  opps: number;
}

/**
 * Hero's next decision after the stat action. Fold / Call / Raise are shown
 * only when `show_fold_call_raise`, Bet / Check only when `show_bet_check`.
 */
export interface NextActions {
  fold: Ratio;
  call: Ratio;
  raise: Ratio;
  bet: Ratio;
  check: Ratio;
  show_fold_call_raise: boolean;
  show_bet_check: boolean;
}

/** One hand-value category of the stat street. index -1 = "Other". */
export interface StrengthBucket {
  index: number;
  key: string;
  label: string;
  /** A colour from the backend, unused: the UI draws hvColor(key) instead. */
  color: string;
  weak: boolean;
  description: string;
  count: number;
  /** count x 100 / total; null when the histogram is empty. */
  pct: number | null;
  /**
   * Summed Action Profit of the category's hands, bb (stat popup Range tab: "Action Profit,
   * bb/hand" = ap_bb / count). 0 in the Boards / Bet Sizes mini bars.
   */
  ap_bb: number;
}

/**
 * Range histogram / strength bar: every category of the street in display
 * order (zeros included), "Other" only when it has hands.
 */
export interface Strength {
  street: string;
  total: number;
  weak: number;
  weak_pct: number | null;
  /**
   * Some category has a non-zero Action Profit: the Range tab shows its "Action Profit, bb/hand"
   * column (Hand2Note also hides it under a database option we don't have).
   */
  show_ap: boolean;
  buckets: StrengthBucket[];
}

/** An Action Profit rate in bb/hand (`value`, null without hands) over `sample` hands. */
export interface ProfitRate {
  value: number | null;
  sample: number;
}

export interface PopupSummary {
  won_hand: Ratio;
  wtsd: Ratio;
  wsd: Ratio;
  next: NextActions;
  /**
   * Action Profit, bb/hand over the cases: per case 0 after a fold, else all-in EV won + the chips
   * put in before the measured action (antes and blinds included).
   */
  ap: ProfitRate;
  /** The same over the cases in weak hand-value categories; null for preflop stats. */
  ap_weak: ProfitRate | null;
}

/** One row of the Boards or Bet Sizes tab. Bet-size keys are opaque bucket keys. */
export interface SplitRow {
  key: string;
  label: string;
  value: number | null;
  cases: number;
  opps: number;
  strength: Strength | null;
  next: NextActions;
  /** Bet sizes: the measured action type of the bucket (bet / raise / call / fold). */
  action: string | null;
  /** Summed Action Profit of the row's cases, bb ("Action Profit, bb/hand" = ap_bb / cases). */
  ap_bb: number;
}

export interface CellDetail {
  cell_id: string;
  row: string;
  /** Matcher notation of the stat (e.g. "pre H:R[first_raise, last]; flop H:B"). */
  notation: string;
  /** Stat street: preflop / flop / turn / river. */
  street: string;
  player: string | null;
  player_id: number | null;
  /** The alias the popup is for (then `player` = its name, `player_id` null). */
  alias?: AliasRef | null;
  value: number | null;
  cases: number;
  opps: number;
  /**
   * The stat over the hands against the user's own accounts (the active hero): opponents' popups;
   * null on the hero's own stats (Stats then omits the Vs Hero row).
   */
  vs_user: Ratio | null;
  /**
   * The Vs Hero mini bar: stat-street hand values of the vs-user cases (postflop stats of an
   * opponent's popup); null for preflop stats and the hero's own stats (an empty bar is drawn).
   */
  vs_user_strength?: Strength | null;
  /** Null for preflop stats. */
  strength: Strength | null;
  summary: PopupSummary;
  boards: SplitRow[];
  bet_sizes: SplitRow[];
  replayed: number;
  replay_failed: number;
  /** The cell as a Reports chain (filters + pos + row), for the popup's Reports-backed tabs. */
  chain: Step[];
}

export function cellDetailQueryKey(cellId: string, params: GeneralFilterParams) {
  return ['general', 'detail', cellId, params] as const;
}

export async function getCellDetail(
  cellId: string,
  params: GeneralFilterParams = {},
  signal?: AbortSignal,
): Promise<CellDetail> {
  const res = await fetch(
    `${BASE}/general/cell/${encodeURIComponent(cellId)}/detail?${filterSearchParams(params)}`,
    { signal },
  );
  if (!res.ok) throw new Error(await errorText(res, t('Stat detail failed')));
  return res.json();
}

/**
 * A preflop stat's second number (backend app/no_allin.py): never a cell. The rule reads only the
 * stat's decision. `cases` / `opps` as the stat's. Not checked against Hand2Note: chosen.
 */
export interface NoAllinStat {
  /** The number's name on screen. */
  name: string;
  /** cases / opps * 100; null when opps == 0. */
  value: number | null;
  cases: number;
  opps: number;
  /** Opportunities left out: the raise answered was all-in. */
  faced_allin: number;
  /** Cases no longer counted: the player's own raise was all-in; the hand stays an opportunity. */
  own_allin: number;
  /** Hands with an all-in that could not be read; they stay as counted. */
  replay_failed: number;
}

export const cellNoAllinQueryKey = (cellId: string, params: GeneralFilterParams) =>
  ['general', 'no-allin', cellId, params] as const;

/** Null for a stat without this number (postflop, VPIP, PFR, Limp) or without a player. */
export async function getCellNoAllin(
  cellId: string,
  params: GeneralFilterParams = {},
  signal?: AbortSignal,
): Promise<NoAllinStat | null> {
  const res = await fetch(
    `${BASE}/general/cell/${encodeURIComponent(cellId)}/no-allin?${filterSearchParams(params)}`,
    { signal },
  );
  if (!res.ok) throw new Error(await errorText(res, t('Without all-ins failed')));
  return res.json();
}

/**
 * One row of the popup's Next Actions tab (as Hand2Note 4.1.261 lists them): the first
 * relevant action after the stat's measured action ("Preflop: All Villains Fold", "Flop: Villain
 * Call", ...). Rows come in Hand2Note's order; none when nothing follows (a fold stat).
 */
export interface NextActionRow {
  /** Row id, 1..40 (1 + 20 * villain + 5 * street + action type, fold 0 / check 1 / call 2 / bet 3 / raise 4; app/popup_next_actions.py): the hands list's `next` filter. A key only: rows arrive in listing order. */
  id: number;
  street: string;
  action: 'fold' | 'call' | 'raise' | 'check' | 'bet';
  villain: boolean;
  label: string;
  /** How often the action was taken where it was possible. */
  value: Ratio;
  /** Action Profit, bb/hand of the row's cases (the stat's own per-case profit); sample = cases. */
  ap: ProfitRate;
  /** The hero's next decision after that action. */
  next: NextActions;
}

export interface CellNextActions {
  cell_id: string;
  rows: NextActionRow[];
}

export const cellNextActionsQueryKey = (cellId: string, params: GeneralFilterParams) =>
  ['general', 'next-actions', cellId, params] as const;

export async function getCellNextActions(
  cellId: string,
  params: GeneralFilterParams = {},
  signal?: AbortSignal,
): Promise<CellNextActions> {
  const res = await fetch(
    `${BASE}/general/cell/${encodeURIComponent(cellId)}/next-actions?${filterSearchParams(params)}`,
    { signal },
  );
  if (!res.ok) throw new Error(await errorText(res, t('Next actions failed')));
  return res.json();
}

/** Preflop popup heat maps: the cell's opportunity range split by the hero's own action. */
export type HeatMapAction = 'fold' | 'raise' | 'call' | 'check';
export type ActionRanges = Record<HeatMapAction, PreflopRangeResponse>;

export const actionRangesQueryKey = (cellId: string, params: GeneralFilterParams) =>
  ['general', 'action-ranges', cellId, params] as const;

export async function getActionRanges(
  cellId: string,
  params: GeneralFilterParams = {},
  signal?: AbortSignal,
): Promise<ActionRanges> {
  const res = await fetch(
    `${BASE}/general/cell/${encodeURIComponent(cellId)}/action-ranges?${filterSearchParams(params)}`,
    { signal },
  );
  if (!res.ok) throw new Error(await errorText(res, t('Heat maps failed')));
  return res.json();
}

// ── Hands list (page 2 and the Hands tab) ───────────────────────────

/**
 * One action in a street cell. `t`: X check, B bet, C call, R raise, F fold.
 * `amt_bb`: chips put in for B / C, the raise-to total for R, null for X / F.
 * `pos` is the actor's position (token colour); `hero` marks the stat
 * owner's actions (dashed underline).
 */
export interface ActionToken {
  t: string;
  amt_bb: number | null;
  allin: boolean;
  pos: string;
  hero: boolean;
  player: string;
  /** Display-only finer position: "STD" (straddle) or "UTG1".."UTG6"; empty = same as `pos`. */
  pos_detail?: string;
}

export interface StreetCell {
  street: string;
  /** One group per distinct board (run it twice); empty preflop. */
  cards: string[][];
  /** Initial pot of the street in bb (gross on GG); null preflop. */
  pot_bb: number | null;
  pot: number | null;
  actions: ActionToken[];
}

export interface HandValueLabel {
  index: number;
  key: string;
  label: string;
  color: string;
}

export interface HandRow {
  hand_id: string;
  /** The row's player when the popup is for an alias (whichever of its players sat in the hand);
   *  absent for a single player (= the popup's player). */
  player_id?: number | null;
  played_at: string | null;
  stakes: string | null;
  site_id: number | null;
  position: string | null;
  /** Hand value on the stat street, one label per board. */
  hand_value: HandValueLabel[];
  /** Sorted high first; pairs in hearts, diamonds, clubs, spades order. */
  hole_cards: string[];
  /** preflop, flop, turn, river; null after the player folded. */
  streets: (StreetCell | null)[];
  won: number | null;
  won_bb: number | null;
  /** All-in EV difference, won - EV (Hand2Note's sign: positive = ran above EV); 0 without an all-in EV. Money. */
  ev_diff: number | null;
  /** The same in big blinds. */
  ev_diff_bb: number | null;
  error: string | null;
  /** Marked-hand state of this player's row (absent when the backend does not send it). */
  marked?: boolean;
  tags?: TagRef[];
}

/** The cell and counters always cover the full matrix scope. Only the hand list
 * (rows and total) changes with the selected part of the calculation. */
export interface CellAudit {
  cell_id: string;
  cell: GeneralCell;
  hands: number;
  counts: {
    cases: number | null;
    opps: number | null;
    misses: number | null;
    included: number;
    excluded: number;
  };
  inputs: Record<string, number>;
  reasons: Record<string, number>;
  total: number;
  offset: number;
  limit: number;
  rows: AuditHand[];
}

export interface AuditHand extends HandRow {
  outcome: 'case' | 'miss' | 'excluded' | 'included';
  reason: string | null;
  decision: {
    street: 'preflop' | 'flop' | 'turn' | 'river';
    action: 'fold' | 'check' | 'call' | 'bet' | 'raise';
  } | null;
  inputs: Record<string, number>;
}

export type AuditSelection =
  | { group: 'all'; hand_id?: string; component?: string }
  | { group: 'excluded'; reason?: string }
  | { group: 'cases' | 'opps' | 'misses' | 'included' };

export async function getCellAudit(
  cellId: string, params: GeneralFilterParams, selection: AuditSelection, offset: number, signal?: AbortSignal,
): Promise<CellAudit> {
  const sp = filterSearchParams(params);
  for (const [key, value] of Object.entries(selection)) sp.set(key, value);
  sp.set('offset', String(offset));
  sp.set('limit', '25');
  const res = await fetch(`${BASE}/general/cell/${encodeURIComponent(cellId)}/audit?${sp}`, { signal });
  if (!res.ok) throw new Error(await errorText(res, t('Could not load the calculation.')));
  return res.json();
}

export interface CellHands {
  cell_id: string;
  total: number;
  offset: number;
  limit: number;
  rows: HandRow[];
}

export type HandsSort = 'date' | 'won' | 'ev';
export type HandsOrder = 'desc' | 'asc';

/**
 * What the hands list is filtered to. Every field is optional and they
 * combine: a Boards mini-bar segment is `board` + `bucket`, a Bet Sizes one
 * `size` + `bucket`. No filter = every case of the stat (the Hands tab).
 */
export interface HandsFilter {
  /** Hand-value category key ("top_pair", "other", ...). */
  bucket?: string;
  /** Board texture key ("paired", ...). */
  board?: string;
  /** Bet-size bucket id. */
  size?: string;
  /** Preflop heat map: the opportunities where the player took this action (not the cases). */
  action?: HeatMapAction;
  /** With `action`: the map's selected 13x13 classes (absent = the whole map). */
  classes?: string[];
  /** A Next Actions row (`NextActionRow.id`): its cases. Takes no other filter. */
  next?: number;
}

/** A selection in the popup that opens the hands pane. */
export interface HandsSelection extends HandsFilter {
  /** Title pill of the hands pane ("Top pair", "Paired · Top pair"). */
  label: string;
}

/** Rows per request; the list loads every case page by page as it scrolls (Hand2Note has no cap). */
export const HANDS_PAGE_SIZE = 50;

export interface HandsPageParams extends HandsFilter {
  offset?: number;
  limit?: number;
  sort?: HandsSort;
  order?: HandsOrder;
}

export function cellHandsQueryKey(
  cellId: string,
  params: GeneralFilterParams,
  filter: HandsFilter,
  sort: HandsSort,
  order: HandsOrder,
) {
  return ['general', 'hands', cellId, params, filter, sort, order] as const;
}

export async function getCellHands(
  cellId: string,
  params: GeneralFilterParams = {},
  page: HandsPageParams = {},
  signal?: AbortSignal,
): Promise<CellHands> {
  const sp = filterSearchParams(params);
  if (page.bucket) sp.set('bucket', page.bucket);
  if (page.board) sp.set('board', page.board);
  if (page.size) sp.set('size', page.size);
  if (page.action) sp.set('action', page.action);
  if (page.action && page.classes?.length) sp.set('classes', page.classes.join(','));
  if (page.next != null) sp.set('next', String(page.next));
  sp.set('offset', String(page.offset ?? 0));
  sp.set('limit', String(page.limit ?? HANDS_PAGE_SIZE));
  if (page.sort) sp.set('sort', page.sort);
  if (page.order) sp.set('order', page.order);
  const res = await fetch(`${BASE}/general/cell/${encodeURIComponent(cellId)}/hands?${sp}`, { signal });
  if (!res.ok) throw new Error(await errorText(res, t('Hands failed')));
  return res.json();
}

// ── Mock data (reference screenshot numbers) ───────────────────────

/** A big sample so nothing is dimmed; small samples are spelled out below. */
const BIG = 500;

const MOCK_VALUES: Record<string, GeneralCell> = {
  // Summary
  [SUMMARY_CELL_IDS.hands]: { value: 44210, sample: null },
  [SUMMARY_CELL_IDS.bb100]: { value: 9.83, sample: 44210 },
  [SUMMARY_CELL_IDS.vpip]: { value: 22, sample: 44100 },
  [SUMMARY_CELL_IDS.pfr]: { value: 17, sample: 44000 },

  // PRE-FLOP
  'preflop.open_raise.Total': { value: 26, sample: 30000 },
  'preflop.open_raise.EP': { value: 20, sample: 7000 },
  'preflop.open_raise.MP': { value: 20, sample: 7000 },
  'preflop.open_raise.CO': { value: 28, sample: 7000 },
  'preflop.open_raise.BTN': { value: 35, sample: 6000 },
  'preflop.open_raise.SB': { value: 39, sample: 3000 },
  'preflop.fold_to_3bet.Total': { value: 60, sample: 1300 },
  'preflop.fold_to_3bet.EP': { value: 59, sample: 150 },
  'preflop.fold_to_3bet.MP': { value: 63, sample: 220 },
  'preflop.fold_to_3bet.CO': { value: 63, sample: 300 },
  'preflop.fold_to_3bet.BTN': { value: 57, sample: 400 },
  'preflop.fold_to_3bet.SB': { value: 57, sample: 230 },
  'preflop.call_open_raise.Total': { value: 9.5, sample: 20000 },
  'preflop.call_open_raise.EP': { value: null, sample: 0 },
  'preflop.call_open_raise.MP': { value: 7.1, sample: 1500 },
  'preflop.call_open_raise.CO': { value: 7.7, sample: 2500 },
  'preflop.call_open_raise.BTN': { value: 7.8, sample: 3500 },
  'preflop.call_open_raise.SB': { value: 9.2, sample: 4500 },
  'preflop.call_open_raise.BB': { value: 12, sample: 5000 },
  'preflop.three_bet.Total': { value: 6, sample: 20000 },
  'preflop.three_bet.EP': { cases: 0, opps: 3 },
  'preflop.three_bet.MP': { value: 3.5, sample: 1500 },
  'preflop.three_bet.CO': { value: 5.1, sample: 2500 },
  'preflop.three_bet.BTN': { value: 6.2, sample: 3500 },
  'preflop.three_bet.SB': { value: 6.4, sample: 4500 },
  'preflop.three_bet.BB': { value: 7.4, sample: 5000 },
  'preflop.three_bet_ip.Total': { value: 6.1, sample: 8000 },
  'preflop.three_bet_ip.EP': { cases: 0, opps: 3 },
  'preflop.three_bet_ip.MP': { value: 3.5, sample: 1500 },
  'preflop.three_bet_ip.CO': { value: 5.1, sample: 2500 },
  'preflop.three_bet_ip.BTN': { value: 6.2, sample: 3500 },
  'preflop.three_bet_ip.BB': { value: 9.8, sample: 2000 },
  'preflop.three_bet_oop.Total': { value: 6.5, sample: 9000 },
  'preflop.three_bet_oop.SB': { value: 6.4, sample: 4500 },
  'preflop.three_bet_oop.BB': { value: 6.7, sample: 3000 },
  'preflop.four_bet.Total': { value: 18, sample: 1300 },
  'preflop.four_bet_range.Total': { value: 4.68, sample: 30000 },
  'preflop.four_bet_fold.Total': { value: 18, sample: 230 },
  'preflop.fold_to_4bet.Total': { value: 44, sample: 300 },
  'preflop.call_4bet.Total': { value: 29, sample: 300 },
  'preflop.five_bet.Total': { value: 41, sample: 100 },
  'preflop.limp.Total': { value: 0.4, sample: 25000 },
  'preflop.limp_fold.Total': { value: 90, sample: 60 },
  'preflop.squeeze.Total': { value: 4.6, sample: 3000 },

  // Steal
  'steal.steal.Total': { value: 37, sample: 9000 },
  'steal.steal.BTN': { value: 35, sample: 6000 },
  'steal.steal.SB': { value: 39, sample: 3000 },
  'steal.fold_to_3bet.Total': { value: 56, sample: 600 },
  'steal.fold_to_3bet.BTN': { value: 57, sample: 400 },
  'steal.fold_to_3bet.SB': { value: 56, sample: 230 },
  'steal.four_bet.Total': { value: 22, sample: 600 },
  'steal.four_bet.BTN': { value: 23, sample: 400 },
  'steal.four_bet.SB': { value: 20, sample: 230 },
  'steal.four_bet_fold.Total': { value: 30, sample: 20 },
  'steal.four_bet_fold.BTN': { cases: 3, opps: 11 },
  'steal.four_bet_fold.SB': { cases: 3, opps: 9 },
  'steal.vs_steal_fold.SB': { value: 83, sample: 2500 },
  'steal.vs_steal_fold.BB': { value: 75, sample: 4500 },
  'steal.vs_steal_call.SB': { value: 9.5, sample: 2500 },
  'steal.vs_steal_call.BB': { value: 15, sample: 4500 },
  'steal.vs_steal_3bet.SB': { value: 7.8, sample: 2500 },
  'steal.vs_steal_3bet.BB': { value: 9.6, sample: 4500 },

  // POSTFLOP
  'postflop.cbet.Flop': { value: 55, sample: 5000 },
  'postflop.cbet.Turn': { value: 41, sample: 1800 },
  'postflop.cbet.River': { value: 44, sample: 600 },
  'postflop.fold_to_cbet.Flop': { value: 60, sample: 2200 },
  'postflop.fold_to_cbet.Turn': { value: 29, sample: 500 },
  'postflop.fold_to_cbet.River': { value: 34, sample: 200 },
  'postflop.af.Flop': { value: 3.1, sample: BIG },
  'postflop.af.Turn': { value: 2, sample: BIG },
  'postflop.af.River': { value: 1.3, sample: BIG },
  'postflop.afq.Flop': { value: 35, sample: BIG },
  'postflop.afq.Turn': { value: 30, sample: BIG },
  'postflop.afq.River': { value: 21, sample: BIG },
  'postflop.donk.Flop': { value: 2.1, sample: 3000 },
  'postflop.donk.Turn': { value: 0.9, sample: 1000 },
  'postflop.donk.River': { value: 5.9, sample: 700 },
  'postflop.vs_cbet_raised.Fold': { value: 61, sample: 2000 },
  'postflop.vs_cbet_raised.Call': { value: 29, sample: 2000 },
  'postflop.vs_cbet_raised.Raise': { value: 10, sample: 2000 },
  'postflop.vs_cbet_3bet.Fold': { value: 50, sample: 200 },
  'postflop.vs_cbet_3bet.Call': { value: 29, sample: 200 },
  'postflop.vs_cbet_3bet.Raise': { value: 21, sample: 200 },
  'postflop.missed_cbet.Flop': { value: 45, sample: 5000 },
  'postflop.missed_cbet_ip.Flop': { value: 35, sample: 3000 },
  'postflop.missed_cbet_ip_fold.Turn': { value: 65, sample: 400 },
  'postflop.missed_cbet_oop.Flop': { value: 51, sample: 1500 },
  'postflop.missed_cbet_oop_fold.Flop': { value: 61, sample: 300 },
  'postflop.vs_missed_cbet.Flop': { value: 100 * (342 + 255) / 1100, sample: 1100 },
  'postflop.vs_missed_cbet_bet_ip.Flop': { value: 57, sample: 600 },
  'postflop.vs_missed_cbet_check_fold_ip.Turn': { value: 60, sample: 200 },
  'postflop.vs_missed_cbet_bet_oop.Turn': { value: 51, sample: 500 },
  'postflop.vs_missed_cbet_check_fold_oop.Turn': { value: 62, sample: 200 },
  'postflop.wtsd.Total': { value: 26, sample: 12000 },
  'postflop.wsd.Total': { value: 58, sample: 3500 },
  'postflop.wwsf.Total': { value: 42, sample: 12000 },
};

/** Mock response with every layout id present (unknown ids fall back to "--"). */
export function getGeneralMock(): GeneralResponse {
  const cells: Record<string, GeneralCell> = {};
  for (const id of GENERAL_CELL_IDS) cells[id] = MOCK_VALUES[id] ?? { value: null, sample: 0 };
  return { hands: 44210, bb100: 9.83, player: null, site: null, cells, mock: true };
}
