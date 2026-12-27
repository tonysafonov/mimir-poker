/**
 * Tests for Review's "Who was at the tables" (src/lib/review/table-mates.ts). Spec:
 * docs/specs/FIELD.md §5.3 (the line, the usual game, the tournament text), §16.1
 * (TABLE_MATES_MIN_DIFF). The spec's example: a 2,187-hand session in a 224,620-hand filter says
 * "usual: 222,433 hands", the filter's hands outside the session.
 * Run: cd frontend && npx tsx --test tests/table-mates.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  TABLE_MATES_MIN_DIFF, differs, namesText, pairsText, samplesText, sessionSampleText, tableMates, tournamentText, usualOutside,
  usualPart, usualSampleText,
} from '../src/lib/review/table-mates.ts';
import type { CohortKey, FieldGroup, FieldResponse } from '../src/lib/opponents/types.ts';

type Seats = { reg: number; fish: number; untyped: number };

function group(key: CohortKey, seats: number, players: number): FieldGroup {
  return { key, seats, players, hands: 0, top5_share: 0, cells: {}, vs_me: null };
}

function field(hands: number, seats: Seats, names: number, session: 'cash' | 'tournament' = 'cash'): FieldResponse {
  return {
    hands,
    session_type: session,
    groups: [
      group('all', seats.reg + seats.fish + seats.untyped, names),
      group('reg', seats.reg, 0),
      group('fish', seats.fish, 0),
      group('untyped', seats.untyped, 0),
    ],
    vs_me: 'ok',
    vs_me_unstored: 0,
    type_rule: { min_hands: 50 },
    scope: { rooms: [], stakes: [], table_sizes: [], all_rooms: [], all_stakes: [], all_table_sizes: [] },
  };
}

const plus = (a: Seats, b: Seats): Seats => ({ reg: a.reg + b.reg, fish: a.fish + b.fish, untyped: a.untyped + b.untyped });

// The spec's example: regs 2.9 (usual 1.2), fish 1.7 (usual 0.6), no type 0.4 (usual 3.1), 41 names
const SESSION_SEATS: Seats = { reg: 6342, fish: 3718, untyped: 875 };
const OUTSIDE_SEATS: Seats = { reg: 266920, fish: 133460, untyped: 689542 };
const session = field(2187, SESSION_SEATS, 41);
const usual = field(224620, plus(SESSION_SEATS, OUTSIDE_SEATS), 284670);

test('TABLE_MATES_MIN_DIFF is 0.3 per hand', () => {
  assert.equal(TABLE_MATES_MIN_DIFF, 0.3);
});

test("the spec's example: every pair with its usual figure, names, both samples", () => {
  const m = tableMates(session, usual);
  assert.ok(m && m.kind === 'cash');
  assert.equal(pairsText(m), 'Regs per hand 2.9 (usual 1.2) · Fish 1.7 (usual 0.6) · No type 0.4 (usual 3.1) · 41 names');
  assert.equal(samplesText(m), 'This session: 2,187 hands · usual: 222,433 hands');
  assert.equal(sessionSampleText(m), 'This session: 2,187 hands');
  assert.equal(usualSampleText(m), 'usual: 222,433 hands');
  assert.deepEqual(m.pairs.map((p) => p.type), ['reg', 'fish', 'untyped']);
  assert.deepEqual(m.pairs.map((p) => p.label), ['Regs per hand', 'Fish', 'No type']);
});

test('usual is the filter outside the session: the usual response minus the session', () => {
  const out = usualOutside(session, usual);
  assert.deepEqual(out, { hands: 222433, seats: OUTSIDE_SEATS });
});

test('a pair under the minimum difference drops its "(usual …)" part', () => {
  const s = field(100, { reg: 120, fish: 50, untyped: 300 }, 30);
  const outside: Seats = { reg: 1000, fish: 900, untyped: 3000 }; // 1.0, 0.9, 3.0 per hand over 1,000 hands
  const m = tableMates(s, field(1100, plus({ reg: 120, fish: 50, untyped: 300 }, outside), 400));
  assert.ok(m && m.kind === 'cash');
  // regs 1.2 vs 1.0: 0.2 apart; fish 0.5 vs 0.9: 0.4 apart; no type 3.0 vs 3.0
  assert.deepEqual(m.pairs.map((p) => p.showUsual), [false, true, false]);
  assert.equal(pairsText(m), 'Regs per hand 1.2 · Fish 0.5 (usual 0.9) · No type 3.0 · 30 names');
});

test('differs: exactly the minimum counts, whatever the float noise', () => {
  assert.equal(differs(1.2, 0.9), true);
  assert.equal(differs(1.3, 1.0), true);
  assert.equal(differs(0.9, 1.2), true);
  assert.equal(differs(1.2, 0.95), false);
  assert.equal(differs(2, 2), false);
});

test('no usual response yet (or none at all): the session alone, no usual parts', () => {
  for (const u of [undefined, null]) {
    const m = tableMates(session, u);
    assert.ok(m && m.kind === 'cash');
    assert.ok(m.pairs.every((p) => p.usual === null && !p.showUsual));
    assert.equal(m.usualHands, null);
    assert.equal(usualSampleText(m), null);
    assert.equal(samplesText(m), 'This session: 2,187 hands');
    assert.equal(pairsText(m), 'Regs per hand 2.9 · Fish 1.7 · No type 0.4 · 41 names');
  }
});

test('every hand of the filter is in the session: no usual hands, no usual parts', () => {
  const m = tableMates(session, session);
  assert.ok(m && m.kind === 'cash');
  assert.equal(m.usualHands, null);
  assert.ok(m.pairs.every((p) => !p.showUsual));
  assert.equal(usualOutside(session, session), null);
});

test('usual and session that do not nest (a count would go negative): no usual parts', () => {
  const drifted = field(5000, { reg: 10, fish: 10, untyped: 10 }, 50);
  assert.equal(usualOutside(session, drifted), null);
  const m = tableMates(session, drifted);
  assert.ok(m && m.kind === 'cash');
  assert.equal(m.usualHands, null);
});

test('nothing to say: no hands, or no opponent seats', () => {
  assert.equal(tableMates(field(0, { reg: 0, fish: 0, untyped: 0 }, 0), usual), null);
  assert.equal(tableMates(field(40, { reg: 0, fish: 0, untyped: 0 }, 0), usual), null);
  const noAll = { ...session, groups: session.groups.filter((g) => g.key !== 'all') };
  assert.equal(tableMates(noAll, usual), null);
});

test('tournaments: names and hands, no types and no usual', () => {
  const t = field(312, { reg: 0, fish: 0, untyped: 2100 }, 41, 'tournament');
  const m = tableMates(t, usual);
  assert.deepEqual(m, { kind: 'tournament', names: 41, sessionHands: 312 });
  assert.ok(m && m.kind === 'tournament');
  assert.equal(tournamentText(m), '41 names at your tables · 312 hands');
});

test('sample words: one name, one hand, grouped counts', () => {
  assert.equal(namesText(1), '1 name');
  assert.equal(namesText(1234), '1,234 names');
  assert.equal(usualPart(1.25), '(usual 1.2)');
  const one = tableMates(field(1, { reg: 1, fish: 0, untyped: 0 }, 1), null);
  assert.ok(one && one.kind === 'cash');
  assert.equal(sessionSampleText(one), 'This session: 1 hand');
  assert.equal(pairsText(one), 'Regs per hand 1.0 · Fish 0.0 · No type 0.0 · 1 name');
});
