import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isQuietRow, parseReaderSort, readerCommand, readerLayout, rowBoard, rowKey, rowLine, sortParams, READER_SPLIT_MIN_WIDTH } from '../src/lib/hands/reader';
import { tokensText } from '../src/lib/hands/action-words';

const A = (a: string, v?: number, h = false) => ({ a, v, h, ai: false });
const row = (over: Record<string, unknown> = {}) => ({
  id: 'H1', won_bb: 0, flop_cards: ['5s', '9h', '7d'], turn_card: '4s', river_card: '8d',
  preflop_actions: [A('C', 1), A('R', 4.5, true), A('C', 3.5)],
  flop_actions: [A('X'), A('X', undefined, true)],
  turn_actions: [A('X'), A('B', 3, true), A('F')],
  river_actions: [],
  ...over,
}) as never;

test('reader row: a line per street the player saw, the board as far as he saw it', () => {
  const h = row();
  assert.deepEqual(rowLine(h).map((s) => `${s.street}: ${tokensText(s.tokens)}`), [
    'preflop: call · raise 4.5 · call', 'flop: check · check', 'turn: check · bet 3 · fold',
  ]);
  assert.deepEqual(rowBoard(h), ['5s', '9h', '7d', '4s', '8d']);
  const folded = row({ preflop_actions: [A('R', 2.5), A('F', undefined, true)], flop_actions: [A('X'), A('X')] });
  assert.deepEqual(rowBoard(folded), []);
  assert.deepEqual(rowLine(folded).map((s) => s.street), ['preflop']);
});

test('reader row: a lone preflop fold is quiet (a blind and ante lost too), a played hand is not', () => {
  assert.equal(isQuietRow(row({ preflop_actions: [A('R', 2), A('F', undefined, true)], won_bb: 0 })), true);
  assert.equal(isQuietRow(row({ preflop_actions: [A('R', 2), A('F', undefined, true)], won_bb: -1.2 })), true);
  assert.equal(isQuietRow(row({ preflop_actions: [A('C', 0.5, true), A('R', 3), A('F', undefined, true)], won_bb: -1 })), false);
  assert.equal(isQuietRow(row({ preflop_actions: [A('R', 2, true), A('F', undefined, true)], won_bb: -2 })), false);
  assert.equal(isQuietRow(row()), false);
});

test('reader: keys, never while typing or in a menu', () => {
  const plain = { metaKey: false, ctrlKey: false, altKey: false };
  const el = (inside: boolean) => ({ tagName: 'DIV', closest: () => (inside ? {} : null) });
  assert.equal(readerCommand({ key: 'ArrowDown', ...plain }, el(false)), 'next');
  assert.equal(readerCommand({ key: 'k', ...plain }, el(false)), 'prev');
  assert.equal(readerCommand({ key: 'm', ...plain }, el(false)), 'mark');
  assert.equal(readerCommand({ key: 'T', ...plain }, null), 'table');
  assert.equal(readerCommand({ key: 'ArrowLeft', ...plain }, el(false)), null);
  assert.equal(readerCommand({ key: 'ArrowDown', ...plain }, el(true)), null);
  assert.equal(readerCommand({ key: 'm', ...plain, metaKey: true }, el(false)), null);
});

test('reader: layout by width, sort orders, row keys', () => {
  assert.equal(readerLayout(null), 'split');
  assert.equal(readerLayout(READER_SPLIT_MIN_WIDTH), 'split');
  assert.equal(readerLayout(READER_SPLIT_MIN_WIDTH - 1), 'picker');
  assert.equal(parseReaderSort('lost'), 'lost');
  assert.equal(parseReaderSort('nope'), 'newest');
  assert.deepEqual(sortParams('lost'), { sort: 'won_bb', order: 'asc' });
  assert.equal(rowKey({ id: 'H1', player_id: 7 }), 'H1:7');
  assert.equal(rowKey({ id: 'H1' }), 'H1');
});

test('reader sorts: best hands first is the range grid order (AA = cell 1), unluckiest all-ins the most negative EV gap', () => {
  assert.deepEqual(sortParams('hand'), { sort: 'preflop', order: 'asc' });
  assert.deepEqual(sortParams('cards'), { sort: 'ev_diff', order: 'asc' });
});
