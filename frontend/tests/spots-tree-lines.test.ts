/**
 * The spot map's line levels as pure models (docs/specs/MODERN-UI.md "Spots" › "Lines", "The spot
 * map", "Where the page stands"): a street read under a node merges into the flat list (additive),
 * a lone `A` and a single-line group are drawn as the spec says, which nodes open a street, the
 * constant columns, the comparison's join on line ids (lib/spots/tree.ts); where a line card stands
 * and what it asks for (lib/spots/card.ts); a line's words on a row (lib/spots/row.ts). The nodes are shaped like the contract (lib/focus/types.ts): the
 * numbers are made up, the tests check plumbing only. Our own rules, not checked against Hand2Note.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { SpotDim, SpotKeys, SpotNode } from '../src/lib/focus/types';
import { nodesById } from '../src/lib/focus/rank';
import type { Step } from '../src/lib/reports/types';
import { anchorDims, anchorKeys, anchorLines, anchorStreets, findNode, isLineCard, treeAnchor } from '../src/lib/spots/card';
import { plainSpotLabel, spotRowFromNode } from '../src/lib/spots/row';
import { foldBaselines } from '../src/lib/focus/fold-cost';
import {
  DEFAULT_TREE_DIMS, EMPTY_MAP_MEMORY, MAP_COLUMNS, buildTree, expandable, findBranch, hideLoneChild, isLeaf, isPostflopRow, keptLines,
  mapColumns, mapKeyOf, mergeSubtree, opensStreet, parseMapMemory, serializeMapMemory, stepKindWords, toggleMapRow, visibleEntries,
  type TreeBranch,
} from '../src/lib/spots/tree';

// ── fixtures ──────────────────────────────────────────────────────────────────────────────────

const POT: Step = { k: 'pot', v: ['single_raised'], role: 'raiser', place: 'ip', players: 'heads_up', opp: ['BB'] };
const BTN: Step = { k: 'pos', v: ['BTN'] };
const sline = (street: 'preflop' | 'flop' | 'turn' | 'river', ...v: string[]): Step => ({ k: 'sline', street, v });
const LEAF_KEYS: SpotKeys = { pot: 'single_raised', role: 'raiser', place: 'ip', pair: 'BTN_vs_BB' };
const LEAF = 'single_raised/raiser/ip/BTN_vs_BB';
const DIMS: SpotDim[] = ['role', 'place', 'pair'];

function node(id: string, parent: string | null, dim: SpotNode['dim'], key: string, keys: SpotKeys, hands: number, steps: Step[] | null, over: Partial<SpotNode> = {}): SpotNode {
  return {
    id, parent, dim, key, keys, group: null, label: key, title: key, steps, hands, share: hands / 10_000,
    bb100: 1, bb100_se: 1, bb100_ci: [0, 2], ev_bb100: 2, ev_se: 1, ev_ci: [0, 4], contribution_bb100: 0.1, contribution_se: 0.05, contribution_ci: [0, 0.2],
    actions: [], norm: null, gain_bb100: null, gain_se: null, gain_ci: null, rate: null, first: null,
    ...over,
  };
}

/** The base tree of the pot view, levels Role › Place › Positions. */
const BASE: SpotNode[] = [
  node('single_raised', null, 'pot', 'single_raised', { pot: 'single_raised' }, 1000, [{ k: 'pot', v: ['single_raised'] }]),
  node('single_raised/raiser', 'single_raised', 'role', 'raiser', { pot: 'single_raised', role: 'raiser' }, 1000, [{ k: 'pot', v: ['single_raised'], role: 'raiser' }]),
  node('single_raised/raiser/ip', 'single_raised/raiser', 'place', 'ip', { pot: 'single_raised', role: 'raiser', place: 'ip' }, 1000, [{ k: 'pot', v: ['single_raised'], role: 'raiser', place: 'ip' }]),
  node(LEAF, 'single_raised/raiser/ip', 'pair', 'BTN_vs_BB', LEAF_KEYS, 1000, [POT, BTN]),
  node('no_flop', null, 'pot', 'no_flop', { pot: 'no_flop' }, 9000, [{ k: 'pot', v: ['no_flop'] }]),
  node('no_flop/raiser/ip/BTN_vs_BB', 'no_flop', 'pair', 'BTN_vs_BB', { pot: 'no_flop', role: 'raiser', place: 'ip', pair: 'BTN_vs_BB' }, 10, [{ k: 'pot', v: ['no_flop'] }]),
];

