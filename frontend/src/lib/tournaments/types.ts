import type { Pos, Step } from '../reports/types';
import { t } from '@/lib/i18n';

/**
 * Tournament contract (frontend ↔ backend). Backend: app/api/tournaments.py,
 * app/tournament_summaries.py (storage), app/tournament_results.py (results in money),
 * app/api/tournament_focus.py + app/reports/tournament_focus.py (section 2).
 *
 * ── 1. Tournament summary files ─────────────────────────────────────────────────────────────
 * Summary files (GGPoker, PokerStars, 888poker, Winamax) come in with hand imports
 * (lib/import/types.ts: `summaries`, `summary_duplicates`). One summary per (workspace, site,
 * tournament id). Only matching texts count as duplicates. A conflicting file is an import
 * error and the stored result stays unchanged. The summary gives the tournament's buy-in parts,
 * total players and prize pool and the hero's place, prize and re-entries (PokerStars: every
 * listed player's place and prize). Bounties won are known from PokerStars ("You collected N
 * bounties") and Winamax summaries and from PokerStars hands; GG and 888 files don't
 * state them apart (unknown, shown as "--", never as $0). A GG file gives one "received" total,
 * which on a bounty tournament may hold bounty money (section 2: ITM).
 *
 * GET /api/tournaments/{site_id}/{tournament_id}/summary?workspace_id= → TournamentSummaryText.
 * `text` null: the workspace has no summary for that tournament; the UI says
 * "Tournament Summary not found" (Hand2Note's "Show Tournament Summary").
 */
export interface TournamentSummaryText {
  text: string | null;
}

/** Hand2Note's caption when a tournament has no stored summary. */
export const SUMMARY_NOT_FOUND = t('Tournament Summary not found');

/**
 * ── 2. Tournament Focus ─────────────────────────────────────────────────────────────────────
 * POST /api/tournaments/focus, ReportQuery → TournamentFocusResponse. Read-only; always reports
 * on tournament hands, whatever `session_type` says. An invalid chain is a 422. Nothing here has
 * a Hand2Note reference: GG tournament hands are not in the comparison, and every threshold,
 * bucket and group below is our choice (not checked against Hand2Note).
 *
 * Reading order: `depth` first (bb/100 by stack and position), money below it.
 *
 * Money rules; a screen must keep them visible:
 * - Each account in a tournament counts once. A bounty, rebuy or add-on alone leaves the
 *   result unknown. `known` is the default reading. Before any money number say how many tournaments
 *   have no result: `all.no_result` of `all.tournaments`. `all` counts a missing result as a
 *   loss (Hand2Note's count), so label it that way. A row with `result: 'none'` has
 *   `net_won: null`, never a -100 % loss.
 * - No verdict on a small group: only `roi_reading: 'enough'` may be read as good or bad. The
 *   number stays on screen with its sample. Groups keep the order they come in: never sort them
 *   by ROI.
 * - Rebuys and re-entries are stored separately. An unknown rebuy or add-on cost
 *   leaves invested, net and ROI unavailable for that tournament.
 * - Unknown price: such a tournament is not a freeroll. It counts in `tournaments`, not in
 *   `paid`, `abi`, `invested`, `net_won` or ROI.
 * - Currency: one `CurrencyBlock` each; never add blocks up. `currency: null` = not stated.
 * - ITM: `itm.not_stated` must show. A knockout tournament whose source gives money without
 *   saying which part is bounties can't be called a cash, and a missing result can't be either.
 * - `received` is all money in. Prizes and bounties are not reported apart, because GG gives one
 *   total. `bounty_won` only adds stated bounties (null = none stated); `bounty_not_stated`
 *   counts knockout tournaments that don't say. An 888 file leaves bounties out, so `received`
 *   and `net_won` can be short there.
 * - Speed: `speed_not_stated` and speed null mean "Regular / not stated": the rooms read speed
 *   from a name, or not at all.
 *
 * Not available: payout tables, players left, prize-weighted numbers, rake (a head without a fee
 * part would read as 0), day of the week.
 */

/** `hand_winnings`: a position, action or hand value step is on the chain, so `blocks` and `rows`
 *  are empty and the screen says money can't be cut that way. `depth` is there on both. */
export type TournamentFocusScope = 'tournaments' | 'hand_winnings';

/**
 * How far a group's ROI may be read, from `known.paid` (paid tournaments with a result):
 * `no_sample` none; `too_few` under `thresholds.roi_min_tournaments`; `results_missing` enough,
 * but the missing fraction of `all.paid` exceeds `thresholds.roi_max_no_result_share`; `early`
 * an early sign, under `thresholds.roi_enough_tournaments`; `enough` readable.
 */
export type RoiReading = 'no_sample' | 'too_few' | 'results_missing' | 'early' | 'enough';

export interface TournamentFocusThresholds {
  roi_min_tournaments: number;
  roi_enough_tournaments: number;
  roi_max_no_result_share: number;
  winrate_min_hands: number;
}

/** bb/100 of some case hands; `bb100` / `ev_bb100` null without hands. */
export interface DepthValues {
  hands: number;
  bb100: number | null;
  ev_bb100: number | null;
  /** At least `thresholds.winrate_min_hands` hands; below it a bb/100 gets no verdict. */
  enough_hands: boolean;
}

export interface DepthBucket extends DepthValues {
  key: string;
  label: string;
  /** Stack in bb, [lo, hi); hi null = no upper end. */
  lo: number;
  hi: number | null;
  /** Chain steps that open the row. */
  filter: Step[];
}

