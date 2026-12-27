import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CARD_BADGES, SHARE_DEFAULTS, averageBuyIn, cardBadges, playerCard, shareDefaults, sharedCard, statOf } from '../src/lib/home/card';
import { bestFinish, bestTournament, finishText } from '../src/lib/home/highlight';
import { alsoText, recordAmount, recordLabel, recordSides } from '../src/lib/home/records';
import { badgeFacts, readBadges } from '../src/lib/home/badges';
import { axisMoney, moneyIn, tournamentCurves } from '../src/lib/home/tournament-curve';
import type { CareerRecord, CareerResponse } from '../src/lib/home/types';
import type { SpotResponse } from '../src/lib/reports/types';
import type { TournamentRow } from '../src/lib/tournaments/types';

const row = (net_won: number | null, currency: string | null = 'USD', name = 'T'): TournamentRow => ({ net_won, currency, name } as TournamentRow);
const spot: SpotResponse = {
  hands: 102_509, kind: 'plain', hit_label: null,
  stats: [
    { id: 'vpip', caption: 'VPIP', value: 24.3, sample: null, format: 'pct' },
    { id: 'pfr', caption: 'PFR', value: 21, sample: null, format: 'pct' },
    { id: 'threebet', caption: '3Bet', value: 8.59, sample: null, format: 'pct' },
  ],
} as SpotResponse;
const career = {
  player: { name: 'Hero', room: 'GGPoker' }, cash: { hands: 102_509 }, tournament: { hands: 394 }, records: [],
  study: { notes: 0, marked_hands: 0, checkpoints: 0, saved_spots: 0 },
} as unknown as CareerResponse;

const card = (type: 'cash' | 'tournament' = 'cash') => playerCard({ career, type, spot, cashWon: -339.28, curves: tournamentCurves([row(-7.2)]), tournamentVerdict: false, badges: [] });

test('card: reads the same stats the other screens show', () => {
  const c = card();
  assert.equal(statOf(spot, 'vpip'), 24.3);
  assert.equal(c.style, 'TAG');
  assert.deepEqual(c.attributes.slice(0, 3).map((a) => a.value), ['24', '21', '8.6']);
  assert.equal(c.attributes[3].value, '--');
});

test('card: the level and the hands are the whole career, whichever game the card shows', () => {
  assert.equal(card().hands, 102_509 + 394);
  assert.equal(card('tournament').hands, 102_509 + 394);
  assert.deepEqual(card('tournament').level, card().level);
});

test('card: the usual stake and room of the main game, and the three best medals', () => {
  const withStake = { ...career, cash: { hands: 102_509, main_stake_bb: 0.25, top_stake_bb: 0.5, main_room: 'GGPoker' } } as unknown as CareerResponse;
  const badges = readBadges({ ...badgeFacts(withStake, [], null), best_day_hands: 10_000, sessions: 30, hands: 102_903, aces_folded: 1 });
  const c = playerCard({ career: withStake, type: 'cash', spot, cashWon: null, curves: [], tournamentVerdict: false, badges });
  assert.equal(c.stake, 'NL25');
  assert.equal(c.room, 'GGPoker');
  assert.deepEqual(c.topBadges.map((b) => b.metal), ['platinum', 'gold', 'silver']);
  assert.equal(card().stake, null);
});

test('card: the money of the game it shows; cash and tournaments never add up', () => {
  assert.deepEqual(card().money.map((m) => [m.label, m.value]), [['Cash', '-$339.28']]);
  assert.deepEqual(card('tournament').money.map((m) => [m.label, m.value]), [['Tournaments', '-$7.20']]);
});

test('card: a thin tournament sample wears no money colour', () => {
  assert.deepEqual(card().money.map((m) => m.verdict), [true]);
  assert.deepEqual(card('tournament').money.map((m) => m.verdict), [false]);
});

test('card: luck never wears the card, the shelf keeps it', () => {
  // A cooler, a suckout and running hot outrank every other badge here, and still stay off the card
  const badges = readBadges({ ...badgeFacts(career, [], null), worst_beat_bb: 500, best_suckout_bb: 500, luck_bb: 5_000, quads: 1_000, hands: 10_000, sessions: 25 });
  assert.ok(badges.filter((b) => b.def.category === 'luck' && b.metal === 'diamond').length >= 3);
  const medals = cardBadges(badges);
  assert.ok(medals.length <= CARD_BADGES);
  assert.deepEqual(medals.map((b) => b.def.id), ['hands', 'sessions']);
  assert.ok(medals.every((b) => b.def.category !== 'luck'));
  // The shared image draws the card's medals: the same list
  assert.deepEqual(sharedCard(playerCard({ career, type: 'cash', spot, cashWon: null, curves: [], tournamentVerdict: false, badges }), SHARE_DEFAULTS).topBadges.map((b) => b.def.id), ['hands', 'sessions']);
});