const flopKeys = (first: string, line?: string): SpotKeys => ({ ...LEAF_KEYS, flop_first: first, ...(line ? { flop_line: line } : {}) });

/** The flop under the leaf: a bet (three lines, two thin ones merged), a check with one line, an all-in row. */
const FLOP: SpotNode[] = [
  node(`${LEAF}/B`, LEAF, 'flop_first', 'B', flopKeys('B'), 600, [POT, BTN, sline('flop', 'B*')]),
  node(`${LEAF}/B/Bf`, `${LEAF}/B`, 'flop_line', 'Bf', flopKeys('B', 'Bf'), 300, [POT, BTN, sline('flop', 'Bf')]),
  node(`${LEAF}/B/Bc`, `${LEAF}/B`, 'flop_line', 'Bc', flopKeys('B', 'Bc'), 250, [POT, BTN, sline('flop', 'Bc')]),
  node(`${LEAF}/B/more`, `${LEAF}/B`, 'flop_line', 'more', flopKeys('B', 'more'), 50, [POT, BTN, sline('flop', 'BrC', 'BrF')]),
  node(`${LEAF}/X`, LEAF, 'flop_first', 'X', flopKeys('X'), 380, [POT, BTN, sline('flop', 'X*')]),
  node(`${LEAF}/X/Xx`, `${LEAF}/X`, 'flop_line', 'Xx', flopKeys('X', 'Xx'), 380, [POT, BTN, sline('flop', 'Xx')]),
  node(`${LEAF}/A`, LEAF, 'flop_first', 'A', flopKeys('A'), 20, [POT, BTN, sline('flop', 'A')]),
];

/** The turn under the flop's `Bc`: both all in, nothing left to decide. */
const TURN_BC: SpotNode[] = [
  node(`${LEAF}/B/Bc/A`, `${LEAF}/B/Bc`, 'turn_first', 'A', { ...flopKeys('B', 'Bc'), turn_first: 'A' }, 250, [POT, BTN, sline('flop', 'Bc'), sline('turn', 'A')]),
];

const merged = () => mergeSubtree(mergeSubtree(BASE, LEAF, FLOP), `${LEAF}/B/Bc`, TURN_BC);

// ── merging a street ──────────────────────────────────────────────────────────────────────────

test('merge: additive, the base tree untouched, parents first', () => {
  const nodes = mergeSubtree(BASE, LEAF, FLOP);
  for (const base of BASE) assert.deepEqual(nodes.find((n) => n.id === base.id), base);
  assert.equal(nodes.length, BASE.length + FLOP.length);
  const seen = new Set<string>();
  for (const n of nodes) {
    if (n.parent !== null) assert.ok(seen.has(n.parent), `${n.id} after its parent`);
    seen.add(n.id);
  }
});

test('merge: the groups add up to the leaf and each group\'s lines to the group', () => {
  const nodes = merged();
  const sum = (parent: string) => nodes.filter((n) => n.parent === parent).reduce((s, n) => s + n.hands, 0);
  assert.equal(sum(LEAF), nodes.find((n) => n.id === LEAF)!.hands);
  for (const group of nodes.filter((n) => n.dim === 'flop_first' && n.key !== 'A')) assert.equal(sum(group.id), group.hands);
});

test('merge: a street read again replaces the earlier answer; later streets under a line that is gone go', () => {
  const again = FLOP.filter((n) => n.id !== `${LEAF}/B/Bc`).map((n) => (n.id === `${LEAF}/B/Bf` ? { ...n, hands: 550 } : n));
  const nodes = mergeSubtree(merged(), LEAF, again);
  assert.equal(nodes.find((n) => n.id === `${LEAF}/B/Bf`)?.hands, 550);
  assert.equal(nodes.find((n) => n.id === `${LEAF}/B/Bc`), undefined);
  assert.equal(nodes.find((n) => n.id === `${LEAF}/B/Bc/A`), undefined);
  assert.equal(nodes.length, BASE.length + again.length);
});

