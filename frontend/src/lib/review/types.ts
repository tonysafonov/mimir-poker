/**
 * Review tab contracts that are not another screen's. GET /api/hands/biggest-calls (backend
 * app/api/hands.py `biggest_calls`): the hands of the hand list's filters (chain, target, session
 * type) with the target's largest single calls, biggest first, ties by the earlier hand. Read-only.
 * Mimir Poker's own list, nothing to match in Hand2Note.
 */
import type { Step } from '@/lib/reports/types';
import type { LineStreet } from './hand-line';

export interface BiggestCallsParams {
  /** Hands asked for (1-50). */
  limit: number;
  chain: Step[];
  player_id?: number;
  alias_id?: number;
  player_ids?: number[];
  session_type?: 'cash' | 'tournament';
}

export interface BiggestCall {
  hand_id: string;
  /** The row's player (an alias has several). */
  player_id: number;
  /** The player's largest single call of the hand, bb, as written: the call's own amount, not the street's total. */
  call_bb: number;
  street: LineStreet;
}

export interface BiggestCallsResponse {
  hands: BiggestCall[];
  /** Hands with money put in by the target that were read. */
  scanned: number;
  /** False when the backend stopped at its scan cap (5,000 hands, the biggest pots first): small calls may be missing. */
  complete: boolean;
}
