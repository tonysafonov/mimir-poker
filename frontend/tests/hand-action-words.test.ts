import assert from 'node:assert/strict';
import { test } from 'node:test';
import { actionWord } from '../src/lib/hands/action-words';

test('action words: every id the hand detail sends reads as words', () => {
  const ids = ['fold', 'check', 'call', 'bet', 'raise', 'post_sb', 'post_bb', 'post_ante', 'straddle', 'uncalled'];
  for (const id of ids) assert.ok(!actionWord(id).includes('_'), id);
  assert.equal(actionWord('raise'), 'raises to');
  assert.equal(actionWord('post_sb'), 'posts SB');
  assert.equal(actionWord('uncalled'), 'gets back');
});

test('action words: an unknown id keeps its name, without underscores', () => {
  assert.equal(actionWord('post_dead'), 'post dead');
});

import { detailToken, listTokens, raiseName, tokensText } from '../src/lib/hands/action-words';

const A = (a: string, v?: number, h = false, ai = false) => ({ a, v, h, ai });

test('list tokens: words, one-decimal amounts, preflop raises named by their place', () => {
  // CO limps 1, hero raises to 4.5, BB 3-bets to 14, CO folds, hero calls
  const pre = [A('C', 1), A('R', 4.5, true), A('R', 14), A('F'), A('C', 9.5, true)];
  assert.equal(tokensText(listTokens(pre, 'preflop')), 'call · raise 4.5 · 3-bet 14 · call');
  assert.deepEqual(listTokens(pre, 'preflop').map((x) => x.own), [false, true, false, true]);
  assert.equal(raiseName(3, 'preflop'), '4-bet');
  assert.equal(raiseName(7, 'preflop'), '5-bet');
  assert.equal(raiseName(2, 'flop'), 'raise');
});

test('list tokens: never the letter notation, whole numbers lose ".0"', () => {
  const text = tokensText(listTokens([A('X'), A('B', 3, true), A('R', 11), A('C', 8, true)], 'flop'));
  assert.equal(text, 'check · bet 3 · raise 11 · call');
  assert.ok(!/\b[RCXBF]\d/.test(text));
});

test('list tokens: an all-in says so, villain folds stay out preflop, nothing after the own fold', () => {
  assert.equal(tokensText(listTokens([A('F'), A('R', 19.4, true, true), A('C', 19.4, false, true)], 'preflop')), 'all-in 19.4 · call all-in');
  assert.equal(tokensText(listTokens([A('B', 3), A('F', undefined, true), A('C', 3)], 'flop')), 'bet 3 · fold');
  assert.equal(tokensText(listTokens([A('B', 3, true), A('F')], 'river')), 'bet 3 · fold');
});

test('detail tokens: calls keep their amount, posts stay out, straddle and returned bets in words', () => {
  assert.equal(detailToken({ action: 'call', amount_bb: 1, is_all_in: false }, 'preflop', 0, false)?.text, 'call 1');
  assert.equal(detailToken({ action: 'raise', amount_bb: 14, is_all_in: false }, 'preflop', 2, true)?.text, '3-bet 14');
  assert.equal(detailToken({ action: 'post_bb', amount_bb: 1, is_all_in: false }, 'preflop', 0, false), null);
  assert.equal(detailToken({ action: 'straddle', amount_bb: 2, is_all_in: false }, 'preflop', 0, false)?.text, 'straddle 2');
  assert.equal(detailToken({ action: 'uncalled', amount_bb: 12.5, is_all_in: false }, 'river', 0, true)?.text, 'gets back 12.5');
  assert.equal(detailToken({ action: 'bet', amount_bb: 30, is_all_in: true }, 'turn', 0, true)?.kind, 'allin');
});