test('merge: nodes of an answer that don\'t hang under the node are left out', () => {
  const stray = node('elsewhere/B', 'elsewhere', 'flop_first', 'B', flopKeys('B'), 5, []);
  assert.equal(mergeSubtree(BASE, LEAF, [...FLOP, stray]).some((n) => n.id === 'elsewhere/B'), false);
});

test('compare: the comparison\'s street joins on the same ids, with the shown merge kept', () => {
  assert.deepEqual(keptLines(FLOP), ['Bf', 'Bc', 'Xx']);
  const theirs = mergeSubtree(BASE.map((n) => ({ ...n, hands: 1 })), LEAF, FLOP.map((n) => ({ ...n, ev_bb100: -7 })));
  const byId = nodesById({ nodes: theirs } as Parameters<typeof nodesById>[0])!;
  for (const n of FLOP) assert.equal(byId.get(n.id)?.ev_bb100, -7);
  assert.equal(byId.get(`${LEAF}/B/Bc/A`), undefined);
});

// ── drawing ───────────────────────────────────────────────────────────────────────────────────

function leafBranch(nodes: SpotNode[]): TreeBranch {
  const branches = buildTree(nodes, 1.96, undefined, foldBaselines({ session_type: 'cash', nodes }));
  return findBranch(branches, LEAF)!;
}

test('draw: groups, then lines; a group with one line is that line under the group\'s id; a mixed A row stays', () => {
  const leaf = leafBranch(merged());
  assert.deepEqual(leaf.children.map((b) => b.id), [`${LEAF}/B`, `${LEAF}/X`, `${LEAF}/A`]);
  const check = leaf.children[1];
  assert.equal(check.node?.id, `${LEAF}/X/Xx`);
  assert.equal(check.row.name, 'X·x');
  assert.equal(check.row.plain, 'Check, they check behind');
  const allin = leaf.children[2];
  assert.equal(allin.row.name, 'A');
  assert.equal(allin.row.plain, 'All in: no decisions left');
});

test('draw: a lone A child is not drawn, its parent says all in; outcomes from the key', () => {
  const bet = leafBranch(merged()).children[0];
  assert.deepEqual(bet.children.map((b) => [b.row.name, b.end, b.children.length]), [
    ['B·f', 'won', 0],
    ['B·c', 'allin', 0],
    ['Other lines (2)', null, 0],
  ]);
  assert.equal(bet.row.name, 'B');
  assert.equal(bet.row.plain, 'Bet');
  assert.equal(bet.end, undefined);
  // the A node keeps its id in the list
  assert.ok(merged().some((n) => n.id === `${LEAF}/B/Bc/A`));
});

test('draw: a group whose lines all merged, or whose one row is Other, stays a group', () => {
  const group = node('g', LEAF, 'flop_first', 'X', flopKeys('X'), 10, []);
  const lone = (k: string): TreeBranch => ({
    id: 'g', row: spotRowFromNode(group), node: group,
    children: [{ id: `g/${k}`, row: spotRowFromNode(group), node: node(`g/${k}`, 'g', 'flop_line', k, flopKeys('X', k), 10, []), children: [] }],
  });
  for (const k of ['more', 'other']) assert.equal(hideLoneChild(lone(k)).id, 'g');
  const line = hideLoneChild(lone('Xx'));
  assert.deepEqual([line.id, line.node?.key], ['g', 'Xx']);
  // a node above the line levels with one child is drawn as it is
  const top: TreeBranch = { ...lone('Xx'), node: BASE[3] };
  assert.equal(hideLoneChild(top), top);
});

test('draw: vs fold is -- on a flop, turn or river row, kept on the leaf', () => {
  const leaf = leafBranch(merged());
  assert.notEqual(leaf.row.vs_fold, null);
  assert.equal(leaf.children[0].row.vs_fold, null);
  assert.equal(leaf.children[0].children[0].row.vs_fold, null);
  assert.ok(isPostflopRow({ dim: 'turn_line' }));
  assert.ok(!isPostflopRow({ dim: 'preflop_first' }));
  assert.ok(!isPostflopRow({ dim: 'pair' }));
});

