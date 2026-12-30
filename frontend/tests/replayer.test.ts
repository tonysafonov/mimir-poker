/**
 * Hand replayer: stage geometry (nothing overlaps for 2-10 players), showdown hand names, snapshots
 * (result credits the pot, no "Won" action, street starts, each seat's player id for the seat
 * facts), captions.
 * Run: cd frontend && npx tsx --test tests/replayer.test.ts
 */
import { quizLimits } from '../src/mcp/quiz';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STAGE, boardGeometry, seatGeometry, stageScale, type Rect } from '../src/components/hands/replayer/seatLayout';
import { handCategory } from '../src/lib/hands/hand-rank';
import { buildSnapshots, streetStartsOf } from '../src/components/hands/replayer/useReplayerState';
import { eventCaption, seatActionText } from '../src/components/hands/replayer/replayText';
import type { HandDetail } from '../src/lib/api';
import { decodeHand, encodeHand, getShareUrl, sharedHandData } from '../src/lib/hand-codec';

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const inside = (r: Rect) => r.x >= 0 && r.y >= 0 && r.x + r.w <= STAGE.w && r.y + r.h <= STAGE.h;
const BET = { w: 58, h: 20 };

for (const rows of [1, 2]) {
  test(`stage: seats, hole cards, bets, board and pot never overlap (2-10 players, ${rows} board row(s))`, () => {
    const { board, pot } = boardGeometry(rows);
    for (let n = 2; n <= 10; n++) {
      const seats = seatGeometry(n).map((g) => ({
        box: g.box,
        cards: g.cards,
        bet: { x: g.bet.x - BET.w / 2, y: g.bet.y - BET.h / 2, ...BET },
      }));
      seats.forEach((s, i) => {
        assert.ok(inside(s.box) && inside(s.cards), `${n}-max seat ${i} leaves the stage`);
        for (const piece of [s.box, s.cards, s.bet]) {
          assert.ok(!overlaps(piece, board), `${n}-max seat ${i} covers the board`);
          assert.ok(!overlaps(piece, pot), `${n}-max seat ${i} covers the pot`);
        }
        seats.slice(i + 1).forEach((o, j) => {
          for (const a of [s.box, s.cards, s.bet]) {
            for (const b of [o.box, o.cards, o.bet]) {
              assert.ok(!overlaps(a, b), `${n}-max seats ${i} and ${i + j + 1} overlap`);
            }
          }
        });
      });
    }
  });
}

test('stage scale follows the width up to the cap', () => {
  assert.equal(stageScale(STAGE.w), 1);
  assert.equal(stageScale(STAGE.w / 2), 0.5);
  assert.equal(stageScale(5000), 1.3);
});

test('hand categories', () => {
  assert.equal(handCategory(['Ah', 'Kh', 'Qh', 'Jh', 'Th', '2c', '3d']), 'Royal flush');
  assert.equal(handCategory(['9h', '8h', '7h', '6h', '5h', 'Ac', 'Ad']), 'Straight flush');
  assert.equal(handCategory(['Ah', '2h', '3h', '4h', '5h']), 'Straight flush');
  assert.equal(handCategory(['7c', '7d', '7h', '7s', '2c']), 'Four of a kind');
  assert.equal(handCategory(['7c', '7d', '7h', '2s', '2c', '2d', 'Ah']), 'Full house');
  assert.equal(handCategory(['Ac', '9c', '7c', '4c', '2c', 'Kd', 'Qd']), 'Flush');
  assert.equal(handCategory(['Ad', '2c', '3h', '4s', '5c', 'Kd', 'Kh']), 'Straight');
  assert.equal(handCategory(['7h', '6h', 'Qh', '8s', '4c', '5s', '9s']), 'Straight');
  assert.equal(handCategory(['Qc', 'Qd', 'Qh', '4s', '2c']), 'Three of a kind');
  assert.equal(handCategory(['Qc', 'Qd', '4h', '4s', '2c', '2d', 'Ah']), 'Two pair');
  assert.equal(handCategory(['10c', '10d', '4h', '8s', '2c']), 'Pair');
  assert.equal(handCategory(['Ac', 'Jd', '4h', '8s', '2c']), 'High card');
  assert.equal(handCategory(['Ac', 'Jd', '4h']), null);
});

