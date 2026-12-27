import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  BADGES, METALS, POSITIVE_EV_MIN_HANDS, badgeFacts, badgeLines, badgePoints, readBadge, readBadges, shelfOrder, unitText, type BadgeFacts,
} from '../src/lib/home/badges';
import { legacySeenKey, mergeSeen, newBadges, parseSeen, seenKey, seenOf } from '../src/lib/home/seen';
import type { CareerFacts, CareerResponse } from '../src/lib/home/types';
import type { TournamentRow } from '../src/lib/tournaments/types';

const facts = (over: Partial<CareerFacts> = {}): CareerFacts => ({
  hands: 0, days: 0, rooms: 1, best_day_hands: 0, top_stake_bb: null, showdowns: 0, showdown_wins: 0, three_bets: 0, four_bets: 0,
  five_bets: 0, squeezes: 0, steals: 0, river_raise_takedowns: 0, aces_dealt: 0, aces_cracked: 0, aces_folded: 0, hammer_wins: 0,
  allin_hands: 0, biggest_pot_bb: 0, biggest_loss_bb: 0, best_suckout_bb: 0, worst_beat_bb: 0, luck_bb: 0, first_hand_at: '', last_hand_at: '',
  quads: 0, straight_flushes: 0, royal_flushes: 0, sessions: 0, played_s: 0, longest_session_s: 0, winning_sessions: 0, best_session_bb: 0,
  milestones: [], ...over,
});
const career = (cash: CareerFacts | null, tournament: CareerFacts | null = null): CareerResponse => ({
  player: { name: 'Hero', room: 'GGPoker' }, cash, tournament, records: [], study: { notes: 0, marked_hands: 0, checkpoints: 0, saved_spots: 0 },
});
const row = (over: Partial<TournamentRow>): TournamentRow => ({ place: null, itm: null, net_won: null, currency: 'USD', name: '', ...over } as TournamentRow);
const def = (id: string) => {
  const d = BADGES.find((b) => b.id === id);
  assert.ok(d, id);
  return d;
};
const empty: BadgeFacts = badgeFacts(career(facts()), [], null);

test('catalogue: ids are unique and thresholds ascend', () => {
  assert.equal(new Set(BADGES.map((b) => b.id)).size, BADGES.length);
  for (const b of BADGES) assert.ok(b.tiers.every((t, i) => i === 0 || t > b.tiers[i - 1]), b.id);
});

test('catalogue: a badge has one level or one per metal', () => {
  for (const b of BADGES) assert.ok(b.tiers.length === 1 || b.tiers.length === METALS.length, b.id);
});

test('catalogue: gold is about a year of a full-time regular, diamond a long career', () => {
  assert.equal(def('hands').tiers[2], 1_000_000);
  assert.equal(def('hands').tiers[4], 10_000_000);
});

test('catalogue: every luck badge says so', () => {
  for (const b of BADGES.filter((x) => x.category === 'luck')) assert.ok(b.note, b.id);
});

test('facts: counts add over session types, sizes take the larger', () => {
  const f = badgeFacts(career(facts({ hands: 100, biggest_pot_bb: 50 }), facts({ hands: 20, biggest_pot_bb: 80 })), [], null);
  assert.equal(f.hands, 120);
  assert.equal(f.biggest_pot_bb, 80);
});

test('facts: a win rate counts only over enough hands', () => {
  const short = badgeFacts(career(facts({ hands: POSITIVE_EV_MIN_HANDS - 1 })), [], 5);
  const long = badgeFacts(career(facts({ hands: POSITIVE_EV_MIN_HANDS })), [], 5);
  assert.equal(readBadge(def('positive_ev'), short).earned, 0);
  assert.equal(readBadge(def('positive_ev'), long).earned, 1);
  const huge = badgeFacts(career(facts({ hands: 3_000_000 })), [], 1.2);
  assert.equal(readBadge(def('positive_ev'), huge).metal, 'diamond');
});

test('facts: a losing win rate earns nothing', () => {
  const f = badgeFacts(career(facts({ hands: 100_000 })), [], -3.36);
  assert.equal(readBadge(def('positive_ev'), f).earned, 0);
});

test('facts: tournament results read from the rows; no result is no cash', () => {
  const f = badgeFacts(career(null, facts()), [row({ itm: true, place: 1 }), row({ itm: false, place: 40 }), row({ itm: null, place: null })], null);
  assert.equal(f.tournaments, 3);
  assert.equal(f.cashes, 1);
  assert.equal(f.wins, 1);
  assert.equal(f.final_tables, 1);
});

