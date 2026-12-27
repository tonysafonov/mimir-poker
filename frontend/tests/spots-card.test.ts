/**
 * The Spots card (docs/specs/MODERN-UI.md "Spots"): decisions and answers in our own words
 * (lib/spots/decisions.ts) and where the card's numbers come from (lib/spots/card.ts). Rows below are
 * shaped like the real /api/reports/split answers on the 225k-hand workspace (Unopened · Button,
 * Open Raise · Big Blind, a flop bet after being called); the numbers are the endpoint's, so these
 * tests check names, grouping and plumbing only.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { SpotLine, SpotNode } from '../src/lib/focus/types';
import type { SplitRow, Step } from '../src/lib/reports/types';
import {
  BREAKDOWN_GROUPS, SHORT_COLUMN_COUNT, anchorDims, decisionFigures, errorWords, findNode, headerFromSpot, nodeTitle, shortColumnIds, treeAnchor,
} from '../src/lib/spots/card';
import {
  answerGroups, answerRowView, decisionGroups, decisionRowView, isGenericCaption, namedStep, ourStepName, ownDecision, pathLabel, rowName,
} from '../src/lib/spots/decisions';
import { SPOT_SPLITS, answersFollow, rowStep } from '../src/lib/spots/splits';
import { stepLabel } from '../src/lib/reports/steps';
import { DEFAULT_TREE_DIMS } from '../src/lib/spots/tree';

function next(street: 'preflop' | 'flop' | 'turn' | 'river', a: string, caption: string, values: Record<string, number | null>): SplitRow {
  return {
    key: `${street}:${a}`,
    caption,
    filter: { k: 'next', street, a, label: caption } as Step,
    values,
    open_tab: 'faced_next',
  };
}

function faced(street: 'preflop' | 'flop' | 'turn' | 'river', a: string, caption: string, values: Record<string, number | null>): SplitRow {
  return { key: `${street}:${a}`, caption, filter: { k: 'faced', street, a, label: caption } as Step, values };
}

// Unopened · Button: the decisions after his first one
const AFTER_OPEN: SplitRow[] = [
  next('preflop', 'fold_vs_raise', 'Fold vs. Raise, Preflop', { hands: 1415, opps: 1885, stat_value: 75.07, ap_bbh: 0, ev_bb100: null }),
  next('preflop', 'call_vs_raise', 'Call vs. Raise, Preflop', { hands: 343, opps: 1885, stat_value: 18.2, ap_bbh: -1.91, ev_bb100: -440.2 }),
  next('preflop', 'raise_vs_raise', 'Raise vs. Raise, Preflop', { hands: 127, opps: 1871, stat_value: 6.79, ap_bbh: 7.19, ev_bb100: 469.0 }),
  next('preflop', 'limp_fold', 'Limp Fold', { hands: 3, opps: 5, stat_value: 60, ap_bbh: 0, ev_bb100: null }),
  next('preflop', 'limp_raise', 'Limp Raise', { hands: 0, opps: 5, stat_value: 0, ap_bbh: null, ev_bb100: null }),
  next('flop', 'check_vs_call', 'Check vs. Call, Flop', { hands: 790, opps: 2479, stat_value: 31.87, ap_bbh: 2.08, ev_bb100: -40.85 }),
  next('flop', 'bet_vs_call', 'Bet vs. Call, Flop', { hands: 1689, opps: 2479, stat_value: 68.13, ap_bbh: 3.23, ev_bb100: 73.6 }),
];

// Open Raise · Big Blind: his answer, the same decision as the node's lines
const ANSWER_TO_OPEN: SplitRow[] = [
  next('preflop', 'fold', 'Fold, Preflop', { hands: 12635, opps: 20241, stat_value: 62.42, ap_bbh: 0, ev_bb100: null }),
  next('preflop', 'call', 'Call, Preflop', { hands: 5824, opps: 20241, stat_value: 28.77, ap_bbh: 0.65, ev_bb100: -34.87 }),
  next('preflop', 'raise', 'Raise, Preflop', { hands: 1782, opps: 20241, stat_value: 8.8, ap_bbh: 1.64, ev_bb100: 64.42 }),
];

function line(key: string, pct: number, opps: number, over: Partial<SpotLine> = {}): SpotLine {
  return {
    key, label: key.charAt(0).toUpperCase() + key.slice(1), street: 'preflop',
    hits: Math.round((pct * opps) / 100), opps, pct, ci: null,
    sized: null, field: { hits: 0, opps: 1000, pct: 50, ci: null, coverage: 1 }, vs_me: null, steps: null, sizes: [],
    ...over,
  };
}

// ── names ────────────────────────────────────────────────────────────────────────────────────

test('names: a generic decision is said as street, what he faced, decision', () => {
  const step: Step = { k: 'next', street: 'preflop', a: 'fold_vs_raise' };
  assert.ok(isGenericCaption(step, 'Fold vs. Raise, Preflop'));
  assert.equal(ourStepName(step), 'Preflop, facing a raise: fold');
  assert.equal(ourStepName({ k: 'next', street: 'flop', a: 'bet_vs_call' }), 'Flop, after being called: bet');
  assert.equal(ourStepName({ k: 'next', street: 'preflop', a: 'limp_raise' }), 'Preflop, after your limp: raise');
  assert.equal(ourStepName({ k: 'next', street: 'preflop', a: 'call_vs_call' }), 'Preflop, facing a limp: call');
  assert.equal(ourStepName({ k: 'next', street: 'turn', a: 'check' }), 'Turn: check');
});

test('names: limp rows come without a street, an unnamed raise as "Villain Raises"', () => {
  assert.ok(isGenericCaption({ k: 'next', street: 'preflop', a: 'limp_fold' }, 'Limp Fold'));
  assert.ok(isGenericCaption({ k: 'faced', street: 'flop', a: 'villain_raise' }, 'Villain Raises, Flop'));
  assert.equal(rowName(faced('flop', 'all_fold', 'All Villains Fold, Flop', {})), 'Flop: everyone folds');
  assert.equal(rowName(faced('flop', 'villain_raise', 'Villain Raises, Flop', {})), 'Flop: an opponent raises');
});

test('names: a named spot keeps its stat name, a hand-start situation the tree\'s', () => {
  assert.equal(rowName(next('preflop', 'raise_vs_raise', '3-Bet', {})), '3-Bet');
  assert.equal(rowName(next('flop', 'bet_vs_call', 'Continuation Bet', {})), 'Continuation Bet');
  assert.equal(rowName(faced('preflop', 'unopened', 'Unopened', {})), 'Unopened');
  assert.equal(ourStepName({ k: 'faced', street: 'preflop', a: 'open_raise' }), null);
  assert.equal(rowName({ caption: 'Button', filter: { k: 'pos', v: ['BTN'] } }), 'Button');
});

test('names: the pushed step is the backend\'s, only its label is ours', () => {
  const row = next('preflop', 'call_vs_raise', 'Call vs. Raise, Preflop', {});
  assert.deepEqual(namedStep(row), { k: 'next', street: 'preflop', a: 'call_vs_raise', label: 'Preflop, facing a raise: call' });
  // a Next Actions row in Breakdowns pushes the same
  assert.deepEqual(rowStep('next_actions', row), namedStep(row));
});

test('names: a stored chain with the backend\'s label reads ours in a path; our own label stays', () => {
  const stored: Step = { k: 'next', street: 'flop', a: 'bet_vs_call', label: 'Bet vs. Call, Flop' };
  assert.equal(pathLabel(stored, stepLabel), 'Flop, after being called: bet');
  assert.equal(pathLabel({ ...stored, label: 'Continuation Bet' }, stepLabel), 'Continuation Bet');
  assert.equal(pathLabel({ k: 'pos', v: ['BTN'], label: 'Button' }, stepLabel), stepLabel({ k: 'pos', v: ['BTN'], label: 'Button' }));
});

// ── decisions ────────────────────────────────────────────────────────────────────────────────

test('decisions: one group per street and what was faced, empty rows counted, not shown', () => {
  const groups = decisionGroups(AFTER_OPEN);
  assert.deepEqual(groups.map((g) => [g.key, g.title, g.rows.map((r) => r.name), g.empty]), [
    ['preflop:raise', 'Preflop, facing a raise', ['Fold', 'Call', 'Raise'], 0],
    ['preflop:limp', 'Preflop, after your limp', ['Fold'], 1],
    ['flop:call', 'Flop, after being called', ['Check', 'Bet'], 0],
  ]);
  const raise = groups[0].rows[2];
  assert.equal(raise.share, 6.79);
  assert.equal(raise.profit, 7.19);
  assert.equal(raise.ev, 469.0);
  assert.equal(raise.opps, 1871);
  assert.equal(raise.step?.label, 'Preflop, facing a raise: raise');
});

test('decisions: a named row keeps the verb as its name and the stat name beside it', () => {
  const [group] = decisionGroups([next('preflop', 'raise_vs_raise', '3-Bet', { hands: 10, opps: 20 })]);
  assert.equal(group.rows[0].name, 'Raise');
  assert.equal(group.rows[0].named, '3-Bet');
  assert.equal(group.rows[0].step?.label, '3-Bet');
});

test('what you do: a node whose hit is an opponent\'s raise joins its lines with the money of the same decision', () => {
  const lines = [line('fold', 62.4, 20241), line('call', 28.8, 20241), line('raise', 8.8, 20241, { sized: 'bet', sizes: [] })];
  const d = ownDecision(decisionGroups(ANSWER_TO_OPEN), lines);
  assert.ok(d.priced);
  assert.equal(d.own?.key, 'preflop:none');
  assert.equal(d.own?.title, 'Preflop, first decision');
  assert.deepEqual(d.own?.rows.map((r) => [r.name, r.profit, r.field?.pct, r.sized]), [
    ['Fold', 0, 50, null], ['Call', 0.65, 50, null], ['Raise', 1.64, 50, 'bet'],
  ]);
  assert.deepEqual(d.later, []);
});

test('what you do: an Unopened node\'s lines stand alone; Next Actions are what comes after', () => {
  const lines = [line('fold', 44.6, 17962), line('call', 0.1, 17962), line('raise', 55.4, 17962)];
  const d = ownDecision(decisionGroups(AFTER_OPEN), lines);
  assert.equal(d.priced, false);
  assert.equal(d.own?.key, 'lines');
  assert.equal(d.own?.title, 'Preflop, first decision');
  assert.deepEqual(d.own?.rows.map((r) => [r.name, r.share, r.step, r.profit]), [
    ['Fold', 44.6, null, null], ['Call', 0.1, null, null], ['Raise', 55.4, null, null],
  ]);
  assert.equal(d.later.length, 3);
});

test('what you do: the pot view\'s lines keep their names', () => {
  const d = ownDecision([], [line('cbet', 60, 100, { label: 'Continuation Bet Flop', street: 'flop' })]);
  assert.equal(d.own?.title, 'Lines in this pot');
  assert.equal(d.own?.rows[0].name, 'Continuation Bet Flop');
});

test('what you do: no node: the group with the most chances after an opponent\'s action; his own action is the head\'s', () => {
  const groups = decisionGroups(AFTER_OPEN);
  const after = ownDecision(groups, null);
  // the flop after being called (2,479 chances) over the preflop raise (1,885) and the limps (5)
  assert.equal(after.own?.key, 'flop:call');
  assert.deepEqual(after.later.map((g) => g.key), ['preflop:raise', 'preflop:limp']);
  // a tiny group sorted first never stands for the spot
  const rare = decisionGroups([
    next('preflop', 'limp_fold', 'Limp Fold', { hands: 1, opps: 2, stat_value: 50, ap_bbh: 0, ev_bb100: null }),
    ...ANSWER_TO_OPEN,
  ]);
  assert.equal(ownDecision(rare, null).own?.key, 'preflop:none');
  const own = ownDecision(groups, null, true);
  assert.equal(own.own, null);
  assert.equal(own.later.length, 3);
  assert.deepEqual(ownDecision([], null), { own: null, priced: false, later: [] });
});

test('decision row as text: shares, the sample, money tones, thin samples', () => {
  const [group] = decisionGroups(AFTER_OPEN);
  const v = decisionRowView(group.rows[1]);
  assert.equal(v.share, '18.2%');
  assert.equal(v.sample, '343 of 1,885');
  assert.equal(v.profit, '-1.91');
  assert.equal(v.profitTone, 'neg');
  assert.equal(v.ev, '-440.2');
  assert.equal(v.thin, false);
  const thin = decisionRowView(decisionGroups(AFTER_OPEN)[1].rows[0]);
  assert.equal(thin.thin, true);
  assert.equal(thin.profitTone, 'subtle');
  assert.equal(thin.ev, '—');
});

// ── answers ──────────────────────────────────────────────────────────────────────────────────

test('answers: by street, in our words, empty ones counted', () => {
  const groups = answerGroups([
    faced('flop', 'all_fold', 'All Villains Fold, Flop', { hands: 698, opps: 1689, stat_value: 41.33, ev_bb100: 289.43 }),
    faced('flop', 'villain_raise', 'Villain Raises, Flop', { hands: 198, opps: 1689, stat_value: 11.72, ev_bb100: -343.04 }),
    faced('flop', 'two_calls', 'Two Villains Call, Flop', { hands: 0, opps: 793, stat_value: 0, ev_bb100: null }),
    faced('turn', 'villains_check', 'Villains Check, Turn', { hands: 743, opps: 793, stat_value: 93.7, ev_bb100: 4.86 }),
  ]);
  assert.deepEqual(groups.map((g) => [g.title, g.rows.map((r) => r.name), g.empty]), [
    ['Flop', ['Everyone folds', 'An opponent raises'], 1],
    ['Turn', ['Opponents check'], 0],
  ]);
  assert.equal(groups[0].rows[0].step.label, 'Flop: everyone folds');
  const v = answerRowView(groups[0].rows[1]);
  assert.deepEqual([v.share, v.sample, v.ev, v.evTone], ['11.7%', '198 of 1,689', '-343.04', 'neg']);
});

test('answers: only after an action of his that is not a fold', () => {
  assert.ok(answersFollow('hero_bet'));
  assert.ok(answersFollow('hero_mixed'));
  assert.ok(!answersFollow('hero_fold'));
  assert.ok(!answersFollow('villain'));
  assert.ok(!answersFollow('plain'));
  assert.ok(!answersFollow(undefined));
});

// ── where the card stands ────────────────────────────────────────────────────────────────────

const unopened: Step = { k: 'faced', street: 'preflop', a: 'unopened', label: 'Unopened' };
const btn: Step = { k: 'pos', v: ['BTN'], label: 'Button' };
const date: Step = { k: 'date', from: '2026-01-01' };

test('anchor: a hand-start step and its levels are a tree node; the rest is the tree it comes from', () => {
  assert.deepEqual(treeAnchor([date, unopened, btn]), { view: 'start', base: [date], rest: [unopened, btn] });
  // a level set before the spot belongs to the tree, not to the node
  assert.deepEqual(treeAnchor([btn, unopened]), { view: 'start', base: [btn], rest: [unopened] });
  // a plain step of another kind after it stays in the tree's steps
  const cells: Step = { k: 'cells', v: ['AA'] };
  assert.deepEqual(treeAnchor([unopened, cells]), { view: 'start', base: [cells], rest: [unopened] });
});

test('anchor: a pot step is a node of the preflop-ended view', () => {
  const pot: Step = { k: 'pot', v: ['single_raised'], role: 'raiser', place: 'ip', players: 'heads_up', opp: ['BB'] };
  assert.deepEqual(treeAnchor([pot, btn]), { view: 'pot', base: [], rest: [pot, btn] });
});

test('anchor: none without such a step, or when a spot step goes deeper', () => {
  assert.equal(treeAnchor([]), null);
  assert.equal(treeAnchor([btn]), null);
  assert.equal(treeAnchor([unopened, btn, { k: 'next', street: 'flop', a: 'bet_vs_call' }]), null);
  assert.equal(treeAnchor([{ k: 'faced', street: 'flop', a: 'all_fold' }]), null);
  assert.equal(treeAnchor([{ k: 'row', key: 'P01' }, { k: 'pot', v: ['three_bet'] }]), null);
});

function treeNode(id: string, steps: Step[] | null): SpotNode {
  return { id, steps, title: 'Unopened · Button' } as unknown as SpotNode;
}

test('anchor: the node is the one with the same steps, labels and order aside', () => {
  const nodes = [treeNode('unopened', [unopened]), treeNode('unopened/BTN', [unopened, btn]), treeNode('other', null)];
  assert.equal(findNode(nodes, [{ k: 'pos', v: ['BTN'] }, { k: 'faced', street: 'preflop', a: 'unopened' }])?.id, 'unopened/BTN');
  assert.equal(findNode(nodes, [unopened])?.id, 'unopened');
  assert.equal(findNode(nodes, [unopened, { k: 'pos', v: ['CO'] }]), undefined);
});

test('anchor: the shown levels when they lead to the node, else its levels first and the rest after', () => {
  const raiser: Step = { k: 'raiser', v: ['CO'] };
  const openBB = treeAnchor([{ k: 'faced', street: 'preflop', a: 'open_raise' }, { k: 'pos', v: ['BB'] }, raiser])!;
  const cash = DEFAULT_TREE_DIMS.start.cash;
  // the default leads there: the Spots tree's own request
  assert.equal(anchorDims(openBB, undefined, cash), undefined);
  assert.deepEqual(anchorDims(openBB, ['pos', 'raiser', 'stack'], cash), ['pos', 'raiser', 'stack']);
  assert.deepEqual(anchorDims(openBB, ['stack', 'pos', 'raiser'], cash), ['pos', 'raiser', 'stack']);
  // a node one level down keeps the levels under it
  const bb = treeAnchor([{ k: 'faced', street: 'preflop', a: 'open_raise' }, { k: 'pos', v: ['BB'] }])!;
  assert.equal(anchorDims(bb, undefined, cash), undefined);
  assert.deepEqual(anchorDims(bb, undefined, DEFAULT_TREE_DIMS.start.tournament), ['pos', 'stack', 'raiser']);
  assert.equal(anchorDims(treeAnchor([unopened])!, undefined, cash), undefined);
  assert.deepEqual(anchorDims(treeAnchor([unopened])!, ['stack'], cash), ['stack']);
});

test('head: a deeper spot reads its own hands and win rate, no range, no contribution', () => {
  const spot = { hands: 1689, stats: [{ id: 'ev_bb100', caption: 'Win Rate EV', value: 73.6, sample: 1689, format: 'bb100' as const }] };
  const row = headerFromSpot(spot, 'Flop, after being called: bet', 'Unopened › Button › Flop, after being called: bet');
  assert.equal(row.hands, 1689);
  assert.equal(row.ev_bb100, 73.6);
  assert.equal(row.ev_ci, null);
  assert.equal(row.contribution_bb100, null);
  assert.equal(row.share, null);
  assert.equal(headerFromSpot({ hands: 0, stats: [] }, 'x', '').ev_bb100, null);
});

test('head: a decision\'s share and profit; none for a spot that is no decision', () => {
  const stats = [
    { id: 'opps', caption: 'Opp-s to hit', value: 2479, sample: null, format: 'count' as const },
    { id: 'stat_value', caption: 'Stat Value', value: 68.13, sample: 2479, format: 'pct' as const },
    { id: 'ap_bbh', caption: 'Action Profit, bb/hand', value: 3.23, sample: 1689, format: 'bbh' as const },
  ];
  assert.deepEqual(decisionFigures({ stats }), { share: 68.13, opps: 2479, profit: 3.23 });
  assert.equal(decisionFigures({ stats: [] }), null);
});

test('head: a node\'s title is its levels', () => {
  assert.equal(nodeTitle({ title: 'Open Raise · Big Blind · vs Button' }), 'Open Raise · Big Blind · vs Button');
});

// ── errors and breakdowns ────────────────────────────────────────────────────────────────────

test('errors: a validation answer is said in words, its text kept for the tooltip', () => {
  const raw = new Error('Reports /spot failed: [{"type":"value_error","loc":["body","chain",0]}]');
  const w = errorWords(raw);
  assert.match(w.text, /can’t read/);
  assert.ok(w.detail?.startsWith('[{'));
  assert.match(errorWords(new Error('Failed to fetch')).text, /didn’t answer/);
  assert.equal(errorWords(new Error('boom')).text, 'Couldn’t read this spot: boom');
});

test('breakdowns: every breakdown sits in exactly one group', () => {
  const grouped = BREAKDOWN_GROUPS.flatMap((g) => g.types);
  assert.equal(new Set(grouped).size, grouped.length);
  assert.deepEqual([...grouped].sort(), SPOT_SPLITS.map((s) => s.type).sort());
});

test('short breakdowns preserve the order of the action and overview columns', () => {
  const ids = (list: string[]) => list.map((id) => ({ id }));
  assert.deepEqual(
    shortColumnIds(ids(['hands', 'opps', 'stat_value', 'avg_pot', 'won_hand', 'ev_bb100',
      'ap_bbh', 'ap_vs_user', 'ap_bbs', 'hits1000', 'wwsf', 'wtsd', 'wsd', 'dispersion', 'won_ev_bb', 'won', 'won_ev'])),
    ['hands', 'stat_value', 'ev_bb100', 'ap_bbh'],
  );
  assert.deepEqual(
    shortColumnIds(ids(['hands', 'bb100', 'ev_bb100', 'vpip', 'pfr', 'threebet', 'won', 'won_ev', 'ag'])),
    ['hands', 'bb100', 'ev_bb100', 'vpip', 'pfr'],
  );
  // more candidates than room: EV bb/100 still makes it
  const many = shortColumnIds(ids(['hands', 'stat_value', 'ap_bbh', 'vpip', 'pfr', 'bb100', 'ev_bb100']));
  assert.equal(many.length, SHORT_COLUMN_COUNT);
  assert.ok(many.includes('ev_bb100'));
});

test('a single limp gives three separately named decisions with distinct filter keys', () => {
  const rows = [
    next('preflop', 'fold_vs_limp', 'Facing Limp · Fold, Preflop', { hands: 3, opps: 4, stat_value: 75 }),
    next('preflop', 'raise_vs_bb_limp', 'BB vs Limp · Raise, Preflop', { hands: 2, opps: 5, stat_value: 40 }),
    next('preflop', 'check_vs_sb_complete', 'BB vs SB Complete · Check, Preflop', { hands: 1, opps: 2, stat_value: 50 }),
  ];
  assert.deepEqual(decisionGroups(rows).map(g => g.title), ['Facing Limp', 'BB vs Limp', 'BB vs SB Complete']);
  assert.deepEqual(rows.map(rowName), ['Facing Limp: fold', 'BB vs Limp: raise', 'BB vs SB Complete: check']);
  assert.deepEqual(rows.map(r => namedStep(r)).map(s => s.k === 'next' && s.a),
    ['fold_vs_limp', 'raise_vs_bb_limp', 'check_vs_sb_complete']);
});
