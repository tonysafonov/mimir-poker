/**
 * "Add To Player Note" of a hand row: a new dated note with the hand (docs/specs/FIELD.md §14.4).
 * Run: npx tsx --test tests/hand-player-note.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CUT_MARK, defaultNotePlayer, handNote, withStepPlayers } from '../src/lib/hands/player-note';
import { NOTE_MAX_CHARS } from '../src/lib/players/notes';
import type { HandPlayerDetail } from '../src/lib/api';

const p = (player_id: number | undefined, is_hero = false) =>
  ({ player_id, is_hero, seat: 1, position: 'BTN', username: `p${player_id}`, stack_bb: 100, card1: null, card2: null, won_bb: 0, player_type: 'UNK' }) as HandPlayerDetail;

test('the note goes to the row player, else the hero, else the first player', () => {
  const players = [p(1), p(2, true), p(3)];
  assert.equal(defaultNotePlayer(players, 3), 3);
  assert.equal(defaultNotePlayer(players, 99), 2);
  assert.equal(defaultNotePlayer(players), 2);
  assert.equal(defaultNotePlayer([p(undefined), p(5)]), 5);
  assert.equal(defaultNotePlayer([]), undefined);
  // the filter's "With" player first: notes are about opponents (the row player is often the hero)
  assert.equal(defaultNotePlayer(players, 2, [3]), 3);
  assert.equal(defaultNotePlayer(players, 2, [42]), 2, 'a named player not in the hand changes nothing');
  assert.deepEqual(withStepPlayers([{ k: 'pos' }, { k: 'with', player_id: 7 }, { k: 'with', player_id: 1, player_ids: [8, 9] }]), [7, 8, 9]);
});

test('a new dated note: the text, a blank line, the hand; with the hand id and the workspace', () => {
  const n = handNote(' calls light ', 'HAND\n', 'RC123', 4);
  assert.deepEqual(n.input, { text: 'calls light\n\nHAND', hand_id: 'RC123', workspace_id: 4 });
  assert.equal(n.cut, false);
});

test('no text of his own: the hand alone; no stored text of the hand: the words alone', () => {
  assert.equal(handNote('', 'HAND', 'h', 1).input.text, 'HAND');
  assert.equal(handNote('   ', '  HAND  ', 'h', 1).input.text, 'HAND');
  assert.equal(handNote('x', '', 'h', 1).input.text, 'x');
});

test('a note that would pass the limit cuts the hand at a line end, never the words', () => {
  const hand = Array.from({ length: 40 }, (_, i) => `line ${i} of the hand history`).join('\n');
  const n = handNote('my read', hand, 'h', 1, 200);
  assert.equal(n.cut, true);
  assert.ok(n.input.text.length <= 200, `${n.input.text.length}`);
  assert.ok(n.input.text.startsWith('my read\n\nline 0 of the hand history\n'));
  assert.ok(n.input.text.endsWith(`\n${CUT_MARK}`));
  // every kept line is whole
  for (const line of n.input.text.split('\n').slice(2, -1)) assert.match(line, /^line \d+ of the hand history$/);
});

test('exactly at the limit is not cut; the default limit is the backend one', () => {
  const hand = 'h'.repeat(NOTE_MAX_CHARS - 'ab\n\n'.length);
  const n = handNote('ab', hand, 'x', 1);
  assert.equal(n.cut, false);
  assert.equal(n.input.text.length, NOTE_MAX_CHARS);
  assert.equal(handNote('ab', `${hand}h`, 'x', 1).cut, true);
});

test('words that fill the note leave no room for the hand', () => {
  const n = handNote('w'.repeat(50), 'HAND', 'x', 1, 50);
  assert.equal(n.cut, true);
  assert.equal(n.input.text, 'w'.repeat(50));
});
