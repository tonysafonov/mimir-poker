import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { buildSnapshots } from '../src/components/hands/replayer/useReplayerState';
import { example, recordings, samples, totalsKey } from '../landing/components/tourData';
import type { HandDetail } from '../src/lib/api';

function read(key: string) {
  return JSON.parse(readFileSync(new URL('../landing/public/demo/r/' + key + '.json', import.meta.url), 'utf8'));
}
const hands: HandDetail[] = recordings.map(read);

test('landing replays stop before a legal river choice with no opponent cards shown', () => {
  assert.equal(new Set(hands.map(h => h.id)).size, 6);
  for (const hand of hands) {
    const snapshots = buildSnapshots(hand);
    const i = snapshots.findIndex(s => s.street === 'river' && s.event.kind === 'action' && s.event.action.verb === 'bet');
    assert.ok(i > 0);
    const s = snapshots[i];
    const { hero, betIndex } = example(hand);
    assert.ok(hero.card1 && hero.card2);
    assert.ok(s.players.filter(p => !p.isHero).every(p => !p.card1 && !p.card2));
    const bet = hand.actions[betIndex];
    assert.ok(!bet.is_all_in && bet.amount_bb && s.players[0].stack >= 2 * bet.amount_bb);
    const next = snapshots[i + 1].event;
    assert.ok(next.kind === 'action' && next.isHero);
    assert.equal(next.action.verb, hand.actions[betIndex + 1].action);
    assert.equal(snapshots.at(-1)?.street, 'result');
  }
});

test('landing examples and frequencies use the fictional hero and distinct denominators', () => {
  const { stats, hands: size } = read(totalsKey);
  assert.equal(size, 20000);
  for (const [key, hits, opportunities, count] of [
    ['three_bet', 831, 7379, 3], ['vpip', 5332, 19593, 6], ['pfr', 4146, 19332, 5],
  ] as const) {
    assert.equal(stats[key].hits, hits);
    assert.equal(stats[key].opps, opportunities);
    const rows = samples(hands, key);
    assert.equal(rows.length, count);
    for (const hand of rows) {
      const { action } = example(hand);
      assert.ok(action.is_hero && action.street === 'preflop');
      if (key !== 'vpip') assert.equal(action.action, 'raise');
      if (key === 'three_bet') assert.equal(hand.actions.slice(0, hand.actions.indexOf(action)).filter(a => a.action === 'raise').length, 1);
    }
  }
});