test('draw: an open leaf shows its groups and lines one level deeper each', () => {
  const branches = buildTree(merged(), 1.96);
  const open = new Set(['single_raised', 'single_raised/raiser', 'single_raised/raiser/ip', LEAF, `${LEAF}/B`]);
  const rows = visibleEntries(branches, open).map((e) => [e.branch.row.name, e.depth]);
  const at = rows.findIndex(([name]) => name === 'BTN_vs_BB');
  assert.deepEqual(rows.slice(at, at + 7), [['BTN_vs_BB', 3], ['B', 4], ['B·f', 5], ['B·c', 5], ['Other lines (2)', 5], ['X·x', 4], ['A', 4]]);
});

// ── what opens ────────────────────────────────────────────────────────────────────────────────

test('opens: a leaf of the levels opens its view\'s first street; nothing else above the lines', () => {
  const [, role, , leaf, noFlop, noFlopLeaf] = BASE;
  assert.ok(isLeaf(leaf, DIMS));
  assert.ok(!isLeaf(role, DIMS));
  assert.equal(opensStreet(leaf, 'pot', DIMS), 'flop');
  assert.equal(opensStreet(role, 'pot', DIMS), null);
  assert.equal(opensStreet(noFlop, 'pot', DIMS), null);
  assert.equal(opensStreet(noFlopLeaf, 'pot', DIMS), null);
  // under other levels the same node is no leaf
  assert.equal(opensStreet(leaf, 'pot', ['role', 'place', 'pair', 'stack']), null);
  const other = node('single_raised/raiser/ip/other', 'single_raised/raiser/ip', 'pair', 'other', { ...LEAF_KEYS, pair: 'other' }, 5, null);
  assert.equal(opensStreet(other, 'pot', DIMS), null);
  const start = node('unopened/BTN', 'unopened', 'pos', 'BTN', { spot: 'unopened', pos: 'BTN' }, 100, []);
  assert.equal(opensStreet(start, 'start', ['pos']), 'preflop');
});

test('opens: a line that goes on opens the next street; a fold, A, merged lines, a group and the river don\'t', () => {
  const byKey = (k: string) => merged().find((n) => n.id === k)!;
  assert.equal(opensStreet(byKey(`${LEAF}/B/Bc`), 'pot', DIMS), 'turn');
  assert.equal(opensStreet(byKey(`${LEAF}/X/Xx`), 'pot', DIMS), 'turn');
  assert.equal(opensStreet(byKey(`${LEAF}/B/Bf`), 'pot', DIMS), null);
  assert.equal(opensStreet(byKey(`${LEAF}/B/more`), 'pot', DIMS), null);
  assert.equal(opensStreet(byKey(`${LEAF}/B`), 'pot', DIMS), null);
  assert.equal(opensStreet(byKey(`${LEAF}/A`), 'pot', DIMS), null);
  assert.equal(opensStreet(node('r', 'x', 'river_line', 'XbC', {}, 1, []), 'pot', DIMS), null);
  assert.equal(opensStreet(node('t', 'x', 'turn_line', 'XbC', {}, 1, []), 'pot', DIMS), 'river');
  // the start view stops at the preflop line
  assert.equal(opensStreet(node('p', 'x', 'preflop_line', 'C', { spot: 'open_raise', pos: 'BB', preflop_first: 'C', preflop_line: 'C' }, 1, []), 'start', ['pos']), null);
});

test('expandable: opens a street that hasn\'t come in yet', () => {
  const leaf = BASE[3];
  assert.ok(expandable(leaf, 'pot', DIMS));
  assert.ok(!expandable(leaf, 'pot', DIMS, new Set([LEAF])));
  assert.ok(!expandable(BASE[1], 'pot', DIMS));
});

