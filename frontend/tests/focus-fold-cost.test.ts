/**
 * Tests for the fold baseline: what folding every hand of a spot costs, and a spot's EV against it.
 * Run: cd frontend && npx tsx --test tests/focus-fold-cost.test.ts
 *
 * The rules are Mimir Poker's own: nothing here is a Hand2Note number.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  FOLD_BASELINE_BB,
  FOLD_BASELINE_OTHER,
  FOLD_BASELINE_SB,
  blendedBaseline,
  foldBaseline,
  foldBaselines,
  spotSeats,
  vsFold,
} from '../src/lib/focus/fold-cost';
import type { SpotKeys, SpotNode, SpotTreeResponse } from '../src/lib/focus/types';

function node(id: string, keys: SpotKeys, hands = 100): SpotNode {
  const parts = id.split('/');
  return {
    id,
    parent: parts.length > 1 ? parts.slice(0, -1).join('/') : null,
    keys,
    hands,
  } as SpotNode;
}

const tree = (nodes: SpotNode[], session_type: SpotTreeResponse['session_type'] = 'cash') => ({ session_type, nodes });

const baselineOf = (keys: SpotKeys) => foldBaselines(tree([node('a', keys)])).get('a');

// ── seats ──────────────────────────────────────────────────────────────────────────────────

test('folding costs one blind from the big blind, half from the small, nothing elsewhere', () => {
  assert.equal(FOLD_BASELINE_BB, -100);
  assert.equal(FOLD_BASELINE_SB, -50);
  assert.equal(FOLD_BASELINE_OTHER, 0);
  assert.equal(foldBaseline('BB'), -100);
  assert.equal(foldBaseline('BBHU'), -100);
  assert.equal(foldBaseline('SB'), -50);
  assert.equal(foldBaseline('SBHU'), -50);
  for (const seat of ['BTN', 'CO', 'MP', 'EP']) assert.equal(foldBaseline(seat), 0, seat);
});

test('spotSeats: pos is the player\'s, raiser the opponent\'s', () => {
  assert.deepEqual(spotSeats({ spot: 'open_raise', pos: 'BB', raiser: 'BTN' }), { own: 'BB', opp: 'BTN' });
  assert.deepEqual(spotSeats({ spot: 'unopened', pos: 'BTN' }), { own: 'BTN' });
});

test('spotSeats: a pair is the player first, the opponent second', () => {
  assert.deepEqual(spotSeats({ pot: 'three_bet', pair: 'SB_vs_BB' }), { own: 'SB', opp: 'BB' });
});

test('spotSeats: a multiway pot or a node above the seats names none', () => {
  assert.deepEqual(spotSeats({ pot: 'three_bet', pair: 'multiway' }), {});
  assert.deepEqual(spotSeats({ spot: 'open_raise' }), {});
  assert.deepEqual(spotSeats({ spot: 'open_raise', raiser: 'BTN' }), {});
});

// ── a seat's baseline ──────────────────────────────────────────────────────────────────────

test('start view: the player\'s seat, never the raiser\'s', () => {
  assert.equal(baselineOf({ spot: 'open_raise', pos: 'BB', raiser: 'BTN' }), -100);
  assert.equal(baselineOf({ spot: 'open_raise', pos: 'SB', raiser: 'BTN' }), -50);
  assert.equal(baselineOf({ spot: 'open_raise_3bet', pos: 'CO', raiser: 'SB' }), 0);
  assert.equal(baselineOf({ spot: 'open_raise_3bet', pos: 'BTN', raiser: 'BB' }), 0);
});

test('pot view: the first half of the pair, never the second', () => {
  assert.equal(baselineOf({ pot: 'single_raised', pair: 'BB_vs_BTN' }), -100);
  assert.equal(baselineOf({ pot: 'single_raised', pair: 'BTN_vs_BB' }), 0);
  assert.equal(baselineOf({ pot: 'three_bet', pair: 'SB_vs_BB' }), -50);
  assert.equal(baselineOf({ pot: 'three_bet', pair: 'SBHU_vs_BBHU' }), -50);
});

test('a multiway pot names no seat, so it has no baseline', () => {
  assert.equal(baselineOf({ pot: 'three_bet', pair: 'multiway' }), null);
});

test('an "other" seat has no baseline', () => {
  assert.equal(baselineOf({ spot: 'unopened', pos: 'other' }), null);
  assert.equal(baselineOf({ pot: 'three_bet', pair: 'other' }), null);
});

test('a posted blind is not the seat\'s, in any seat', () => {
  assert.equal(baselineOf({ spot: 'posted_blind' }), null);
  assert.equal(baselineOf({ spot: 'posted_blind', pos: 'BB' }), null);
  assert.equal(baselineOf({ spot: 'posted_blind', pos: 'BTN' }), null);
});

test('a tree cut by other levels has no seat to read', () => {
  assert.equal(baselineOf({ spot: 'open_raise', stack: '40_100' }), null);
  assert.equal(baselineOf({ spot: 'open_raise', vs: 'fish' }), null);
  const nodes = [node('a', { spot: 'open_raise' }), node('a/fish', { spot: 'open_raise', vs: 'fish' })];
  assert.equal(foldBaselines(tree(nodes)).get('a'), null);
});

test('a tournament tree has no baseline at all', () => {
  const nodes = [node('a', { spot: 'open_raise', pos: 'BB', raiser: 'BTN' }), node('b', { pot: 'three_bet', pair: 'BB_vs_BTN' })];
  const baselines = foldBaselines(tree(nodes, 'tournament'));
  assert.equal(baselines.size, 0);
  assert.equal(baselines.get('a'), undefined);
});

// ── blending ───────────────────────────────────────────────────────────────────────────────

test('blendedBaseline: parts by hands', () => {
  assert.equal(blendedBaseline([{ hands: 300, baseline: -100 }, { hands: 100, baseline: 0 }]), -75);
  assert.equal(blendedBaseline([{ hands: 100, baseline: -100 }, { hands: 100, baseline: -50 }]), -75);
  assert.equal(blendedBaseline([{ hands: 7, baseline: -50 }]), -50);
});

test('blendedBaseline: a part with no hands has no say, one with hands and no baseline voids it', () => {
  assert.equal(blendedBaseline([{ hands: 100, baseline: -100 }, { hands: 0, baseline: null }]), -100);
  assert.equal(blendedBaseline([{ hands: 100, baseline: -100 }, { hands: 1, baseline: null }]), null);
});

test('blendedBaseline: nothing to blend is not zero', () => {
  assert.equal(blendedBaseline([]), null);
  assert.equal(blendedBaseline([{ hands: 0, baseline: -100 }]), null);
});

test('a node above the seats takes its seats\' baselines by hands', () => {
  const baselines = foldBaselines(tree([
    node('open_raise', { spot: 'open_raise' }, 400),
    node('open_raise/BB', { spot: 'open_raise', pos: 'BB' }, 300),
    node('open_raise/BTN', { spot: 'open_raise', pos: 'BTN' }, 100),
  ]));
  assert.equal(baselines.get('open_raise'), -75);
  assert.equal(baselines.get('open_raise/BB'), -100);
  assert.equal(baselines.get('open_raise/BTN'), 0);
});

test('the pot view blends through its levels, a level at a time', () => {
  const baselines = foldBaselines(tree([
    node('sr', { pot: 'single_raised' }, 400),
    node('sr/caller', { pot: 'single_raised', role: 'caller' }, 300),
    node('sr/caller/BB_vs_BTN', { pot: 'single_raised', role: 'caller', pair: 'BB_vs_BTN' }, 200),
    node('sr/caller/SB_vs_BTN', { pot: 'single_raised', role: 'caller', pair: 'SB_vs_BTN' }, 100),
    node('sr/raiser', { pot: 'single_raised', role: 'raiser' }, 100),
    node('sr/raiser/BTN_vs_BB', { pot: 'single_raised', role: 'raiser', pair: 'BTN_vs_BB' }, 100),
  ]));
  assert.equal(baselines.get('sr/raiser'), 0);
  assert.ok(Math.abs((baselines.get('sr/caller') ?? NaN) - -250 / 3) < 1e-9);
  assert.equal(baselines.get('sr'), -62.5);
});

test('a multiway child with hands leaves its parent unknown, an empty one does not', () => {
  const pot = (multiway: number) => foldBaselines(tree([
    node('sr', { pot: 'single_raised' }, 100 + multiway),
    node('sr/BB_vs_BTN', { pot: 'single_raised', pair: 'BB_vs_BTN' }, 100),
    node('sr/multiway', { pot: 'single_raised', pair: 'multiway' }, multiway),
  ])).get('sr');
  assert.equal(pot(5), null);
  assert.equal(pot(0), -100);
});

test('a node with no children and no seat is not known', () => {
  assert.equal(baselineOf({ spot: 'open_raise' }), null);
});

// ── against folding ────────────────────────────────────────────────────────────────────────

test('vsFold: EV minus the baseline, the interval moved with it', () => {
  assert.deepEqual(vsFold({ ev_bb100: -60, ev_ci: [-70, -50] }, -100), { value: 40, ci: [30, 50] });
  assert.deepEqual(vsFold({ ev_bb100: -60, ev_ci: [-70, -50] }, -50), { value: -10, ci: [-20, 0] });
});

test('vsFold: a seat that folds for free is a baseline of zero, not an unknown one', () => {
  assert.deepEqual(vsFold({ ev_bb100: 3, ev_ci: [1, 5] }, 0), { value: 3, ci: [1, 5] });
});

test('vsFold: no interval stays no interval', () => {
  assert.deepEqual(vsFold({ ev_bb100: -60, ev_ci: null }, -100), { value: 40, ci: null });
});

test('vsFold: nothing without a baseline or an EV', () => {
  assert.equal(vsFold({ ev_bb100: 3, ev_ci: [1, 5] }, null), null);
  assert.equal(vsFold({ ev_bb100: null, ev_ci: null }, -100), null);
});
