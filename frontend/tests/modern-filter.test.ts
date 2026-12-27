/**
 * Tests for the modern layout's global filter.
 * Run: cd frontend && npx tsx --test tests/modern-filter.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CLEAN_STACK_CHOICES, EMPTY_FILTER, MATRIX_KINDS, SESSION_LINK, applySpot, carriesSession, cleanPills, clearAll, clearSpot, compareQuery, matrixChain, matrixIgnored, matrixNarrowed,
  parseFilter, pillLabel, pills, pushStep, pushSteps, removeStep, removeStepPart, resetScope, serializeFilter, sessionKept, sessionOnArrival, setCleanField, setScope, setSessionKept,
  toQuery, truncateTo, withSessionType, withSteps, type CompareTarget, type ModernFilter,
} from '../src/lib/modern/filter';
import { actionsLineStep, type LineStep } from '../src/lib/lines/step';
import { isStep } from '../src/lib/reports/step-guard';
import { hasAllinStep, normaliseOwnSteps, setAppDayStartHour, stepLabel } from '../src/lib/reports/steps';
import type { Step } from '../src/lib/reports/types';
import { MODERN_HOME, SPOT_REVIEW_PATH, resolveModernRoute } from '../src/lib/screens';

const date: Step = { k: 'date', from: '2026-10-01', to: '2026-10-28' };
const stakes: Step = { k: 'stakes', v: ['$0.02/$0.05'] };
const btn: Step = { k: 'pos', v: ['BTN'] };
const rfi: Step = { k: 'row', key: 'P01', label: 'Raise 1st In' };
const faced3b: Step = { k: 'faced', street: 'preflop', a: 'villain_3bet' };
const call: Step = { k: 'next', street: 'preflop', a: 'call_vs_raise' };
const f = (...steps: Step[]): ModernFilter => ({ player: null, steps });

test('setScope: one step per scope kind, replaced in place, cleared with null', () => {
  let x = setScope(EMPTY_FILTER, 'date', date);
  x = setScope(x, 'stakes', stakes);
  assert.deepEqual(x.steps.map((s) => s.k), ['stakes', 'date']);
  const later: Step = { k: 'date', from: '2026-09-01' };
  assert.deepEqual(setScope(x, 'date', later).steps, [stakes, later]);
  assert.deepEqual(setScope(x, 'stakes', null).steps, [date]);
  assert.throws(() => setScope(x, 'date', stakes));
});

test('pills: every non-scope step with its index', () => {
  assert.deepEqual(pills(f(date, btn, rfi)), [{ step: btn, index: 1 }, { step: rfi, index: 2 }]);
});

test('a Month of Year row keeps the selected year and month', () => {
  const january: Step = { k: 'month', v: [1], year: 2026 };
  const recurring: Step = { k: 'month', v: [1] };
  assert.deepEqual(pushStep(f(january), recurring).steps, [january, recurring]);
});

test('pushStep: plain kinds replace their own kind, spot steps append in order', () => {
  const co: Step = { k: 'pos', v: ['CO'] };
  assert.deepEqual(pushStep(f(btn, rfi), co).steps, [co, rfi]);
  assert.deepEqual(pushStep(f(btn, rfi), faced3b).steps, [btn, rfi, faced3b]);
  const flopHv: Step = { k: 'hv', street: 'flop', cats: ['top_pair'] };
  const turnHv: Step = { k: 'hv', street: 'turn', cats: ['three_kind'] };
  assert.deepEqual(pushStep(f(flopHv), turnHv).steps, [flopHv, turnHv]);
});

test('pushSteps: skips steps already there (labels ignored)', () => {
  assert.deepEqual(pushSteps(f(date, btn), [{ ...btn, label: 'Button' }, rfi]).steps, [date, btn, rfi]);
});

test('removeStep: a spot step takes the later spot steps with it, plain steps stay', () => {
  const x = f(date, rfi, btn, faced3b, call);
  assert.deepEqual(removeStep(x, 1).steps, [date, btn]);
  assert.deepEqual(removeStep(x, 3).steps, [date, rfi, btn]);
  assert.deepEqual(removeStep(x, 2).steps, [date, rfi, faced3b, call]);
  assert.equal(removeStep(x, 9), x);
});

test('removeStepPart: one part of an Actions-tab line goes, the line and later steps stay', () => {
  const line = actionsLineStep({ streets: { preflop: ['raise'], turn: ['bet'] }, last: {}, faced: ['unopened'] })!;
  const x = f(date, line, call);
  const y = removeStepPart(x, 1, 'turn');
  assert.equal(y.steps.length, 3);
  assert.deepEqual((y.steps[1] as LineStep).rows, { streets: { preflop: ['raise'] }, last: {}, faced: ['unopened'] });
  assert.equal(y.steps[2], call);
  // nothing left of the line, or a plain pill: removeStep (spot steps after it go too)
  const only = actionsLineStep({ streets: { turn: ['bet'] }, last: {} })!;
  assert.deepEqual(removeStepPart(f(date, only, call), 1, 'turn').steps, [date]);
  assert.deepEqual(removeStepPart(f(date, btn), 1, null).steps, [date]);
  assert.equal(removeStepPart(x, 9, null), x);
});

test('truncateTo keeps the scope; clearSpot keeps only the scope', () => {
  const x = f(rfi, faced3b, date, call);
  assert.deepEqual(truncateTo(x, 0).steps, [rfi, date]);
  assert.deepEqual(clearSpot(x).steps, [date]);
});

test('toQuery: player and chain', () => {
  assert.deepEqual(toQuery({ player: { id: 7, username: 'v', site: 'GG' }, steps: [btn] }, 1), { workspace_id: 1, player_id: 7, chain: [btn] });
  assert.deepEqual(toQuery(f(), 2), { workspace_id: 2, chain: [] });
});

test('matrixChain: the matrix kinds kept, a session becomes its exact range, the rest is listed as ignored', () => {
  const session: Step = { k: 'session', start: '2026-10-27T18:46:00', end: '2026-10-27T20:55:10', label: 'Oct 27' };
  const x = f(stakes, session, btn, rfi);
  assert.deepEqual(matrixChain(x), [stakes, { k: 'date', from: '2026-10-27T18:46:00', to: '2026-10-27T20:55:10', label: 'Oct 27' }, btn]);
  assert.deepEqual(matrixIgnored(x), [rfi]);
});

test('matrix kinds: known before the first decision go in, outcome and spot steps stay out', () => {
  const applied: Step[] = [
    date, stakes, { k: 'mode', v: 'fast' }, btn, { k: 'stack', lo: 0, hi: 40 }, { k: 'tsize', v: [6] }, { k: 'room', v: [1] }, { k: 'hour', v: [9] },
    { k: 'dow', v: [1] }, { k: 'month', v: [3] }, { k: 'year', v: [2026] }, { k: 'game', stakes: '', bb: 0.1, mode: 'regular', tsize: 6 },
    { k: 'table', v: ['T'] }, { k: 'tourn', v: [1] }, { k: 'with', player_id: 2 }, { k: 'nohu' }, { k: 'bounty', v: 'bounty' }, { k: 'vs', v: 'fish' },
  ];
  assert.deepEqual(matrixChain(f(...applied)), applied);
  assert.deepEqual(matrixIgnored(f(...applied)), []);
  assert.deepEqual([...new Set([...applied.map((s) => s.k), 'session'])].sort(), [...MATRIX_KINDS].sort());
  const left: Step[] = [
    { k: 'allin', street: 'flop' }, { k: 'reached', street: 'flop' }, { k: 'lastact', street: 'flop' }, { k: 'wonbb', lo: 1, hi: null },
    { k: 'result', v: 'won_hand' }, { k: 'hv', street: 'flop', cats: ['three_kind'] }, { k: 'cells', v: ['AA'] }, { k: 'known' },
    { k: 'raiser', v: ['BTN'] }, { k: 'covering', v: 'covers' }, { k: 'pot', v: ['three_bet'] }, { k: 'noallin' },
    rfi, faced3b, call, { k: 'betsize', bucket: 'b' }, { k: 'line', dsl: 'pre: H:R' },
  ];
  assert.deepEqual(matrixChain(f(...left)), []);
  assert.deepEqual(matrixIgnored(f(...left)), left);
});

test('matrixNarrowed: only steps past the scope count', () => {
  assert.equal(matrixNarrowed(f()), false);
  assert.equal(matrixNarrowed(f(date, stakes, rfi)), false);
  assert.equal(matrixNarrowed(f(date, btn)), true);
  assert.equal(matrixNarrowed(setCleanField(f(), 'max_stack_bb', 60), 'tournament'), true);
  assert.equal(matrixNarrowed(setCleanField(f(), 'max_stack_bb', 60), 'cash'), false);
  assert.equal(matrixNarrowed(setCleanField(f(), 'vs', 'fish'), 'cash'), true);
});

const stackClean: Step = { k: 'stack', lo: 0, hi: 60, incl: true, label: 'Stack up to 60 bb' };

test('clean view: each format has its own fields, only the shown format applies', () => {
  assert.deepEqual([...CLEAN_STACK_CHOICES], [50, 60, 100]);
  let x = setCleanField(f(btn), 'max_stack_bb', 60);
  x = setCleanField(x, 'vs', 'regs');
  x = setCleanField(x, 'no_hu', true);
  assert.deepEqual(x.clean, { tournament: { max_stack_bb: 60 }, cash: { vs: 'regs', no_hu: true } });
  assert.deepEqual(cleanPills(x, 'tournament'), [{ field: 'max_stack_bb', step: stackClean }]);
  assert.deepEqual(cleanPills(x, 'cash'), [{ field: 'vs', step: { k: 'vs', v: 'regs' } }, { field: 'no_hu', step: { k: 'nohu' } }]);
  assert.deepEqual(toQuery(x, 1, new Date(), 'tournament').chain, [stackClean, btn]);
  assert.deepEqual(toQuery(x, 1, new Date(), 'cash').chain, [{ k: 'vs', v: 'regs' }, { k: 'nohu' }, btn]);
});

test('clean view: clearing the last field leaves the filter as it was', () => {
  const x = f(btn);
  const on = setCleanField(setCleanField(x, 'vs', 'fish'), 'no_hu', true);
  assert.deepEqual(setCleanField(on, 'vs', null).clean, { cash: { no_hu: true } });
  const off = setCleanField(setCleanField(on, 'vs', null), 'no_hu', null);
  assert.deepEqual(off, x);
  assert.ok(!('clean' in off));
  assert.deepEqual(setCleanField(x, 'max_stack_bb', null), x);
});

test('clean view: no clean view gives the same query and matrix as before', () => {
  const x = f(date, btn, rfi);
  assert.equal(toQuery(x, 1).chain.length, 3);
  assert.deepEqual(toQuery(x, 1).chain, [date, btn, rfi]);
  assert.deepEqual(matrixChain(x), [date, btn]);
});

test('clean view: stays out of the steps, so pills, the Stack sizes rows and quick-filter groups are untouched', () => {
  const rows = f({ k: 'row', key: 'P01' }, { k: 'row', key: 'P02' });
  const clean = setCleanField(rows, 'max_stack_bb', 60);
  assert.deepEqual(pills(clean), pills(rows));
  // the clean step goes first: between two rows it would split their group
  assert.deepEqual(toQuery(clean, 1, new Date(), 'tournament').chain, [stackClean, { k: 'row', key: 'P01', grp: 1 }, { k: 'row', key: 'P02', grp: 1 }]);
  const row: Step = { k: 'stack', lo: 40, hi: 80 };
  const pushed = pushStep(clean, row);
  assert.deepEqual(pushed.clean, clean.clean);
  assert.deepEqual(toQuery(pushed, 1, new Date(), 'tournament').chain.filter((s) => s.k === 'stack'), [stackClean, row]);
});

test('clean view in the matrix: each format applies its own fields, none is named as not applied', () => {
  const x = setCleanField(setCleanField(setCleanField(f(date), 'max_stack_bb', 60), 'vs', 'regs'), 'no_hu', true);
  assert.deepEqual(matrixChain(x, new Date(), 'tournament'), [stackClean, date]);
  assert.deepEqual(matrixIgnored(x, 'tournament'), []);
  assert.deepEqual(matrixChain(x, new Date(), 'cash'), [{ k: 'vs', v: 'regs' }, { k: 'nohu' }, date]);
  assert.deepEqual(matrixIgnored(x, 'cash'), []);
});

test('compare and clean ride along with every filter change', () => {
  const x: ModernFilter = { ...f(date, rfi, btn), compare: { kind: 'previous_period' }, clean: { cash: { vs: 'fish' } } };
  for (const y of [clearSpot(x), truncateTo(x, 1), withSessionType(x, 'tournament'), pushStep(x, faced3b), removeStep(x, 1), setScope(x, 'date', null)]) {
    assert.deepEqual(y.compare, x.compare);
    assert.deepEqual(y.clean, x.clean);
  }
});

test('applySpot: the spot replaces the situation; player, scope, comparison and clean view stay', () => {
  const player = { kind: 'player' as const, id: 3, username: 'u', site: 'PS' };
  const x: ModernFilter = { player, steps: [date, btn, rfi, stakes], compare: { kind: 'previous_period' }, clean: { cash: { no_hu: true } } };
  const y = applySpot(x, { steps: [faced3b, call] });
  assert.deepEqual(y, { ...x, steps: [date, stakes, faced3b, call] });
});

test('applySpot: a scope step in the spot is left out, the order of its steps is kept', () => {
  const other: Step = { k: 'date', from: '2020-01-01' };
  assert.deepEqual(applySpot(f(date), { steps: [other, rfi, btn, faced3b] }).steps, [date, rfi, btn, faced3b]);
  assert.deepEqual(applySpot(f(date, btn), { steps: [] }).steps, [date]);
});

test('applySpot: a spot of another session type switches type, as the select does', () => {
  const session: Step = { k: 'session', start: '2026-10-27T18:46:00', end: '2026-10-27T20:55:10' };
  const x: ModernFilter = { ...f(date, session, btn), session_type: 'cash' };
  const y = applySpot(x, { steps: [rfi], session_type: 'tournament' });
  assert.equal(y.session_type, 'tournament');
  assert.deepEqual(y.steps, [date, rfi]);
  // the same type keeps the picked session
  assert.deepEqual(applySpot(x, { steps: [rfi], session_type: 'cash' }).steps, [date, session, rfi]);
});

const NOW = new Date(2026, 10, 5, 12, 0, 0);
const cmp = (x: ModernFilter, c: CompareTarget, checkpoints: { id: number; checkpoint_at: string }[] = []) => compareQuery(x, c, 1, NOW, 'cash', checkpoints);

test('compareQuery previous_period: whole days stay whole days, of the same length', () => {
  assert.deepEqual(cmp(f(date, btn), { kind: 'previous_period' }), { workspace_id: 1, chain: [{ k: 'date', from: '2026-09-03', to: '2026-09-30' }, btn] });
  const oneDay: Step = { k: 'date', from: '2026-03-01', to: '2026-03-01' };
  assert.deepEqual(cmp(f(oneDay), { kind: 'previous_period' })?.chain, [{ k: 'date', from: '2026-02-28', to: '2026-02-28' }]);
});

test('date presets and open comparison windows follow a changed day start', () => {
  const now = new Date(2026, 0, 1, 3);
  const preset = { k: 'date' as const, preset: 'today' };
  assert.deepEqual(toQuery(f(preset), 1, now, 'cash', 0).chain, [{ ...preset, from: '2026-01-01', to: '2026-01-01' }]);
  assert.deepEqual(toQuery(f(preset), 1, now, 'cash', 5).chain, [{ ...preset, from: '2025-12-31', to: '2025-12-31' }]);
  setAppDayStartHour(5);
  try {
    const since: Step = { k: 'date', from: '2026-11-03' };
    assert.deepEqual(cmp(f(since), { kind: 'previous_period' })?.chain, [{ k: 'date', from: '2026-10-31T22:00:00', to: '2026-11-03T05:00:00' }]);
  } finally {
    setAppDayStartHour(0);
  }
});

test('compareQuery previous_period: exact times stay exact, an open end counts up to now', () => {
  const exact: Step = { k: 'date', from: '2026-10-27T18:00:00', to: '2026-10-27T20:00:00' };
  assert.deepEqual(cmp(f(exact), { kind: 'previous_period' })?.chain, [{ k: 'date', from: '2026-10-27T16:00:00', to: '2026-10-27T18:00:00' }]);
  const since: Step = { k: 'date', from: '2026-11-03' };
  assert.deepEqual(cmp(f(since), { kind: 'previous_period' })?.chain, [{ k: 'date', from: '2026-10-31T12:00:00', to: '2026-11-03T00:00:00' }]);
});

test('compareQuery previous_period: does not apply without a start, under Last Session, with a session, or a reversed window', () => {
  const session: Step = { k: 'session', start: '2026-10-27T18:46:00', end: '2026-10-27T20:55:10' };
  assert.equal(cmp(f(btn), { kind: 'previous_period' }), null);
  assert.equal(cmp(f({ k: 'date', to: '2026-10-28' }), { kind: 'previous_period' }), null);
  assert.equal(cmp(f({ k: 'date', last_session: true }), { kind: 'previous_period' }), null);
  assert.equal(cmp(f(date, session), { kind: 'previous_period' }), null);
  assert.equal(cmp(f({ k: 'date', from: '2026-10-28', to: '2026-10-01' }), { kind: 'previous_period' }), null);
});

test('compareQuery period: replaces the date and the picked session, keeps the situation', () => {
  const session: Step = { k: 'session', start: '2026-10-27T18:46:00', end: '2026-10-27T20:55:10' };
  const c: CompareTarget = { kind: 'period', from: '2026-01-01', to: '2026-01-31' };
  assert.deepEqual(cmp(f(date, session, stakes, rfi), c)?.chain, [{ k: 'date', from: '2026-01-01', to: '2026-01-31' }, stakes, rfi]);
});

test('compareQuery checkpoint: a filter that starts at or after it reads every hand before it, never an empty window', () => {
  const points = [{ id: 4, checkpoint_at: '2026-10-15T09:30:00+00:00' }];
  const before = [{ k: 'date', to: '2026-10-15T09:30:00' }];
  assert.deepEqual(cmp(f({ k: 'date', from: '2026-10-15T09:30:00' }), { kind: 'checkpoint', id: 4 }, points)?.chain, before);
  assert.deepEqual(cmp(f({ k: 'date', from: '2026-10-20' }), { kind: 'checkpoint', id: 4 }, points)?.chain, before);
  assert.deepEqual(cmp(f({ k: 'date', from: '2026-10-15' }), { kind: 'checkpoint', id: 4 }, points)?.chain, [{ k: 'date', from: '2026-10-15', to: '2026-10-15T09:30:00' }]);
});

test('clearAll: the player, every step and the shown format\'s clean view go; the comparison and the other format\'s view stay', () => {
  const cash = setCleanField(f(date, stakes, rfi), 'vs', 'fish');
  const both = setCleanField({ ...cash, player: { kind: 'player', id: 7, username: 'x', site: 'GG' }, compare: { kind: 'previous_period' } }, 'max_stack_bb', 60);
  const out = clearAll(both, 'cash');
  assert.deepEqual(out.steps, []);
  assert.equal(out.player, null);
  assert.deepEqual(out.compare, { kind: 'previous_period' });
  assert.deepEqual(out.clean, { tournament: { max_stack_bb: 60 } });
  assert.deepEqual(cleanPills(out, 'cash'), []);
});

test('compareQuery checkpoint: the hands before it, from the filter\'s own start; a deleted one does not apply', () => {
  const points = [{ id: 4, checkpoint_at: '2026-10-15T09:30:00+00:00' }];
  assert.deepEqual(cmp(f(date, rfi), { kind: 'checkpoint', id: 4 }, points)?.chain, [{ k: 'date', from: '2026-10-01', to: '2026-10-15T09:30:00' }, rfi]);
  assert.deepEqual(cmp(f(rfi), { kind: 'checkpoint', id: 4 }, points)?.chain, [{ k: 'date', to: '2026-10-15T09:30:00' }, rfi]);
  assert.deepEqual(cmp(f({ k: 'date', last_session: true }), { kind: 'checkpoint', id: 4 }, points)?.chain, [{ k: 'date', to: '2026-10-15T09:30:00' }]);
  assert.equal(cmp(f(date), { kind: 'checkpoint', id: 9 }, points), null);
  assert.equal(cmp(f(date), { kind: 'checkpoint', id: 4 }), null);
});

test('compareQuery player: the other target over the same chain and session type', () => {
  const me = { kind: 'player' as const, id: 3, username: 'me', site: 'PS' };
  const other = { kind: 'player' as const, id: 8, username: 'v', site: 'PS' };
  const x: ModernFilter = { player: me, steps: [date, rfi], clean: { tournament: { max_stack_bb: 60 } } };
  assert.deepEqual(compareQuery(x, { kind: 'player', player: other }, 1, NOW, 'tournament'), {
    workspace_id: 1, player_id: 8, session_type: 'tournament', chain: [stackClean, date, rfi],
  });
});

test('compareQuery regulars: does not apply yet', () => {
  assert.equal(cmp(f(date), { kind: 'regulars' }), null);
});

test('compareQuery: the clean view reaches the second column', () => {
  const x = setCleanField(f(date), 'no_hu', true);
  assert.deepEqual(cmp(x, { kind: 'previous_period' })?.chain, [{ k: 'date', from: '2026-09-03', to: '2026-09-30' }, { k: 'nohu' }]);
});

test('parseFilter: round trip, malformed input is empty', () => {
  const x: ModernFilter = { player: { kind: 'player', id: 3, username: 'u', site: 'PS' }, steps: [date, rfi] };
  assert.deepEqual(parseFilter(serializeFilter(x)), x);
  const a: ModernFilter = { player: { kind: 'alias', id: 4, name: 'Me', player_count: 2, sites: ['GGPoker', 'PokerStars'] }, steps: [] };
  assert.deepEqual(parseFilter(serializeFilter(a)), a);
  assert.deepEqual(toQuery(a, 1), { workspace_id: 1, alias_id: 4, chain: [] });
  // stored before aliases: {id, username[, site]}
  assert.deepEqual(parseFilter('{"player":{"id":3,"username":"u"},"steps":[]}').player, { kind: 'player', id: 3, username: 'u', site: '' });
  for (const bad of [null, '', '{', '[]', '{"steps":[1,{"x":1}]}']) assert.deepEqual(parseFilter(bad), EMPTY_FILTER);
});

test('parseFilter: compare and clean round trip, a filter stored without them still reads', () => {
  const player = { kind: 'player' as const, id: 3, username: 'u', site: 'PS' };
  const compares: CompareTarget[] = [
    { kind: 'regulars' }, { kind: 'previous_period' }, { kind: 'period', from: '2026-01-01', to: '2026-02-01' }, { kind: 'checkpoint', id: 5 }, { kind: 'player', player },
  ];
  for (const compare of compares) {
    const x: ModernFilter = { player: null, steps: [date], compare, clean: { cash: { vs: 'regs', no_hu: true }, tournament: { max_stack_bb: 100 } } };
    assert.deepEqual(parseFilter(serializeFilter(x)), x);
  }
  const old = parseFilter('{"player":null,"steps":[{"k":"pos","v":["BTN"]}]}');
  assert.deepEqual(old, { player: null, steps: [btn] });
  assert.ok(!('compare' in old) && !('clean' in old));
});

test('parseFilter: a bad compare or clean field is dropped, the rest of the filter stays', () => {
  const with_ = (extra: object) => parseFilter(JSON.stringify({ player: null, steps: [btn], ...extra }));
  for (const compare of [1, 'x', {}, { kind: 'nope' }, { kind: 'period', from: '2026-01-01' }, { kind: 'period', from: '', to: '' }, { kind: 'checkpoint', id: 'a' }, { kind: 'checkpoint', id: 1.5 }, { kind: 'player', player: { id: 'x' } }]) {
    assert.deepEqual(with_({ compare }), { player: null, steps: [btn] }, JSON.stringify(compare));
  }
  for (const clean of [1, 'x', {}, { cash: 1 }, { cash: { vs: 'nits' } }, { cash: { no_hu: 'yes' } }, { tournament: { max_stack_bb: 0 } }, { tournament: { max_stack_bb: -5 } }, { tournament: { max_stack_bb: '60' } }]) {
    assert.deepEqual(with_({ clean }), { player: null, steps: [btn] }, JSON.stringify(clean));
  }
  assert.deepEqual(with_({ clean: { cash: { vs: 'fish', no_hu: 'yes' }, tournament: { max_stack_bb: null } } }).clean, { cash: { vs: 'fish' } });
});

test('new steps: stored shapes, chip text, and they stay plain steps', () => {
  const good: [Step, string][] = [
    [{ k: 'raiser', v: ['BTN', 'CO'] }, 'Raiser: BTN, CO'],
    [{ k: 'covering', v: 'covers' }, 'Covers the raiser'],
    [{ k: 'covering', v: 'covered' }, 'Covered by the raiser'],
    [{ k: 'pot', v: ['three_bet'] }, '3-bet pot'],
    [{ k: 'pot', v: ['single_raised'], role: 'caller', place: 'oop', players: 'heads_up', opp: ['BTN'] }, 'Single raised pot, as caller, out of position, heads-up, vs BTN'],
    [{ k: 'pot', v: ['no_flop', 'limped', 'four_bet_plus'] }, 'No flop, Limped pot, 4-bet+ pot'],
    [{ k: 'noallin' }, 'Never all-in'],
    [{ k: 'nohu' }, 'No heads-up hands'],
    [{ k: 'bounty', v: 'bounty' }, 'Bounty tournaments'],
    [{ k: 'bounty', v: 'no_bounty' }, 'No bounty'],
    [{ k: 'vs', v: 'fish' }, 'Table with a Fish'],
    [{ k: 'vs', v: 'regs' }, 'Only regs at the table'],
  ];
  for (const [step, label] of good) {
    assert.ok(isStep(step), label);
    assert.equal(stepLabel(step), label);
    assert.equal(pillLabel(step), label);
    assert.deepEqual(pushStep(f(step), step).steps, [step]); // a plain step replaces its own kind
  }
  const bad: unknown[] = [
    { k: 'raiser', v: [] }, { k: 'raiser', v: ['UTG'] }, { k: 'covering', v: 'equal' }, { k: 'pot', v: [] }, { k: 'pot', v: ['other'] },
    { k: 'pot', v: ['limped'], role: 'limper' }, { k: 'pot', v: ['limped'], place: 'x' }, { k: 'pot', v: ['limped'], players: 3 },
    { k: 'pot', v: ['limped'], opp: [] }, { k: 'pot', v: ['limped'], opp: ['UTG'] }, { k: 'bounty', v: 'freezeout' }, { k: 'vs', v: 'nits' },
  ];
  for (const step of bad) assert.ok(!isStep(step), JSON.stringify(step));
});

test('noallin is not an all-in page; the filter dialog keeps steps it does not edit', () => {
  assert.equal(hasAllinStep([{ k: 'noallin' }]), false);
  const own: Step[] = [{ k: 'nohu' }, { k: 'vs', v: 'fish' }, { k: 'pot', v: ['limped'] }];
  assert.deepEqual(normaliseOwnSteps(own), own);
});


test('pillLabel: hand values name the street and read like the popup', () => {
  assert.equal(pillLabel({ k: 'hv', street: 'flop', cats: ['overpair', 'top_pair', 'full_house_plus'] }), 'Flop: Overpair, Top pair, Full house or better');
  assert.equal(pillLabel({ k: 'hv', street: 'turn', cats: ['three_kind'], label: 'Mine' }), 'Mine');
  assert.equal(pillLabel(rfi), 'Raise 1st In');
});

// ── The session's reach ───────────────────────────────────────────────────────────────────

const oct27: Step = { k: 'session', start: '2026-10-27T18:46:00', end: '2026-10-27T20:55:10' };
const oct28: Step = { k: 'session', start: '2026-10-28T09:00:00', end: '2026-10-28T11:00:00' };

test('sessionOnArrival: a session stays on Review', () => {
  const x = f(oct27, date, btn);
  assert.equal(sessionOnArrival(x, { review: true, carried: false }), x);
});

test('sessionOnArrival: it goes on any other screen and on a load elsewhere, the rest of the filter stays', () => {
  const x: ModernFilter = { ...f(oct27, date, btn), compare: { kind: 'previous_period' }, session_type: 'cash' };
  assert.deepEqual(sessionOnArrival(x, { review: false, carried: false }), { ...x, steps: [date, btn] });
});

test('sessionOnArrival: a link that takes it along keeps it, once', () => {
  const x = f(oct27, btn);
  assert.equal(sessionOnArrival(x, { review: false, carried: true }), x);
  assert.deepEqual(sessionOnArrival(x, { review: false, carried: false }).steps, [btn]);
});

test('sessionOnArrival: a session the user keeps stays everywhere', () => {
  const kept = setSessionKept(f(oct27, btn), true);
  assert.equal(sessionOnArrival(kept, { review: false, carried: false }), kept);
});

test('sessionOnArrival: nothing to take away, the filter comes back as it was', () => {
  const x = f(date, btn);
  assert.equal(sessionOnArrival(x, { review: false, carried: false }), x);
  assert.equal(sessionOnArrival(EMPTY_FILTER, { review: false, carried: false }), EMPTY_FILTER);
});

test('carriesSession: only the link\'s own router state', () => {
  assert.equal(carriesSession(SESSION_LINK), true);
  for (const state of [null, undefined, {}, 'keep_session', { keep_session: 'yes' }, { keep_session: false }]) assert.equal(carriesSession(state), false);
});

test('sessionKept: a picked session is not kept until the user says so', () => {
  assert.equal(sessionKept(f(oct27)), false);
  assert.equal(sessionKept(setSessionKept(f(oct27), true)), true);
  assert.equal(sessionKept(EMPTY_FILTER), false);
});

test('sessionKept: a keep without its session does not count', () => {
  const start = (oct27 as Extract<Step, { k: 'session' }>).start;
  assert.equal(sessionKept({ ...f(date), kept_session: start }), false);
  assert.equal(sessionKept({ ...f(oct28), kept_session: start }), false);
});

test('setSessionKept: holds the session\'s start, and letting go leaves no field', () => {
  const x = f(oct27, btn);
  const kept = setSessionKept(x, true);
  assert.equal(kept.kept_session, '2026-10-27T18:46:00');
  assert.deepEqual(setSessionKept(kept, false), x);
  assert.equal('kept_session' in setSessionKept(kept, false), false);
});

test('setSessionKept: there is nothing to keep without a session', () => {
  const x = f(date);
  assert.equal(setSessionKept(x, true), x);
  assert.equal('kept_session' in setSessionKept(x, true), false);
});

test('a keep holds one session: another session or none lets it go', () => {
  const kept = setSessionKept(f(oct27, btn), true);
  const other = setScope(kept, 'session', oct28);
  assert.equal(sessionKept(other), false);
  assert.equal('kept_session' in other, false);
  const none = setScope(kept, 'session', null);
  assert.equal('kept_session' in none, false);
  assert.equal('kept_session' in withSteps(kept, [btn]), false);
});

test('a keep survives a live session\'s growing end', () => {
  const kept = setSessionKept(f(oct27), true);
  const grown = setScope(kept, 'session', { ...oct27, end: '2026-10-27T21:30:00' } as Step);
  assert.equal(sessionKept(grown), true);
});

test('a keep stays through changes that leave the session in place', () => {
  const kept = setSessionKept(f(oct27, btn, rfi), true);
  assert.equal(sessionKept(setScope(kept, 'date', date)), true);
  assert.equal(sessionKept(pushStep(kept, faced3b)), true);
  assert.equal(sessionKept(clearSpot(kept)), true);
  assert.equal(sessionKept(applySpot(kept, { steps: [rfi] })), true);
});

test('a keep goes with the session on a change of session type and on Clear', () => {
  const kept = setSessionKept({ ...f(oct27, btn), session_type: 'cash' }, true);
  assert.equal('kept_session' in withSessionType(kept, 'tournament'), false);
  assert.equal('kept_session' in clearAll(kept), false);
});

test('resetScope: every step and the shown format\'s clean view go, the player stays', () => {
  const player = { kind: 'player', id: 3, username: 'u', site: 'PS' } as const;
  const x: ModernFilter = { player, session_type: 'cash', steps: [date, stakes, oct27, btn, rfi], clean: { cash: { no_hu: true } } };
  assert.deepEqual(resetScope(x), { player, session_type: 'cash', steps: [] });
});

test('resetScope: the comparison and the other format\'s clean view stay', () => {
  const x: ModernFilter = {
    player: null, steps: [btn], compare: { kind: 'previous_period' }, clean: { cash: { vs: 'fish' }, tournament: { max_stack_bb: 60 } },
  };
  const tournament = resetScope(x, 'tournament');
  assert.deepEqual(tournament.clean, { cash: { vs: 'fish' } });
  assert.deepEqual(tournament.compare, { kind: 'previous_period' });
  assert.deepEqual(resetScope(x, 'cash').clean, { tournament: { max_stack_bb: 60 } });
});

test('resetScope: without a session type the shown format is cash, unless the filter names one', () => {
  const clean = { cash: { vs: 'fish' as const }, tournament: { max_stack_bb: 60 } };
  assert.deepEqual(resetScope({ player: null, steps: [], clean }).clean, { tournament: { max_stack_bb: 60 } });
  assert.deepEqual(resetScope({ player: null, session_type: 'tournament', steps: [], clean }).clean, { cash: { vs: 'fish' } });
});

test('resetScope: a kept session goes with the rest', () => {
  const reset = resetScope(setSessionKept(f(oct27), true));
  assert.deepEqual(reset.steps, []);
  assert.equal('kept_session' in reset, false);
});

test('parseFilter: a kept session round trips', () => {
  const kept = setSessionKept(f(oct27, btn), true);
  const read = parseFilter(serializeFilter(kept));
  assert.deepEqual(read, kept);
  assert.equal(sessionKept(read), true);
});

test('parseFilter: a keep that doesn\'t match the stored session is dropped, the session stays', () => {
  const read = parseFilter(JSON.stringify({ ...f(oct28), kept_session: '2026-10-27T18:46:00' }));
  assert.deepEqual(read, f(oct28));
  assert.equal('kept_session' in read, false);
});

test('parseFilter: a keep with no session is dropped', () => {
  const read = parseFilter(JSON.stringify({ ...f(date), kept_session: '2026-10-27T18:46:00' }));
  assert.equal('kept_session' in read, false);
  assert.deepEqual(read.steps, [date]);
});

test('parseFilter: a keep of the wrong type is dropped', () => {
  for (const bad of [1, true, null, {}]) {
    const read = parseFilter(JSON.stringify({ ...f(oct27), kept_session: bad }));
    assert.equal('kept_session' in read, false, String(bad));
    assert.deepEqual(read.steps, [oct27]);
  }
});

test('parseFilter: a filter stored before keeps still reads, its session not kept', () => {
  const read = parseFilter(JSON.stringify(f(oct27)));
  assert.equal(sessionKept(read), false);
  assert.deepEqual(sessionOnArrival(read, { review: false, carried: false }).steps, []);
});

// ── /training ─────────────────────────────────────────────────────────────────────────────

test('resolveModernRoute: / never returns to Spot Review or a removed training page', () => {
  for (const path of [SPOT_REVIEW_PATH, '/training', '/training/', '/training/practice', '/training/presets', '/training/fold-cost']) {
    assert.equal(resolveModernRoute(path), MODERN_HOME, path);
  }
});

test('restoring a filter and spot pill upgrades only complete hand strength rows', () => {
  const steps: Step[] = [
    btn,
    { k: 'hv', street: 'flop', cats: ['tpwk', 'overpair', 'tpgk'], label: 'Old caption' },
    { k: 'hv', street: 'turn', cats: ['draw_pair', 'low_pair'] },
    { k: 'hv', street: 'river', cats: ['tptk'], label: 'TPTK' },
  ];
  const filter = parseFilter(JSON.stringify({ steps, spot: { steps: [steps[1]] } }));
  const top: Step = { k: 'hv', street: 'flop', cats: ['overpair', 'top_pair'] };
  assert.deepEqual(filter.steps, [btn, top, { k: 'hv', street: 'turn', cats: ['lower_pair'] }, steps[3]]);
  assert.deepEqual(filter.spot?.steps, [top]);
  assert.equal(pillLabel(filter.steps[3]), 'River: reselect hand strength');
  assert.deepEqual(parseFilter(serializeFilter(filter)), filter);
});