test('columns: one set per view and format, whatever the answer holds', () => {
  assert.deepEqual(MAP_COLUMNS.start.cash, { vs_fold: true, action: true });
  // the pot view's rows are all postflop: no vs fold column
  assert.deepEqual(MAP_COLUMNS.pot.cash, { vs_fold: false, action: true });
  for (const view of ['start', 'pot'] as const) assert.deepEqual(MAP_COLUMNS[view].tournament, { vs_fold: false, action: true });
  assert.deepEqual(mapColumns('pot', 'cash', { compare: true, gain: false }), { vs_fold: false, action: true, compare: true, gain: false });
  assert.deepEqual(mapColumns('start', 'tournament', { compare: false, gain: false }), { vs_fold: false, action: true, compare: false, gain: false });
  assert.equal(stepKindWords(['sline']), 'street line');
  assert.deepEqual(DEFAULT_TREE_DIMS.pot.cash, DIMS);
});

// ── where a line card stands ──────────────────────────────────────────────────────────────────

test('anchor: a node\'s lines are its steps; the start view takes the preflop line only', () => {
  const steps = [POT, BTN, sline('flop', 'Bc'), sline('turn', 'Xx')];
  assert.deepEqual(treeAnchor(steps), { view: 'pot', base: [], rest: steps });
  const unopened: Step = { k: 'faced', street: 'preflop', a: 'unopened' };
  const pre = sline('preflop', 'R');
  assert.deepEqual(treeAnchor([unopened, BTN, pre]), { view: 'start', base: [], rest: [unopened, BTN, pre] });
  assert.deepEqual(treeAnchor([unopened, sline('flop', 'B')]), { view: 'start', base: [sline('flop', 'B')], rest: [unopened] });
  assert.deepEqual(treeAnchor([POT, pre]), { view: 'pot', base: [pre], rest: [POT] });
  assert.deepEqual(anchorLines([sline('turn', 'Xx'), POT, sline('flop', 'Bc')]), [sline('flop', 'Bc'), sline('turn', 'Xx')]);
});

test('anchor levels: the pot view reads them off the pot step, under any Levels picked', () => {
  const at = (...steps: Step[]) => treeAnchor(steps)!;
  const cash = DEFAULT_TREE_DIMS.pot.cash;
  // the default leads there
  assert.equal(anchorDims(at(POT, BTN), undefined, cash), undefined);
  // role and place sit in one step: any order of the levels the node needs will do
  assert.deepEqual(anchorDims(at(POT, BTN), ['place', 'role', 'pair'], cash), ['place', 'role', 'pair']);
  // other levels picked: the node's first, the rest after
  assert.deepEqual(anchorDims(at(POT, BTN), ['stack', 'pair'], cash), ['role', 'place', 'pair', 'stack']);
  const role: Step = { k: 'pot', v: ['three_bet'], role: 'caller' };
  assert.deepEqual(anchorDims(at(role), ['place', 'pair'], cash), ['role', 'place', 'pair']);
  assert.equal(anchorDims(at(role), undefined, cash), undefined);
  const multiway: Step = { k: 'pot', v: ['single_raised'], role: 'caller', place: 'middle', players: 'multiway' };
  assert.deepEqual(anchorDims(at(multiway), ['pair', 'stack'], cash), ['role', 'place', 'pair', 'stack']);
  // a stack level: its own step, in the filter's order
  assert.deepEqual(anchorDims(at(POT, { k: 'stack', lo: 20, hi: 40 }), ['stack'], cash), ['role', 'place', 'stack']);
});

test('anchor levels: a node with lines must be a leaf, so its levels are exactly the ones it needs', () => {
  const at = (...steps: Step[]) => treeAnchor(steps)!;
  const cash = DEFAULT_TREE_DIMS.pot.cash;
  assert.equal(anchorDims(at(POT, BTN, sline('flop', 'Bc')), undefined, cash), undefined);
  assert.deepEqual(anchorDims(at(POT, BTN, sline('flop', 'Bc')), ['role', 'place', 'pair', 'stack'], cash), ['role', 'place', 'pair']);
  assert.deepEqual(anchorDims(at({ k: 'pot', v: ['single_raised'], role: 'raiser' }, sline('flop', 'X')), undefined, cash), ['role']);
  const unopened: Step = { k: 'faced', street: 'preflop', a: 'unopened' };
  assert.deepEqual(anchorDims(at(unopened, BTN, sline('preflop', 'R')), undefined, DEFAULT_TREE_DIMS.start.cash), ['pos']);
});

