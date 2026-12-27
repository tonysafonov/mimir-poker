/**
 * Money contract (frontend ↔ backend): the hand side of the Money tab and Results' Rake columns
 * (docs/specs/MODERN-UI.md "Money").
 *
 * `POST /api/money/months` (backend app/api/money.py, app/money_ledger.py), body: a `ReportQuery`
 * (target, chain). Cash only: a tournament query (`session_type: 'tournament'`) is answered 422, and
 * the client never sends one (lib/money/api.ts `isCashMoneyQuery`). It reads hands only; payouts and
 * rakeback deals are the player's own entries in Configuration sections `bonuses` and `rakeback`
 * (lib/config/types.ts), joined here (./payouts.ts, ./deals.ts, ./ledger.ts). Mimir Poker's own screen: nothing here has a Hand2Note
 * number to match.
 */
import type { BonusCurrency, RoomCode } from '@/lib/config/types';

/**
 * Currency of a cash hand. Hands store none: a hand is in euros when its stakes are written with
 * "€" (Winamax), in dollars otherwise. PokerStars' euro tables are read in dollars by its parser,
 * so they count as dollars (open item).
 */
export type HandCurrency = 'USD' | 'EUR';

/**
 * One calendar month (same local day start as the Month breakdown) × room × account of the target ×
 * currency, over the chain's cash case rows (the hands the Results answer reads, so the rows add up
 * to its result). Only groups with hands are sent.
 */
export interface MoneyMonthRow {
  /** 'YYYY-MM' */
  month: string;
  room: RoomCode;
  player_id: number;
  currency: HandCurrency;
  hands: number;
  /** Won, after rake and jackpot fee (hand_players.won): the Results answer's result. Money. */
  won: number;
  /** Rake taken from the pots the player won (hand_players.rake). */
  rake: number;
  /** Jackpot fee taken from those pots (hand_players.jackpot; GGPoker's "Jackpot $X" in the pot line). */
  jackpot: number;
  /** GGPoker Cash Drop: hands with a drop added to the pot (hands.cash_drop_received > 0). */
  drop_pots: number;
  /** Of those, the hands the player won money in (won > 0). */
  drop_won_pots: number;
  /** The drop sum of those won pots. */
  drop_won: number;
  /** Even share: Σ drop / table size over every drop hand (what an even share of each drop would be). */
  drop_share: number;
}

/** An account of the target with rows; `hero` = a hero account of the workspace (payouts belong to these). */
export interface MoneyAccount {
  player_id: number;
  room: RoomCode;
  username: string;
  hero: boolean;
}

export interface MoneyMonthsResponse {
  rows: MoneyMonthRow[];
  accounts: MoneyAccount[];
  /** Any account is a hero account. False: Rake shows, Rakeback and Bonuses don't. */
  hero: boolean;
}

/**
 * A payout: an amount a room paid, entered by the player in the Money tab. Stored as an entry of
 * Configuration › Bonuses (`BonusEntry`, lib/config/types.ts) with the optional fields `kind`,
 * `for_month`, `game`; an entry without them reads as a cash bonus of its date's month. Rakeback and
 * bonus amounts both count in the Stats tab's Bonus stat (its formula reads amount and date); a room
 * on a fixed deal drives the Rakeback stat instead (./deals.ts).
 */
export type PayoutKind = 'rakeback' | 'bonus';
/** The games a payout is for: cash (default), tournaments, both. Only cash ones join the cash ledger. */
export type PayoutGame = 'cash' | 'mtt' | 'both';

export interface Payout {
  id: number;
  room: RoomCode;
  username: string;
  amount: number;
  currency: BonusCurrency;
  kind: PayoutKind;
  /** 'YYYY-MM': the month it is for (`for_month`, else the month of `date`). */
  month: string;
  game: PayoutGame;
  /** 'YYYY-MM-DD': the stored date (the Bonus stat's day). */
  date: string;
  description: string;
}

/**
 * How a room pays the player (the Money tab's Rooms), derived from Configuration ›
 * Rakeback for the target's hero accounts in the room: no percent = `amounts` (the player enters
 * what the room paid, the default); a percent = `fixed` (the Rakeback stat counts rake paid × percent,
 * as before; the ledger shows it as a grey estimate until an amount is entered). `percent` is the
 * accounts' percent; `mixed` when the room's accounts have different ones (the largest is shown).
 */
export type RoomDeal =
  | { room: RoomCode; mode: 'amounts' }
  | { room: RoomCode; mode: 'fixed'; percent: number; mixed: boolean };
