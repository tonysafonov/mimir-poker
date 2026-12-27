/**
 * The filter's situation as a path of map nodes (lib/spots/path.ts; docs/specs/MODERN-UI.md "Spots" ›
 * "The path"): a node's steps are one part with one short name, each street's line one part, any
 * other step its own; a part's × cuts the filter back to before it. Our own rules, not checked
 * against Hand2Note.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Step } from '../src/lib/reports/types';
import { truncateTo, type ModernFilter } from '../src/lib/modern/filter';
import { barPills, lineShortLabel, nodeShortLabel, partCrumbs, partCut, pathParts } from '../src/lib/spots/path';

const DATE: Step = { k: 'date', from: '2026-01-01' };
const POT: Step = { k: 'pot', v: ['single_raised'], role: 'raiser', place: 'ip', players: 'heads_up', opp: ['BB'], label: 'Single-raised pot, as raiser, in position, vs BB' } as Step;
const BTN: Step = { k: 'pos', v: ['BTN'], label: 'Button' };
const FLOP: Step = { k: 'sline', street: 'flop', v: ['xB'] };
const TURN: Step = { k: 'sline', street: 'turn', v: ['XbC'] };

test('a pot node is one part with one short name; its words are the tooltip', () => {
  const parts = pathParts([DATE, POT, BTN]);
  assert.equal(parts.length, 1);
  const [node] = parts;
  assert.equal(node.kind, 'node');
  assert.deepEqual(node.indices, [1, 2]);
  assert.equal(node.first, 1);
  assert.equal(node.last, 2);
  assert.equal(node.label, 'SRP · Raiser · IP · BTN vs BB');
  assert.equal(node.title, 'Single-raised pot, you made the last raise, acting last on the flop, the button against the big blind');
});

test('one level keeps the map row\'s name; multiway and caller read short', () => {
  assert.equal(nodeShortLabel([{ k: 'pot', v: ['single_raised'] }]), 'Single-raised pot');
  assert.equal(nodeShortLabel([{ k: 'pot', v: ['three_bet'], role: 'caller', place: 'oop', players: 'multiway' }]), '3-bet · Caller · OOP · Multiway');
  assert.equal(nodeShortLabel([{ k: 'pot', v: ['single_raised'], role: 'raiser' }]), 'SRP · Raiser');
  // not one node's steps
  assert.equal(nodeShortLabel([{ k: 'pot', v: ['single_raised'] }, { k: 'cells', v: ['AA'] } as Step]), null);
});

test('a start node: the situation, the seat, the raiser', () => {
  const steps: Step[] = [
    { k: 'faced', street: 'preflop', a: 'open_raise', label: 'Open Raise' },
    { k: 'pos', v: ['BB'], label: 'Big Blind' },
    { k: 'raiser', v: ['BTN'], label: 'vs Button' },
  ];
  const [node] = pathParts(steps);
  assert.equal(node.kind, 'node');
  // the own seat first, then what it faces: never "Open Raise · BB" (reads as the big blind opening)
  assert.equal(node.label, 'BB · vs Open Raise · from BTN');
  assert.deepEqual(node.indices, [0, 1, 2]);
  assert.equal(nodeShortLabel(steps.slice(0, 2)), 'BB · vs Open Raise');
  // the bar's pill parts in the name's order, each going to its own level
  const [pill] = barPills(steps);
  assert.deepEqual(pill.levels?.map((l) => [l.label, l.steps.length]), [['BB', 2], ['vs Open Raise', 1], ['from BTN', 3]]);
});

test('the place between the others reads "Between", never "Middle" (a position\'s name)', () => {
  assert.equal(nodeShortLabel([{ k: 'pot', v: ['three_bet'], role: 'raiser', place: 'middle' }]), '3-bet · Raiser · Between');
});

test('a node\'s levels: each one the filter cut down to it, so the path goes up one level', () => {
  const steps: Step[] = [DATE, POT, BTN, FLOP];
  const [node] = pathParts(steps);
  const levels = node.levels ?? [];
  assert.deepEqual(levels.map((l) => [l.short, l.long]), [
    ['SRP', 'Single-raised pot'], ['Raiser', 'As raiser'], ['IP', 'In position'], ['BTN vs BB', 'BTN vs BB'],
  ]);
  // a middle level: the pot step keeps the levels above (its label goes), the seat and the line go, the scope stays
  assert.deepEqual(levels[1].steps, [DATE, { k: 'pot', v: ['single_raised'], role: 'raiser' }]);
  assert.deepEqual(levels[0].steps, [DATE, { k: 'pot', v: ['single_raised'] }]);
  // the node itself: the line after it goes
  assert.deepEqual(levels[3].steps, [DATE, POT, BTN]);
  // the cut level reads as that map node
  assert.equal(pathParts(levels[2].steps)[0].label, 'SRP · Raiser · IP');
  // a scope step after the node stays
  const late: Step = { k: 'stakes', v: ['NL50'] };
  assert.deepEqual(pathParts([POT, BTN, late])[0].levels?.[0].steps, [{ k: 'pot', v: ['single_raised'] }, late]);
  // one level: nothing to go up to
  assert.equal(pathParts([{ k: 'pot', v: ['three_bet'] }])[0].levels, undefined);
});

test('each street\'s line is its own part, letters short and words in the tooltip', () => {
  const parts = pathParts([DATE, POT, BTN, FLOP, TURN]);
  assert.deepEqual(parts.map((p) => [p.kind, p.label]), [
    ['node', 'SRP · Raiser · IP · BTN vs BB'], ['line', 'Flop x·B'], ['line', 'Turn X·b·C'],
  ]);
  assert.match(parts[1].title, /They check, you bet/);
  assert.equal(lineShortLabel({ k: 'sline', street: 'flop', v: ['mXbC'] }), 'Flop 3+ X·b·C');
  assert.equal(lineShortLabel({ k: 'sline', street: 'flop', v: ['XbC', 'XbF'] }), 'Flop: other lines (2)');
});

test('a line with whatever came after it reads as its letters, never cut off with "…"', () => {
  const group: Step = { k: 'sline', street: 'flop', v: ['xB*'] };
  assert.equal(lineShortLabel(group as Extract<Step, { k: 'sline' }>), 'Flop x·B');
  assert.match(pathParts([POT, BTN, group])[1].title, /whatever came after on the street$/);
  assert.doesNotMatch(pathParts([POT, BTN, FLOP])[1].title, /came after/);
});

test('other steps stay parts of their own, in the filter\'s order', () => {
  const cells: Step = { k: 'cells', v: ['AA'], label: 'AA' } as Step;
  const parts = pathParts([POT, cells, BTN]);
  // the node sits at its first step; the step between keeps its place after it
  assert.deepEqual(parts.map((p) => [p.kind, p.first]), [['node', 0], ['step', 1]]);
  // a pos with two seats is no node: every step its own part
  assert.deepEqual(pathParts([POT, { k: 'pos', v: ['BTN', 'CO'] }]).map((p) => p.kind), ['step', 'step']);
  assert.deepEqual(pathParts([]), []);
});

test('a part\'s × cuts the filter back to before it: the node and everything after it go', () => {
  const f: ModernFilter = { player: null, steps: [DATE, POT, BTN, FLOP, TURN] };
  const parts = pathParts(f.steps);
  assert.deepEqual(truncateTo(f, partCut(parts[0])).steps, [DATE]);
  assert.deepEqual(truncateTo(f, partCut(parts[1])).steps, [DATE, POT, BTN]);
  // a click goes back to the part: its last step
  assert.deepEqual(truncateTo(f, parts[0].last).steps, [DATE, POT, BTN]);
});

test('crumbs: All hands, a node\'s every level, then every part before the card\'s own', () => {
  const parts = pathParts([DATE, POT, BTN, FLOP]);
  assert.deepEqual(partCrumbs(parts).map((c) => [c.label, c.index, c.steps?.length ?? null]), [
    ['All hands', -1, null],
    ['Single-raised pot', 2, 2], ['Raiser', 2, 2], ['IP', 2, 2],
    ['SRP · Raiser · IP · BTN vs BB', 2, null],
  ]);
  // the card of a node: its upper levels are the crumbs, the node is the title
  const deep = pathParts([{ k: 'pot', v: ['three_bet'], role: 'raiser', place: 'middle' }]);
  assert.deepEqual(partCrumbs(deep).map((c) => c.label), ['All hands', '3-bet pot', 'Raiser']);
  assert.deepEqual(partCrumbs(deep)[2].steps, [{ k: 'pot', v: ['three_bet'], role: 'raiser' }]);
  assert.deepEqual(partCrumbs([]), []);
});

test('bar pills: the node one pill (its × cuts back), each line one, other steps as before', () => {
  const cells: Step = { k: 'cells', v: ['AA'], label: 'AA' } as Step;
  const pills = barPills([DATE, POT, BTN, FLOP, cells]);
  assert.deepEqual(pills.map((p) => [p.label, p.go, p.cut]), [
    ['SRP · Raiser · IP · BTN vs BB', 2, { truncate: 0 }],
    ['Flop x·B', 3, { truncate: 2 }],
    ['AA', 4, { remove: 4, part: null }],
  ]);
  assert.match(pills[0].title, /^Single-raised pot, you made the last raise/);
  assert.deepEqual(barPills([DATE]), []);
});

test('a decision opened past a node: the node stays one part, the decision its own', () => {
  const steps: Step[] = [
    { k: 'faced', street: 'preflop', a: 'open_raise', label: 'Open Raise' },
    { k: 'pos', v: ['BB'], label: 'Big Blind' },
    { k: 'next', street: 'preflop', a: 'call', label: 'Call, Preflop' } as Step,
    { k: 'pos', v: ['SB'] },
  ];
  const parts = pathParts(steps);
  assert.deepEqual(parts.map((p) => [p.kind, p.indices]), [['node', [0, 1]], ['step', [2]], ['step', [3]]]);
  // a pot node with a spot step after it
  assert.deepEqual(pathParts([POT, BTN, { k: 'next', street: 'flop', a: 'bet', label: 'Bet' } as Step]).map((p) => p.kind), ['node', 'step']);
});