test('anchor keys: the leaf\'s keys read off its steps as the backend writes them', () => {
  assert.deepEqual(anchorKeys(treeAnchor([POT, BTN, sline('flop', 'Bc')])!), LEAF_KEYS);
  assert.deepEqual(anchorKeys(treeAnchor([{ k: 'pot', v: ['limped'], players: 'multiway' }, { k: 'stack', lo: 100, hi: null }])!), { pot: 'limped', pair: 'multiway', stack: '100+' });
  assert.deepEqual(anchorKeys(treeAnchor([{ k: 'faced', street: 'preflop', a: 'open_raise' }, { k: 'pos', v: ['BB'] }, { k: 'raiser', v: ['BTN'] }, { k: 'vs', v: 'fish' }])!),
    { spot: 'open_raise', pos: 'BB', raiser: 'BTN', vs: 'fish' });
  assert.deepEqual(anchorKeys(treeAnchor([POT, { k: 'stack', lo: 20, hi: 40 }])!), { pot: 'single_raised', role: 'raiser', place: 'ip', stack: '20-40' });
  // steps no node writes
  assert.equal(anchorKeys(treeAnchor([{ k: 'pot', v: ['limped', 'single_raised'] }])!), null);
  assert.equal(anchorKeys(treeAnchor([{ k: 'faced', street: 'preflop', a: 'unopened' }, { k: 'pos', v: ['BTN', 'CO'] }])!), null);
  assert.equal(anchorKeys(treeAnchor([{ k: 'pot', v: ['limped'] }, BTN])!), null);
});

test('anchor streets: each line\'s street under the leaf and the lines before it, asked together', () => {
  const lines = anchorLines([POT, BTN, sline('flop', 'XbC'), sline('turn', 'Xx'), sline('river', 'XbF')]);
  assert.deepEqual(anchorStreets(LEAF_KEYS, lines), [
    { street: 'flop', under: LEAF_KEYS },
    { street: 'turn', under: { ...LEAF_KEYS, flop_line: 'XbC' } },
    { street: 'river', under: { ...LEAF_KEYS, flop_line: 'XbC', turn_line: 'Xx' } },
  ]);
  // a group, merged lines or a line that ends: nothing is read past it
  for (const flop of [sline('flop', 'B*'), sline('flop', 'BrC', 'BrF'), sline('flop', 'Bf')]) {
    assert.deepEqual(anchorStreets(LEAF_KEYS, [flop, sline('turn', 'X')]), [{ street: 'flop', under: LEAF_KEYS }]);
  }
  assert.deepEqual(anchorStreets(LEAF_KEYS, []), []);
});

test('find: a line node is found in its street\'s answer, a group by its prefix step', () => {
  const rest = treeAnchor([POT, BTN, { ...sline('flop', 'Bc'), label: 'Flop: bet' }])!.rest;
  assert.equal(findNode(BASE, rest), undefined);
  assert.equal(findNode(BASE, rest, [undefined, FLOP])?.id, `${LEAF}/B/Bc`);
  assert.equal(findNode(BASE, [POT, BTN, sline('flop', 'B*')], [FLOP])?.id, `${LEAF}/B`);
  assert.equal(findNode(BASE, [POT, BTN, sline('flop', 'Bc'), sline('turn', 'A')], [FLOP, TURN_BC])?.id, `${LEAF}/B/Bc/A`);
  assert.equal(findNode(BASE, [POT, BTN], [FLOP])?.id, LEAF);
});

// ── words on a row ────────────────────────────────────────────────────────────────────────────

test('row words: a line node says its deepest line level, never the backend\'s label', () => {
  assert.equal(plainSpotLabel(flopKeys('B', 'Bc')), 'Bet, they call');
  assert.equal(plainSpotLabel(flopKeys('xB')), 'They check, you bet');
  assert.equal(plainSpotLabel({ ...flopKeys('X', 'XbC'), turn_first: 'B' }), 'Bet');
  assert.equal(plainSpotLabel(flopKeys('A')), 'All in: no decisions left');
  assert.equal(plainSpotLabel({ spot: 'posted_blind', pos: 'BB', preflop_first: 'none' }), 'No decision (walk)');
  assert.equal(plainSpotLabel(flopKeys('B', 'more')), 'Other lines');
  assert.equal(plainSpotLabel(flopKeys('other')), 'Hands that fit no other row');
  // a node above the line levels reads as before
  assert.equal(plainSpotLabel(LEAF_KEYS), 'Single-raised pot, you made the last raise, acting last on the flop, the button against the big blind');
});

