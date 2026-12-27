/**
 * Tests for the Field tab's "Who sits with you" model (src/lib/opponents/composition.ts) and its
 * client's cache key (src/lib/opponents/api-composition.ts). Spec: docs/specs/FIELD.md §5.1-§5.2,
 * §16.1 (COMPOSITION_THIN_HANDS), §2.8 (headings).
 * Run: cd frontend && npx tsx --test tests/field-composition.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compositionQuery } from '../src/lib/opponents/api-composition.ts';
import {
  COMPOSITION_BY_KEY, COMPOSITION_THIN_HANDS, DEFAULT_COMPOSITION_BY, TYPE_COHORTS, barParts, bucketLabel, bucketLine, bucketOpenable,
  COMPOSITION_RATE_MAX_HALF_WIDTH, bucketSpan, bucketTitle, cappedLine, compositionChartRows, costText, rateDrawn, compositionHeading, compositionNow, compositionPoint, compositionPoints,
  nowCounts, nowLine, nowSummary, parseCompositionBy, partPerHand, partShare, perHand, perHandText, rateText, readCompositionBy, share,
  shareText, showsChart, tournamentNowLine, typesPerHandText, writeCompositionBy,
} from '../src/lib/opponents/composition.ts';
import { wilsonBand } from '../src/lib/modern/compare.ts';
import type {
  CohortKey, CompositionBucket, CompositionResponse, FieldGroup, FieldParams, FieldResponse,
} from '../src/lib/opponents/types.ts';
import type { Step } from '../src/lib/reports/types.ts';

const step = (from: string, to: string): Step => ({ k: 'date', from, to } as Step);

function bucket(over: Partial<CompositionBucket> = {}): CompositionBucket {
  return {
    key: '2026-03',
    from: '2026-03-02T10:00:00',
    to: '2026-03-30T23:10:00',
    steps: [step('2026-03-01', '2026-03-31')],
    hands: 200,
    seats: { reg: 240, fish: 80, untyped: 600 },
    players: { reg: 12, fish: 9, untyped: 310 },
    hands_with_fish: 70,
    hands_regs_only: 10,
    bb100: 4.123,
    bb100_ci: [-1.3, 9.5],
    ev_bb100: 3.8,
    ev_bb100_ci: [2.0, 5.6],
    rake_bb100: 5.1,
    rake_bb100_ci: [4.8, 5.4],
    ...over,
  };
}

function group(key: CohortKey, seats: number, players: number): FieldGroup {
  return { key, seats, players, hands: seats > 0 ? 1 : 0, top5_share: 0, cells: {}, vs_me: null };
}

function field(seats: { reg: number; fish: number; untyped: number }, hands: number, session: 'cash' | 'tournament' = 'cash'): FieldResponse {
  const players = { reg: 10, fish: 5, untyped: 85 };
  return {
    hands,
    session_type: session,
    groups: [
      group('all', seats.reg + seats.fish + seats.untyped, players.reg + players.fish + players.untyped),
      group('reg', seats.reg, players.reg),
      group('fish', seats.fish, players.fish),
      group('untyped', seats.untyped, players.untyped),
    ],
    vs_me: 'ok',
    vs_me_unstored: 0,
    type_rule: { min_hands: 50 },
    scope: { rooms: [], stakes: [], table_sizes: [], all_rooms: [], all_stakes: [], all_table_sizes: [] },
  };
}

// ── By month / By week ─────────────────────────────────────────────────────────────────────

test('by: month by default; only week and month are read back', () => {
  assert.equal(DEFAULT_COMPOSITION_BY, 'month');
  assert.equal(COMPOSITION_BY_KEY, 'ohm.field.composition.by');
  assert.equal(parseCompositionBy('week'), 'week');
  assert.equal(parseCompositionBy('month'), 'month');
  for (const bad of [null, undefined, '', 'day', 'WEEK', 7, {}]) assert.equal(parseCompositionBy(bad), 'month');
});

test('by: stored and read back; no storage or a refusing one falls back to the default', () => {
  const store = new Map<string, string>();
  const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
  assert.equal(readCompositionBy(storage), 'month');
  writeCompositionBy('week', storage);
  assert.equal(store.get(COMPOSITION_BY_KEY), 'week');
  assert.equal(readCompositionBy(storage), 'week');
  store.set(COMPOSITION_BY_KEY, 'garbage');
  assert.equal(readCompositionBy(storage), 'month');
  assert.equal(readCompositionBy(null), 'month');
  const refusing = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('quota'); } };
  assert.equal(readCompositionBy(refusing), 'month');
  assert.doesNotThrow(() => writeCompositionBy('week', refusing));
});

test('compositionQuery: the field key with by, heavy, kept until the data changes', () => {
  const params: FieldParams = { workspace_id: 3, player_id: 7 };
  const q = compositionQuery(params, 'week');
  assert.deepEqual(q.queryKey, ['general', 'field', 'composition', { workspace_id: 3, player_id: 7, by: 'week' }]);
  assert.equal(q.staleTime, Infinity);
  assert.notDeepEqual(compositionQuery(params, 'month').queryKey, q.queryKey);
});

// ── Shares and per-hand numbers ────────────────────────────────────────────────────────────

test('perHand: seats over hands, null without hands', () => {
  assert.equal(perHand(450, 100), 4.5);
  assert.equal(perHand(0, 100), 0);
  assert.equal(perHand(10, 0), null);
  assert.equal(perHandText(null), '--');
  assert.equal(perHandText(1.25), '1.2');
  assert.equal(perHandText(1.35), '1.4');
});

test('share: Wilson 95% from the counts; none without hands', () => {
  const s = share(70, 200);
  assert.equal(s.pct, 35);
  assert.deepEqual(s.ci, wilsonBand(35, 200));
  assert.ok(s.ci && s.ci[0] < 35 && s.ci[1] > 35);
  const zero = share(0, 40);
  assert.equal(zero.pct, 0);
  assert.ok(zero.ci && zero.ci[0] < 1e-9 && zero.ci[1] > 0, 'a 0% share still has an upper bound');
  assert.deepEqual(share(0, 0), { hits: 0, of: 0, pct: null, ci: null });
  assert.equal(shareText(share(0, 0)), '--');
  assert.match(shareText(s), /^35\.0% \[\d+\.\d–\d+\.\d\]$/);
});

test('rateText: signed bb/100 with its interval; none when not counted', () => {
  assert.equal(rateText(4.123, [-1.3, 9.5]), '+4.12 [-1.30 to +9.50]');
  assert.equal(rateText(-2, null), '-2.00');
  assert.equal(rateText(null, [1, 2]), '--');
});

// ── Over time ──────────────────────────────────────────────────────────────────────────────

test('compositionPoint: seats per hand per type, the types together, shares, money', () => {
  const p = compositionPoint(bucket(), 'month');
  assert.deepEqual(p.perHand, { reg: 1.2, fish: 0.4, untyped: 3 });
  assert.equal(p.all, 4.6);
  assert.equal(p.withFish.pct, 35);
  assert.equal(p.regsOnly.pct, 5);
  assert.equal(p.bb100, 4.123);
  assert.deepEqual(p.bb100Ci, [-1.3, 9.5]);
  assert.equal(p.ev, 3.8);
  assert.deepEqual(p.evCi, [2.0, 5.6]);
  assert.equal(p.rake, 5.1);
  assert.deepEqual(p.rakeCi, [4.8, 5.4]);
  assert.equal(p.thin, false);
  assert.equal(p.label, 'Mar 2026');
  assert.equal(p.title, 'March 2026');
  assert.deepEqual(p.steps, [step('2026-03-01', '2026-03-31')]);
});

test(`compositionPoint: under ${COMPOSITION_THIN_HANDS} hands a bucket is thin (drawn faint)`, () => {
  assert.equal(COMPOSITION_THIN_HANDS, 50);
  assert.equal(compositionPoint(bucket({ hands: 49 }), 'month').thin, true);
  assert.equal(compositionPoint(bucket({ hands: 50 }), 'month').thin, false);
  assert.equal(compositionPoint(bucket({ hands: 1 }), 'month').thin, true);
});

test('compositionPoint: tournaments carry no rake and no EV; null money stays null', () => {
  const p = compositionPoint(bucket({ ev_bb100: null, ev_bb100_ci: null, rake_bb100: null, rake_bb100_ci: null, bb100: null, bb100_ci: null }), 'week');
  assert.equal(p.ev, null);
  assert.equal(p.rake, null);
  assert.equal(p.rakeCi, null);
  assert.equal(rateText(p.bb100, p.bb100Ci), '--');
});

test('compositionPoints: oldest first as sent; chart rows per type and together', () => {
  const r: CompositionResponse = {
    by: 'week',
    session_type: 'cash',
    total: bucket({ key: 'total', steps: [], hands: 400 }),
    buckets: [bucket({ key: '2026-03-02', hands: 30 }), bucket({ key: '2026-03-09', hands: 100, bb100: null })],
    capped: false,
  };
  const points = compositionPoints(r);
  assert.deepEqual(points.map((p) => p.key), ['2026-03-02', '2026-03-09']);
  assert.deepEqual(points.map((p) => p.label), ['Mar 2', 'Mar 9']);
  const rows = compositionChartRows(points);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].thin, true);
  assert.equal(rows[0].reg, 240 / 30);
  assert.equal(rows[1].all, 920 / 100);
  assert.equal(rows[1].bb100, null, 'a bucket without a won rate leaves a gap in the line');
  assert.equal(rows[1].hands, 100);
});

test('compositionChartRows with by: empty months drawn in between; a too-wide bb/100 leaves the line (§5.2)', () => {
  const r: CompositionResponse = {
    by: 'month',
    session_type: 'cash',
    total: bucket({ key: 'total', steps: [], hands: 400 }),
    buckets: [
      bucket({ key: '2026-01', hands: 200 }),
      bucket({ key: '2026-03', hands: 200 }),
      bucket({ key: '2026-08', hands: 93, bb100: -124.4, bb100_ci: [-389, 140] }),
    ],
    capped: false,
  };
  const rows = compositionChartRows(compositionPoints(r), 'month');
  assert.deepEqual(rows.map((x) => x.key), ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08']);
  assert.deepEqual(rows.map((x) => x.gap), [false, true, false, true, true, true, true, false]);
  assert.equal(rows[1].bb100, null);
  assert.equal(rows[1].hands, null, 'the tournament hands line breaks over an empty month too');
  assert.equal(rows[1].label, 'Feb 2026');
  assert.equal(rows[7].bb100, null, 'an interval wider than ±100 bb/100 is not drawn');
  assert.notEqual(rows[0].bb100, null);
  assert.equal(COMPOSITION_RATE_MAX_HALF_WIDTH, 100);
  assert.equal(rateDrawn({ bb100: 5, bb100Ci: [-95, 105] }), true);
  assert.equal(rateDrawn({ bb100: 5, bb100Ci: [-96, 106] }), false);
  // Weeks step by seven days, across a month end
  const w = compositionChartRows(compositionPoints({ ...r, by: 'week', buckets: [bucket({ key: '2026-03-23' }), bucket({ key: '2026-04-13' })] }), 'week');
  assert.deepEqual(w.map((x) => x.key), ['2026-03-23', '2026-03-30', '2026-04-06', '2026-04-13']);
});

test('costText: rake unsigned, with its interval', () => {
  assert.equal(costText(7.18, [6.91, 7.45]), '7.18 [6.91 to 7.45]');
  assert.equal(costText(null, null), '--');
});

test('showsChart: two buckets or more; one bucket is a line', () => {
  const one = [compositionPoint(bucket(), 'month')];
  assert.equal(showsChart([]), false);
  assert.equal(showsChart(one), false);
  assert.equal(showsChart([...one, compositionPoint(bucket({ key: '2026-04' }), 'month')]), true);
  const line = bucketLine(one[0], 'cash');
  assert.equal(line, 'March 2026 · 200 hands · Regs 1.2 · Fish 0.4 · No type 3.0 per hand · +4.12 [-1.30 to +9.50] bb/100');
  assert.equal(bucketLine(one[0], 'tournament'), 'March 2026 · 200 hands · 4.6 opponents per hand · +4.12 [-1.30 to +9.50] bb/100');
});

test('bucket words: month and week labels and titles; total; an unreadable key as it is', () => {
  assert.equal(bucketLabel('2026-01', 'month'), 'Jan 2026');
  assert.equal(bucketTitle('2026-12', 'month'), 'December 2026');
  assert.equal(bucketLabel('2025-12-29', 'week'), 'Dec 29');
  assert.equal(bucketTitle('2025-12-29', 'week'), 'Week of Dec 29, 2025');
  assert.equal(bucketTitle('total', 'week'), 'Every hand of the filter');
  assert.equal(bucketLabel('total', 'month'), 'All');
  assert.equal(bucketLabel('2026-3', 'month'), '2026-3');
  assert.equal(bucketLabel('2026-03', 'week'), '2026-03', 'a month key is not a week');
});

test('bucketSpan: first and last hand; one date when they share a day', () => {
  assert.equal(bucketSpan('2026-03-02T10:00:00', '2026-03-08T23:10:00'), 'Mar 2, 2026 – Mar 8, 2026');
  assert.equal(bucketSpan('2026-03-02T10:00:00', '2026-03-02T23:10:00'), 'Mar 2, 2026');
});

test('cappedLine: names the unit and the count kept', () => {
  assert.equal(cappedLine('month', 60), 'Showing the newest 60 months.');
  assert.equal(cappedLine('week', 104), 'Showing the newest 104 weeks.');
  assert.equal(cappedLine('week', 1), 'Showing the newest 1 week.');
});

test('bucketOpenable: needs steps and a filter they can meet', () => {
  const p = compositionPoint(bucket(), 'month');
  assert.equal(bucketOpenable(p, () => true), true);
  assert.equal(bucketOpenable(p, () => false), false);
  assert.equal(bucketOpenable({ steps: [] }, () => true), false, 'the total opens nothing');
});

// ── Now ────────────────────────────────────────────────────────────────────────────────────

test('compositionNow: per type per hand, shares of seats, names; the three types always', () => {
  const now = compositionNow(field({ reg: 1200, fish: 400, untyped: 3300 }, 1000));
  assert.equal(now.hands, 1000);
  assert.equal(now.seats, 4900);
  assert.equal(now.players, 100);
  assert.equal(now.perHand, 4.9);
  assert.deepEqual(now.parts.map((p) => p.type), [...TYPE_COHORTS]);
  assert.deepEqual(now.parts.map((p) => p.perHand), [1.2, 0.4, 3.3]);
  const shares = now.parts.map((p) => p.share);
  assert.ok(Math.abs(shares.reduce((a, b) => a + b, 0) - 1) < 1e-12);
  assert.equal(nowSummary(now), '4.9 opponents per hand over 1,000 hands');
  assert.equal(nowCounts(now), '4,900 seats · 100 names');
  assert.equal(partPerHand(now.parts[0]), '1.2 per hand');
  assert.equal(partShare(now.parts[1]), '8% of seats · 5 names');
  assert.equal(nowLine(now, 'cash'), 'Regs 1.2 · Fish 0.4 · No type 3.3 per hand over 1,000 hands');
});

test('compositionNow: a type without seats is not a bar segment; no seats at all, no segments', () => {
  const now = compositionNow(field({ reg: 0, fish: 0, untyped: 500 }, 100));
  assert.deepEqual(barParts(now).map((p) => p.type), ['untyped']);
  assert.equal(now.parts[0].share, 0);
  const empty = compositionNow(field({ reg: 0, fish: 0, untyped: 0 }, 0));
  assert.equal(empty.perHand, null);
  assert.deepEqual(barParts(empty), []);
  assert.ok(empty.parts.every((p) => p.share === 0 && p.perHand === null));
});

test('compositionNow: missing groups read as empty', () => {
  const f = field({ reg: 10, fish: 0, untyped: 0 }, 10);
  const now = compositionNow({ ...f, groups: f.groups.filter((g) => g.key !== 'fish') });
  assert.equal(now.parts[1].seats, 0);
  assert.equal(now.parts[1].perHand, 0);
});

test('tournaments: one line, every type together', () => {
  const now = compositionNow(field({ reg: 0, fish: 0, untyped: 710 }, 100, 'tournament'));
  assert.equal(tournamentNowLine(now), '710 opponent seats · 100 names · 7.1 per hand');
  assert.equal(nowLine(now, 'tournament'), tournamentNowLine(now));
});

test('typesPerHandText: regs, fish, no type in that order', () => {
  assert.equal(typesPerHandText({ reg: 2.94, fish: null, untyped: 0 }), 'Regs 2.9 · Fish -- · No type 0.0');
});

test('compositionHeading: you for the hero, the name otherwise (§2.8)', () => {
  assert.equal(compositionHeading(null), 'Who sits with you');
  assert.equal(compositionHeading('Villain42'), 'Who sits with Villain42');
});
