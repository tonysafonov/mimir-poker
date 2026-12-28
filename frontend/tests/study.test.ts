import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readPages } from '../src/lib/training/api';
import { coverage, draw, exclusion, followUp, handClass, isAssignment, isChart, progress, scopeOf, suggestedAssignment, TEMPLATES, validWindows, windows } from '../src/lib/training/exercise';
import type { Attempt, Chart, Decision, Exercise, FixedScope } from '../src/lib/training/study';
import { FOCUS_PATH, PRACTICE_PATH, SPOT_REVIEW_PATH, modernTabFor, screenTitle } from '../src/lib/screens';

const task = TEMPLATES[0];
const d: Decision = {
  hand_id: 'demo-1', action_index: 5, opener: 'BTN', cards: ['Ks', 'As'], action: 'fold',
  can_raise: true, open_bb: 2.5, stack_bb: 150, opener_stack_bb: 100, effective_stack_bb: 100,
  played_at: '2025-01-01T00:00:00',
};
const chart: Chart = {
  kind: 'mimir-chart', version: 1, revision: 'a', format: 'cash_6max',
  position: 'BB', spot: 'vs_open', opener: 'BTN', open_bb: 2.5, min_stack_bb: 80, max_stack_bb: 100,
  cells: { AKs: { fold: 0.2, call: 0.7, raise: 0.1 }, '72o': { fold: 1, call: 0, raise: 0 } },
};
const scope: FixedScope = {
  ...windows(new Date(2025, 2, 1)), period: 'B', workspace_id: 1, player_id: 2, site_id: 1, stakes: 'sample',
  stat_version: 41, revision: 'r1', checkpoint_id: 1, checkpoint_date: '2025-03-02T12:30:00',
  queue: [{ hand_id: d.hand_id, action_index: d.action_index }, { hand_id: 'demo-2', action_index: 3 }],
};

test('Focus is a rail destination. Both study screens keep their own off-rail titles', () => {
  assert.equal(modernTabFor(FOCUS_PATH)?.id, 'focus');
  assert.equal(screenTitle(PRACTICE_PATH), 'Practice');
  assert.equal(screenTitle(SPOT_REVIEW_PATH), 'Spot Review');
});

test('a coach file has exactly the portable fields and legal preflop order', () => {
  for (const a of TEMPLATES) assert.ok(isAssignment(JSON.parse(JSON.stringify(a))));
  for (const change of [{ notes: 'private' }, { hand_id: d.hand_id }, { scope }, { question: ' ' }, { count: 0 }, { count: 31 },
    { count: 1.5 }, { opener: 'BB' }, { position: 'CO' }, { spot: 'rfi' }, { position: 'BB', spot: 'rfi', opener: null },
    { version: 2 }, { kind: 'mimir-spot' }]) assert.equal(isAssignment({ ...task, ...change }), false);
  assert.equal(isAssignment({ ...task, position: 'CO', opener: 'MP' }), true);
  assert.equal(isAssignment({ ...task, position: 'EP', spot: 'rfi', opener: null }), true);
});

test('strict chart weights include folds, reject missing weight and malformed numbers or classes', () => {
  assert.ok(isChart(chart));
  for (const cells of [{}, { AKs: { call: 0, raise: 1 } }, { AKs: { fold: -1, raise: 1, call: 1 } },
    { AKs: { fold: 1, raise: 0, call: 1 } }, { AKs: { fold: NaN, raise: 0, call: 1 } },
    { KAs: chart.cells.AKs }, { AKs: { ...chart.cells.AKs, note: 'private' } }]) assert.equal(isChart({ ...chart, cells }), false);
  for (const change of [{ revision: '' }, { format: 'tournament' }, { min_stack_bb: 101 }, { open_bb: null }]) {
    assert.equal(isChart({ ...chart, ...change }), false);
  }
  assert.ok(isChart({ ...chart, position: 'BTN', spot: 'rfi', opener: null, open_bb: null }));
});

test('chart coverage uses the effective stack and open size, never played action or hand result', () => {
  assert.equal(handClass(d.cards), 'AKs');
  assert.equal(handClass(['Ah', 'Ad']), 'AA');
  assert.equal(handClass(['Ad', 'Ad']), null);
  assert.equal(exclusion(d, task, chart), null);
  assert.equal(exclusion({ ...d, cards: ['2h', '7s'] }, task, chart), null);
  assert.equal(exclusion({ ...d, cards: ['2h', '7h'] }, task, chart), 'Missing chart cell');
  assert.equal(exclusion({ ...d, cards: ['2h', '7h'] }, task, null), null);
  assert.equal(exclusion({ ...d, can_raise: false }, task, chart), 'Raise unavailable');
  assert.equal(exclusion({ ...d, can_raise: false }, task, null), null);
  const result = coverage([d, { ...d, action: 'raise' }, { ...d, effective_stack_bb: 79 }, { ...d, cards: null },
    { ...d, opener: 'SB' }, { ...d, open_bb: 3 }], task, chart);
  assert.equal(result.eligible.length, 2);
  assert.deepEqual([...result.reasons.values()], [1, 1, 1, 1]);
});