function hand(): HandDetail {
  // Hero turns a straight. BB calls twice with top pair and the river checks through.
  const p = (seat: number, position: string, username: string, won: number, hero = false, cards: [string, string] | [null, null] = [null, null]) => ({
    seat, position, username, stack_bb: 120, card1: cards[0], card2: cards[1], won_bb: won, is_hero: hero, player_type: '',
  });
  const a = (street: string, player: string, position: string, action: string, amount_bb: number | null = null, is_hero = false) => ({
    street, player, position, action, amount_bb, is_all_in: false, is_hero,
  });
  return {
    id: 'RC70003', played_at: '2024-03-03T11:00:00Z', stakes: '$0.05/$0.10', bb_amount: 0.10, table_name: null, table_size: 6,
    raw_text: null, marked: false, tags: [], note: null, rit_boards: 1, is_cashout: false, extra_boards: [],
    board: { flop: ['Qh', '8s', '4c'], turn: ['5s'], river: ['9s'] },
    players: [
      p(1, 'SB', 'sb', -0.5),
      p(2, 'BB', 'bb', -10, false, ['Qs', 'Jd']),
      p(3, 'EP', 'ep', 0),
      p(4, 'MP', 'mp', 0),
      p(5, 'CO', 'Hero', 9.5, true, ['7h', '6h']),
      p(6, 'BTN', 'btn', 0),
    ],
    actions: [
      a('preflop', 'sb', 'SB', 'post_sb', 0.5),
      a('preflop', 'bb', 'BB', 'post_bb', 1),
      a('preflop', 'ep', 'EP', 'fold'),
      a('preflop', 'mp', 'MP', 'fold'),
      a('preflop', 'Hero', 'CO', 'raise', 2.5, true),
      a('preflop', 'btn', 'BTN', 'fold'),
      a('preflop', 'sb', 'SB', 'fold'),
      a('preflop', 'bb', 'BB', 'call', 1.5),
      a('flop', 'bb', 'BB', 'check'),
      a('flop', 'Hero', 'CO', 'bet', 2, true),
      a('flop', 'bb', 'BB', 'call', 2),
      a('turn', 'bb', 'BB', 'check'),
      a('turn', 'Hero', 'CO', 'bet', 5.5, true),
      a('turn', 'bb', 'BB', 'call', 5.5),
      a('river', 'bb', 'BB', 'check'),
      a('river', 'Hero', 'CO', 'check', null, true),
    ],
  };
}

test('snapshots: hero first, blinds posted, street starts, result credits the pot', () => {
  const snaps = buildSnapshots(hand());
  const first = snaps[0];
  assert.equal(first.players[0].isHero, true);
  assert.equal(first.pot, 1.5);
  assert.deepEqual(first.event, { kind: 'start', blinds: [{ position: 'SB', isHero: false, amount: 0.5 }, { position: 'BB', isHero: false, amount: 1 }] });
  assert.deepEqual(streetStartsOf(snaps).map((s) => s.label), ['Preflop', 'Flop', 'Turn', 'River', 'Result']);

  const result = snaps[snaps.length - 1];
  assert.equal(result.street, 'result');
  const hero = result.players[0];
  // Both put in 10 bb. The folded SB adds 0.5 and the house takes 1.
  assert.equal(hero.collectedBb, 19.5);
  assert.equal(hero.stack, 129.5);
  assert.equal(hero.lastAction, null);
  assert.equal(hero.handName, 'Straight');
  const bb = result.players.find((p) => p.position === 'BB')!;
  assert.equal(bb.handName, 'Pair');
  assert.equal(bb.collectedBb, 0);
  // Folded players stay folded at the result
  assert.equal(result.players.find((p) => p.position === 'EP')!.isFolded, true);
});

test('captions and seat labels', () => {
  const h = hand();
  const snaps = buildSnapshots(h);
  const bbFmt = { showBb: true, bbAmount: h.bb_amount };
  const usdFmt = { showBb: false, bbAmount: h.bb_amount };
  assert.equal(eventCaption(snaps[0].event, bbFmt), 'Blinds: SB 0.5, BB 1');
  const raise = snaps.find((s) => s.event.kind === 'action' && s.event.action.verb === 'raise')!;
  assert.equal(eventCaption(raise.event, bbFmt), 'Hero raises to 2.5 bb');
  assert.equal(eventCaption(raise.event, usdFmt), 'Hero raises to $0.25');
  const flop = snaps.find((s) => s.event.kind === 'street')!;
  assert.equal(eventCaption(flop.event, bbFmt), 'Flop: Q♥ 8♠ 4♣');
  assert.equal(seatActionText({ verb: 'call', amount: 1.5, allIn: false }, bbFmt), 'Call 1.5');
  assert.equal(seatActionText({ verb: 'fold', amount: null, allIn: false }, bbFmt), 'Fold');
});

/** Synthetic three-way flop. The short stack puts in 75 bb and the two
 * deeper seats match 90 each. The remaining 33 return to the shover. */