/** One stack bucket x position; only cells with hands come. */
export interface DepthCell extends DepthValues {
  /** `DepthBucket.key`. */
  bucket: string;
  position: Pos;
  filter: Step[];
}

export interface DepthStage extends DepthBucket {
  key: 'early' | 'middle' | 'late';
}

/**
 * Over the chain's case hands. `buckets` and `stages` always list every row, with 0 hands too.
 * A stage is a proxy from the stack: show STAGE_PROXY_NOTE next to it.
 */
export interface DepthBlock extends DepthValues {
  /** Same filter, excluding only hands where everyone was all-in from the ante. Null when
   *  there are none to exclude. If all are excluded, hands is 0 and both rates are null. */
  without_forced_antes: DepthValues | null;
  /** Case hands without a stack: in `hands`, in no bucket. */
  stack_not_stated: number;
  buckets: DepthBucket[];
  cells: DepthCell[];
  stages: DepthStage[];
}

/** What a stage row is; shown wherever one is. */
export const STAGE_PROXY_NOTE =
  t('Stage is read from your stack in big blinds, not from players left: a short stack early counts as late.');

/** Money in the block's currency; bb, chips and hands are the tournaments' whole hands. */
export interface MoneyStats {
  tournaments: number;
  freerolls: number;
  /** No source states the price. */
  price_unknown: number;
  /** Complete costs including rebuys and add-ons. The ABI sample needs only the entry price. */
  cost_sample: number;
  /** Positive total costs in cost_sample, including paid purchases after free entry. */
  paid: number;
  result_known: number;
  no_result: number;
  hands: number;
  bb_won: number;
  ev_bb_won: number;
  bb100: number | null;
  ev_bb100: number | null;
  chips_won: number;
  ev_chips_won: number;
  received: number;
  bounty_won: number | null;
  bounty_not_stated: number;
  /** Totals are unavailable when cost_sample is empty. */
  invested: number | null;
  net_won: number | null;
  buyins_won: number | null;
  /** Total net won / total invested over the tournaments with complete costs, %; null when
   *  nothing was invested. */
  roi: number | null;
  /** The same value as `roi` (kept for callers). */
  roi_invested: number | null;
  /** Mean known price. */
  abi: number | null;
  abi_sample: number;
  /** Re-entries as stated, else estimated from busts followed by continued play. */
  reentries: number;
  rebuys: number;
  /** `hits` of `sample`, the tournaments where it can be said. */
  itm: { hits: number; sample: number; not_stated: number };
  turbo: number;
  hyper: number;
  speed_not_stated: number;
}

export interface MoneyViews {
  /** Tournaments with a stated result: the default reading. */
  known: MoneyStats;
  /** Every tournament; a missing result counts as a loss. */
  all: MoneyStats;
  roi_reading: RoiReading;
}

export type TournamentGroupBy = 'format' | 'buy_in' | 'bounty' | 'speed' | 'table_size' | 'result';

export interface TournamentGroupRow extends MoneyViews {
  /** format: a TournamentFormat; buy_in: 'freeroll', '5-25', '500+', 'price_unknown'; bounty:
   *  'bounty', 'no_bounty'; speed: 'turbo', 'hyper', 'not_stated'; table_size: '8', 'not_stated';
   *  result: 'cashed', 'not_cashed', 'not_stated'. */
  key: string;
  label: string;
  /** Null if one step cannot select exactly these entries, e.g. part of a shared tournament. */
  filter: Step[] | null;
}

export interface TournamentGroup {
  by: TournamentGroupBy;
  rows: TournamentGroupRow[];
}

export interface CurrencyBlock {
  currency: string | null;
  /** The selection row reads `totals.all`: tournaments, reentries, abi, turbo, hyper,
   *  speed_not_stated, with the format mix in the `format` group. */
  totals: MoneyViews;
  groups: TournamentGroup[];
}

export type TournamentFormat =
  | 'default' | 'knockout' | 'spin' | 'shootout' | 'double_or_nothing' | 'blast' | 'freeroll';

/** One account in one tournament. Null = not stated. */
export interface TournamentRow {
  site_id: number;
  tournament_id: number;
  /** Account name when several selected accounts played this tournament. */
  account: string | null;
  /** '' when the room prints none. Not a key: tournaments of one name can differ. */
  name: string;
  currency: string | null;
  first_hand_at: string | null;
  last_hand_at: string | null;
  entry_cost: number | null;
  format: TournamentFormat;
  speed: 'turbo' | 'hyper' | null;
  /** A source says it has bounties: a head, a summary, or stated bounty money (the `bounty` step's rule). */
  is_knockout: boolean;
  /** null when its tables differ. */
  table_size: number | null;
  total_players: number | null;
  /** Where the result comes from. */
  result: 'summary' | 'hands' | 'none';
  place: number | null;
  received: number | null;
  bounty_won: number | null;
  itm: boolean | null;
  reentries: number;
  rebuys: number;
  invested: number | null;
  net_won: number | null;
  hands: number;
  /** Count in this account's whole recorded entry, independent of the hand filter. */
  forced_ante_hands: number;
  chips_won: number;
  ev_chips_won: number;
  bb_won: number;
  ev_bb_won: number;
  filter: Step[] | null;
}

export interface TournamentFocusResponse {
  scope: TournamentFocusScope;
  depth: DepthBlock;
  /** Most tournaments first. */
  blocks: CurrencyBlock[];
  /** In order of the first hand, every currency: match `currency` to a block. A tournament the
   *  chain touches counts whole, so a date or stack step leaves its money and hands complete. */
  rows: TournamentRow[];
  thresholds: TournamentFocusThresholds;
}