test('share: by default the image has the name and the money, but not money Home hides', () => {
  const shared = sharedCard(card(), SHARE_DEFAULTS);
  assert.equal(shared.name, 'Hero');
  assert.equal(shared.money.length, 1);
  assert.deepEqual(shareDefaults(false), { showName: true, showMoney: true });
  assert.deepEqual(shareDefaults(true), { showName: true, showMoney: false });
});

test('share: switched off, neither the name nor the money is in the image', () => {
  const shared = sharedCard(card(), { showName: false, showMoney: false });
  assert.equal(shared.name, 'Mimir Poker player');
  assert.equal(shared.room, null);
  assert.deepEqual(shared.money, []);
  assert.ok(!JSON.stringify(shared).includes('Hero'));
  assert.ok(!JSON.stringify(shared).includes('339'));
});

test('share: each one comes back only when asked for', () => {
  assert.equal(sharedCard(card(), { showName: true, showMoney: false }).name, 'Hero');
  assert.deepEqual(sharedCard(card(), { showName: true, showMoney: false }).money, []);
  assert.equal(sharedCard(card(), { showName: false, showMoney: true }).money.length, 1);
  assert.equal(sharedCard(card(), { showName: false, showMoney: true }).name, 'Mimir Poker player');
});

test('curve: adds up in order and leaves out a tournament with no result', () => {
  const [c] = tournamentCurves([row(-3), row(null), row(10), row(-2)]);
  assert.deepEqual(c.points.map((p) => [p.n, p.total]), [[1, -3], [2, 7], [3, 5]]);
  assert.equal(c.skipped, 1);
});

test('curve: two currencies never add up', () => {
  const curves = tournamentCurves([row(1, 'USD'), row(2, 'EUR'), row(4, 'EUR')]);
  assert.deepEqual(curves.map((c) => [c.currency, c.points[c.points.length - 1].total]), [['EUR', 6], ['USD', 1]]);
});

test('curve: no rows, no curve', () => {
  assert.deepEqual(tournamentCurves([]), []);
});

test('money: the currency is named unless it is dollars; signed and grouped', () => {
  assert.equal(moneyIn(-7.2, 'USD'), '-$7.20');
  assert.equal(moneyIn(-7.2, null), '-$7.20');
  assert.equal(moneyIn(5, 'EUR'), '+5.00 EUR');
  assert.equal(moneyIn(-1207.2, 'USD'), '-$1,207.20');
  assert.equal(moneyIn(1207.2, 'EUR'), '+1,207.20 EUR');
});

test('money: axis ticks put the sign before the dollar', () => {
  assert.equal(axisMoney(-100, 'USD'), '-$100');
  assert.equal(axisMoney(1200, null), '$1,200');
  assert.equal(axisMoney(-2.5, 'USD'), '-$2.50');
  assert.equal(axisMoney(-100, 'EUR'), '-100 EUR');
});

const record = (over: Partial<CareerRecord>): CareerRecord => ({
  kind: 'biggest_pot', session_type: 'cash', hand_id: 'h', player_id: 1, card1: 'As', card2: 'Qh', played_at: '', stakes: '',
  won_bb: 231.5, ev_bb: 42, won: 4.63, ev: 0.84, made: null, ...over,
});

test('record: a cash hand reads in money with its bb beside it', () => {
  assert.deepEqual(recordAmount(record({}), false), { value: 4.63, text: '+$4.63', detail: '+231.5 bb' });
  assert.equal(recordAmount(record({ won: 1267.28 }), false).text, '+$1,267.28');
});

test('record: a luck row is the gap to EV', () => {
  const a = recordAmount(record({ kind: 'worst_beat', won: -2.4, ev: 1.8, won_bb: -120, ev_bb: 90 }), false);
  assert.equal(a.text, '-$4.20 vs EV');
  assert.equal(a.detail, '-210.0 bb');
});

test('record: hidden money and tournament hands read in bb alone, the unit kept', () => {
  assert.deepEqual(recordAmount(record({}), true), { value: 231.5, text: '+231.5 bb', detail: null });
  const t = recordAmount(record({ session_type: 'tournament', won: null, ev: null, won_bb: 94.6 }), false);
  assert.deepEqual(t, { value: 94.6, text: '+94.6 bb', detail: null });
  const luck = recordAmount(record({ kind: 'worst_beat', session_type: 'tournament', won: null, ev: null, won_bb: -120, ev_bb: -35.9 }), false);
  assert.equal(luck.text, '-84.1 bb vs EV');
});

