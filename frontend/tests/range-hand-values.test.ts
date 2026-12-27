/**
 * The Ranges tab's postflop table (lib/ranges/hand-values.ts): one precision per column, our names
 * beside the short ones, thin rows faded and never coloured as money, Weak said with its groups.
 * Rows shaped like POST /api/reports/hand-strength on the flop.
 * Run: cd frontend && npx tsx --test tests/range-hand-values.test.ts
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { HandStrengthStreet } from '../src/lib/reports/types';
import { handValueStreet, weakHint } from '../src/lib/ranges/hand-values';

const FLOP: HandStrengthStreet = {
  street: 'flop',
  known: 13787,
  weak: 8293,
  weak_pct: 60.15,
  show_ap: true,
  rows: [
    { key: 'high_card', label: 'High card', description: 'Only a king or lower plays as a high card or kicker outside the draw and blocker rows', hands: 2464, pct: 17.87, ap_bb: -3381.6, weak: true },
    { key: 'top_pair', label: 'Top pair', description: 'A hole card pairs the highest board rank, with any kicker', hands: 1046, pct: 7.59, ap_bb: 2975.9, weak: false },
    { key: 'three_kind', label: 'Three of a kind', description: 'A set with a pocket pair or trips with one hole card', hands: 12, pct: 0.09, ap_bb: 40, weak: false },
    { key: 'other', label: 'Other', description: 'Hands that match no other category', hands: 0, pct: 0, ap_bb: 0, weak: false },
  ],
};

test('handValueStreet: one precision per column, our names beside the short ones', () => {
  const s = handValueStreet(FLOP);
  assert.equal(s.known, 13787);
  assert.equal(s.weak, '60.2%');
  assert.equal(s.sample.label, 'Early sign');
  assert.equal(s.sample.thin, false);
  const [highCard, topPair, set, other] = s.rows;
  assert.equal(highCard.name, 'High card');
  assert.equal(highCard.short, 'High card');
  assert.equal(highCard.share, '17.9%');
  assert.equal(highCard.count, '2,464');
  assert.equal(highCard.profit, '-1.37');
  assert.equal(highCard.tone, 'neg');
  assert.equal(highCard.bar, 100);
  assert.equal(topPair.name, 'Top pair with any kicker');
  assert.equal(topPair.profit, '+2.85');
  assert.equal(topPair.tone, 'pos');
  assert.equal(set.share, '0.1%');
  assert.equal(set.thin, true);
  assert.equal(set.tone, 'subtle', 'a thin row is never coloured as money');
  assert.equal(other.profit, null);
  assert.equal(other.share, '0.0%');
});

test('handValueStreet: no known hands, no money column', () => {
  const s = handValueStreet({ ...FLOP, known: 0, weak: 0, weak_pct: null, show_ap: false, rows: FLOP.rows.map((r) => ({ ...r, hands: 0, ap_bb: 0 })) });
  assert.equal(s.weak, null);
  assert.equal(s.sample.label, 'No hands');
  assert.equal(s.sample.thin, true);
  assert.ok(s.rows.every((r) => r.share === '--' && r.profit === null && r.bar === 0));
});

test('Weak and Action Profit Weak name the same groups, even with no hands in a group', () => {
  const rows = [...FLOP.rows, { label: 'Low pair', weak: true, hands: 0 }];
  const groups = 'High card · Low pair. Equity and the result of the hand do not affect the label.';
  assert.equal(weakHint(rows), `Weak counts known hands below middle pair, excluding hands that play the board. Hidden cards limit what this tells you about bluffing. ${groups}`);
  assert.equal(weakHint(rows, 'profit'), `Average Action Profit per hand in the weak groups only. ${groups}`);
  assert.equal(weakHint(rows.map((r) => ({ ...r, weak: false }))), 'No weak groups on this street.');
});