test('closed periods cross month and leap day boundaries, day ranges stay inclusive', () => {
  const now = new Date(2024, 2, 20);
  assert.deepEqual(windows(now).B, { date_from: '2024-02-01', date_to: '2024-02-29' });
  const pair = windows(now, { date_from: '2024-03-01', date_to: '2024-03-02' });
  assert.deepEqual(pair.A, { date_from: '2024-02-28', date_to: '2024-02-29' });
  assert.equal(validWindows(pair, now), true);
  for (const B of [pair.A, { ...pair.B, date_to: '2024-03-20' }, { ...pair.B, date_from: '' }]) {
    assert.equal(validWindows({ A: pair.A, B }, now), false);
  }
  assert.equal(followUp(scope, new Date(2025, 2, 3)), null);
  const after = followUp(scope, new Date(2025, 2, 5))!;
  assert.deepEqual(after.A, scope.B);
  assert.deepEqual(after.B, { date_from: '2025-03-03', date_to: '2025-03-04' });
  assert.deepEqual(Object.keys(scopeOf(scope)).sort(), ['A', 'B', 'player_id', 'site_id', 'stakes', 'workspace_id']);
});

test('the shuffled queue contains only references and a new answer clears only that decision', () => {
  const other = { ...d, hand_id: 'demo-2', action_index: 3 };
  assert.deepEqual(draw([d, other], 3, () => 0.99), [...scope.queue].reverse());
  const e: Exercise = { id: 'x', scope, spot_id: 1, assignment: task, created_at: d.played_at, chart };
  const a: Attempt = { ...scope.queue[0], exercise_id: 'x', choice: 'unsure', repeat: true, answered_at: d.played_at, note: 'why?' };
  assert.deepEqual(progress(e, [a]).review, [scope.queue[0]]);
  const p = progress(e, [a, { ...a, exercise_id: 'other' }, { ...a, choice: 'call', repeat: false }]);
  assert.deepEqual(p.pending, [scope.queue[1]]);
  assert.equal(p.completed, 1);
  assert.equal(p.review.length, 0);
  assert.equal(p.history.length, 2);
});

test('paging checks every decision identity, count and revision before returning the sample', async () => {
  const page = { decisions: [d], revision: 'r1', total: 2 };
  const next = { ...page, decisions: [{ ...d, hand_id: 'demo-2' }] };
  const result = await readPages(async offset => offset === 0 ? page : next);
  assert.deepEqual(result.decisions, [...page.decisions, ...next.decisions]);
  for (const bad of [page, { ...next, revision: 'r2' }, { ...next, total: 1 }, { ...next, decisions: [] }]) {
    await assert.rejects(readPages(async offset => offset === 0 ? page : bad), /Refresh both periods/);
  }
  await assert.rejects(readPages(async () => page, { total: 3, revision: 'r1' }), /Refresh both periods/);
});

test('a compatible spot suggests an exercise, conflicting seats and unsupported formats stay unresolved', () => {
  assert.equal(suggestedAssignment([{ k: 'pos', v: ['CO'] }, { k: 'raiser', v: ['MP'] }])?.opener, 'MP');
  assert.equal(suggestedAssignment([{ k: 'pos', v: ['BTN'] }, { k: 'faced', street: 'preflop', a: 'unopened' }])?.spot, 'rfi');
  assert.equal(suggestedAssignment([{ k: 'pos', v: ['MP'] }, { k: 'raiser', v: ['CO'] }]), null);
  assert.equal(suggestedAssignment([{ k: 'pos', v: ['BBHU'] }, { k: 'raiser', v: ['SB'] }]), null);
});

test('checkpoint follow-up excludes partial local poker days', () => {
  const at = { ...scope, checkpoint_date: '2025-03-02T03:00:00' };
  const next = followUp(at, new Date(2025, 2, 8, 1), 4);
  assert.deepEqual(next?.B, { date_from: '2025-03-02', date_to: '2025-03-06' });
  assert.equal(followUp({ ...at, checkpoint_date: 'bad' }, new Date()), null);
});
