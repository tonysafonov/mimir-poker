/**
 * The spot map on screen as pure models (docs/specs/MODERN-UI.md "Spots" › "The spot map", "The line
 * Overview", "Lines"): the rows and status lines of an open map (lib/spots/tree.ts `mapEntries`),
 * streets merged by their own parent (`mergeStreets`), a street's state, the `under` a request
 * sends, the rates a line row shows, a line row's muted money and a postflop row's vs fold note
 * (lib/spots/row.ts), and which card gets the line Overview with what title and street requests
 * (lib/spots/card.ts). Numbers are made up: plumbing only. Our own rules, not checked against Hand2Note.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { LineRate, SpotDim, SpotKeys, SpotNode, SpotTreeResponse } from '../src/lib/focus/types';
import type { Step } from '../src/lib/reports/types';
import { anchorUnders, mapOverviewAt, treeAnchor } from '../src/lib/spots/card';
import { LINE_MONEY_NOTE, SPOT_EARLY_HANDS, VS_FOLD_POSTFLOP_NOTE, spotRowView, type SpotRowData } from '../src/lib/spots/row';
import {
  buildTree, findNodeBranch, isLeaf, mapEntries, shareOfParent, mergeStreets, mergeSubtree, nodeRates, opensStreet, streetState, subtreeRoot, thinRate,
  underKeys, type MapEntry, type MapEntryContext, type StreetState,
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

const rate = (hits: number, opps: number, of: string, who: 'you' | 'they' = 'you'): LineRate => ({
  hits, opps, pct: (100 * hits) / opps, ci: null, of, who, field: null,
});

const BASE: SpotNode[] = [
  node('single_raised', null, 'pot', 'single_raised', { pot: 'single_raised' }, 1000, [{ k: 'pot', v: ['single_raised'] }]),
  node('single_raised/raiser', 'single_raised', 'role', 'raiser', { pot: 'single_raised', role: 'raiser' }, 1000, [{ k: 'pot', v: ['single_raised'], role: 'raiser' }]),
  node('single_raised/raiser/ip', 'single_raised/raiser', 'place', 'ip', { pot: 'single_raised', role: 'raiser', place: 'ip' }, 1000, [{ k: 'pot', v: ['single_raised'], role: 'raiser', place: 'ip' }]),
  node(LEAF, 'single_raised/raiser/ip', 'pair', 'BTN_vs_BB', LEAF_KEYS, 1000, [POT, BTN], {
    title: 'Single-raised pot · As raiser · In position · BTN vs BB',
  }),
];

const flopKeys = (first: string, line?: string): SpotKeys => ({ ...LEAF_KEYS, flop_first: first, ...(line ? { flop_line: line } : {}) });

const FLOP: SpotNode[] = [
  node(`${LEAF}/B`, LEAF, 'flop_first', 'B', flopKeys('B'), 600, [POT, BTN, sline('flop', 'B*')], { rate: rate(600, 1000, '') }),
  node(`${LEAF}/B/Bf`, `${LEAF}/B`, 'flop_line', 'Bf', flopKeys('B', 'Bf'), 300, [POT, BTN, sline('flop', 'Bf')], {
    rate: rate(300, 600, 'B', 'they'), first: rate(600, 1000, ''),
  }),
  node(`${LEAF}/B/Bc`, `${LEAF}/B`, 'flop_line', 'Bc', flopKeys('B', 'Bc'), 300, [POT, BTN, sline('flop', 'Bc')], {
    rate: rate(300, 600, 'B', 'they'), first: rate(600, 1000, ''),
    title: 'Single-raised pot · As raiser · In position · BTN vs BB · Bc',
  }),
  node(`${LEAF}/X`, LEAF, 'flop_first', 'X', flopKeys('X'), 400, [POT, BTN, sline('flop', 'X*')], { rate: rate(400, 1000, '') }),
  node(`${LEAF}/X/Xx`, `${LEAF}/X`, 'flop_line', 'Xx', flopKeys('X', 'Xx'), 400, [POT, BTN, sline('flop', 'Xx')], {
    rate: rate(400, 400, 'X', 'they'), first: rate(400, 1000, ''),
  }),
];

const turnKeys = (first: string, line?: string): SpotKeys => ({ ...flopKeys('B', 'Bc'), turn_first: first, ...(line ? { turn_line: line } : {}) });
const TURN_BC: SpotNode[] = [
  node(`${LEAF}/B/Bc/X`, `${LEAF}/B/Bc`, 'turn_first', 'X', turnKeys('X'), 300, [POT, BTN, sline('flop', 'Bc'), sline('turn', 'X*')]),
  node(`${LEAF}/B/Bc/X/XbF`, `${LEAF}/B/Bc/X`, 'turn_line', 'XbF', turnKeys('X', 'XbF'), 300, [POT, BTN, sline('flop', 'Bc'), sline('turn', 'XbF')]),
];

const tree = (nodes: SpotNode[]): Pick<SpotTreeResponse, 'nodes' | 'under' | 'unstored_hands'> => ({ nodes, under: LEAF_KEYS, unstored_hands: 0 });

const ctxOf = (states: Record<string, StreetState> = {}): MapEntryContext => ({
  opens: (n) => opensStreet(n, 'pot', DIMS),
  state: (id) => states[id],
});

const rows = (entries: MapEntry[]) => entries.filter((e): e is Extract<MapEntry, { kind: 'row' }> => e.kind === 'row');

// ── merging streets ───────────────────────────────────────────────────────────────────────────

test('subtreeRoot: the parent the answer hangs under; none for an empty answer', () => {
  assert.equal(subtreeRoot(FLOP), LEAF);
  assert.equal(subtreeRoot(TURN_BC), `${LEAF}/B/Bc`);
  assert.equal(subtreeRoot([]), null);
});

test('mergeStreets: streets in order, each under its own parent; old backends and strays skipped', () => {
  const nodes = mergeStreets(BASE, [tree(FLOP), tree(TURN_BC)]);
  assert.deepEqual(nodes, mergeSubtree(mergeSubtree(BASE, LEAF, FLOP), `${LEAF}/B/Bc`, TURN_BC));
  // a turn whose flop isn't in: skipped, not hung anywhere
  assert.deepEqual(mergeStreets(BASE, [tree(TURN_BC)]), BASE);
  // a backend older than line levels sent the base tree (no `under`): nothing merges
  assert.deepEqual(mergeStreets(BASE, [{ nodes: BASE, under: undefined, unstored_hands: 0 }]), BASE);
  assert.deepEqual(mergeStreets(BASE, [undefined]), BASE);
});

test('streetState: loading, error, old backend, done (empty or with unstored hands)', () => {
  assert.deepEqual(streetState({ isError: false, error: null }), { status: 'loading' });
  assert.equal(streetState({ isError: true, error: new Error('x') }).status, 'error');
  assert.deepEqual(streetState({ data: { nodes: [], under: undefined, unstored_hands: 0 }, isError: false, error: null }), { status: 'old' });
  assert.deepEqual(streetState({ data: { nodes: [], under: LEAF_KEYS, unstored_hands: 0 }, isError: false, error: null }), { status: 'done', empty: true, unstored: 0 });
  // data kept while a refetch fails: still drawn
  assert.deepEqual(streetState({ data: tree(FLOP), isError: true, error: null }), { status: 'done', empty: false, unstored: 0 });
});

test('underKeys: a street line says its group, so the group key goes; the map and a card send one request', () => {
  assert.deepEqual(underKeys(flopKeys('B', 'Bc')), { ...LEAF_KEYS, flop_line: 'Bc' });
  assert.deepEqual(underKeys(LEAF_KEYS), LEAF_KEYS);
  assert.deepEqual(underKeys({ ...LEAF_KEYS, flop_first: 'B' }), { ...LEAF_KEYS, flop_first: 'B' });
});

// ── the entries on screen ─────────────────────────────────────────────────────────────────────

test('mapEntries: a leaf opens lazily: loading line under it, then a street section, rows and line indent', () => {
  const branches = buildTree(BASE, 1.96);
  const open = new Set(['single_raised', 'single_raised/raiser', 'single_raised/raiser/ip', LEAF]);
  // asked, not in yet
  const loading = mapEntries(branches, open, ctxOf());
  const leaf = rows(loading).find((e) => e.id === LEAF)!;
  assert.equal(leaf.expandable, true);
  assert.equal(leaf.opens, 'flop');
  const status = loading.find((e) => e.kind === 'status');
  assert.ok(status && status.kind === 'status');
  assert.equal(status.state.status, 'loading');
  assert.equal(status.nodeId, LEAF);
  assert.equal(status.street, 'flop');

  // in: a Flop section above the groups, line levels indented 0.75rem
  const nodes = mergeStreets(BASE, [tree(FLOP)]);
  const done = mapEntries(buildTree(nodes, 1.96), new Set([...open, `${LEAF}/B`]), ctxOf({ [LEAF]: { status: 'done', empty: false, unstored: 0 } }));
  assert.equal(done.filter((e) => e.kind === 'status').length, 0);
  const groupB = rows(done).find((e) => e.id === `${LEAF}/B`)!;
  const groupX = rows(done).find((e) => e.id === `${LEAF}/X`)!;
  const leafRow = rows(done).find((e) => e.id === LEAF)!;
  const sections = done.filter((e) => e.kind === 'section');
  assert.equal(sections.length, 1);
  const section = sections[0];
  assert.ok(section.kind === 'section');
  assert.equal(section.street, 'flop');
  assert.equal(section.parentId, LEAF);
  assert.equal(section.indent, groupB.indent);
  // right above the street's first row
  assert.equal(done[done.indexOf(section) + 1].id, rows(done)[rows(done).indexOf(leafRow) + 1].id);
  assert.equal(groupB.indent - leafRow.indent, 0.75);
  assert.equal(groupB.parentId, LEAF);
  // a group's lines come with it: open, no street to read
  assert.equal(groupB.opens, null);
  assert.ok(rows(done).some((e) => e.id === `${LEAF}/B/Bf` && e.parentId === `${LEAF}/B`));
  // the X group has one line: drawn as the line under the group's id, which opens the turn
  assert.equal(groupX.branch.node?.id, `${LEAF}/X/Xx`);
  assert.equal(groupX.opens, 'turn');
});

test('mapEntries: after a street opened under a row, the next row names its street again', () => {
  const nodes = mergeStreets(BASE, [tree(FLOP), tree(TURN_BC)]);
  const open = new Set(['single_raised', 'single_raised/raiser', 'single_raised/raiser/ip', LEAF, `${LEAF}/B`, `${LEAF}/B/Bc`]);
  const entries = mapEntries(buildTree(nodes, 1.96), open, ctxOf({ [LEAF]: { status: 'done', empty: false, unstored: 0 }, [`${LEAF}/B/Bc`]: { status: 'done', empty: false, unstored: 0 } }));
  const sections = entries.filter((e) => e.kind === 'section').map((e) => (e.kind === 'section' ? [e.street, entries[entries.indexOf(e) + 1].id] : null));
  // Flop above the groups, Turn above the Bc's turn, Flop again on the row after it (the X group)
  assert.deepEqual(sections, [['flop', `${LEAF}/B`], ['turn', `${LEAF}/B/Bc/X`], ['flop', `${LEAF}/X`]]);
});

test('mapEntries: empty, failed, old backend and unstored streets say so under the open row', () => {
  const nodes = mergeStreets(BASE, [tree(FLOP)]);
  const branches = buildTree(nodes, 1.96);
  const open = new Set([LEAF, `${LEAF}/B`, `${LEAF}/B/Bc`, 'single_raised', 'single_raised/raiser', 'single_raised/raiser/ip']);
  const at = (state: StreetState) => mapEntries(branches, open, ctxOf({ [LEAF]: { status: 'done', empty: false, unstored: 0 }, [`${LEAF}/B/Bc`]: state }))
    .find((e) => e.kind === 'status');
  for (const state of [{ status: 'done', empty: true, unstored: 0 }, { status: 'error', error: 'x' }, { status: 'old' }] as StreetState[]) {
    const s = at(state);
    assert.ok(s && s.kind === 'status');
    assert.deepEqual(s.state, state);
    assert.equal(s.street, 'turn');
    assert.equal(s.parentId, `${LEAF}/B/Bc`);
  }
  // rows in, some without a stored line: said after them
  const withTurn = mergeStreets(nodes, [tree(TURN_BC)]);
  const entries = mapEntries(buildTree(withTurn, 1.96), open, ctxOf({
    [LEAF]: { status: 'done', empty: false, unstored: 0 }, [`${LEAF}/B/Bc`]: { status: 'done', empty: false, unstored: 7 },
  }));
  const last = entries.filter((e) => e.parentId === `${LEAF}/B/Bc` || e.kind === 'status').at(-1);
  assert.ok(last && last.kind === 'status' && last.state.status === 'done' && last.state.unstored === 7);
});

test('mapEntries: a lone all-in read under a line leaves no chevron; closed rows hide their children', () => {
  const lone = [node(`${LEAF}/B/Bc/A`, `${LEAF}/B/Bc`, 'turn_first', 'A', turnKeys('A'), 300, [POT, BTN, sline('flop', 'Bc'), sline('turn', 'A')])];
  const nodes = mergeStreets(mergeStreets(BASE, [tree(FLOP)]), [tree(lone)]);
  const open = new Set([LEAF, `${LEAF}/B`, 'single_raised', 'single_raised/raiser', 'single_raised/raiser/ip']);
  const entries = mapEntries(buildTree(nodes, 1.96), open, ctxOf({
    [LEAF]: { status: 'done', empty: false, unstored: 0 }, [`${LEAF}/B/Bc`]: { status: 'done', empty: false, unstored: 0 },
  }));
  const bc = rows(entries).find((e) => e.id === `${LEAF}/B/Bc`)!;
  assert.equal(bc.expandable, false);
  assert.equal(bc.branch.end, 'allin');
  // closed: nothing under the bet group shows
  const closed = mapEntries(buildTree(nodes, 1.96), new Set([...open].filter((id) => id !== `${LEAF}/B`)), ctxOf());
  assert.ok(!closed.some((e) => e.parentId === `${LEAF}/B`));
});

test('isLeaf: a skipped level (no raiser under Unopened, no role in a limped pot) is not waited for', () => {
  const ep = node('unopened/EP', 'unopened', 'pos', 'EP', { spot: 'unopened', pos: 'EP' }, 10, []);
  const bbBtn = node('open_raise/BB/BTN', 'open_raise/BB', 'raiser', 'BTN', { spot: 'open_raise', pos: 'BB', raiser: 'BTN' }, 10, []);
  const bb = node('open_raise/BB', 'open_raise', 'pos', 'BB', { spot: 'open_raise', pos: 'BB' }, 10, []);
  assert.equal(isLeaf(ep, ['pos', 'raiser']), true);
  assert.equal(isLeaf(bbBtn, ['pos', 'raiser']), true);
  assert.equal(isLeaf(bb, ['pos', 'raiser']), false);
  assert.equal(opensStreet(ep, 'start', ['pos', 'raiser']), 'preflop');
  const limped = node('limped/ip/BTN_vs_BB', 'limped/ip', 'pair', 'BTN_vs_BB', { pot: 'limped', place: 'ip', pair: 'BTN_vs_BB' }, 10, []);
  assert.equal(isLeaf(limped, DIMS), true);
});

// ── rows ──────────────────────────────────────────────────────────────────────────────────────

test('nodeRates: the node’s own rate; a group drawn as its one line shows the group’s first', () => {
  const xx = FLOP.find((n) => n.key === 'Xx')!;
  assert.deepEqual(nodeRates(xx, false).map((r) => r.key), ['Xx']);
  assert.deepEqual(nodeRates(xx, true).map((r) => r.key), ['X', 'Xx']);
  assert.deepEqual(nodeRates(xx, true)[0].rate, xx.first);
  assert.deepEqual(nodeRates(BASE[3], true), []);
  // a line ending with your first action rates what its group does: once
  const xbf = node('g/bF', 'g', 'flop_line', 'bF', flopKeys('bF', 'bF'), 50, null, { rate: rate(50, 100, 'b'), first: rate(50, 100, 'b') });
  assert.deepEqual(nodeRates(xbf, true).map((r) => r.key), ['bF']);
  assert.equal(thinRate({ opps: 199 }), true);
  assert.equal(thinRate({ opps: 200 }), false);
});

test('a line row’s money is muted with its note, and gone under an early sample; a group’s is not', () => {
  const nodes = mergeStreets(BASE, [tree(FLOP)]);
  const leaf = findNodeBranch(buildTree(nodes, 1.96), LEAF)!;
  const bet = leaf.children.find((b) => b.id === `${LEAF}/B`)!;
  const line = bet.children.find((b) => b.id === `${LEAF}/B/Bf`)!;
  assert.equal(bet.row.line_money, false);
  assert.equal(line.row.line_money, true);
  const muted = spotRowView({ ...line.row, hands: SPOT_EARLY_HANDS });
  assert.equal(muted.ev.tone, 'subtle');
  assert.equal(muted.money_note, LINE_MONEY_NOTE);
  const gone = spotRowView(line.row);
  assert.equal(gone.ev.text, '--');
  assert.equal(gone.contribution.text, '--');
  // a group drawn as its one line keeps the decision's money
  const check = leaf.children.find((b) => b.id === `${LEAF}/X`)!;
  assert.equal(check.node?.id, `${LEAF}/X/Xx`);
  assert.equal(check.row.line_money, false);
  // flop, turn and river rows: vs fold is `--` with its reason
  assert.equal(line.row.vs_fold_note, VS_FOLD_POSTFLOP_NOTE);
  assert.equal(spotRowView(line.row).vs_fold_note, VS_FOLD_POSTFLOP_NOTE);
  const plain: SpotRowData = { ...line.row, vs_fold_note: null };
  assert.equal(spotRowView(plain).vs_fold_note, null);
});

test('findNodeBranch: a line drawn under its group’s id is still found by its own id', () => {
  const branches = buildTree(mergeStreets(BASE, [tree(FLOP)]), 1.96);
  assert.equal(findNodeBranch(branches, `${LEAF}/X/Xx`)?.id, `${LEAF}/X`);
  assert.equal(findNodeBranch(branches, `${LEAF}/B/Bf`)?.id, `${LEAF}/B/Bf`);
  assert.equal(findNodeBranch(branches, 'nope'), undefined);
});

test('share: of the row above (a deep row reads its part of its parent), of all hands at the top', () => {
  const branches = buildTree(mergeStreets(BASE, [tree(FLOP)]), 1.96);
  const top = findNodeBranch(branches, 'single_raised')!;
  // the top row: the node's own share of all hands
  assert.equal(top.row.share, 1000 / 10_000);
  const leaf = findNodeBranch(branches, LEAF)!;
  assert.equal(leaf.row.share, 1);
  const groupB = findNodeBranch(branches, `${LEAF}/B`)!;
  assert.equal(groupB.row.share, 0.6);
  assert.equal(findNodeBranch(branches, `${LEAF}/B/Bf`)!.row.share, 0.5);
  // a group drawn as its one line: the group's share of the row above
  assert.equal(findNodeBranch(branches, `${LEAF}/X/Xx`)!.row.share, 0.4);
  // contribution keeps its meaning
  assert.equal(groupB.row.contribution_bb100, 0.1);
  assert.equal(shareOfParent(5, 0, 0), null);
});

// ── the card ──────────────────────────────────────────────────────────────────────────────────

test('mapOverviewAt: every pot node, start groups and lines; not a start node of the levels, not a deeper spot', () => {
  assert.equal(mapOverviewAt(treeAnchor([POT, BTN])), true);
  // a pot node above the leaves: its Overview is the map under it, never Next Actions
  assert.equal(mapOverviewAt(treeAnchor([{ k: 'pot', v: ['single_raised'], role: 'raiser' }])), true);
  assert.equal(mapOverviewAt(treeAnchor([{ k: 'pot', v: ['single_raised'] }])), true);
  assert.equal(mapOverviewAt(treeAnchor([POT, BTN, sline('flop', 'Bc')])), true);
  assert.equal(mapOverviewAt(treeAnchor([{ k: 'pot', v: ['no_flop'] }])), true);
  const start: Step = { k: 'faced', a: 'open_raise', street: 'preflop', role: 'hero', row: 'start', label: 'x' } as Step;
  assert.equal(mapOverviewAt(treeAnchor([start, { k: 'pos', v: ['BB'] }, { k: 'raiser', v: ['BTN'] }])), false);
  assert.equal(mapOverviewAt(treeAnchor([start, { k: 'pos', v: ['BB'] }, { k: 'raiser', v: ['BTN'] }, sline('preflop', 'C')])), true);
  assert.equal(mapOverviewAt(null), false);
  // no node: two seats, a spot step past the node
  assert.equal(mapOverviewAt(treeAnchor([POT, { k: 'pos', v: ['BTN', 'CO'] }])), false);
  assert.equal(mapOverviewAt(treeAnchor([POT, BTN, { k: 'next', street: 'flop', a: 'bet', label: 'Bet' } as Step])), false);
});

test('anchorUnders: the streets of a card’s lines, asked with its tree', () => {
  assert.deepEqual(anchorUnders(treeAnchor([POT, BTN])), []);
  assert.deepEqual(anchorUnders(treeAnchor([POT, BTN, sline('flop', 'Bc'), sline('turn', 'XbF')])), [
    LEAF_KEYS,
    { ...LEAF_KEYS, flop_line: 'Bc' },
  ]);
  assert.deepEqual(anchorUnders(null), []);
  // the card's requests are the map's: a row asks with its keys less the group's
  assert.deepEqual(underKeys(FLOP.find((n) => n.key === 'Bc')!.keys), anchorUnders(treeAnchor([POT, BTN, sline('flop', 'Bc'), sline('turn', 'X*')]))[1]);
});
