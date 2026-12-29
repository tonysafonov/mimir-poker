/**
 * Home screen contract (frontend ↔ backend). Backend: app/api/home.py, app/career.py.
 *
 * GET /api/home/career?workspace_id=&player_id=|alias_id=|player_ids= -> CareerResponse
 *
 * Only what no other screen reports: career counts, the record hands, the hand-count milestones,
 * the player's study work (read by the study badges). VPIP, money and the graph come from the screens' own endpoints, so
 * Home and Stats can't disagree. Mimir Poker's own figures: nothing here has a Hand2Note number.
 *
 * Cash records rank by money within one currency, otherwise by bb like tournament records. Badges read bb, so a
 * hand at a low stake can earn one without being the money record. Each kind is at most one hand
 * per session type, absent when no hand fits it (see `RecordKind`); records come in
 * `RecordKind` order.
 *
 * A session type with no hand of the target is null. Every `_bb` figure is a positive size;
 * `luck_bb` alone is signed (result minus all-in EV, summed).
 */
import type { SessionType } from '../players/types';

export interface CareerMilestone {
  hands: number;
  at: string;
}

/** The session the career's best: cash by money, tournaments by bb; null with no winning session. */
export interface CareerSession {
  currency?: string | null;
  start: string;
  duration_s: number;
  hands: number;
  /** Money, cash only; null in tournaments. */
  won: number | null;
  won_bb: number;
  won_ev_bb: number;
}

export interface CareerFacts {
  hands: number;
  /** Days with a hand. */
  days: number;
  /** Rooms with a hand. */
  rooms: number;
  best_day_hands: number;
  /** The highest big blind with 1,000+ hands (`STAKE_MIN_HANDS`); null in tournaments or below that. */
  top_stake_bb: number | null;
  /** The big blind with the most hands (the player's usual stake); null in tournaments. */
  main_stake_bb: number | null;
  /** The room with the most hands of this session type. */
  main_room: string | null;
  showdowns: number;
  showdown_wins: number;
  three_bets: number;
  four_bets: number;
  five_bets: number;
  squeezes: number;
  steals: number;
  /** Pots won without a showdown after a raise on the river. */
  river_raise_takedowns: number;
  aces_dealt: number;
  /** Lost with money put in voluntarily. */
  aces_cracked: number;
  /** Folded with no money put in voluntarily. */
  aces_folded: number;
  /** Seven-deuce offsuit played and won. */
  hammer_wins: number;
  /** Hands whose result differs from their all-in EV. */
  allin_hands: number;
  biggest_pot_bb: number;
  biggest_loss_bb: number;
  /** Most won above EV in one hand. */
  best_suckout_bb: number;
  /** Most lost below EV in one hand. */
  worst_beat_bb: number;
  luck_bb: number;
  first_hand_at: string;
  last_hand_at: string;
  quads: number;
  /** Royal flushes included. */
  straight_flushes: number;
  royal_flushes: number;
  sessions: number;
  played_s: number;
  longest_session_s: number;
  winning_sessions: number;
  best_session_bb: number;
  best_session: CareerSession | null;
  /** Reached hand counts, in order. */
  milestones: CareerMilestone[];
}

/**
 * What makes a record hand; our own definitions, nothing checked against Hand2Note.
 * - biggest_pot / biggest_loss: the most won / lost.
 * - best_suckout / worst_beat: the most above / below all-in EV.
 * - best_hand: the strongest hand held to the river with the player's cards playing (`made`),
 *   straight or better; the most won among equals.
 * - biggest_bluff: the most won without a showdown after a river bet or raise, with no pair of
 *   the player's own on the river.
 * - best_call: the most won at a showdown after calling on the river (no bet or raise there).
 * - biggest_fold: the most lost in a hand folded on the river.
 * - aces_cracked: the most lost with aces, money put in voluntarily.
 * - hammer_win: the most won with seven-deuce offsuit.
 */
export type RecordKind =
  | 'biggest_pot' | 'biggest_loss' | 'best_suckout' | 'worst_beat' | 'best_hand'
  | 'biggest_bluff' | 'best_call' | 'biggest_fold' | 'aces_cracked' | 'hammer_win';

/** The best hand's holding, strongest first. */
export type MadeHand = 'royal_flush' | 'straight_flush' | 'quads' | 'full_house' | 'flush' | 'straight';

export interface CareerRecord {
  kind: RecordKind;
  session_type: SessionType;
  hand_id: string;
  player_id: number;
  card1: string | null;
  card2: string | null;
  played_at: string;
  stakes: string;
  won_bb: number;
  ev_bb: number;
  /** Money, cash only: a tournament hand has none of its own, so null there. */
  won: number | null;
  ev: number | null;
  /** best_hand only: what the player made; null on every other kind. */
  made: MadeHand | null;
}

export interface CareerStudy {
  notes: number;
  marked_hands: number;
  checkpoints: number;
  saved_spots: number;
}

export interface CareerResponse {
  /** null without a hero. `room` is null for an alias. */
  player: { name: string; room: string | null } | null;
  cash: CareerFacts | null;
  tournament: CareerFacts | null;
  records: CareerRecord[];
  study: CareerStudy;
}
