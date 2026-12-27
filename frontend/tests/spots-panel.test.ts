/**
 * The Spots panel's model (lib/spots/panel.ts, docs/specs/MODERN-UI.md "Spots" › "Panel"): the row
 * kinds and their default blocks, the head per kind, the queries each part reads, the tabs, the
 * bet sizes (buckets under 5% merged, the break-even only where it isn't clearly met), the panel's
 * own chips. The trees are the columns' design numbers (BTN vs BB, SRP, 2,141 hands) cut down; the
 * rest is made up. Our own rules, not checked against Hand2Note.
 * Run: cd frontend && npx tsx --test tests/spots-panel.test.ts
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { LineRate, SpotKeys, SpotNode, SpotSize, SpotTreeResponse } from '../src/lib/focus/types';
import type { ReportQuery, Step } from '../src/lib/reports/types';
import { buildColumns, underId, type ColumnItem, type SpotColumns, type SpotPath } from '../src/lib/spots/columns';
import {
  OTHER_SIZES, betLineCaption, betNode, betSizeRow, decisionPath, defaultTab, endsOnLine, headMoney, linesQuery, mergeSmallSizes, narrowWith,
  narrowWithout, panelHead, panelKind, panelTabs, parentItem, pathQuery, rateBlock, rowVerb, selectionStreet, showBreakEven, shownSplit,
  shownTab, splitGroups, unreadable,
} from '../src/lib/spots/panel';

// ── fixtures ──────────────────────────────────────────────────────────────────────────────────

type PotStep = Extract<Step, { k: 'pot' }>;

function node(id: string, parent: string | null, dim: SpotNode['dim'], key: string, keys: SpotKeys, hands: number, ev: number, steps: Step[] | null, over: Partial<SpotNode> = {}): SpotNode {
  return {
    id, parent, dim, key, keys, group: null, label: key, title: key, steps, hands, share: hands / 224_620,
    bb100: ev - 2, bb100_se: 5, bb100_ci: [ev - 12, ev + 8], ev_bb100: ev, ev_se: 5, ev_ci: [ev - 10, ev + 10],
    contribution_bb100: null, contribution_se: null, contribution_ci: null,
    actions: [], norm: null, gain_bb100: null, gain_se: null, gain_ci: null, rate: null, first: null,
    ...over,
  };
}

function tree(view: 'pot' | 'start', nodes: SpotNode[], total: number, dims: SpotTreeResponse['dims']): SpotTreeResponse {
  return {
    view, dims, session_type: 'cash', total_hands: total, bb100: null, bb100_se: null, bb100_ci: null, ev_bb100: -2.03, ev_se: 1, ev_ci: null,
    unstored_hands: 0, norm_source: 'none', norm: null, cohort: null, ignored_steps: [], blocked_steps: [],
    rules: { ci_z: 1.96, stack_cuts: [], min_player_hands: 0, min_node_hands: 0, min_players: 0, min_coverage: 0, min_gain_hands: 0 },
    nodes, overlaps: [],
  };
}

const SRP = 'single_raised';
const pot = (extra: Partial<PotStep> = {}): PotStep => ({ k: 'pot', v: [SRP], ...extra });
const sline = (street: 'preflop' | 'flop', ...v: string[]): Step => ({ k: 'sline', street, v });
const rate = (hits: number, opps: number, of: string, who: 'you' | 'they', field: number | null = null): LineRate => ({
  hits, opps, pct: (hits / opps) * 100, ci: null, of, who,
  field: field === null ? null : { hits: 0, opps: 0, pct: field, ci: null, coverage: 0.9 },
});

const LEAF_ID = `${SRP}/raiser/ip/BTN_vs_BB`;
const LEAF_KEYS: SpotKeys = { pot: SRP, role: 'raiser', place: 'ip', pair: 'BTN_vs_BB' };
const LEAF_STEPS: Step[] = [pot({ role: 'raiser', place: 'ip', players: 'heads_up', opp: ['BB'] }), { k: 'pos', v: ['BTN'] }];

function potTree(): SpotTreeResponse {
  const leaf = node(LEAF_ID, `${SRP}/raiser/ip`, 'pair', 'BTN_vs_BB', LEAF_KEYS, 2141, 6.26, LEAF_STEPS, {
    label: 'BTN vs BB', norm: { ev_bb100: 4.1, se: 1, ci: [2, 6], hands: 9000, coverage: 1, source: 'pool' },
  });
  const other = node(`${SRP}/other`, SRP, 'role', 'other', { pot: SRP, role: 'other' }, 900, -1, null, { label: 'Other' });
  return tree('pot', [
    node('no_flop', null, 'pot', 'no_flop', { pot: 'no_flop' }, 199_012, -6.78, [pot({ v: ['no_flop'] })], { label: 'No flop' }),
    node(SRP, null, 'pot', SRP, { pot: SRP }, 3041, 4, [pot()], { label: 'Single-raised pot' }),
    node(`${SRP}/raiser`, SRP, 'role', 'raiser', { pot: SRP, role: 'raiser' }, 2141, 6.26, [pot({ role: 'raiser' })], { label: 'As raiser' }),
    node(`${SRP}/raiser/ip`, `${SRP}/raiser`, 'place', 'ip', { pot: SRP, role: 'raiser', place: 'ip' }, 2141, 6.26, [pot({ role: 'raiser', place: 'ip' })], { label: 'In position' }),
    leaf,
    other,
  ], 224_620, ['role', 'place', 'pair']);
}

const fk = (first: string, line?: string): SpotKeys => ({ ...LEAF_KEYS, flop_first: first, ...(line ? { flop_line: line } : {}) });
const g = (key: string, hands: number, ev: number, r: LineRate | null): SpotNode =>
  node(`${LEAF_ID}/${key}`, LEAF_ID, 'flop_first', key, fk(key), hands, ev, [...LEAF_STEPS, sline('flop', `${key}*`)], { rate: r });
const l = (group: string, key: string, hands: number, r: LineRate | null, steps?: Step[]): SpotNode =>
  node(`${LEAF_ID}/${group}/${key}`, `${LEAF_ID}/${group}`, 'flop_line', key, fk(group, key), hands, 0, steps ?? [...LEAF_STEPS, sline('flop', key)], { rate: r });

const FLOP: SpotNode[] = [
  g('xB', 1368, 28.0, rate(1368, 2005, 'x', 'you', 64)),
  l('xB', 'xBc', 622, rate(622, 1368, 'xB', 'they', 41)),
  l('xB', 'xBf', 578, rate(578, 1368, 'xB', 'they', 48)),
  l('xB', 'xBrF', 100, rate(100, 165, 'xBr', 'you')),
  l('xB', 'xBrR', 65, rate(65, 165, 'xBr', 'you')),
  l('xB', 'more', 3, null, [...LEAF_STEPS, sline('flop', 'xBrRc', 'xBrRf')]),
  g('xX', 637, -50.5, rate(637, 2005, 'x', 'you')),
  l('xX', 'xX', 637, rate(637, 2005, 'x', 'you')),
  g('bC', 38, -28.9, rate(38, 135, 'b', 'you')),
  l('bC', 'bC', 38, rate(38, 135, 'b', 'you')),
  g('bR', 98, 136.7, rate(98, 135, 'b', 'you')),
  l('bR', 'bRc', 60, rate(60, 98, 'bR', 'they')),
  l('bR', 'bRf', 38, rate(38, 98, 'bR', 'they')),
];

const flopStreet: SpotTreeResponse = { ...tree('pot', FLOP, 224_620, ['role', 'place', 'pair']), under: LEAF_KEYS };

function build(path: SpotPath): SpotColumns {
  return buildColumns({
    path, pot: { data: potTree() },
    street: (u) => (underId(u) === underId(LEAF_KEYS) ? { data: flopStreet } : undefined),
  });
}

const faced = (a: string): Step => ({ k: 'faced', street: 'preflop', a } as Step);
const PRE_KEYS: SpotKeys = { spot: 'open_raise', pos: 'BB', raiser: 'BTN' };
const PRE_STEPS: Step[] = [faced('open_raise'), { k: 'pos', v: ['BB'] }, { k: 'raiser', v: ['BTN'] }];
const PRE_ID = 'open_raise/BB/BTN';

function buildPreflop(path: SpotPath): SpotColumns {
  const start = tree('start', [
    node('open_raise', null, 'spot', 'open_raise', { spot: 'open_raise' }, 500, -40, [faced('open_raise')], { group: 'one_raiser', label: 'Open Raise' }),
    node('open_raise/BB', 'open_raise', 'pos', 'BB', { spot: 'open_raise', pos: 'BB' }, 500, -40, PRE_STEPS.slice(0, 2), { label: 'BB' }),
    node(PRE_ID, 'open_raise/BB', 'raiser', 'BTN', PRE_KEYS, 500, -40, PRE_STEPS, { label: 'vs BTN' }),
  ], 1600, ['pos', 'raiser']);
  const pk = (first: string, line?: string): SpotKeys => ({ ...PRE_KEYS, preflop_first: first, ...(line ? { preflop_line: line } : {}) });
  const pre = { ...tree('start', [
    node(`${PRE_ID}/F`, PRE_ID, 'preflop_first', 'F', pk('F'), 300, -100, [...PRE_STEPS, sline('preflop', 'F*')], { rate: rate(300, 500, '', 'you', 55) }),
    node(`${PRE_ID}/F/F`, `${PRE_ID}/F`, 'preflop_line', 'F', pk('F', 'F'), 300, -100, [...PRE_STEPS, sline('preflop', 'F')]),
    node(`${PRE_ID}/R`, PRE_ID, 'preflop_first', 'R', pk('R'), 200, 40, [...PRE_STEPS, sline('preflop', 'R*')], { rate: rate(200, 500, '', 'you', 20) }),
    node(`${PRE_ID}/R/Rc`, `${PRE_ID}/R`, 'preflop_line', 'Rc', pk('R', 'Rc'), 120, 0, [...PRE_STEPS, sline('preflop', 'Rc')], { rate: rate(120, 200, 'R', 'they', 50) }),
    node(`${PRE_ID}/R/Rf`, `${PRE_ID}/R`, 'preflop_line', 'Rf', pk('R', 'Rf'), 80, 0, [...PRE_STEPS, sline('preflop', 'Rf')], { rate: rate(80, 200, 'R', 'they', 45) }),
  ], 1600, ['pos', 'raiser']), under: PRE_KEYS };
  return buildColumns({
    path, pot: { data: potTree() }, start: { data: start },
    street: (u) => (underId(u) === underId(PRE_KEYS) ? { data: pre } : undefined),
  });
}

const potPath = (...steps: Step[]): SpotPath => ({ branch: 'pot', steps });
const Q: ReportQuery = { workspace_id: 1, chain: [{ k: 'date', from: '2026-01-01', to: '2026-11-12' } as Step] };

function size(bucket: string, share: number, fold: [number, number] | null, required: [number, number] | null, ci: [number, number] | null = null): SpotSize {
  return {
    bucket, label: bucket, count: Math.round(share * 10), share, required_fold: required,
    fold: fold && { hits: fold[0], opps: fold[1], pct: (fold[0] / fold[1]) * 100, ci },
    field_fold: fold && { hits: fold[0] + 5, opps: fold[1] + 10, pct: ((fold[0] + 5) / (fold[1] + 10)) * 100, ci: null },
  };
}

// ── kinds ─────────────────────────────────────────────────────────────────────────────────────

test('kinds: root, level, your postflop bet, another move, an answer, merged lines, Other', () => {
  assert.equal(panelKind(build({ branch: null, steps: [] }).selection), 'root');
  assert.equal(panelKind(build(potPath(...LEAF_STEPS)).selection), 'level');
  const bet = build(potPath(...LEAF_STEPS, sline('flop', 'xB*'))).selection;
  assert.equal(bet.item?.kind, 'move');
  assert.equal(panelKind(bet), 'bet');
  assert.equal(selectionStreet(bet), 'flop');
  // a raise facing a bet is a bet of yours too
  assert.equal(panelKind(build(potPath(...LEAF_STEPS, sline('flop', 'bR*'))).selection), 'bet');
  // a check (drawn as its one line) and a call carry no sizes: the head only
  assert.equal(panelKind(build(potPath(...LEAF_STEPS, sline('flop', 'xX'))).selection), 'move');
  assert.equal(panelKind(build(potPath(...LEAF_STEPS, sline('flop', 'bC'))).selection), 'move');
  const answer = build(potPath(...LEAF_STEPS, sline('flop', 'xBc'))).selection;
  assert.equal(answer.item?.kind, 'answer');
  assert.equal(panelKind(answer), 'answer');
  // your raise after their raise: its own line's sizes
  const reraise = build(potPath(...LEAF_STEPS, sline('flop', 'xBrR'))).selection;
  assert.equal(reraise.item?.yours, true);
  assert.equal(panelKind(reraise), 'bet');
  // the summed "their raise" row (two lines) holds no node: its rate, no sizes
  const summed = build(potPath(...LEAF_STEPS, sline('flop', 'xBr*'))).selection;
  assert.equal(summed.item?.summed, true);
  assert.equal(panelKind(summed), 'answer');
  assert.equal(selectionStreet(summed), 'flop');
  const more = build(potPath(...LEAF_STEPS, sline('flop', 'xBrRc', 'xBrRf'))).selection;
  assert.equal(more.item?.kind, 'more');
  assert.equal(panelKind(more), 'rest');
});

test('kinds: the preflop branch: a situation is a level, your move a preflop decision, their answer an answer', () => {
  assert.equal(panelKind(buildPreflop({ branch: 'start', steps: [faced('open_raise')] }).selection), 'level');
  const move = buildPreflop({ branch: 'start', steps: [...PRE_STEPS, sline('preflop', 'R*')] });
  assert.equal(panelKind(move.selection), 'preflop');
  assert.equal(rowVerb(move.selection.item), 'raise');
  // a fold drawn as its one line is still the decision
  const fold = buildPreflop({ branch: 'start', steps: [...PRE_STEPS, sline('preflop', 'F')] });
  assert.equal(panelKind(fold.selection), 'preflop');
  assert.equal(rowVerb(fold.selection.item), 'fold');
  assert.equal(panelKind(buildPreflop({ branch: 'start', steps: [...PRE_STEPS, sline('preflop', 'Rc')] }).selection), 'answer');
  // the decision's parent: the matchup row the move sits under
  assert.equal(parentItem(move)?.id, PRE_ID);
  assert.equal(parentItem(buildPreflop({ branch: null, steps: [] })), null);
});

test('decisionPath: a preflop move reads its decision, without the preflop line; later steps stay', () => {
  const path: SpotPath = { branch: 'start', steps: [...PRE_STEPS, sline('preflop', 'R*')] };
  assert.deepEqual(decisionPath(path), { branch: 'start', steps: PRE_STEPS });
  const flop = potPath(...LEAF_STEPS, sline('flop', 'xB*'));
  assert.deepEqual(decisionPath(flop), flop);
});

test('an Other with no chain is unreadable: no tabs, nothing asked', () => {
  const m = build(potPath(pot()));
  const other = m.columns[2].sections.flatMap((s) => s.items).find((i) => i.kind === 'other') as ColumnItem;
  const sel = { path: other.path, item: other, node: other.node };
  assert.equal(unreadable(sel), true);
  assert.deepEqual(panelTabs(panelKind(sel), sel), []);
  assert.equal(unreadable(m.selection), false);
});

// ── tabs ──────────────────────────────────────────────────────────────────────────────────────

test('tabs: Range, Stats, Graph; no Range on merged lines; none open by default (a preflop grid costs a request per decision); closing sticks', () => {
  const lvl = build(potPath(...LEAF_STEPS)).selection;
  assert.deepEqual(panelTabs('level', lvl), ['range', 'stats', 'graph']);
  assert.deepEqual(panelTabs('rest', lvl), ['stats', 'graph']);
  assert.equal(defaultTab('preflop'), null);
  assert.equal(defaultTab('bet'), null);
  assert.equal(shownTab(null, 'bet', lvl), null);
  assert.equal(shownTab(null, 'preflop', lvl), null);
  assert.equal(shownTab('range', 'preflop', lvl), 'range');
  assert.equal(shownTab('stats', 'preflop', lvl), 'stats');
  assert.equal(shownTab('none', 'preflop', lvl), null);
  // a picked tab the row doesn't offer falls back
  assert.equal(shownTab('range', 'rest', lvl), null);
});

// ── queries ───────────────────────────────────────────────────────────────────────────────────

test('queries: the bar\'s query, then the path, then the chips; Your bet over the steps before the node', () => {
  const m = build(potPath(...LEAF_STEPS, sline('flop', 'xB*')));
  const chip: Step = { k: 'positions', v: ['BTN'] } as unknown as Step;
  assert.deepEqual(pathQuery(Q, m.selection.path, [chip]).chain, [...Q.chain, ...LEAF_STEPS, sline('flop', 'xB*'), chip]);
  assert.deepEqual(linesQuery(Q, m).chain, Q.chain);
  assert.deepEqual(betNode(m.selection)?.keys, fk('xB'));
});

test('endsOnLine: a line of the map leaves out the Decisions splits; a level or a chain past it keeps them', () => {
  assert.equal(endsOnLine({ steps: [...LEAF_STEPS, sline('flop', 'xB*')] }), true);
  assert.equal(endsOnLine({ steps: LEAF_STEPS }), false);
  const next: Step = { k: 'next', street: 'flop', a: 'bet' } as unknown as Step;
  assert.equal(endsOnLine({ steps: [...LEAF_STEPS, sline('flop', 'xB'), next] }), false);
  const onLine = splitGroups({ steps: [...LEAF_STEPS, sline('flop', 'xB*')] });
  assert.ok(!onLine.flatMap((x) => x.types).includes('next_actions'));
  const atLevel = splitGroups({ steps: LEAF_STEPS });
  assert.equal(atLevel[0].types[0], 'next_actions');
  assert.equal(shownSplit(null, atLevel), 'next_actions');
  assert.equal(shownSplit('faced_next', onLine), onLine[0].types[0]);
  assert.equal(shownSplit('positions', onLine), 'positions');
});

// ── chips ─────────────────────────────────────────────────────────────────────────────────────

test('chips: a plain step of a kind replaces it, a spot step appends; removing a spot step takes the later spot steps', () => {
  const posA = { k: 'positions', v: ['BTN'] } as unknown as Step;
  const posB = { k: 'positions', v: ['CO'] } as unknown as Step;
  const hvFlop = { k: 'hv', street: 'flop', cats: ['top_pair'] } as unknown as Step;
  const hvTurn = { k: 'hv', street: 'turn', cats: ['three_kind'] } as unknown as Step;
  const next1 = { k: 'next', street: 'flop', a: 'bet' } as unknown as Step;
  const next2 = { k: 'next', street: 'turn', a: 'bet' } as unknown as Step;
  let n = narrowWith([], posA);
  n = narrowWith(n, posB);
  assert.deepEqual(n, [posB]);
  n = narrowWith(narrowWith(n, hvFlop), hvTurn);
  assert.deepEqual(n, [posB, hvFlop, hvTurn]);
  n = narrowWith(narrowWith(n, next1), next2);
  assert.equal(n.length, 5);
  assert.deepEqual(narrowWithout(n, 3), [posB, hvFlop, hvTurn]);
  assert.deepEqual(narrowWithout(n, 0), [hvFlop, hvTurn, next1, next2]);
  assert.deepEqual(narrowWithout(n, 9), n);
});

// ── the head ──────────────────────────────────────────────────────────────────────────────────

test('head of your flop bet: the matchup above, the words, hands and rate with the field, money muted', () => {
  const head = panelHead(build(potPath(...LEAF_STEPS, sline('flop', 'xB*'))).selection);
  assert.equal(head.title, 'Flop: they check, you bet');
  assert.equal(head.context, 'SRP · Raiser · IP · BTN vs BB');
  assert.equal(head.letters, 'x·B');
  assert.equal(head.hands, '1,368');
  assert.equal(head.rate, 'you: 68% after their check · field 64%');
  assert.equal(head.rateField, true);
  assert.equal(head.rateThin, false);
  assert.ok(head.money);
  assert.equal(head.money.ev, 'EV +383 bb (+28.0 bb/100)');
  assert.equal(head.money.tone, 'muted');
  assert.equal(head.moneyNote, 'Money follows the hands you chose for each action, not the action’s value.');
});

test('head of a level: its name, the field\'s bb/100, actual won, money toned by its interval', () => {
  const head = panelHead(build(potPath(...LEAF_STEPS)).selection);
  assert.equal(head.title, 'BTN vs BB');
  assert.equal(head.context, 'SRP · Raiser · IP');
  assert.equal(head.hands, '2,141');
  assert.equal(head.rate, null);
  assert.ok(head.money);
  assert.equal(head.money.ev, 'EV +134 bb (+6.3 bb/100)');
  // the interval [-3.74, 16.26] holds 0: muted
  assert.equal(head.money.tone, 'muted');
  assert.equal(head.money.field, 'field +4.1 bb/100');
  assert.equal(head.money.actual, 'actual +91 bb');
  assert.equal(head.moneyNote, null);
  const vs = panelHead(build(potPath(...LEAF_STEPS)).selection, { vsFold: { value: 19.81 } });
  assert.equal(vs.vsFold, 'vs fold +19.81 bb/100');
});

test('head of an answer: no money, the note why; a summed row has no field', () => {
  const head = panelHead(build(potPath(...LEAF_STEPS, sline('flop', 'xBc'))).selection);
  assert.equal(head.title, 'Flop: they check, you bet, they call');
  assert.equal(head.money, null);
  assert.equal(head.moneyNote, 'Money: on your decision row. A line’s money depends on how it ended.');
  assert.equal(head.rate, 'they called 45% of your bets · field 41%');
  const summed = panelHead(build(potPath(...LEAF_STEPS, sline('flop', 'xBr*'))).selection);
  assert.equal(summed.rateField, false);
  assert.ok(summed.rate && !summed.rate.includes('field'));
});

test('head of the root and of a path past the map', () => {
  const root = panelHead(build({ branch: null, steps: [] }).selection, { total: { hands: 224_620, ev_bb100: -2.03 } });
  assert.equal(root.title, 'All hands');
  assert.equal(root.context, null);
  assert.equal(root.hands, '224,620');
  assert.ok(root.money?.ev.startsWith('EV −4,560 bb') || root.money?.ev.startsWith('EV -4,560 bb'));
  const next: Step = { k: 'next', street: 'flop', a: 'bet', label: 'Flop: bet' } as unknown as Step;
  const sel = { path: potPath(...LEAF_STEPS, sline('flop', 'xB'), next), item: null, node: null };
  const loading = panelHead(sel);
  assert.equal(loading.hands, null);
  const read = panelHead(sel, { spot: { hands: 400, stats: [
    { id: 'ev_bb100', value: 12.5 }, { id: 'stat_value', value: 61.2 }, { id: 'ap_bbh', value: 0.42 },
  ] as never } });
  assert.equal(read.hands, '400');
  assert.equal(read.money?.ev, 'EV +50 bb (+12.5 bb/100)');
  assert.equal(read.decision, 'taken 61.2% · Action Profit +0.42 bb per decision');
});

test('headMoney: under 50 hands the money says nothing; 50 shows it', () => {
  const f = { hands: 49, ev_bb100: 30, ev_ci: [10, 50] as [number, number], bb100: 25, norm: null };
  assert.equal(headMoney(f, false)?.ev, 'EV — (under 50 hands)');
  assert.equal(headMoney(f, false)?.tone, 'muted');
  const fifty = headMoney({ ...f, hands: 50 }, false);
  assert.equal(fifty?.ev, 'EV +15 bb (+30.0 bb/100)');
  assert.equal(fifty?.tone, 'pos');
  assert.equal(headMoney({ ...f, ev_bb100: null }, false), null);
});

test('rateBlock: their rate against the field, the sample; thin under 200 decisions; none on a summed row', () => {
  const m = build(potPath(...LEAF_STEPS, sline('flop', 'xBc')));
  const r = rateBlock(m.selection.item as ColumnItem);
  assert.ok(r);
  assert.equal(r.value, '45%');
  assert.equal(r.field, '41%');
  assert.equal(r.sample, '622 of 1,368');
  assert.equal(r.thin, false);
  assert.equal(r.coverage, '90%');
  const thin = rateBlock({ key: 'bRc', summed: false, rate: rate(60, 199, 'bR', 'they', 50) });
  assert.equal(thin?.thin, true);
  assert.equal(rateBlock({ key: 'bRc', summed: false, rate: rate(60, 200, 'bR', 'they') })?.thin, false);
  assert.equal(rateBlock({ key: 'xBr', summed: true, rate: rate(165, 1368, 'xB', 'they', 12) })?.field, null);
  assert.equal(rateBlock({ key: 'x', summed: false, rate: null }), null);
});

// ── bet sizes ─────────────────────────────────────────────────────────────────────────────────

test('sizes: small to large, buckets under 5% merge into "Other sizes" at the end, counts and folds summed, no break-even', () => {
  const sizes = [
    size('b25_40', 38, [40, 100], null), size('b40_60', 27, [44, 100], null), size('b60_80', 14, [47, 100], null),
    size('b80_110', 9, [49, 100], [44, 52]), size('b110_150', 4.9, [3, 10], [52, 60]), size('b150', 3, [2, 6], [60, 70]),
    size('b200', 4.1, [1, 4], [66, 75]),
  ];
  const out = mergeSmallSizes(sizes);
  assert.deepEqual(out.map((s) => s.bucket), ['b25_40', 'b40_60', 'b60_80', 'b80_110', OTHER_SIZES]);
  const other = out[4];
  assert.equal(other.label, 'Other sizes');
  assert.ok(Math.abs((other.share as number) - 12) < 1e-9);
  assert.equal(other.count, sizes.slice(4).reduce((s, x) => s + x.count, 0));
  assert.deepEqual([other.fold?.hits, other.fold?.opps], [6, 20]);
  assert.equal(other.required_fold, null);
  // exactly 5% stays; one small bucket alone merges too
  assert.equal(mergeSmallSizes([size('a', 95, null, null), size('b', 5, null, null)]).length, 2);
  assert.deepEqual(mergeSmallSizes([size('a', 96, null, null), size('b', 4, null, null)]).map((s) => s.bucket), ['a', OTHER_SIZES]);
  // the backend's order is large to small: the table reads small to large (a bigger bet needs more folds)
  const desc = [size('big', 30, null, [60, 70]), size('mid', 30, null, [40, 45]), size('small', 40, null, [20, 25])];
  assert.deepEqual(mergeSmallSizes(desc).map((s) => s.bucket), ['small', 'mid', 'big']);
});

test('sizes: a preflop raise\'s two units merge each on its own', () => {
  const sizes = [
    size('pre_raise_2x', 80, null, null), size('pre_raise_4x', 3, null, null), size('pre_raise_5x', 2, null, null),
    size('pre_raise_2bb', 90, null, null), size('pre_raise_6bb', 4, null, null), size('pre_raise_8bb', 1, null, null),
  ];
  const out = mergeSmallSizes(sizes);
  assert.deepEqual(out.map((s) => s.bucket), ['pre_raise_2x', `${OTHER_SIZES}_prev`, 'pre_raise_2bb', `${OTHER_SIZES}_bb`]);
  assert.deepEqual(out.map((s) => betSizeRow(s).unit), ['prev', 'prev', 'bb', 'bb']);
  assert.equal(betSizeRow(size('b25_40', 38, null, null)).unit, null);
});

test('break-even: shown below or touching the band, hidden when clearly met, thin or unknown', () => {
  // fold 30-40% against a 44-52% band: short
  assert.equal(showBreakEven(size('x', 10, [35, 100], [44, 52], [30, 40])), true);
  // touching
  assert.equal(showBreakEven(size('x', 10, [48, 100], [44, 52], [40, 50])), true);
  // clearly over
  assert.equal(showBreakEven(size('x', 10, [60, 100], [44, 52], [55, 65])), false);
  // the point over the band, only the interval's tail inside it: met (the turn's Overbet: 65% against 52-61%)
  assert.equal(showBreakEven(size('x', 10, [65, 100], [52, 61], [50, 78])), false);
  // too few bets to say
  assert.equal(showBreakEven(size('x', 10, [5, 10], [44, 52], [20, 80])), false);
  assert.equal(showBreakEven(size('x', 10, [35, 100], null, [30, 40])), false);
  const row = betSizeRow(size('b80_110', 9, [47, 100], [44, 52], [40, 54]));
  assert.equal(row.breakEven, '44–52%');
  assert.equal(row.reading, 'close');
  assert.equal(row.fold, '47%');
  assert.equal(row.share, '9%');
  assert.equal(betSizeRow(size('b80_110', 9, [35, 100], [44, 52], [30, 40])).reading, 'short');
  assert.equal(betSizeRow(size('b25_40', 38, [60, 100], [20, 30], [55, 65])).breakEven, null);
});

test('betLineCaption: everyone folded, the field beside it where read', () => {
  assert.equal(betLineCaption({ hits: 423, opps: 1000, pct: 42.3, field: { hits: 0, opps: 0, pct: 47.6, ci: null, coverage: 1 } }), 'everyone folded 42% · field 48%');
  assert.equal(betLineCaption({ hits: 0, opps: 0, pct: null, field: null }), 'everyone folded —');
});

test('stepsSaveBlock: nothing to save at the root, too many steps, a full workspace', async () => {
  const { stepsSaveBlock } = await import('../src/lib/spots/saved');
  const { SAVED_SPOT_LIMITS } = await import('../src/lib/spots/types');
  assert.equal(stepsSaveBlock(0, { spots: [] }), 'Pick a spot first.');
  assert.equal(stepsSaveBlock(3, { spots: [] }), null);
  assert.ok(stepsSaveBlock(SAVED_SPOT_LIMITS.MAX_STEPS + 1, { spots: [] }));
  const full = { spots: Array.from({ length: SAVED_SPOT_LIMITS.MAX_SPOTS }, () => ({}) as never) };
  assert.ok(stepsSaveBlock(3, full));
});
