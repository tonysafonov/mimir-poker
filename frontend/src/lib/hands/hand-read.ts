/**
 * One hand as it is read (the Hands tab's reader, the docked hand panel, the drawer's Text view):
 * per street the new board cards and the actions as words (./action-words.ts), with whose they
 * are. Built from the hand detail (lib/api.ts HandDetail). Posts of blinds and antes are not in
 * the lines; a straddle and an uncalled bet coming back are. Pure.
 *
 * Pots are not computed here: the hands list's street pots (HandSummary flop_pot / turn_pot /
 * river_pot, backend action_parser) follow Hand2Note's rules (a street dealt after an all-in shows
 * its pot net of rake), and a hand view shows those numbers, never a second count.
 */
import type { HandAction, HandDetail, HandPlayerDetail } from '@/lib/api';
import { detailToken, type ActionStreet, type ActionToken } from './action-words';

export const READ_STREETS: readonly ActionStreet[] = ['preflop', 'flop', 'turn', 'river'];

export interface ReadLine {
  position: string;
  player: string;
  token: ActionToken;
}

export interface ReadStreet {
  street: ActionStreet;
  /** The cards this street adds (none preflop). */
  cards: string[];
  lines: ReadLine[];
}

type ReadInput = Pick<HandDetail, 'actions' | 'board'>;

/** Does this action belong to the row's player? The hero's actions say `is_hero` (their `player` is "Hero"). */
export function isOwnAction(a: Pick<HandAction, 'is_hero' | 'player'>, owner: Pick<HandPlayerDetail, 'is_hero' | 'username'> | undefined): boolean {
  if (!owner) return a.is_hero;
  return owner.is_hero ? a.is_hero : !a.is_hero && a.player === owner.username;
}

const SILENT_POSTS: ReadonlySet<string> = new Set(['post_sb', 'post_bb', 'post_ante']);

export function readHand(hand: ReadInput, owner?: Pick<HandPlayerDetail, 'is_hero' | 'username'>): ReadStreet[] {
  const streets: ReadStreet[] = [];
  for (const street of READ_STREETS) {
    const acts = hand.actions.filter((a) => a.street === street);
    const cards = street === 'preflop' ? [] : hand.board[street] ?? [];
    if (street !== 'preflop' && acts.length === 0 && cards.length === 0) continue;
    const read: ReadStreet = { street, cards: [...cards], lines: [] };
    let raises = 0;
    for (const a of acts) {
      if (a.action === 'raise') raises += 1;
      if (SILENT_POSTS.has(a.action)) continue;
      const tok = detailToken(a, street, raises, isOwnAction(a, owner));
      if (tok) read.lines.push({ position: a.position, player: a.player, token: tok });
    }
    streets.push(read);
  }
  return streets;
}