test('records: highs and lows, each in its own order, luck last', () => {
  const kinds = ['worst_beat', 'hammer_win', 'biggest_pot', 'best_suckout', 'biggest_loss', 'biggest_bluff', 'aces_cracked'] as const;
  const [highs, lows] = recordSides(kinds.map((kind, i) => record({ kind, hand_id: `h${i}` })));
  assert.equal(highs.id, 'highs');
  assert.deepEqual(highs.rows.map((r) => r.record.kind), ['biggest_pot', 'biggest_bluff', 'hammer_win', 'best_suckout']);
  assert.deepEqual(lows.rows.map((r) => r.record.kind), ['biggest_loss', 'aces_cracked', 'worst_beat']);
});

test('records: a side with no record stays, empty', () => {
  assert.deepEqual(recordSides([record({ kind: 'biggest_loss' })]).map((s) => [s.id, s.rows.length]), [['highs', 0], ['lows', 1]]);
});

test('records: one hand is one row; its other record of the side is named under it', () => {
  // The biggest pot was also the best hand (a full house): one row, "Biggest pot", that names it
  const pot = record({ kind: 'biggest_pot', hand_id: 'JJ' });
  const made = record({ kind: 'best_hand', hand_id: 'JJ', made: 'full_house' });
  const bluff = record({ kind: 'biggest_bluff', hand_id: 'K8' });
  const [highs] = recordSides([made, bluff, pot]);
  assert.deepEqual(highs.rows.map((r) => r.record.kind), ['biggest_pot', 'biggest_bluff']);
  assert.deepEqual(highs.rows[0].also.map((r) => r.kind), ['best_hand']);
  assert.equal(alsoText(highs.rows[0]), 'also Full house');
  assert.equal(alsoText(highs.rows[1]), null);
  // The same hand id in the other session type is another hand
  const [other] = recordSides([pot, { ...made, session_type: 'tournament' }]);
  assert.equal(other.rows.length, 2);
});

test('records: the best hand is named by what was made', () => {
  assert.equal(recordLabel(record({ kind: 'best_hand', made: 'quads' })), 'Four of a kind');
  assert.equal(recordLabel(record({ kind: 'best_hand', made: 'royal_flush' })), 'Royal flush');
  assert.equal(recordLabel(record({ kind: 'biggest_bluff' })), 'Biggest bluff');
});

test('highlight: the best tournament is the most won in the curve currency', () => {
  const rows = [
    row(12, 'USD', 'A'), row(40, 'EUR', 'B'), row(30, 'USD', 'C'), row(-5, 'USD', 'D'), row(null, 'USD', 'E'),
  ];
  assert.equal(bestTournament(rows, 'USD')?.name, 'C');
  assert.equal(bestTournament(rows, 'EUR')?.name, 'B');
  assert.equal(bestTournament([row(-5)], 'USD'), null);
});

test('highlight: the best finish is the highest place, a bigger field breaks a tie', () => {
  const r = (place: number | null, total_players: number | null, name: string) => ({ ...row(0, 'USD', name), place, total_players }) as TournamentRow;
  const best = bestFinish([r(5, 100, 'A'), r(2, 30, 'B'), r(2, 90, 'C'), r(null, 50, 'D')]);
  assert.equal(best?.name, 'C');
  assert.equal(finishText(best as TournamentRow), '2 / 90');
  assert.equal(finishText(r(3, null, 'E')), '3');
  assert.equal(bestFinish([r(null, 10, 'F')]), null);
});

test('card: a tournament player reads the average buy-in of the main currency', () => {
  const tourney = { ...career, cash: { hands: 10 }, tournament: { hands: 900, main_room: 'PokerStars' } } as unknown as CareerResponse;
  const rows = [
    { ...row(1, 'USD'), entry_cost: 5.5 }, { ...row(1, 'USD'), entry_cost: 11 }, { ...row(1, 'USD'), entry_cost: 0 },
    { ...row(1, 'USD'), entry_cost: null }, { ...row(1, 'EUR'), entry_cost: 50 },
  ] as TournamentRow[];
  assert.equal(averageBuyIn(rows, 'USD'), 5.5);
  assert.equal(averageBuyIn(rows, 'CNY'), null);
  const c = playerCard({ career: tourney, type: 'tournament', spot, cashWon: null, curves: tournamentCurves(rows), tournamentVerdict: false, badges: [], tournaments: rows });
  assert.equal(c.stake, 'ABI $5.50');
  assert.equal(c.room, 'PokerStars');
});
