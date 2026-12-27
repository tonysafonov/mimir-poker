/**
 * The pure models of the Spots tab's views: hand groups (lib/reports/hand-groups.ts), the lines of a
 * spot (lib/focus/lines.ts) and the spot tree's rows (lib/spots/tree.ts). Thresholds and
 * rules here are ours: not checked against Hand2Note.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { ActionItem } from '../src/lib/api';
import { installLocale } from '../src/lib/i18n';
import ru from '../src/lib/i18n/ru';
import { stepLabel } from '../src/lib/reports/steps';
import type { Frequency, SpotLine, SpotLinesResponse, SpotNode, SpotSize } from '../src/lib/focus/types';
import {
  actionLine, fieldView, foldReading, frequencyView, lineView, LINE_MIN_SAMPLE, nodeLines, percentBand, sizesByUnit, sizeView,
} from '../src/lib/focus/lines';
import {
  decisionSteps, groupHandsParams, groupSplitType, HAND_GROUP_LINES_READ, HAND_GROUP_LIST_SIZE, HAND_GROUP_MIN_HANDS, handGroups, handLine, handsByLine,
  narrowedGroupStep,
} from '../src/lib/reports/hand-groups';
import type { ReportQuery, SplitRow, Step } from '../src/lib/reports/types';
import {
  buildTree, dimChoices, dimsKey, findBranch, groupRow, parseStoredDims, withoutEcho, pickDims, spotTreeCompareQuery, spotTreeQuery, totalRow, treeBlockerIndex, visibleEntries,
} from '../src/lib/spots/tree.ts';

// ── hand groups ────────────────────────────────────────────────────────────────────────────

const facedOpen: Step = { k: 'faced', street: 'preflop', a: 'open_raise', label: 'Open Raise' };

test('a page ending on what he faced offers his actions as steps', () => {
  const chain: Step[] = [facedOpen, { k: 'pos', v: ['BB'] }, { k: 'raiser', v: ['CO'] }];
  assert.deepEqual(decisionSteps(chain, 'villain'), [
    { k: 'next', street: 'preflop', a: 'call', label: 'Call' },
    { k: 'next', street: 'preflop', a: 'raise', label: 'Raise' },
  ]);
});

test('no decision to offer: his own first action, a decision already picked, or no faced step', () => {
  assert.deepEqual(decisionSteps([{ k: 'faced', street: 'preflop', a: 'unopened' }], 'villain'), []);
  assert.deepEqual(decisionSteps([facedOpen], 'hero_raise'), []);
  assert.deepEqual(decisionSteps([facedOpen, { k: 'next', street: 'preflop', a: 'call' }], 'villain'), []);
  assert.deepEqual(decisionSteps([{ k: 'pos', v: ['BB'] }], 'villain'), []);
});

test('a group of hole cards opens inside the selection already there', () => {
  const group: Step = { k: 'cells', v: ['A2s', 'A3s', 'AKs'] };
  const own: Step = { k: 'cells', v: ['AKs', 'QQ'], label: 'My hands' };
  assert.deepEqual(narrowedGroupStep([own], group), { k: 'cells', v: ['AKs'], label: 'My hands' });
  assert.deepEqual(narrowedGroupStep([], group), group);
  const flop: Step = { k: 'hv', street: 'flop', cats: ['top_pair'] };
  assert.deepEqual(narrowedGroupStep([own], flop), flop);
});

function row(key: string, hands: number, ap: number | null, extra: Partial<SplitRow> = {}): SplitRow {
  return {
    key,
    caption: key,
    filter: { k: 'cells', v: ['AA'] },
    values: { hands, ap_bbh: ap, ap_n: ap === null ? 0 : hands, ev_bb100: 1 },
    ...extra,
  };
}

test('group report: preflop holdings, or the made hand of a street', () => {
  assert.equal(groupSplitType('preflop', 'river'), 'preflop_category');
  assert.equal(groupSplitType('made', 'flop'), 'flop_hand');
  assert.equal(groupSplitType('made', 'turn'), 'turn_hand');
  assert.equal(groupSplitType('made', 'river'), 'river_hand');
});

test('groups: best first above the line, the ones under 0 below it, closest to 0 first', () => {
  const g = handGroups([row('a', 100, -0.2), row('b', 100, 0.5), row('c', 100, -1), row('d', 100, 0.1)], 'hero_raise');
  assert.equal(g.state, 'rated');
  assert.deepEqual(g.above.map((x) => x.key), ['b', 'd']);
  assert.deepEqual(g.below.map((x) => x.key), ['a', 'c']);
});

test('groups: 0 is as good as folding, so it stays above the line', () => {
  const g = handGroups([row('a', 100, 0), row('b', 100, -0.01)], 'hero_call');
  assert.deepEqual(g.above.map((x) => x.key), ['a']);
  assert.deepEqual(g.below.map((x) => x.key), ['b']);
});

test('groups: under the sample rule hidden and counted, at the rule listed', () => {
  const g = handGroups([row('a', HAND_GROUP_MIN_HANDS, 1), row('b', HAND_GROUP_MIN_HANDS - 1, 5), row('c', 1, -9)], 'hero_bet');
  assert.deepEqual(g.above.map((x) => x.key), ['a']);
  assert.deepEqual(g.below, []);
  assert.deepEqual(g.hidden, { groups: 2, hands: HAND_GROUP_MIN_HANDS });
});

test('groups: share is of every group, the hidden ones too', () => {
  const g = handGroups([row('a', 75, 1), row('b', 25, 1)], 'hero_bet', 50);
  assert.equal(g.total_hands, 100);
  assert.equal(g.above[0].share, 0.75);
});

test('groups: no Action Profit anywhere: no line, by hands', () => {
  const g = handGroups([row('a', 50, null), row('b', 90, null)], 'plain');
  assert.equal(g.state, 'none');
  assert.deepEqual(g.above.map((x) => x.key), ['b', 'a']);
  assert.deepEqual(g.below, []);
});

test('groups: a fold has nothing to set against folding, whatever its values', () => {
  const g = handGroups([row('a', 50, 0), row('b', 90, 0)], 'hero_fold');
  assert.equal(g.state, 'fold');
  assert.deepEqual(g.above.map((x) => x.key), ['b', 'a']);
});

test('groups: a row without Action Profit in a rated report is neither above nor below', () => {
  const g = handGroups([row('a', 50, null), row('b', 90, -1)], 'hero_mixed');
  assert.deepEqual(g.unrated.map((x) => x.key), ['a']);
  assert.deepEqual(g.below.map((x) => x.key), ['b']);
});

test('groups: empty report', () => {
  const g = handGroups([], undefined);
  assert.equal(g.state, 'none');
  assert.equal(g.total_hands, 0);
  assert.deepEqual(g.hidden, { groups: 0, hands: 0 });
});

test('group names: words first, the short name kept beside them', () => {
  const [pre] = handGroups([row('TT-AA', 100, 1, { caption: 'TT-AA' })], 'hero_raise').above;
  assert.equal(pre.name, 'Big pairs');
  assert.equal(pre.caption, 'TT-AA');
  assert.equal(pre.value_key, null);

  const hv = row('top_pair', 100, 1, { caption: 'Top pair', filter: { k: 'hv', street: 'flop', cats: ['top_pair'] } });
  const [made] = handGroups([hv], 'hero_bet').above;
  assert.equal(made.name, 'Top pair with any kicker');
  assert.equal(made.caption, 'Top pair');
  assert.equal(made.value_key, 'top_pair');
});

test('preflop notation describes the shape and keeps the exact filter for a narrower range', () => {
  const filter: Step = { k: 'cells', v: ['42o', 'J9o'], label: '42o, J9o' };
  const [group] = handGroups([row('42o-J9o', 40, null, { filter })], 'plain').above;
  assert.equal(group.name, 'Offsuit one-gappers');
  assert.equal(group.caption, '42o-J9o');
  assert.deepEqual(group.step, filter);
  assert.equal(stepLabel(group.step), '42o, J9o');
});

test('preflop captions in words translate on the row and the chip, saved notation stays literal', () => {
  installLocale('ru', ru);
  try {
    const filter: Step = { k: 'cells', v: ['AKs', 'KQs'], label: 'Suited broadways' };
    const [group] = handGroups([row('Suited broadways', 40, null, { filter })], 'plain').above;
    assert.equal(group.name, 'Одномастный бродвей');
    assert.equal(group.caption, group.name);
    assert.equal(stepLabel(group.step), group.name);
    assert.equal(stepLabel({ k: 'cells', v: ['99', 'TT'], label: '99-TT' }), '99-TT');
    assert.equal(stepLabel({ k: 'cells', v: ['AA'], label: 'Hands' }), 'Hands');
  } finally {
    installLocale('en', {});
  }
});

test('group names: an unknown name stays as the report gives it', () => {
  const [g] = handGroups([row('new', 100, 1, { caption: 'New Group' })], 'hero_raise').above;
  assert.equal(g.name, 'New Group');
});

test('group hands: the page chain plus the group, latest first, with the target', () => {
  const step: Step = { k: 'cells', v: ['AA'] };
  const chain: Step[] = [{ k: 'row', key: 'P01' }];
  const p = groupHandsParams({ workspace_id: 1, player_id: 7, session_type: 'tournament', chain }, step);
  assert.deepEqual(p.chain, [...chain, step]);
  assert.equal(p.player_id, 7);
  assert.equal(p.session_type, 'tournament');
  assert.equal(p.per_page, HAND_GROUP_LINES_READ);
  assert.equal(p.sort, 'played_at');
  assert.equal(p.order, 'desc');
});

// ── hands by line ──────────────────────────────────────────────────────────────────────────

const hero = (a: string): ActionItem => ({ a, h: true });
const villain = (a: string): ActionItem => ({ a, h: false });

function hand(id: string, preflop: string, flop = '', turn = '', river = '') {
  const items = (s: string) => [...s].map(hero);
  return {
    id,
    preflop_actions: [villain('R'), ...items(preflop)],
    flop_actions: items(flop),
    turn_actions: items(turn),
    river_actions: items(river),
  };
}

test('line: the player\'s actions only, street by street, in words', () => {
  assert.deepEqual(handLine(hand('1', 'C', 'XC', '', 'F')), { key: 'C|XC||F', label: 'Call / Check, Call / Fold' });
});

test('line: a hand without his action', () => {
  assert.equal(handLine(hand('1', '')).label, 'No action');
});

test('hands by line: commonest line first, latest hands of each', () => {
  const lines = handsByLine([hand('1', 'F'), hand('2', 'C'), hand('3', 'C'), hand('4', 'C')], 10);
  assert.deepEqual(lines.map((l) => [l.label, l.count, l.hands.map((h) => h.id)]), [
    ['Call', 3, ['2', '3', '4']],
    ['Fold', 1, ['1']],
  ]);
});

test('hands by line: the limit goes round the lines, so a rare line still gets a hand', () => {
  const hands = [
    ...Array.from({ length: 20 }, (_, i) => hand(`c${i}`, 'C')),
    ...Array.from({ length: 5 }, (_, i) => hand(`r${i}`, 'R')),
    hand('f', 'F'),
  ];
  const lines = handsByLine(hands, 5);
  assert.deepEqual(lines.map((l) => [l.key.split('|')[0], l.hands.length]), [['C', 2], ['R', 2], ['F', 1]]);
});

test('hands by line: default ten, never by loss', () => {
  const hands = Array.from({ length: 30 }, (_, i) => ({ ...hand(`h${i}`, 'C'), won_bb: -i }));
  const [line] = handsByLine(hands);
  assert.equal(line.hands.length, HAND_GROUP_LIST_SIZE);
  assert.equal(line.hands[0].id, 'h0');
  assert.equal(line.count, 30);
});

test('hands by line: fewer hands than the limit, and none', () => {
  assert.equal(handsByLine([hand('1', 'C')]).flatMap((l) => l.hands).length, 1);
  assert.deepEqual(handsByLine([]), []);
});

// ── lines of a spot ────────────────────────────────────────────────────────────────────────

function freq(over: Partial<Frequency> = {}): Frequency {
  return { hits: 30, opps: 100, pct: 30, ci: [21.5, 40], ...over };
}

function size(over: Partial<SpotSize> = {}): SpotSize {
  return {
    bucket: 'b1', label: '33%', count: 100, share: 40, required_fold: [24, 26], fold: freq(), field_fold: freq({ pct: 28 }), ...over,
  };
}

function line(over: Partial<SpotLine> = {}): SpotLine {
  return {
    ...freq(), key: 'cbet', label: 'C-Bet', street: 'flop', sized: 'bet', field: null, vs_me: null, steps: null, sizes: [size()], ...over,
  };
}

test('percent band reads with "to"', () => {
  assert.equal(percentBand([21.5, 40]), '22% to 40%');
  assert.equal(percentBand(null), null);
});

test('frequency: value, band, sample; no sample shows no number', () => {
  assert.deepEqual(frequencyView(freq()), { text: '30.0%', band: '22% to 40%', sample: '30 of 100', thin: false });
  assert.equal(frequencyView(freq({ pct: null, ci: null, hits: 0, opps: 0 }))?.text, '--');
  assert.equal(frequencyView(null), null);
});

test('frequency: thin under the sample rule, not at it', () => {
  assert.equal(frequencyView(freq({ opps: LINE_MIN_SAMPLE - 1 }))?.thin, true);
  assert.equal(frequencyView(freq({ opps: LINE_MIN_SAMPLE }))?.thin, false);
});

test('field: says its source and its coverage, and no hits count (it is standardised)', () => {
  const view = fieldView({ ...freq({ hits: 300, opps: 1000 }), coverage: 0.85 });
  assert.equal(view?.sample, '1,000 samples');
  assert.match(view?.hint ?? '', /85%/);
  assert.match(view?.hint ?? '', /not a target/);
  assert.equal(fieldView(null), null);
});

test('fold reading: clear of the band on either side, inside when they touch', () => {
  assert.equal(foldReading(freq({ ci: [30, 40] }), [20, 25]), 'above');
  assert.equal(foldReading(freq({ ci: [10, 15] }), [20, 25]), 'below');
  assert.equal(foldReading(freq({ ci: [24, 40] }), [20, 25]), 'inside');
  assert.equal(foldReading(freq({ ci: [10, 20] }), [20, 25]), 'inside');
});

test('fold reading: thin says nothing, a missing side is no reading', () => {
  assert.equal(foldReading(freq({ opps: LINE_MIN_SAMPLE - 1, ci: [30, 40] }), [20, 25]), 'thin');
  assert.equal(foldReading(freq({ ci: null }), [20, 25]), 'thin');
  assert.equal(foldReading(null, [20, 25]), 'none');
  assert.equal(foldReading(freq(), null), 'none');
  assert.equal(foldReading(freq({ pct: null }), [20, 25]), 'none');
});

test('size: a bet line reads what his bets get, an answer line what he gives', () => {
  const above = size({ fold: freq({ ci: [30, 40] }) });
  assert.match(sizeView(above, 'bet').words, /more folds than the bet needs/);
  assert.match(sizeView(above, 'answer').words, /more than a bluff of this size needs/);
});

test('size: numbers as text, no required band shown as none', () => {
  const view = sizeView(size({ required_fold: null, share: null }), 'bet');
  assert.equal(view.required, null);
  assert.equal(view.share, '--');
  assert.equal(view.reading, 'none');
  assert.equal(view.words, '');
});

test('line: a size table only on a sized line, with its own captions', () => {
  assert.equal(lineView(line()).captions?.fold, 'Got folds');
  assert.equal(lineView(line({ sized: 'answer' })).captions?.fold, 'Folded');
  const plain = lineView(line({ sized: null }));
  assert.equal(plain.captions, null);
  assert.deepEqual(plain.sizes, []);
  assert.equal(plain.street, 'Flop');
});

test('node lines: the request\'s, else what the tree came with', () => {
  const action = { ...freq(), key: 'fold', label: 'Fold', street: 'preflop' as const, field: null };
  const empty: SpotLinesResponse = { view: 'start', node: {}, hands: 0, lines: [], sizes_capped: false, ignored_steps: [], blocked_steps: [] };
  assert.deepEqual(nodeLines({ actions: [action] }, undefined), [actionLine(action)]);
  assert.deepEqual(nodeLines({ actions: [action] }, empty), [actionLine(action)]);
  const lines = [line()];
  assert.equal(nodeLines({ actions: [action] }, { ...empty, lines })[0].key, 'cbet');
});

// ── spot tree ──────────────────────────────────────────────────────────────────────────────

const CI_Z = 2;

function node(id: string, over: Partial<SpotNode> = {}): SpotNode {
  const parts = id.split('/');
  const key = parts[parts.length - 1];
  return {
    id,
    parent: parts.length > 1 ? parts.slice(0, -1).join('/') : null,
    dim: parts.length > 1 ? 'pos' : 'spot',
    key,
    keys: { spot: parts[0] },
    group: null,
    label: key,
    title: key,
    steps: [],
    hands: 100,
    share: 0.1,
    bb100: 0,
    bb100_se: 1,
    bb100_ci: [-2, 2],
    ev_bb100: 10,
    ev_se: 3,
    ev_ci: [4, 16],
    contribution_bb100: 1,
    contribution_se: 4,
    contribution_ci: [-7, 9],
    actions: [],
    norm: null,
    gain_bb100: null,
    gain_se: null,
    gain_ci: null,
    ...over,
  };
}

test('tree: one filter step that points at a decision blocks it; plain steps do not', () => {
  assert.equal(treeBlockerIndex([{ k: 'pos', v: ['BB'] }, { k: 'stakes', v: ['$1/$2'] }]), -1);
  assert.equal(treeBlockerIndex([{ k: 'pot', v: ['three_bet'] }]), -1);
  assert.equal(treeBlockerIndex([{ k: 'pos', v: ['BB'] }, { k: 'row', key: 'P01' }, { k: 'betsize', bucket: 'x' }]), 1);
  assert.equal(treeBlockerIndex([{ k: 'faced', street: 'preflop', a: 'open_raise' }]), 0);
});

test('tree request: no dims by default, so the format\'s default applies', () => {
  const q = { workspace_id: 1, chain: [] };
  assert.deepEqual(spotTreeQuery(q, 'start').queryKey[2], { workspace_id: 1, chain: [], view: 'start' });
  assert.deepEqual(spotTreeQuery(q, 'pot', ['role']).queryKey[2], { workspace_id: 1, chain: [], view: 'pot', dims: ['role'] });
  assert.equal(spotTreeQuery(q, 'start').queryKey[1], 'spots-tree');
});

test('levels: each view has its own; the table\'s make-up is cash only', () => {
  assert.deepEqual(dimChoices('start', 'cash'), ['pos', 'raiser', 'stack', 'vs']);
  assert.deepEqual(dimChoices('pot', 'cash'), ['role', 'place', 'pair', 'stack', 'vs']);
  assert.deepEqual(dimChoices('start', 'tournament'), ['pos', 'raiser', 'stack']);
});

test('levels: kept in the order picked, repeated or foreign ones dropped', () => {
  assert.deepEqual(pickDims(['stack', 'pos', 'stack', 'role'], dimChoices('start', 'cash')), ['stack', 'pos']);
});

test('stored levels: per view and format; bad values read as none', () => {
  const key = dimsKey('start', 'tournament');
  assert.deepEqual(parseStoredDims(JSON.stringify({ [key]: ['stack', 'vs', 'nope'] })), { [key]: ['stack'] });
  assert.deepEqual(parseStoredDims('not json'), {});
  assert.deepEqual(parseStoredDims(null), {});
  assert.deepEqual(parseStoredDims('[1]'), {});
  assert.deepEqual(parseStoredDims(JSON.stringify({ [key]: 'stack' })), {});
});

test('tree: rows of a display group sit under one summed row', () => {
  const tree = buildTree([
    node('open_raise', { group: 'one_raiser', hands: 300 }),
    node('open_raise_allin', { group: 'one_raiser', hands: 100 }),
    node('open_raise/BB'),
  ], CI_Z);
  assert.equal(tree.length, 1);
  assert.equal(tree[0].id, 'group:one_raiser');
  assert.equal(tree[0].node, null);
  assert.deepEqual(tree[0].children.map((c) => c.id), ['open_raise', 'open_raise_allin']);
  assert.deepEqual(tree[0].children[0].children.map((c) => c.id), ['open_raise/BB']);
});

test('tree: a comparison reaches every row of a node, at any depth, and never a summed group', () => {
  const compareOf = (n: SpotNode) => ({ source: 'Past', hint: null, value: n.hands, ci: null, hands: null, change: null });
  const tree = buildTree([
    node('open_raise', { group: 'one_raiser', hands: 300 }),
    node('open_raise_allin', { group: 'one_raiser', hands: 100 }),
    node('open_raise/BB', { hands: 50 }),
  ], CI_Z, compareOf);
  assert.equal(tree[0].row.compare, null);
  assert.equal(tree[0].children[0].row.compare?.value, 300);
  assert.equal(tree[0].children[0].children[0].row.compare?.value, 50);
});

test('tree: the comparison asks the shown levels, over plain steps, without the field', () => {
  const q = { workspace_id: 1, chain: [{ k: 'pos', v: ['BTN'] }, { k: 'row', key: 'cbet' }] } as ReportQuery;
  const { queryKey } = spotTreeCompareQuery(q, 'pot', ['role']);
  assert.equal(queryKey[1], 'spots-tree-compare');
  assert.deepEqual(queryKey[2], { workspace_id: 1, chain: [{ k: 'pos', v: ['BTN'] }], view: 'pot', dims: ['role'], field: false });
});

test('tree: regulars ride on the tree\'s own request', () => {
  const q = { workspace_id: 1, chain: [] } as ReportQuery;
  assert.deepEqual(spotTreeQuery(q, 'start', undefined, true).queryKey[2], { workspace_id: 1, chain: [], view: 'start', norm: {} });
});

test('tree: a group with one row stays that row', () => {
  const tree = buildTree([node('unopened', { group: 'unopened' })], CI_Z);
  assert.equal(tree[0].id, 'unopened');
  assert.ok(tree[0].node);
});

test('tree: the pot view has no groups', () => {
  assert.deepEqual(buildTree([node('limped'), node('three_bet', { hands: 500 })], CI_Z).map((b) => b.id), ['three_bet', 'limped']);
});

test('tree: Other is always there and always last, whatever its hands', () => {
  const tree = buildTree([
    node('other', { group: 'other', hands: 9000 }),
    node('unopened', { group: 'unopened', hands: 10 }),
    node('open_raise', { group: 'one_raiser', hands: 50 }),
  ], CI_Z);
  assert.deepEqual(tree.map((b) => b.id), ['open_raise', 'unopened', 'other']);
});

test('group row: hands, share and contribution add up, EV is the average by hands', () => {
  const r = groupRow('one_raiser', [
    node('a', { hands: 300, share: 0.3, ev_bb100: 10, ev_se: 4, contribution_bb100: 3, contribution_se: 3 }),
    node('b', { hands: 100, share: 0.1, ev_bb100: -10, ev_se: 8, contribution_bb100: -1, contribution_se: 4 }),
  ], CI_Z);
  assert.equal(r.hands, 400);
  assert.ok(Math.abs((r.share ?? 0) - 0.4) < 1e-9);
  assert.equal(r.ev_bb100, 5);
  assert.equal(r.contribution_bb100, 2);
  // sqrt(3^2 + 2^2) x 2 for the EV, sqrt(3^2 + 4^2) x 2 for the contribution
  const evMargin = 2 * Math.hypot(3, 2);
  assert.ok(Math.abs((r.ev_ci?.[1] ?? 0) - (5 + evMargin)) < 1e-9);
  assert.deepEqual(r.contribution_ci, [-8, 12]);
});

test('group row: a row without EV or an interval does not void the rest', () => {
  const r = groupRow('limped', [
    node('a', { hands: 100, ev_bb100: 4, ev_se: 2 }),
    node('b', { hands: 1, ev_bb100: null, ev_se: null, contribution_se: null }),
  ], CI_Z);
  assert.equal(r.ev_bb100, 4);
  assert.deepEqual(r.ev_ci, [0, 8]);
});

test('group row: no EV at all', () => {
  const r = groupRow('limped', [node('a', { ev_bb100: null, ev_se: null, contribution_se: null })], CI_Z);
  assert.equal(r.ev_bb100, null);
  assert.equal(r.ev_ci, null);
  assert.equal(r.contribution_ci, null);
});

test('visible rows: only under open parents, with their depth', () => {
  const tree = buildTree([node('a'), node('a/b'), node('a/b/c'), node('d')], CI_Z);
  assert.deepEqual(visibleEntries(tree, new Set()).map((e) => e.branch.id), ['a', 'd']);
  const open = visibleEntries(tree, new Set(['a', 'a/b']));
  assert.deepEqual(open.map((e) => [e.branch.id, e.depth, e.expanded]), [
    ['a', 0, true], ['a/b', 1, true], ['a/b/c', 2, false], ['d', 0, false],
  ]);
});

test('visible rows: closing a parent hides what stays open under it', () => {
  const tree = buildTree([node('a'), node('a/b'), node('a/b/c')], CI_Z);
  assert.deepEqual(visibleEntries(tree, new Set(['a/b'])).map((e) => e.branch.id), ['a']);
});

test('total row: what the rows add up to', () => {
  const r = totalRow({ total_hands: 1000, ev_bb100: -2, ev_ci: [-5, 1] });
  assert.equal(r.share, 1);
  assert.equal(r.contribution_bb100, -2);
  assert.deepEqual(r.contribution_ci, [-5, 1]);
});

test('tree: a group is not named like its first row (no "Unopened › Unopened")', () => {
  const tree = buildTree([node('unopened', { group: 'unopened', label: 'Unopened' }), node('posted_blind', { group: 'unopened', label: 'Posted Blind' })], CI_Z);
  assert.equal(tree[0].id, 'group:unopened');
  assert.equal(tree[0].row.name, 'Nobody in front');
  assert.deepEqual(tree[0].children.map((b) => b.row.name), ['Unopened', 'Posted Blind']);
});

test('tree: plain words that only repeat the name are left out', () => {
  assert.equal(withoutEcho({ ...totalRow({ total_hands: 1, ev_bb100: 0, ev_ci: null }), name: 'Single-raised pot', plain: 'Single-raised pot' }).plain, '');
  assert.equal(withoutEcho({ ...totalRow({ total_hands: 1, ev_bb100: 0, ev_ci: null }), name: 'As raiser', plain: 'Single-raised pot, you made the last raise' }).plain, 'Single-raised pot, you made the last raise');
});

test('tree: a branch is found at any depth', () => {
  const tree = buildTree([node('a'), node('a/b'), node('a/b/c'), node('d')], CI_Z);
  assert.equal(findBranch(tree, 'a/b/c')?.id, 'a/b/c');
  assert.deepEqual(findBranch(tree, 'a')?.children.map((b) => b.id), ['a/b']);
  assert.equal(findBranch(tree, 'zz'), undefined);
});

test('shares are of the spot\'s hands; the hands in no group are counted, not dropped', () => {
  // 317 known holdings among 622 hands
  const g = handGroups([row('a', 109, null), row('b', 67, null), row('c', 141, null)], 'plain', HAND_GROUP_MIN_HANDS, 622);
  assert.equal(g.total_hands, 317);
  assert.equal(g.outside, 305);
  assert.equal(g.share_base, 622);
  assert.equal(g.above.find((x) => x.key === 'a')?.share, 109 / 622);
  // without the spot's count: of the hands in every group, nothing outside
  const plain = handGroups([row('a', 50, null), row('b', 50, null)], 'plain');
  assert.equal(plain.outside, 0);
  assert.equal(plain.above[0].share, 0.5);
});

test('size: a used size never reads 0%; opens and re-raises have separate units', () => {
  assert.equal(sizeView(size({ count: 1, share: 0.3 }), 'bet').share, '<1%');
  assert.equal(sizeView(size({ count: 0, share: 0 }), 'bet').share, '0%');
  const groups = sizesByUnit([
    { bucket: 'pre_reraise_1_2x' }, { bucket: 'pre_reraise_2_3x' }, { bucket: 'pre_open_25_3bb' }, { bucket: 'pre_open_gt_3bb' },
  ]);
  assert.deepEqual(groups.map((g) => [g.unit, g.sizes.length]), [['prev', 2], ['bb', 2]]);
  assert.deepEqual(sizesByUnit([{ bucket: 'bet_gt_150' }, { bucket: 'bet_le_35' }]).map((g) => g.unit), [null]);
});
