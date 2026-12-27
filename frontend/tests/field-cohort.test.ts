/**
 * Tests for the Field part's cohort switch and header strip (lib/opponents/cohort.ts) and its
 * click-through (lib/opponents/open.ts `withCellSteps`). Spec: docs/specs/FIELD.md §2.3, §2.6,
 * §3, §4.5. Every rule here is Mimir Poker's own (not checked against Hand2Note: chosen).
 * Run: cd frontend && npx tsx --test tests/field-cohort.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EMPTY_FILTER, setCleanField, type ModernFilter } from '../src/lib/modern/filter';
import {
  COHORT_CHOICES, SCOPE_BUTTONS_SHOWN, cohortDisabled, cohortHint, cohortName, cohortStorageKey, countsText, fishHint, ggLine, groupOf,
  isCohortKey, mixedScope, parseStoredCohort, regsHint, resolveCohort, serializeCohort, switchItems, untypedHint,
} from '../src/lib/opponents/cohort';
import { canOpenCell, clipDate, intersectPos, withCellSteps } from '../src/lib/opponents/open';
import type { CohortKey, FieldGroup, FieldResponse, FieldScope } from '../src/lib/opponents/types';
import { setAppDayStartHour } from '../src/lib/reports/steps';
import type { Step } from '../src/lib/reports/types';

const SCOPE: FieldScope = {
  rooms: [{ id: 1, name: 'GG Network' }], stakes: ['$0.05/$0.10'], table_sizes: [6],
  all_rooms: [{ id: 1, name: 'GG Network' }], all_stakes: ['$0.05/$0.10'], all_table_sizes: [6],
};

function g(key: CohortKey, seats: number, extra: Partial<FieldGroup> = {}): FieldGroup {
  return { key, seats, players: Math.ceil(seats / 10), hands: Math.ceil(seats / 4), top5_share: 0.1, cells: {}, vs_me: null, ...extra };
}

function field(groups: FieldGroup[], extra: Partial<FieldResponse> = {}): FieldResponse {
  return { hands: 1000, session_type: 'cash', groups, vs_me: 'ok', vs_me_unstored: 0, type_rule: { min_hands: 200 }, scope: SCOPE, ...extra };
}

const typical = field([g('all', 5000), g('reg', 1200), g('fish', 300), g('untyped', 3500)]);

// ── keys ────────────────────────────────────────────────────────────────────────────────────

test('the four choices: All, Fish, Regs, No type (no By marker)', () => {
  assert.deepEqual(COHORT_CHOICES, ['all', 'fish', 'reg', 'untyped']);
});

test('isCohortKey: the backend keys only; the retired marker keys are not', () => {
  for (const k of ['all', 'reg', 'fish', 'untyped']) assert.ok(isCohortKey(k), k);
  for (const k of ['unknown', 'marker:1', 'marker:2', 'marker:7', 'marker:', 'Fish', 3, null, undefined]) assert.ok(!isCohortKey(k), String(k));
});

test('groupOf: the response\'s group, an empty one for a key it lacks', () => {
  assert.equal(groupOf(typical, 'fish').seats, 300);
  const gone = groupOf(field([g('all', 10)]), 'untyped');
  assert.deepEqual([gone.key, gone.seats, gone.players, gone.hands, gone.top5_share, gone.vs_me], ['untyped', 0, 0, 0, 0, null]);
  assert.ok(!('marker' in gone));
});

test('cohortName: the switch words', () => {
  assert.equal(cohortName('all'), 'All opponents');
  assert.equal(cohortName('fish'), 'Fish');
  assert.equal(cohortName('reg'), 'Regs');
  assert.equal(cohortName('untyped'), 'No type');
});

test('countsText: seats, names, hands, grouped', () => {
  assert.equal(countsText({ seats: 1109543, players: 284670, hands: 224620 }), '1,109,543 seats · 284,670 names · 224,620 hands');
  assert.equal(countsText({ seats: 1, players: 1, hands: 1 }), '1 seat · 1 name · 1 hand');
});

// ── the tooltips: who a class is (§3.2) ─────────────────────────────────────────────────────

test('the hints say the class order: set by hand, your rule, the reg rule with its minimum', () => {
  assert.match(fishHint(200), /you set as Fish, players your Fish rule matches, and players your reg rule calls fish with at least 200 hands/);
  assert.match(fishHint(1500), /1,500 hands/);
  assert.match(regsHint(), /you set as Reg, players your Reg rule matches, and players your reg rule calls regs/);
  assert.match(untypedHint(200), /fewer than 200 hands that no class set by hand or rule of yours covers/);
  assert.equal(cohortHint('fish', 200), fishHint(200));
  assert.equal(cohortHint('reg', 200), regsHint());
  assert.equal(cohortHint('untyped', 200), untypedHint(200));
  assert.equal(cohortHint('all', 200), 'Every opponent seat in these hands.');
});

// ── the switch's states (§3.4) ──────────────────────────────────────────────────────────────

test('switchItems: every choice enabled with seats; each with its group and hint', () => {
  const items = switchItems(typical);
  assert.deepEqual(items.map((i) => [i.choice, i.disabled]), [['all', null], ['fish', null], ['reg', null], ['untyped', null]]);
  assert.equal(items.find((i) => i.choice === 'fish')!.hint, fishHint(200));
  assert.equal(items.find((i) => i.choice === 'reg')!.group.seats, 1200);
  assert.deepEqual(items.map((i) => i.label), ['All opponents', 'Fish', 'Regs', 'No type']);
});

test('switchItems: a cohort with 0 seats is disabled with its reason; All never', () => {
  const none = field([g('all', 100), g('reg', 50), g('fish', 0), g('untyped', 50)]);
  const items = switchItems(none);
  assert.equal(items.find((i) => i.choice === 'fish')!.disabled, 'No seats of this type in these hands.');
  assert.equal(items.find((i) => i.choice === 'all')!.disabled, null);
  // an older response without a group: no seats
  assert.equal(cohortDisabled(field([g('all', 10)]), 'reg'), 'No seats of this type in these hands.');
  assert.equal(cohortDisabled(typical, 'all'), null);
});

// ── storage and fallbacks ───────────────────────────────────────────────────────────────────

test('stored cohort: per workspace key, defensive parse, round trip; a stored marker reads as all', () => {
  assert.equal(cohortStorageKey(3), 'ohm.field.cohort.3');
  for (const k of ['all', 'fish', 'reg', 'untyped'] as CohortKey[]) assert.equal(parseStoredCohort(serializeCohort(k)), k);
  assert.equal(parseStoredCohort(null), 'all');
  assert.equal(parseStoredCohort(''), 'all');
  assert.equal(parseStoredCohort('{"x":1}'), 'all');
  assert.equal(parseStoredCohort('"unknown"'), 'all');
  assert.equal(parseStoredCohort('not json'), 'all');
  // the old switch's By marker choice is retired: the backend would refuse it (422)
  assert.equal(parseStoredCohort('"marker:7"'), 'all');
  assert.equal(parseStoredCohort('marker:1'), 'all');
  // a bare (unquoted) key written by hand still reads
  assert.equal(parseStoredCohort('fish'), 'fish');
});

test('resolveCohort: tournaments read all and keep the stored choice', () => {
  assert.deepEqual(resolveCohort('fish', typical, 'tournament'), { key: 'all', dropStored: false });
});

test('resolveCohort: a 0-seat cohort falls back to all and drops the stored value', () => {
  const noFish = field([g('all', 100), g('reg', 100), g('fish', 0), g('untyped', 0)]);
  assert.deepEqual(resolveCohort('fish', noFish, 'cash'), { key: 'all', dropStored: true });
  assert.deepEqual(resolveCohort('reg', noFish, 'cash'), { key: 'reg', dropStored: false });
  assert.deepEqual(resolveCohort('all', noFish, 'cash'), { key: 'all', dropStored: false });
  // while the field loads the stored choice stands
  assert.deepEqual(resolveCohort('fish', undefined, 'cash'), { key: 'fish', dropStored: false });
});

// ── the GG line and the mixed scope ─────────────────────────────────────────────────────────

test('ggLine: one room by name with min_hands; several named together; none = null', () => {
  const one = ggLine(['GG Network'], 200)!;
  assert.match(one, /^GG Network changes names every session or two\./);
  assert.match(one, /Your reg rule types a name from 200 hands, so most GG Network names are under No type/);
  assert.match(one, /A Fish or Reg rule of your own \(Settings › Regular\) can type them from fewer hands/);
  assert.match(ggLine(['GG Network', 'Other'], 1500)!, /^GG Network and Other change names/);
  assert.equal(ggLine([], 200), null);
});

const mixed: FieldScope = {
  rooms: [{ id: 1, name: 'GG Network' }, { id: 2, name: 'PokerStars' }],
  stakes: ['$0.05/$0.10', '$0.10/$0.25', '$0.25/$0.50', '$0.50/$1', '$1/$2'],
  table_sizes: [6, 9],
  all_rooms: [], all_stakes: [], all_table_sizes: [],
};

test('mixedScope: the line counts each mixed kind; buttons per value, most hands first, capped', () => {
  const m = mixedScope(mixed, EMPTY_FILTER)!;
  assert.equal(m.line, 'These hands mix 5 stakes, 2 table sizes and 2 rooms; field numbers add them up.');
  const stakes = m.buttons.filter((b) => b.kind === 'stakes');
  assert.equal(stakes.length, SCOPE_BUTTONS_SHOWN);
  assert.deepEqual(stakes[0], { kind: 'stakes', label: '$0.05/$0.10', step: { k: 'stakes', v: ['$0.05/$0.10'] } });
  assert.deepEqual(m.buttons.find((b) => b.kind === 'tsize'), { kind: 'tsize', label: '6-max', step: { k: 'tsize', v: [6] } });
  assert.deepEqual(m.buttons.find((b) => b.kind === 'room'), { kind: 'room', label: 'GG Network', step: { k: 'room', v: [1] } });
});

test('mixedScope: nothing when nothing is mixed or the filter fixes each mixed kind', () => {
  assert.equal(mixedScope(SCOPE, EMPTY_FILTER), null);
  const twoSizes: FieldScope = { ...SCOPE, table_sizes: [6, 9] };
  assert.equal(mixedScope(twoSizes, EMPTY_FILTER)!.line, 'These hands mix 2 table sizes; field numbers add them up.');
  const fixed: ModernFilter = { ...EMPTY_FILTER, steps: [{ k: 'tsize', v: [6] }] };
  assert.equal(mixedScope(twoSizes, fixed), null);
  // a Results row's game step fixes the stake
  const game: ModernFilter = { ...EMPTY_FILTER, steps: [{ k: 'game', stakes: '', bb: 0.1, mode: 'regular', tsize: null }] };
  assert.equal(mixedScope({ ...SCOPE, stakes: ['a', 'b'] }, game), null);
});

test('mixedScope: in tournaments the blind levels are not stakes to split by', () => {
  const m = mixedScope(mixed, EMPTY_FILTER, 'tournament')!;
  assert.equal(m.line, 'These hands mix 2 table sizes and 2 rooms; field numbers add them up.');
  assert.ok(!m.buttons.some((b) => b.kind === 'stakes'));
  assert.equal(mixedScope({ ...SCOPE, stakes: ['50/100', '60/120'] }, EMPTY_FILTER, 'tournament'), null);
});

// ── withCellSteps (§2.6) ────────────────────────────────────────────────────────────────────

const NOW = new Date(2026, 10, 12, 12, 0, 0);

function filterOf(steps: Step[]): ModernFilter {
  return { ...EMPTY_FILTER, steps };
}

test('withCellSteps: scope and matrix steps kept, every other step dropped, spot steps appended', () => {
  const f = filterOf([
    { k: 'date', from: '2026-10-01', to: '2026-10-31' },
    { k: 'stakes', v: ['$0.05/$0.10'] },
    { k: 'tsize', v: [6] },
    { k: 'row', key: 'P01' },
    { k: 'pot', v: ['srp'] } as Step,
    { k: 'raiser', v: ['CO'] },
    { k: 'covering', v: 'covers' } as Step,
    { k: 'cells', v: ['AKs'] },
    { k: 'result', v: 'won_hand' },
    { k: 'hv', street: 'flop', cats: ['three_kind'] },
  ]);
  const out = withCellSteps(f, [{ k: 'line', dsl: 'river: H:B' }, { k: 'betsize', bucket: 'bet_50_70' }], NOW)!;
  assert.deepEqual(out.steps, [
    { k: 'date', from: '2026-10-01', to: '2026-10-31' },
    { k: 'stakes', v: ['$0.05/$0.10'] },
    { k: 'tsize', v: [6] },
    { k: 'line', dsl: 'river: H:B' },
    { k: 'betsize', bucket: 'bet_50_70' },
  ]);
});

test('withCellSteps: the player, the clean view and the comparison stay', () => {
  const f: ModernFilter = { ...setCleanField(filterOf([]), 'vs', 'fish'), player: { kind: 'player', id: 5, username: 'v', site: 'GG' }, compare: { kind: 'previous_period' } };
  const out = withCellSteps(f, [{ k: 'row', key: 'N02' }], NOW)!;
  assert.deepEqual(out.clean, { cash: { vs: 'fish' } });
  assert.deepEqual(out.player, f.player);
  assert.deepEqual(out.compare, { kind: 'previous_period' });
});

test('withCellSteps: pos intersected with the filter\'s; an empty intersection opens nothing', () => {
  const f = filterOf([{ k: 'pos', v: ['CO', 'BTN', 'SB'] }]);
  assert.deepEqual(withCellSteps(f, [{ k: 'pos', v: ['BTN', 'BB'] }], NOW)!.steps, [{ k: 'pos', v: ['BTN'] }]);
  assert.equal(withCellSteps(f, [{ k: 'pos', v: ['BB'] }], NOW), null);
  assert.ok(!canOpenCell(f, [{ k: 'pos', v: ['EP'] }], NOW));
  // no filter pos: the cell's own
  assert.deepEqual(withCellSteps(filterOf([]), [{ k: 'pos', v: ['CO'] }], NOW)!.steps, [{ k: 'pos', v: ['CO'] }]);
  assert.deepEqual(intersectPos(undefined, ['SB']), ['SB']);
});

test('withCellSteps: date clipped to the filter\'s range; outside it opens nothing', () => {
  const f = filterOf([{ k: 'date', from: '2026-10-10', to: '2026-10-20' }, { k: 'pos', v: ['BTN'] }]);
  const out = withCellSteps(f, [{ k: 'date', from: '2026-10-01', to: '2026-10-15' }], NOW)!;
  assert.deepEqual(out.steps, [{ k: 'date', from: '2026-10-10', to: '2026-10-15' }, { k: 'pos', v: ['BTN'] }]);
  assert.equal(withCellSteps(f, [{ k: 'date', from: '2026-11-01', to: '2026-11-30' }], NOW), null);
  // no filter date: the cell's range, put first as the bar does
  assert.deepEqual(withCellSteps(filterOf([{ k: 'pos', v: ['BTN'] }]), [{ k: 'date', from: '2026-09-01', to: '2026-09-30' }], NOW)!.steps,
    [{ k: 'date', from: '2026-09-01', to: '2026-09-30' }, { k: 'pos', v: ['BTN'] }]);
});

test('clipDate keeps the early hours of the next calendar date before the cutoff', () => {
  setAppDayStartHour(5);
  try {
    const day: Step = { k: 'date', from: '2025-12-31', to: '2025-12-31' };
    const before: Step = { k: 'date', from: '2026-01-01T04:59:59' };
    assert.deepEqual(clipDate(day, before), { ...before, to: day.to });
    assert.equal(clipDate(day, { k: 'date', from: '2026-01-01T05:00:00' }), null);
  } finally {
    setAppDayStartHour(0);
  }
});

test('clipDate: exact times against whole days, open ends, Last Session', () => {
  assert.deepEqual(clipDate({ k: 'date', from: '2026-10-10' }, { k: 'date', from: '2026-10-01', to: '2026-10-12' }, NOW), { k: 'date', from: '2026-10-10', to: '2026-10-12' });
  assert.deepEqual(clipDate({ k: 'date', from: '2026-10-10', to: '2026-10-10' }, { k: 'date', from: '2026-10-10T18:00:00', to: '2026-10-11T02:00:00' }, NOW),
    { k: 'date', from: '2026-10-10T18:00:00', to: '2026-10-10' });
  assert.equal(clipDate({ k: 'date', from: '2026-10-11' }, { k: 'date', to: '2026-10-10T23:00:00' }, NOW), null);
  // Last Session has no dates here: the cell's own range (the backend clipped it)
  assert.deepEqual(clipDate({ k: 'date', last_session: true }, { k: 'date', from: '2026-10-01', to: '2026-10-02' }, NOW), { k: 'date', from: '2026-10-01', to: '2026-10-02' });
});

test('withCellSteps: another plain step replaces the filter\'s of its kind; a session stays', () => {
  const f = filterOf([{ k: 'session', start: '2026-10-10T18:00:00', end: '2026-10-10T22:00:00' }, { k: 'stakes', v: ['a', 'b'] }, { k: 'vs', v: 'fish' }]);
  const out = withCellSteps(f, [{ k: 'stakes', v: ['a'] }, { k: 'vs', v: 'regs' }, { k: 'row', key: 'RC01' }], NOW)!;
  assert.deepEqual(out.steps, [
    { k: 'session', start: '2026-10-10T18:00:00', end: '2026-10-10T22:00:00' },
    { k: 'stakes', v: ['a'] },
    { k: 'vs', v: 'regs' },
    { k: 'row', key: 'RC01' },
  ]);
  // no steps at all: the filter's scope and matrix steps
  assert.deepEqual(withCellSteps(filterOf([{ k: 'row', key: 'P01' }]), [], NOW)!.steps, []);
});
