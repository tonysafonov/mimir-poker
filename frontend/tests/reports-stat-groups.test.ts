import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupStats } from '../src/lib/reports/stat-groups.ts';
import type { SpotStat } from '../src/lib/reports/types.ts';

const stat = (id: string, group?: SpotStat['group']): SpotStat => ({
  id, caption: id, value: 1, sample: null, format: 'count', group,
});

test('groupStats keeps the sample, pot and per-hand comparison together before the grid', () => {
  const stats = [
    stat('hands', 'headline1'), stat('opps', 'headline1'), stat('stat_value', 'headline1'),
    stat('avg_pot', 'headline2'), stat('won_hand', 'headline2'), stat('ev_bb100', 'headline2'),
    stat('ap_bbh', 'headline3'), stat('call_profit', 'headline3'),
    stat('faced:preflop:all_fold', 'grid'), stat('ap_bbs', 'grid'), stat('legacy'),
  ];
  const g = groupStats(stats);
  assert.deepEqual(g.headlines.map((a) => a.map((s) => s.id)), [
    ['hands', 'opps', 'stat_value'], ['avg_pot', 'won_hand', 'ev_bb100'], ['ap_bbh', 'call_profit'],
  ]);
  assert.deepEqual(g.grid.map((s) => s.id), ['faced:preflop:all_fold', 'ap_bbs', 'legacy']);
});

test('groupStats: missing headline groups are skipped', () => {
  const g = groupStats([stat('hands', 'headline1'), stat('ap_bbh', 'headline3')]);
  assert.deepEqual(g.headlines.map((a) => a[0].id), ['hands', 'ap_bbh']);
  assert.deepEqual(g.grid, []);
});

// Recorded demo responses and caches persisted before the rename carry the old group names.
test('groupStats: pre-rename group names count as the same headline positions', () => {
  const old = (id: string, group: string) => ({ ...stat(id), group } as unknown as SpotStat);
  const g = groupStats([
    old('hands', 'anchor1'), stat('vpip', 'headline1'), old('won', 'anchor2'), old('ap_bbs', 'anchor3'),
    stat('wtsd', 'grid'),
  ]);
  assert.deepEqual(g.headlines.map((a) => a.map((s) => s.id)), [['hands', 'vpip'], ['won'], ['ap_bbs']]);
  assert.deepEqual(g.grid.map((s) => s.id), ['wtsd']);
});
