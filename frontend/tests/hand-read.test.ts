import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isOwnAction, readHand } from '../src/lib/hands/hand-read';
import type { HandAction } from '../src/lib/api';

const act = (street: string, position: string, action: string, amount_bb: number | null = null, is_hero = false, is_all_in = false): HandAction =>
  ({ street, player: is_hero ? 'Hero' : position, position, action, amount_bb, is_all_in, is_hero });

// Hero on the BTN opens 2.5, BB calls; flop check, hero bets 3, BB calls; turn hero bets 8, BB folds
const HAND = {
  board: { flop: ['5s', '9h', '7d'], turn: ['4s'], river: [] },
  actions: [
    act('preflop', 'SB', 'post_sb', 0.5),
    act('preflop', 'BB', 'post_bb', 1),
    act('preflop', 'CO', 'fold'),
    act('preflop', 'BTN', 'raise', 2.5, true),
    act('preflop', 'SB', 'fold'),
    act('preflop', 'BB', 'call', 1.5),
    act('flop', 'BB', 'check'),
    act('flop', 'BTN', 'bet', 3, true),
    act('flop', 'BB', 'call', 3),
    act('turn', 'BB', 'check'),
    act('turn', 'BTN', 'bet', 8, true),
    act('turn', 'BB', 'fold'),
    act('turn', 'BTN', 'uncalled', 8, true),
  ],
};

test('read: streets reached, blinds not in the line, words per action', () => {
  const r = readHand(HAND);
  assert.deepEqual(r.map((s) => s.street), ['preflop', 'flop', 'turn']);
  assert.deepEqual(r[0].lines.map((l) => `${l.position} ${l.token.text}`), ['CO fold', 'BTN raise 2.5', 'SB fold', 'BB call 1.5']);
  assert.deepEqual(r[2].lines.map((l) => l.token.text), ['check', 'bet 8', 'fold', 'gets back 8']);
  assert.deepEqual(r[1].cards, ['5s', '9h', '7d']);
});

test('read: a straddle reads as its total post, antes stay out of the line', () => {
  const r = readHand({
    board: { flop: [], turn: [], river: [] },
    actions: [
      act('preflop', 'SB', 'post_sb', 0.5),
      act('preflop', 'BB', 'post_bb', 1),
      act('preflop', 'UTG', 'post_ante', 0.1),
      act('preflop', 'SB', 'straddle', 2),
      act('preflop', 'BTN', 'raise', 6, true),
      act('preflop', 'SB', 'fold'),
      act('preflop', 'BB', 'fold'),
      act('preflop', 'BTN', 'uncalled', 4, true),
    ],
  });
  assert.deepEqual(r[0].lines.map((l) => l.token.text), ['straddle 2', 'raise 6', 'fold', 'fold', 'gets back 4']);
  assert.equal(r.length, 1);
});

test('read: the row player is the owner, the hero only by default', () => {
  const villain = { is_hero: false, username: 'BB' };
  assert.equal(isOwnAction({ is_hero: false, player: 'BB' }, villain), true);
  assert.equal(isOwnAction({ is_hero: true, player: 'Hero' }, villain), false);
  assert.equal(isOwnAction({ is_hero: true, player: 'Hero' }, undefined), true);
  const r = readHand(HAND, villain);
  assert.deepEqual(r[0].lines.map((l) => l.token.own), [false, false, false, true]);
});