function straddleHand(): HandDetail {
  const p = (seat: number, position: string, username: string, stack_bb: number, won_bb: number, hero = false) => ({
    seat, position, username, stack_bb, card1: null, card2: null, won_bb, is_hero: hero, player_type: '',
  });
  const a = (street: string, player: string, position: string, action: string, amount_bb: number | null = null, is_all_in = false) => ({
    street, player, position, action, amount_bb, is_all_in, is_hero: player === 'Hero',
  });
  return {
    id: 'HDSIMSTRADDLE', played_at: '2023-09-10T16:00:00Z', stakes: '$0.05/$0.1', bb_amount: 0.1, table_name: null, table_size: 6,
    raw_text: null, marked: false, tags: [], note: null, rit_boards: 1, is_cashout: false, extra_boards: [],
    board: { flop: ['7h', 'Js', '3h'], turn: ['Qd'], river: ['9d'] },
    players: [
      p(1, 'CO', 'Cobalt', 100, 0), p(2, 'BTN', 'Palm', 130, 0), p(3, 'SB', 'Pine', 90, 162),
      p(4, 'BB', 'Lime', 75, -75), p(5, 'EP', 'Hero', 123, -90, true), p(6, 'MP', 'Bay', 101, 0),
    ],
    actions: [
      a('preflop', 'Pine', 'SB', 'post_sb', 0.5),
      a('preflop', 'Lime', 'BB', 'post_bb', 1),
      a('preflop', 'Pine', 'SB', 'straddle', 2),
      a('preflop', 'Pine', 'SB', 'straddle', 4),
      a('preflop', 'Lime', 'BB', 'raise', 8),
      a('preflop', 'Hero', 'EP', 'raise', 16),
      a('preflop', 'Bay', 'MP', 'fold'),
      a('preflop', 'Cobalt', 'CO', 'fold'),
      a('preflop', 'Palm', 'BTN', 'fold'),
      a('preflop', 'Pine', 'SB', 'call', 12),
      a('preflop', 'Lime', 'BB', 'call', 8),
      a('flop', 'Pine', 'SB', 'check'),
      a('flop', 'Lime', 'BB', 'check'),
      a('flop', 'Hero', 'EP', 'bet', 18),
      a('flop', 'Pine', 'SB', 'call', 18),
      a('flop', 'Lime', 'BB', 'raise', 59, true),
      a('flop', 'Hero', 'EP', 'raise', 107, true),
      a('flop', 'Pine', 'SB', 'call', 56, true),
      a('flop', 'Hero', 'EP', 'uncalled', 33),
    ],
  };
}

const r1 = (v: number) => Math.round(v * 10) / 10;

test('straddles: the straddler\'s total post is in front of him (SB 4, 86 behind; pot 5)', () => {
  const [start] = buildSnapshots(straddleHand());
  const sb = start.players.find((p) => p.position === 'SB')!;
  assert.equal(r1(sb.stack), 86);
  assert.equal(sb.currentBet, 4);
  assert.equal(r1(start.players.find((p) => p.position === 'BB')!.stack), 74);
  assert.equal(start.pot, 5);
  assert.equal(eventCaption(start.event, { showBb: true, bbAmount: 0.1 }), 'Blinds: SB 4, BB 1');
});

test('all-in: the whole shove on the felt, every all-in seat at 0, the excess back when the street ends', () => {
  const snaps = buildSnapshots(straddleHand());
  const flopEnd = snaps.filter((s) => s.street === 'flop' && s.event.kind === 'action').at(-1)!;
  const seat = (s: typeof flopEnd, pos: string) => s.players.find((p) => p.position === pos)!;
  // Three players have 16 bb each in the opening pot.
  assert.deepEqual(['SB', 'BB', 'EP'].map((pos) => r1(seat(flopEnd, pos).currentBet)), [74, 59, 107]);
  for (const pos of ['SB', 'BB', 'EP']) {
    assert.ok(seat(flopEnd, pos).isAllIn && Math.abs(seat(flopEnd, pos).stack) < 0.005, `${pos} all-in at 0`);
  }
  assert.equal(r1(flopEnd.pot), 288);
  assert.equal(r1(flopEnd.pot - 74 - 59 - 107), 48);
  const turn = snaps.find((s) => s.street === 'turn')!;
  assert.equal(r1(seat(turn, 'EP').stack), 33);
  assert.equal(r1(turn.pot), 255);
  const result = snaps.at(-1)!;
  assert.equal(r1(seat(result, 'EP').stack), 33);   // 123 - 90 lost
  assert.equal(r1(seat(result, 'EP').collectedBb), 0);
  assert.equal(r1(seat(result, 'SB').collectedBb), 252);
});

