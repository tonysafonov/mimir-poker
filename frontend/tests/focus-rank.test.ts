/**
 * Tests for the cash Focus model: the answer, the frequency evidence, the ranking and the selection.
 * Run: cd frontend && npx tsx --test tests/focus-rank.test.ts
 *
 * The rules are Mimir Poker's own: nothing here is a Hand2Note number.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  FOCUS_KEEP_SPOTS,
  FOCUS_MIN_DECISIONS,
  FOCUS_MIN_GAP_POINTS,
  FOCUS_TIE_BB100,
  FOCUS_WORK_SPOTS,
  answerOf,
  focusBlockers,
  focusNotes,
  regularsNote,
  focusTreeRequest,
  frequencyEvidence,
  nodesById,
  openSteps,
  rankFocus,
  sameFamily,
  selectionOf,
  spotCompare,
  comparedSpot,
  treeCompareNote,
  type FocusSpot,
  type SpotTreeCompare,
} from '../src/lib/focus/rank';
import type { SpotAction, SpotNode, SpotTreeResponse, SpotView } from '../src/lib/focus/types';
import { EMPTY_FILTER, type ModernFilter } from '../src/lib/modern/filter';
import type { ReferenceFile } from '../src/lib/reference-file';
import type { ReportQuery, Step } from '../src/lib/reports/types';
import { SPOT_EARLY_HANDS, SPOT_ENOUGH_HANDS } from '../src/lib/spots/row';

const faced: Step = { k: 'faced', street: 'preflop', a: 'open_raise' };

function node(id: string, over: Partial<SpotNode> = {}): SpotNode {
  const parts = id.split('/');
  return {
    id,
    parent: parts.length > 1 ? parts.slice(0, -1).join('/') : null,
    dim: 'spot',
    key: parts[parts.length - 1],
    keys: { spot: parts[0] },
    group: null,
    label: id,
    title: id,
    steps: [faced],
    hands: SPOT_EARLY_HANDS,
    share: 0.1,
    bb100: -5,
    bb100_se: 2,
    bb100_ci: [-9, -1],
    ev_bb100: -5,
    ev_se: 2,
    ev_ci: [-9, -1],
    contribution_bb100: -0.5,
    contribution_se: 0.2,
    contribution_ci: [-0.9, -0.1],
    actions: [],
    norm: null,
    gain_bb100: null,
    gain_se: null,
    gain_ci: null,
    ...over,
  };
}

function tree(view: SpotView, nodes: SpotNode[], over: Partial<SpotTreeResponse> = {}): SpotTreeResponse {
  return {
    view,
    dims: [],
    session_type: 'cash',
    total_hands: 50_000,
    bb100: 3,
    bb100_se: 1,
    bb100_ci: [1, 5],
    ev_bb100: 2.5,
    ev_se: 1,
    ev_ci: [0.5, 4.5],
    unstored_hands: 0,
    norm_source: 'none',
    norm: null,
    cohort: null,
    ignored_steps: [],
    blocked_steps: [],
    rules: {
      ci_z: 1.96,
      stack_cuts: [],
      min_player_hands: 200,
      min_node_hands: 500,
      min_players: 10,
      min_coverage: 0.5,
      min_gain_hands: 5000,
    },
    nodes,
    overlaps: [],
    ...over,
  };
}

function action(over: Partial<SpotAction> & { fieldPct?: number; coverage?: number } = {}): SpotAction {
  const { fieldPct = 48, coverage = 1, ...rest } = over;
  return {
    key: 'fold',
    label: 'Fold',
    street: 'preflop',
    hits: 200,
    opps: 320,
    pct: 62,
    ci: [56, 67],
    field: { hits: 4800, opps: 10_000, pct: fieldPct, ci: [fieldPct - 1, fieldPct + 1], coverage },
    ...rest,
  };
}

const ids = (spots: FocusSpot[]) => spots.map((s) => s.node.id);
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);

// ── requests ───────────────────────────────────────────────────────────────────────────────

test('the tree reads plain steps only, and a norm only when asked', () => {
  const pos: Step = { k: 'pos', v: ['BB'] };
  const query: ReportQuery = { workspace_id: 1, chain: [pos, faced, { k: 'row', key: 'P01' }] };
  assert.deepEqual(focusTreeRequest(query, 'pot'), { workspace_id: 1, chain: [pos], view: 'pot' });
  assert.deepEqual(focusTreeRequest(query, 'start', { norm: true }).norm, {});
  assert.equal(focusTreeRequest(query, 'start', { field: false }).field, false);
  assert.deepEqual(focusTreeRequest(query, 'start', { dims: ['vs'] }).dims, ['vs']);
});

test('opening a spot keeps what the tree read and drops what it did not', () => {
  const date: Step = { k: 'date', from: '2026-10-01', to: '2026-10-28' };
  const hour: Step = { k: 'hour', v: [20] };
  const filter: ModernFilter = { ...EMPTY_FILTER, steps: [date, hour, { k: 'row', key: 'P01' }] };
  assert.deepEqual(openSteps(filter, [faced]), [hour, faced]);
});

test('a spot of the kind already in the filter narrows it in place', () => {
  const wide: Step = { k: 'pos', v: ['SB', 'BB'] };
  const bb: Step = { k: 'pos', v: ['BB'] };
  assert.deepEqual(openSteps({ ...EMPTY_FILTER, steps: [wide] }, [faced, bb]), [bb, faced]);
});

// ── the answer ─────────────────────────────────────────────────────────────────────────────

test('the answer reads the EV interval', () => {
  assert.equal(answerOf(tree('start', [])).verdict, 'winning');
  assert.equal(answerOf(tree('start', [], { ev_ci: [-5, -1] })).verdict, 'losing');
  assert.equal(answerOf(tree('start', [], { ev_ci: [-1, 3] })).verdict, 'unclear');
  assert.equal(answerOf(tree('start', [], { ev_ci: null, bb100_ci: [1, 2] })).verdict, 'winning');
  assert.equal(answerOf(tree('start', [], { ev_ci: null, bb100_ci: null })).verdict, 'unclear');
});

test('a win rate whose interval holds zero gets no colour, and the detail agrees with the headline', () => {
  const unclear = answerOf(tree('start', [], { ev_bb100: -3.36, ev_ci: [-7.1, 0.3], bb100: -2.2, bb100_ci: [-6, 1.6], total_hands: 102_509 }));
  assert.equal(unclear.verdict, 'unclear');
  assert.equal(unclear.ev.tone, 'plain');
  assert.equal(unclear.bb100.tone, 'plain');
  assert.match(unclear.detail, /still crosses zero/);
  const clear = answerOf(tree('start', [], { ev_bb100: -3.36, ev_ci: [-7.1, -0.3], bb100: -2.2, bb100_ci: [-6, 1.6], total_hands: 102_509 }));
  assert.equal(clear.ev.tone, 'neg');
  assert.doesNotMatch(clear.detail, /crosses zero/);
});

test('too few hands get no verdict and no money colour, whatever the interval says', () => {
  const answer = answerOf(tree('start', [], { total_hands: SPOT_EARLY_HANDS - 1 }));
  assert.equal(answer.verdict, 'thin');
  assert.equal(answer.ev.tone, 'subtle');
  assert.equal(answerOf(tree('start', [], { total_hands: SPOT_EARLY_HANDS })).ev.tone, 'pos');
});

test('the answer carries the sample and both numbers with their bands', () => {
  const answer = answerOf(tree('start', [], { total_hands: SPOT_ENOUGH_HANDS }));
  assert.equal(answer.sample, 'enough');
  assert.equal(answer.hands, '40,000 hands');
  assert.equal(answer.bb100.text, '3.00');
  assert.equal(answer.ev.band, '+0.5 to +4.5');
});

test('luck says which way results ran, and nothing when they match', () => {
  assert.equal(answerOf(tree('start', [])).luck, 'Results ran 0.50 bb/100 above all-in EV.');
  assert.equal(answerOf(tree('start', [], { bb100: 1 })).luck, 'Results ran 1.50 bb/100 below all-in EV.');
  assert.equal(answerOf(tree('start', [], { bb100: 2.5 })).luck, null);
  assert.equal(answerOf(tree('start', [], { bb100: null })).luck, null);
});

// ── frequency evidence ─────────────────────────────────────────────────────────────────────

const RULES = { min_coverage: 0.5 };

test('a frequency apart from the field is evidence', () => {
  const evidence = frequencyEvidence({ actions: [action()] }, RULES);
  assert.equal(evidence?.state, 'apart');
  assert.equal(evidence?.text, 'Fold: you 62.0%, the field 48.0%, over 320 decisions.');
  assert.equal(evidence?.gap, 14);
});

test('the action furthest from the field is the one shown', () => {
  const call = action({ key: 'call', label: 'Call', pct: 80, ci: [75, 85] });
  assert.equal(frequencyEvidence({ actions: [action(), call] }, RULES)?.key, 'call');
});

test('touching intervals or a small gap are close to the field', () => {
  const touching = action({ pct: 60, ci: [47, 70] });
  assert.equal(frequencyEvidence({ actions: [touching] }, RULES)?.state, 'close');
  const small = action({ pct: 48 + FOCUS_MIN_GAP_POINTS - 1, ci: [51.5, 51.6] });
  const evidence = frequencyEvidence({ actions: [small] }, RULES);
  assert.equal(evidence?.state, 'close');
  assert.match(evidence?.text ?? '', /^Close to the field\. Fold: /);
});

test('close shows the best-sampled action', () => {
  const big = action({ key: 'call', pct: 48, ci: [46, 50], opps: 900 });
  assert.equal(frequencyEvidence({ actions: [action({ pct: 48, ci: [46, 50] }), big] }, RULES)?.key, 'call');
});

test('no evidence without the sample, the field or its coverage', () => {
  assert.equal(frequencyEvidence({ actions: [action({ opps: FOCUS_MIN_DECISIONS - 1 })] }, RULES), null);
  assert.equal(frequencyEvidence({ actions: [action({ field: null })] }, RULES), null);
  assert.equal(frequencyEvidence({ actions: [action({ coverage: 0.4 })] }, RULES), null);
  assert.equal(frequencyEvidence({ actions: [action({ pct: null })] }, RULES), null);
  assert.equal(frequencyEvidence({ actions: [] }, RULES), null);
  assert.equal(frequencyEvidence({ actions: [action({ opps: FOCUS_MIN_DECISIONS })] }, RULES)?.state, 'apart');
});

// ── ranking ────────────────────────────────────────────────────────────────────────────────

test('work is the biggest losses, Keep the biggest wins', () => {
  const loss = (id: string, c: number) => node(id, { contribution_bb100: c });
  const plan = rankFocus([tree('start', [
    loss('a', -0.2), loss('b', -1.5), loss('c', -0.8), loss('d', -0.4), loss('e', 0.3), loss('f', 0.9), loss('g', 0),
  ])]);
  assert.deepEqual(ids(plan.work), ['b', 'c', 'd']);
  assert.deepEqual(ids(plan.keep), ['f', 'e']);
  assert.deepEqual(ids(plan.rest), ['a', 'g']);
});

test('the lists stop at their size', () => {
  const many = Array.from({ length: 12 }, (_, i) => node(`s${i}`, { contribution_bb100: i < 6 ? -1 - i : 1 + i }));
  const plan = rankFocus([tree('start', many)]);
  assert.equal(plan.work.length, FOCUS_WORK_SPOTS);
  assert.equal(plan.keep.length, FOCUS_KEEP_SPOTS);
  assert.equal(plan.rest.length, 12 - FOCUS_WORK_SPOTS - FOCUS_KEEP_SPOTS);
});

test('of a path only the deepest spot with the sample stays', () => {
  const plan = rankFocus([tree('start', [
    node('open_raise', { hands: 5000, contribution_bb100: -3 }),
    node('open_raise/BTN', { hands: 2000, contribution_bb100: -2, keys: { spot: 'open_raise', pos: 'BTN' } }),
    node('open_raise/BTN/CO', { contribution_bb100: -1, keys: { spot: 'open_raise', pos: 'BTN', raiser: 'CO' } }),
    node('open_raise/BTN/MP', { hands: SPOT_EARLY_HANDS - 1, contribution_bb100: -0.9, keys: { spot: 'open_raise', pos: 'BTN', raiser: 'MP' } }),
  ])]);
  assert.deepEqual(ids(plan.work), ['open_raise/BTN/CO']);
  assert.deepEqual(plan.keep, []);
  assert.deepEqual(plan.rest, []);
});

test('spots under the sample rule are dropped, not listed', () => {
  const plan = rankFocus([tree('start', [
    node('a', { hands: SPOT_EARLY_HANDS - 1, contribution_bb100: -9 }),
    node('b', { hands: SPOT_EARLY_HANDS, contribution_bb100: -0.1 }),
  ])]);
  assert.deepEqual(ids(plan.work), ['b']);
  assert.deepEqual(ids(plan.rest), []);
});

test('"other" and hands that ended before a flop are never a spot', () => {
  const plan = rankFocus([tree('pot', [
    node('other', { steps: null, hands: 9000, contribution_bb100: -5 }),
    node('no_flop', { keys: { pot: 'no_flop' }, hands: 30_000, contribution_bb100: -9 }),
    node('three_bet/other', { steps: null, keys: { pot: 'three_bet', role: 'other' }, contribution_bb100: -4 }),
  ])]);
  assert.deepEqual(plan, { work: [], keep: [], rest: [] });
});

test('a small database still gets spots, from frequencies, after the money ones', () => {
  const thin = { hands: 300, contribution_bb100: -9, actions: [action()] };
  const plan = rankFocus([tree('start', [
    node('a', { ...thin, share: 0.01 }),
    node('b', { ...thin, share: 0.05 }),
    node('c', { contribution_bb100: -0.1 }),
  ])]);
  assert.deepEqual(ids(plan.work), ['c', 'b', 'a']);
  assert.equal(plan.work[1].basis, 'frequency');
  assert.equal(plan.work[0].basis, 'money');
});

test('a frequency spot never reaches Keep', () => {
  const plan = rankFocus([tree('start', [node('a', { hands: 300, contribution_bb100: 2, actions: [action()] })])]);
  assert.deepEqual(plan.keep, []);
  assert.deepEqual(ids(plan.work), ['a']);
});

test('a frequency spot inside a listed money spot does not repeat its hands', () => {
  const plan = rankFocus([tree('start', [
    node('open_raise', { hands: 900 }),
    node('open_raise/BB', { hands: 300, actions: [action()] }),
  ])]);
  assert.deepEqual(ids(plan.work), ['open_raise']);
  assert.deepEqual(ids(plan.rest), ['open_raise/BB']);
});

const bbVsBtn = { spot: 'open_raise', pos: 'BB', raiser: 'BTN' };
const potBbVsBtn = { pot: 'single_raised', role: 'caller', place: 'oop', pair: 'BB_vs_BTN' };

test('a family is the same seat against the same or an unnamed opponent', () => {
  assert.equal(sameFamily({ keys: bbVsBtn }, { keys: potBbVsBtn }), true);
  assert.equal(sameFamily({ keys: { spot: 'open_raise', pos: 'BB' } }, { keys: potBbVsBtn }), true);
  assert.equal(sameFamily({ keys: { spot: 'unopened', pos: 'BTN' } }, { keys: { pot: 'single_raised', pair: 'BTN_vs_BB' } }), true);
  assert.equal(sameFamily({ keys: { ...bbVsBtn, raiser: 'CO' } }, { keys: potBbVsBtn }), false);
  assert.equal(sameFamily({ keys: { ...bbVsBtn, pos: 'SB' } }, { keys: potBbVsBtn }), false);
  assert.equal(sameFamily({ keys: { spot: 'open_raise' } }, { keys: potBbVsBtn }), false);
  assert.equal(sameFamily({ keys: { pot: 'three_bet', pair: 'multiway' } }, { keys: { pot: 'three_bet', pair: 'multiway' } }), false);
});

// Seats that fold for free: a spot's cost is its contribution
const btnVsCo = { spot: 'open_raise', pos: 'BTN', raiser: 'CO' };
const potBtnVsCo = { pot: 'single_raised', role: 'caller', place: 'ip', pair: 'BTN_vs_CO' };

test('within the tie, the preflop spot goes first and its postflop twin stays off the list', () => {
  const pre = node('open_raise/BTN/CO', { keys: btnVsCo, contribution_bb100: -1 });
  const post = node('single_raised/caller/ip/BTN_vs_CO', { keys: potBtnVsCo, contribution_bb100: -1 - FOCUS_TIE_BB100 });
  const plan = rankFocus([tree('start', [pre]), tree('pot', [post])]);
  assert.deepEqual(ids(plan.work), [pre.id]);
  assert.deepEqual(ids(plan.rest), [post.id]);
});

test('a clear difference in money puts the postflop spot first', () => {
  const pre = node('open_raise/BTN/CO', { keys: btnVsCo, contribution_bb100: -1 });
  const post = node('single_raised/caller/ip/BTN_vs_CO', { keys: potBtnVsCo, contribution_bb100: -1.26 });
  const plan = rankFocus([tree('start', [pre]), tree('pot', [post])]);
  assert.deepEqual(ids(plan.work), [post.id]);
});

test('the tie-break stays inside a family', () => {
  const other = node('open_raise/BTN/MP', { keys: { spot: 'open_raise', pos: 'BTN', raiser: 'MP' }, contribution_bb100: -1 });
  const post = node('single_raised/caller/ip/BTN_vs_CO', { keys: potBtnVsCo, contribution_bb100: -1.1 });
  assert.deepEqual(ids(rankFocus([tree('start', [other]), tree('pot', [post])]).work), [post.id, other.id]);
});

test('a pot that has not arrived leaves the start list standing', () => {
  assert.deepEqual(ids(rankFocus([tree('start', [node('a')]), undefined]).work), ['a']);
  assert.deepEqual(rankFocus([undefined, undefined]), { work: [], keep: [], rest: [] });
});

// ── what a spot costs ──────────────────────────────────────────────────────────────────────

test('a blind is ranked by what it loses beyond folding, so it does not lead for having posted', () => {
  // -60 bb/100 from the big blind beats the -100 of folding every hand: 10% of hands, +4 against folding
  const blind = node('open_raise/BB/BTN', { keys: bbVsBtn, ev_bb100: -60, ev_ci: [-70, -50], contribution_bb100: -6 });
  const seat = node('open_raise/BTN/CO', { keys: btnVsCo, contribution_bb100: -0.5 });
  const plan = rankFocus([tree('start', [blind, seat])]);
  assert.deepEqual(ids(plan.work), [seat.id]);
  assert.deepEqual(ids(plan.keep), [blind.id]);
  near(plan.keep[0].cost, 4);
  near(plan.keep[0].vs_fold?.value ?? 0, 40);
  assert.deepEqual(plan.keep[0].vs_fold?.ci, [30, 50]);
});

test('a blind that loses more than folding still costs', () => {
  const small = { spot: 'open_raise', pos: 'SB', raiser: 'BTN' };
  const [spot] = rankFocus([tree('start', [node('open_raise/SB/BTN', { keys: small, ev_bb100: -70, contribution_bb100: -7 })])]).work;
  near(spot.cost, -2);
  near(spot.vs_fold?.value ?? 0, -20);
});

test('the player\'s seat in a pot is the first half of its pair', () => {
  const [spot] = rankFocus([tree('pot', [node('single_raised/BB_vs_BTN', { keys: potBbVsBtn, ev_bb100: -130, contribution_bb100: -13 })])]).work;
  near(spot.cost, -3);
});

test('without a baseline the cost is the contribution, and no number stands in', () => {
  const multiway = rankFocus([tree('pot', [node('three_bet/multiway', { keys: { pot: 'three_bet', pair: 'multiway' }, contribution_bb100: -0.7 })])]).work[0];
  assert.equal(multiway.cost, -0.7);
  assert.equal(multiway.vs_fold, null);
  const tournament = rankFocus([tree('start', [node('open_raise/BB/BTN', { keys: bbVsBtn, contribution_bb100: -0.7 })], { session_type: 'tournament' })]).work[0];
  assert.equal(tournament.cost, -0.7);
  assert.equal(tournament.vs_fold, null);
});

test('a spot at no cost is on neither list', () => {
  const plan = rankFocus([tree('start', [node('a', { contribution_bb100: 0 })])]);
  assert.deepEqual(ids(plan.work), []);
  assert.deepEqual(ids(plan.keep), []);
  assert.deepEqual(ids(plan.rest), ['a']);
});

// ── the second number ──────────────────────────────────────────────────────────────────────

test('no comparison set: no second number', () => {
  assert.equal(spotCompare(node('a'), undefined, new Map(), 1.96), null);
});

test('regulars come with the node, and a node without a norm has none', () => {
  const norm = { ev_bb100: 1, se: 1, ci: [-1, 3] as [number, number], hands: 800, coverage: 0.9, source: 'regs' as const };
  assert.equal(spotCompare(node('a', { norm }), { kind: 'regulars' }, undefined, 1.96)?.source, 'Regulars here');
  assert.equal(spotCompare(node('a'), { kind: 'regulars' }, undefined, 1.96), null);
});

test('the own past joins on the id and carries the change', () => {
  const others = nodesById(tree('start', [node('a', { ev_bb100: -9, ev_ci: [-12, -6] })]));
  const compare = spotCompare(node('a'), { kind: 'previous_period' }, others, 1.96);
  assert.equal(compare?.source, 'Previous period');
  assert.equal(compare?.value, -9);
  assert.equal(compare?.change?.value, 4);
});

test('a spot missing from the past has no change', () => {
  const compare = spotCompare(node('a'), { kind: 'checkpoint', id: 1 }, new Map(), 1.96);
  assert.equal(compare?.value, null);
  assert.equal(compare?.change, null);
});

test('another player is named and is not a change', () => {
  const player = { kind: 'player', id: 3, username: 'Villain', site: 'GGPoker' } as const;
  const others = nodesById(tree('start', [node('a')]));
  const compare = spotCompare(node('a'), { kind: 'player', player }, others, 1.96);
  assert.match(compare?.source ?? '', /^Villain/);
  assert.equal(compare?.change, null);
});

test('a comparison that has not arrived shows nothing yet', () => {
  assert.equal(spotCompare(node('a'), { kind: 'previous_period' }, undefined, 1.96), null);
});

// ── selection ──────────────────────────────────────────────────────────────────────────────

// ── the comparison in force ────────────────────────────────────────────────────────────────

const inForce = (over: Partial<SpotTreeCompare> = {}): SpotTreeCompare => ({
  source: { name: 'Previous period' }, target: null, baseline: null, reference: null, block: null, ...over,
});

const file: ReferenceFile = {
  version: 1, kind: 'mimir-reference', label: 'Friend', session_type: 'cash', created_on: null, hands: 1000, stats: {},
  trees: [{ view: 'start', dims: ['pos'], nodes: { a: { value: 3, low: 1, high: 5, hands: 900 } } }],
};

test('comparedSpot: nothing compared, no number', () => {
  assert.equal(comparedSpot(node('a'), tree('start', [], { dims: ['pos'] }), null, undefined), null);
});

test('comparedSpot: a loaded file answers by the view and the levels, with its own name', () => {
  const compare = comparedSpot(node('a'), tree('start', [], { dims: ['pos'] }), inForce({ reference: file }), undefined);
  assert.equal(compare?.source, 'File: Friend');
  assert.equal(compare?.value, 3);
  assert.deepEqual(compare?.ci, [1, 5]);
});

test('comparedSpot: a file saved on other levels gives a row with no number, not a wrong one', () => {
  const compare = comparedSpot(node('a'), tree('start', [], { dims: ['pos', 'raiser'] }), inForce({ reference: file }), undefined);
  assert.equal(compare?.value, null);
  assert.equal(compare?.ci, null);
});

test('comparedSpot: a blocked file gives nothing', () => {
  assert.equal(comparedSpot(node('a'), tree('start', [], { dims: ['pos'] }), inForce({ reference: file, block: 'Other format' }), undefined), null);
});

test('comparedSpot: a target reads the other request, as spotCompare does', () => {
  const others = new Map([['a', node('a', { ev_bb100: 1, ev_ci: [0, 2] })]]);
  const compare = comparedSpot(node('a'), tree('start', []), inForce({ target: { kind: 'previous_period' } }), others);
  assert.equal(compare?.source, 'Previous period');
});

test('treeCompareNote: says why no number shows, but not for the regulars, which a tree does read', () => {
  assert.equal(treeCompareNote(null), null);
  assert.equal(treeCompareNote(inForce()), null);
  assert.equal(treeCompareNote(inForce({ target: { kind: 'previous_period' }, block: 'Set a start date first.' })), 'Previous period: Set a start date first.');
  assert.equal(treeCompareNote(inForce({ target: { kind: 'regulars' }, block: 'This report has none.' })), null);
});

const vsNode = (id: string, vs: string, over: Partial<SpotNode>) => node(id, { keys: { spot: id.split('/')[0], vs }, ...over });

test('selection adds up the leaves by who was at the table', () => {
  const selection = selectionOf(tree('start', [
    node('open_raise', { share: 0.3 }),
    vsNode('open_raise/fish', 'fish', { hands: 100, share: 0.2, contribution_bb100: 0.4, contribution_se: 0.3 }),
    vsNode('open_raise/regs', 'regs', { hands: 40, share: 0.1, contribution_bb100: -0.1, contribution_se: 0.1 }),
    node('unopened', { share: 0.6 }),
    vsNode('unopened/fish', 'fish', { hands: 50, share: 0.1, contribution_bb100: 0.2, contribution_se: 0.4 }),
    vsNode('unopened/other', 'other', { hands: 200, share: 0.5, contribution_bb100: 0.5, contribution_se: 0.2 }),
    node('other', { steps: null, hands: 30, share: 0.1, contribution_bb100: 0.1, contribution_se: 0.2 }),
  ]));
  assert.deepEqual(selection.rows.map((r) => r.id), ['fish', 'regs', 'other']);
  const [fish, regs, rest] = selection.rows;
  assert.equal(fish.hands, 150);
  near(fish.share ?? 0, 0.3);
  near(fish.ev_bb100 ?? 0, 2);
  near(fish.contribution_bb100 ?? 0, 0.6);
  near(fish.contribution_ci?.[1] ?? 0, 0.6 + 1.96 * 0.5);
  near(fish.ev_ci?.[0] ?? 0, (0.6 - 1.96 * 0.5) / 0.3);
  assert.equal(regs.hands, 40);
  assert.equal(rest.hands, 230); // a leaf with no known table is in the rest
  near(selection.fish_share, 0.3);
  assert.equal(selection.known, true);
  assert.equal(selection.regs_seats, null);
});

test('no player types: nothing known, and a group without hands is not a row', () => {
  const selection = selectionOf(tree('start', [vsNode('unopened/other', 'other', { hands: 200, share: 1 })]));
  assert.equal(selection.known, false);
  assert.deepEqual(selection.rows.map((r) => r.id), ['other']);
  assert.equal(selection.fish_share, 0);
});

test('a node without an error gives no interval, but keeps the number', () => {
  const [fish] = selectionOf(tree('start', [vsNode('a/fish', 'fish', { share: 0.5, contribution_bb100: 1, contribution_se: null })])).rows;
  assert.equal(fish.ev_bb100, 2);
  assert.equal(fish.ev_ci, null);
  assert.equal(fish.contribution_ci, null);
});

test('regulars\' seats need a cohort that was used', () => {
  const game = { room: 'GG', site_id: 1, bb: 1, mode: 'regular' as const, tsize: 6, hands: 10, reg_hands: 30, field_hands: 100 };
  const empty = tree('start', []);
  assert.equal(selectionOf(empty, { players: 12, hands: 5, used: true, games: [game, game] }).regs_seats, 0.3);
  assert.equal(selectionOf(empty, { players: 2, hands: 5, used: false, games: [game] }).regs_seats, null);
  assert.equal(selectionOf(empty, { players: 12, hands: 5, used: true, games: [] }).regs_seats, null);
  assert.equal(selectionOf(empty, null).regs_seats, null);
});

// ── notes ──────────────────────────────────────────────────────────────────────────────────

test('a tree compared with regulars says why it has no norm, in any format', () => {
  const closed = tree('start', [], { cohort: { players: 3, hands: 10, used: false, games: [] } });
  assert.match(regularsNote({ kind: 'regulars' }, closed) ?? '', /Found 3/);
  assert.match(regularsNote({ kind: 'regulars' }, tree('start', [], { session_type: 'tournament' })) ?? '', /Tournaments have no regulars/);
  assert.equal(regularsNote({ kind: 'previous_period' }, closed), null);
  assert.equal(regularsNote(null, closed), null);
});

test('a one-hand node does not cost a selection row its band', () => {
  const [fish] = selectionOf(tree('start', [
    vsNode('a/fish', 'fish', { share: 0.4, contribution_bb100: 1, contribution_se: 0.5 }),
    vsNode('b/fish', 'fish', { share: 0.1, contribution_bb100: 0, contribution_se: null }),
  ])).rows;
  assert.notEqual(fish.contribution_ci, null);
});

test('nothing to say on a plain request', () => {
  assert.deepEqual(focusNotes(tree('start', [])), []);
});

test('spot steps the tree cannot read are named', () => {
  assert.deepEqual(focusBlockers([{ k: 'row', key: 'P01', label: 'Raise 1st In' } as Step, { k: 'pos', v: ['BB'] } as Step]), ['Raise 1st In']);
  assert.deepEqual(focusBlockers([{ k: 'pos', v: ['BB'] } as Step]), []);
});

test('blocked and ignored steps are said, blocked first', () => {
  assert.match(focusNotes(tree('start', [], { ignored_steps: ['date'] }))[0], /field reads every date/);
  const both = focusNotes(tree('start', [], { ignored_steps: ['date'], blocked_steps: ['cells'] }));
  assert.equal(both.length, 1);
  assert.match(both[0], /No field numbers/);
});

test('hands waiting for the rebuild are counted', () => {
  assert.match(focusNotes(tree('start', [], { unstored_hands: 1200 }))[0], /^1,200 hands not sorted/);
});

test('regulars that could not be read say why, and regulars that were read say nothing', () => {
  const few = tree('start', [], { cohort: { players: 3, hands: 10, used: false, games: [] } });
  assert.match(regularsNote({ kind: 'regulars' }, few) ?? '', /Found 3\.$/);
  const read = tree('start', [], { norm_source: 'regs', cohort: { players: 12, hands: 9000, used: true, games: [] } });
  assert.equal(regularsNote({ kind: 'regulars' }, read), null);
  assert.deepEqual(focusNotes(few), []);
  assert.deepEqual(focusNotes(tree('start', [], { norm_source: 'pool' })), []);
});