test('reading: below, on and above a threshold', () => {
  const at = (hands: number) => readBadge(def('hands'), { ...empty, hands });
  assert.equal(at(9_999).earned, 0);
  assert.equal(at(9_999).metal, null);
  assert.equal(at(10_000).metal, 'bronze');
  assert.equal(at(100_000).metal, 'silver');
  assert.equal(at(1_000_000).metal, 'gold');
  assert.equal(at(3_000_000).metal, 'platinum');
  assert.equal(at(10_000_000).metal, 'diamond');
  assert.equal(at(1_000_000).next, 3_000_000);
  assert.equal(at(10_000_000).next, null);
  assert.equal(at(10_000_000).progress, 1);
});

test('reading: progress is measured from the last level', () => {
  const b = readBadge(def('hands'), { ...empty, hands: 55_000 });
  assert.equal(b.next, 100_000);
  assert.equal(b.progress, 0.5);
});

test('reading: a one-level badge is gold', () => {
  assert.equal(readBadge(def('aces_folded'), { ...empty, aces_folded: 1 }).metal, 'gold');
});

test('points: higher levels weigh more, locked badges nothing', () => {
  assert.equal(badgePoints(readBadges(empty)), 0);
  const one = readBadges({ ...empty, hands: 10_000 });
  const two = readBadges({ ...empty, hands: 100_000 });
  assert.ok(badgePoints(two) > badgePoints(one) && badgePoints(one) > 0);
});

test('shelf: diamond first, then down the metals, locked last', () => {
  const metals = shelfOrder(readBadges({ ...empty, hands: 100_000, royal_flushes: 25, sessions: 25, aces_folded: 1, best_day_hands: 10_000 })).map((b) => b.metal);
  assert.deepEqual(metals.slice(0, 5), ['diamond', 'platinum', 'gold', 'silver', 'bronze']);
  assert.equal(metals[5], null);
});

test('words: units and goals', () => {
  assert.equal(unitText(0.25, 'stake'), 'NL25');
  assert.equal(unitText(0, 'stake'), 'none yet');
  assert.equal(unitText(150.9, 'bb'), '150 bb');
  const b = readBadge(def('aces_cracked'), { ...empty, aces_cracked: 42 });
  assert.deepEqual(badgeLines(b), { have: 'Pocket aces lost: 42', goal: 'Silver at 50' });
});

test('seen: a first visit announces nothing', () => {
  assert.deepEqual(newBadges(null, readBadges({ ...empty, hands: 10_000 })), []);
});

test('seen: a new level is announced once', () => {
  const before = readBadges({ ...empty, hands: 10_000 });
  const after = readBadges({ ...empty, hands: 100_000 });
  assert.deepEqual(newBadges(seenOf(before), after).map((b) => b.def.id), ['hands']);
  assert.deepEqual(newBadges(seenOf(after), after), []);
});

test('seen: a level lost to raised thresholds is not announced, and is announced when won back', () => {
  const now = readBadges({ ...empty, hands: 100_000 });
  assert.deepEqual(newBadges({ hands: 3 }, now), []);
  const back = readBadges({ ...empty, hands: 1_000_000 });
  assert.deepEqual(newBadges(seenOf(now), back).map((b) => b.def.id), ['hands']);
});

test('seen: damaged storage reads as a first visit', () => {
  assert.equal(parseSeen('{oops'), null);
  assert.equal(parseSeen('[1]'), null);
  assert.equal(parseSeen(null), null);
  assert.deepEqual(parseSeen('{"hands": 2, "x": "y"}'), { hands: 2 });
});


test('shelf: the whole catalogue over the whole career, both session types added up', () => {
  assert.equal(readBadges(empty).length, BADGES.length);
  const both = career(facts({ hands: 9_000 }), facts({ hands: 2_000 }));
  const grinder = readBadges(badgeFacts(both, [], null)).find((b) => b.def.id === 'hands');
  assert.equal(grinder?.value, 11_000);
  assert.equal(grinder?.earned, 1);
});

test('seen: one memory per workspace, the old per-type tournament memory merged in', () => {
  assert.equal(seenKey(3), 'ohm.home.badges.3');
  assert.equal(legacySeenKey(3), 'ohm.home.badges.3.tournament');
  assert.deepEqual(mergeSeen({ hands: 1, wins: 2 }, { hands: 2, cashes: 1 }), { hands: 2, wins: 2, cashes: 1 });
  assert.deepEqual(mergeSeen(null, { hands: 2 }), { hands: 2 });
  assert.deepEqual(mergeSeen({ hands: 2 }, null), { hands: 2 });
  assert.equal(mergeSeen(null, null), null);
});