test('a cash drop is in the pot from the start', () => {
  const [start] = buildSnapshots({ ...hand(), cash_drop_bb: 10 });
  assert.equal(start.pot, 11.5);
});

test('share links keep the hand in the fragment and replace every name, including the hero', () => {
  const h = hand();
  const named = (name: string) => `private-${name}`;
  h.players = h.players.map((p) => ({ ...p, username: named(p.username) }));
  h.actions = h.actions.map((a) => ({ ...a, player: a.is_hero ? 'Hero' : named(a.player) }));
  const url = new URL(getShareUrl({ ...h, raw_text: 'private-history', note: 'private-note' }));
  assert.equal(url.origin + url.pathname, 'https://mimirpoker.com/hand');
  assert.equal(url.search, '');
  assert.match(url.hash, /^#d=[A-Za-z0-9_-]+$/);
  const back = decodeHand(sharedHandData(url)!)!;
  assert.doesNotMatch(JSON.stringify(back), /private-/);
  assert.equal(new Set(back.players.map((p) => p.username)).size, h.players.length);
  assert.equal(back.players.find((p) => p.is_hero)?.seat, 5);
  assert.deepEqual(back.actions.map((a) => [a.position, a.is_hero]), h.actions.map((a) => [a.position, a.is_hero]));
  const withNames = decodeHand(encodeHand(h, { includeNames: true }))!;
  assert.equal(withNames.actions.find((a) => a.is_hero)?.player, 'private-Hero');
  assert.equal(h.players[4].username, 'private-Hero');
});

test('names require opt-in, older query links still open and the fragment takes priority', () => {
  const h = hand();
  const url = new URL(getShareUrl(h, { includeNames: true }));
  const encoded = sharedHandData(url)!;
  assert.deepEqual(decodeHand(encoded)?.players.map((p) => p.username), h.players.map((p) => p.username));
  assert.equal(sharedHandData(new URL(`https://mimirpoker.com/hand?d=${encoded}`)), encoded);
  url.searchParams.set('d', 'old');
  assert.equal(sharedHandData(url), encoded);
  assert.equal(sharedHandData(new URL('https://mimirpoker.com/hand')), null);
});

test('shared hand links keep straddles, uncalled bets and the cash drop', () => {
  const h = { ...straddleHand(), cash_drop_bb: 10 };
  const back = decodeHand(encodeHand(h))!;
  assert.deepEqual(back.actions.map((x) => [x.action, x.amount_bb]), h.actions.map((x) => [x.action, x.amount_bb]));
  assert.equal(back.cash_drop_bb, 10);
});

test('snapshots carry each seat\'s player id (seat facts, FIELD.md §15.1); none on a shared hand from a link', () => {
  const base = hand();
  const withIds: HandDetail = { ...base, players: base.players.map((p) => ({ ...p, player_id: 100 + p.seat })) };
  const snaps = buildSnapshots(withIds);
  // Hero (seat 5) sits first, the rest follow by seat
  assert.deepEqual(snaps[0].players.map((p) => p.player_id), [105, 106, 101, 102, 103, 104]);
  // Every step keeps them, the result included
  assert.deepEqual(snaps.at(-1)!.players.map((p) => p.player_id), [105, 106, 101, 102, 103, 104]);

  // A hand detail without ids (older backend), and a shared hand: the link carries no ids
  assert.deepEqual(buildSnapshots(base)[0].players.map((p) => p.player_id), [null, null, null, null, null, null]);
  const shared = decodeHand(encodeHand(withIds))!;
  assert.deepEqual(buildSnapshots(shared)[0].players.map((p) => p.player_id), [null, null, null, null, null, null]);
});

test('quiz: blinds, free checks, raise totals and capped all-in calls', () => {
  const steps = buildSnapshots(hand());
  const at = (n: number) => quizLimits(steps.slice(0, n + 1));
  assert.deepEqual(at(0), { high: 1, call: 1, min: 2, max: 120, canBet: true });
  const flop = steps.findIndex(s => s.street === 'flop');
  assert.deepEqual(at(flop), { high: 0, call: 0, min: 1, max: 117.5, canBet: true });
  const raised = hand();
  raised.actions[10] = { ...raised.actions[10], action: 'raise', amount_bb: 7 };
  const decision = () => quizLimits(buildSnapshots(raised).slice(0, flop + 4));
  assert.deepEqual(decision(), { high: 7, call: 5, min: 12, max: 117.5, canBet: true });
  raised.actions[10].is_all_in = true;
  raised.players[4].stack_bb = 7.5;
  assert.equal(decision().call, 3);
  assert.equal(decision().canBet, false);
});
