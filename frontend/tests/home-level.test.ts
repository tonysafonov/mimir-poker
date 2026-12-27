import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CARD_TIERS, MAX_LEVEL, PLAY_STYLE_MIN_HANDS, levelOf, playStyle, xpOf } from '../src/lib/home/level';
import { spacedMilestones } from '../src/lib/home/milestones';

test('level: starts at 1 and each level takes more than the last', () => {
  assert.equal(levelOf(0).level, 1);
  assert.equal(levelOf(99).level, 1);
  assert.equal(levelOf(400).level, 2);
  assert.equal(levelOf(10_000).level, 10);
  assert.equal(levelOf(102_903).level, 32);
});

test('level: tiers change at their first level', () => {
  for (const t of CARD_TIERS) assert.equal(levelOf(100 * t.from * t.from).tier, t.tier);
  assert.equal(levelOf(100 * 9 * 9).tier, 'bronze');
});

test('level: progress runs from 0 to 1 and the top stays full', () => {
  assert.equal(levelOf(400).progress, 0);
  assert.ok(levelOf(650).progress > 0.4 && levelOf(650).progress < 0.6);
  const top = levelOf(1e12);
  assert.equal(top.level, MAX_LEVEL);
  assert.equal(top.progress, 1);
});

test('xp: a hand is one, a badge point more', () => {
  assert.equal(xpOf(1000, 0), 1000);
  assert.ok(xpOf(1000, 1) > 1000);
});

test('play style: says nothing on a small sample', () => {
  assert.equal(playStyle(24, 21, PLAY_STYLE_MIN_HANDS - 1), null);
  assert.equal(playStyle(null, 21, 50_000), null);
  assert.equal(playStyle(0, 0, 50_000), null);
});

test('play style: the usual names', () => {
  const at = (vpip: number, pfr: number) => playStyle(vpip, pfr, 50_000);
  assert.equal(at(24, 21), 'TAG');
  assert.equal(at(32, 26), 'LAG');
  assert.equal(at(12, 10), 'Nit');
  assert.equal(at(45, 8), 'Calling Station');
  assert.equal(at(50, 35), 'Maniac');
  assert.equal(at(35, 10), 'Loose Passive');
  assert.equal(at(22, 8), 'Tight Passive');
});

test('milestones: crowded early pins give way to the later ones', () => {
  const at = '2026-01-01T00:00:00';
  const list = [1_000, 5_000, 10_000, 25_000, 50_000, 100_000].map((hands) => ({ hands, at }));
  assert.deepEqual(spacedMilestones(list, 102_509).map((m) => m.hands), [10_000, 25_000, 50_000, 100_000]);
});

test('milestones: none to pin stays empty, one stays', () => {
  // 225k hands: 25k and 50k are 0.11 of the graph apart, their names would run together; the later wins
  const many = [10_000, 25_000, 50_000, 100_000, 200_000].map((h) => ({ hands: h, at: 'x' }));
  assert.deepEqual(spacedMilestones(many, 225_000).map((m) => m.hands), [50_000, 100_000, 200_000]);
  assert.deepEqual(spacedMilestones([], 100), []);
  assert.deepEqual(spacedMilestones([{ hands: 1_000, at: 'x' }], 1_200).map((m) => m.hands), [1_000]);
});