test('row: a line\'s letters as its name in a tree, the merged count, a walk in words; the whole title elsewhere', () => {
  const [, bf, , more] = FLOP;
  const label = (n: SpotNode) => spotRowFromNode(n, { name: 'label' });
  assert.deepEqual([label(bf).name, label(bf).plain], ['B·f', 'Bet, they fold']);
  assert.deepEqual([label(more).name, label(more).plain], ['Other lines (2)', '']);
  const walk = node('w', 'p', 'preflop_first', 'none', { spot: 'posted_blind', pos: 'BB', preflop_first: 'none' }, 3, []);
  assert.deepEqual([label(walk).name, label(walk).plain], ['No decision (walk)', '']);
  const other = node('o', LEAF, 'flop_first', 'other', flopKeys('other'), 3, null);
  assert.deepEqual([label(other).name, label(other).plain], ['Other', 'Hands that fit no other row']);
  assert.equal(label(node('m', 'g', 'flop_line', 'mXbC', flopKeys('mX', 'mXbC'), 3, [])).name, 'X·b·C');
  assert.equal(spotRowFromNode(bf).name, 'Bf');
});

// ── the line card ─────────────────────────────────────────────────────────────────────────────

test('line card: a group or a line of the map; not a leaf, not a deeper spot', () => {
  const unopened: Step = { k: 'faced', street: 'preflop', a: 'unopened' };
  assert.ok(isLineCard([POT, BTN, sline('flop', 'Bc')]));
  assert.ok(isLineCard([POT, BTN, sline('flop', 'B*')]));
  assert.ok(isLineCard([POT, BTN, sline('flop', 'BrC', 'BrF')]));
  assert.ok(isLineCard([unopened, BTN, sline('preflop', 'R')]));
  assert.ok(!isLineCard([POT, BTN]));
  assert.ok(!isLineCard([]));
  assert.ok(!isLineCard([POT, BTN, sline('flop', 'Bc'), { k: 'next', street: 'turn', a: 'bet' }]));
});

test('map memory: an open row keeps its street asked for, per view and levels, through a reload', () => {
  const keys: SpotKeys = { pot: 'single_raised', role: 'raiser', place: 'ip', pair: 'BTN_vs_BB' };
  const opened = toggleMapRow(EMPTY_MAP_MEMORY, 'leaf', true, { nodeId: 'leaf', keys });
  assert.deepEqual([...opened.open], ['leaf']);
  assert.deepEqual([...opened.unders], [['leaf', keys]]);
  // closing keeps what was read; opening again asks nothing new
  const closed = toggleMapRow(opened, 'leaf', false, { nodeId: 'leaf', keys });
  assert.deepEqual([...closed.open], []);
  assert.equal(toggleMapRow(closed, 'leaf', true, { nodeId: 'leaf', keys }).unders, closed.unders);
  // a row that opens no street (a display group) only folds
  assert.equal(toggleMapRow(opened, 'group', true, null).unders, opened.unders);
  const memory = new Map([[mapKeyOf('pot', 'cash', undefined), { ...opened, last: 'leaf' }]]);
  const back = parseMapMemory(serializeMapMemory(memory));
  assert.deepEqual(back, memory);
  assert.notEqual(mapKeyOf('pot', 'cash', ['role']), mapKeyOf('pot', 'cash', undefined));
  assert.notEqual(mapKeyOf('start', 'cash', undefined), mapKeyOf('pot', 'cash', undefined));
  for (const raw of [null, '', '{', '[]', '{"a":1}', '{"a":{"open":"x","unders":[]}}']) assert.equal(parseMapMemory(raw).size, 0, String(raw));
  assert.deepEqual(parseMapMemory('{"a":{"open":["x",1],"unders":[["x",{"pot":"limped"}],["y",{"pot":2}]],"last":3}}').get('a'),
    { open: new Set(['x']), unders: new Map([['x', { pot: 'limped' }]]), last: null });
});
