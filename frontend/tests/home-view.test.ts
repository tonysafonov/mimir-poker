import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WIN_RATE_MIN_HANDS, sampleLine, winRateReading } from '../src/lib/home/sample';
import { errorDetail, isProfile, mainType, parseHomeType, shownType, typesOf } from '../src/lib/home/view';
import type { CareerFacts, CareerRecord, CareerResponse } from '../src/lib/home/types';

const facts = (hands: number) => ({ hands } as CareerFacts);
const career = (cash: number | null, tournament: number | null, records: Partial<CareerRecord>[] = []): CareerResponse => ({
  player: { name: 'Hero', room: 'GGPoker' },
  cash: cash === null ? null : facts(cash),
  tournament: tournament === null ? null : facts(tournament),
  records: records as CareerRecord[],
  study: { notes: 0, marked_hands: 0, checkpoints: 0, saved_spots: 0 },
});

test('type: the stored pick reads only cash or tournament', () => {
  assert.equal(parseHomeType('cash'), 'cash');
  assert.equal(parseHomeType('tournament'), 'tournament');
  assert.equal(parseHomeType('tournaments'), null);
  assert.equal(parseHomeType(null), null);
});

test('type: the pick wins when the player has hands of it, else the type with more hands', () => {
  const both = career(224_620, 999);
  assert.equal(mainType(both), 'cash');
  assert.equal(shownType(both, null), 'cash');
  assert.equal(shownType(both, 'tournament'), 'tournament');
  // A tournament pick on a cash-only player falls back, and the other way round
  assert.equal(shownType(career(2_505, null), 'tournament'), 'cash');
  assert.equal(shownType(career(null, 900), 'cash'), 'tournament');
  assert.equal(mainType(career(10, 900)), 'tournament');
  // A tie or nothing at all reads cash
  assert.equal(mainType(career(null, null)), 'cash');
  assert.deepEqual(typesOf(both), ['cash', 'tournament']);
  assert.deepEqual(typesOf(career(null, 900)), ['tournament']);
  assert.deepEqual(typesOf(career(null, null)), []);
});

test('profile: anyone the rail reports on but the hero', () => {
  assert.equal(isProfile(null), false);
  assert.equal(isProfile({ kind: 'player', id: 7, username: 'BluePine', site: 'GGPoker' }), true);
  assert.equal(isProfile({ kind: 'alias', id: 1, name: 'Student', player_count: 2, sites: ['GGPoker'] }), true);
  assert.equal(isProfile({ kind: 'players', ids: [1, 2], sites: ['GGPoker'] }), true);
});

test('error: the detail without the words already said', () => {
  const what = 'Could not load the career figures';
  assert.equal(errorDetail('Could not load the career figures: Player not found', what), 'Player not found');
  assert.equal(errorDetail('Could not load the career figures', what), null);
  assert.equal(errorDetail('Failed to fetch', what), 'Failed to fetch');
});

test('sample: a win rate reads from the threshold on, the number stays below it', () => {
  assert.equal(WIN_RATE_MIN_HANDS, 10_000);
  assert.equal(winRateReading(533), 'too_few');
  assert.equal(winRateReading(2_505), 'too_few');
  assert.equal(winRateReading(9_999), 'too_few');
  assert.equal(winRateReading(10_000), 'enough');
  assert.equal(winRateReading(224_620), 'enough');
  assert.equal(winRateReading(0), 'too_few');
});

test('sample: one line, counts with their nouns, nothing said twice', () => {
  assert.equal(sampleLine({ hands: 533, days: 1, stake: 'NL5' }), '533 hands · 1 day · NL5');
  assert.equal(sampleLine({ hands: 1, days: 2, stake: null }), '1 hand · 2 days');
  assert.equal(sampleLine({ hands: 224_620, days: 76 }), '224,620 hands · 76 days');
  assert.equal(sampleLine({ hands: 999, tournaments: 17, days: 0, stake: 'ABI $5.50' }), '17 tournaments · 999 hands · ABI $5.50');
  assert.equal(sampleLine({ hands: 999, tournaments: 1 }), '1 tournament · 999 hands');
});
