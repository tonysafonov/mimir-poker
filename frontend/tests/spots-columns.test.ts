/**
 * The Spots columns (lib/spots/columns.ts, docs/specs/MODERN-UI.md "Spots" › "Columns"): the two
 * branches, the Matchup column, the street and answer columns, the one-line collapse, the fixed
 * order, map-anchored chains, the stale-path fallback. The numbers are the design's (BTN vs BB in a
 * single-raised pot, 2,141 hands); the rest is made up to add up. Our own rules, not checked
 * against Hand2Note.
 * Run: cd frontend && npx tsx --test tests/spots-columns.test.ts
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { LineRate, SpotKeys, SpotNode, SpotTreeResponse } from '../src/lib/focus/types';
import type { Step } from '../src/lib/reports/types';
import {
  FLOP_POTS_STEP, buildColumns, evBb, groupOf, isFlopPots, levelRank, pathStreets, potOfPreflopLine, readPath, underId,
  type ColumnItem, type SpotColumn, type SpotColumns, type SpotPath, type Source,
} from '../src/lib/spots/columns';

// ── fixtures ──────────────────────────────────────────────────────────────────────────────────

type PotStep = Extract<Step, { k: 'pot' }>;

function node(id: string, parent: string | null, dim: SpotNode['dim'], key: string, keys: SpotKeys, hands: number, ev: number, steps: Step[] | null, over: Partial<SpotNode> = {}): SpotNode {
  return {
    id, parent, dim, key, keys, group: null, label: key, title: key, steps, hands, share: hands / 224_620,
    bb100: ev - 2, bb100_se: 5, bb100_ci: [ev - 12, ev + 8], ev_bb100: ev, ev_se: 5, ev_ci: [ev - 10, ev + 10],
    contribution_bb100: (hands / 224_620) * ev, contribution_se: 0.01, contribution_ci: null,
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
const HU = (opp: string): Partial<PotStep> => ({ players: 'heads_up', opp: [opp as 'BB'] });

/** A leaf of Role › Place › Positions under SRP. */
function leaf(role: 'raiser' | 'caller', place: 'ip' | 'oop', pair: string, hands: number, ev: number): SpotNode {
  const [own, opp] = pair.split('_vs_');
  const steps: Step[] = pair === 'multiway'
    ? [pot({ role, place, players: 'multiway' })]
    : [pot({ role, place, ...HU(opp) }), { k: 'pos', v: [own as 'BTN'] }];
  return node(`${SRP}/${role}/${place}/${pair}`, `${SRP}/${role}/${place}`, 'pair', pair, { pot: SRP, role, place, pair }, hands, ev, steps, { label: pair === 'multiway' ? 'Multiway' : pair.replace('_vs_', ' vs ') });
}

const LEAVES = [
  leaf('raiser', 'ip', 'BTN_vs_BB', 2141, 6.26),
  leaf('raiser', 'ip', 'CO_vs_BB', 1630, 12.88),
  leaf('raiser', 'ip', 'multiway', 904, -9.73),
  leaf('raiser', 'oop', 'SB_vs_BB', 2000, -5),
  leaf('caller', 'oop', 'BB_vs_BTN', 8000, -20),
  leaf('caller', 'ip', 'BTN_vs_CO', 2359, 30),
];

/** An upper level: hands and EV rolled up from the nodes under it, so every section adds up. */
function rolled(id: string, parent: string | null, dim: SpotNode['dim'], key: string, keys: SpotKeys, under: SpotNode[], steps: Step[] | null, label: string): SpotNode {
  const hands = under.reduce((s, n) => s + n.hands, 0);
  const ev = under.reduce((s, n) => s + n.hands * (n.ev_bb100 as number), 0) / hands;
  return node(id, parent, dim, key, keys, hands, ev, steps, { label });
}

function srpTree(leaves: SpotNode[] = LEAVES): SpotNode[] {
  const by = (role: string, place?: string) => leaves.filter((l) => l.keys.role === role && (!place || l.keys.place === place));
  const raiserIp = rolled(`${SRP}/raiser/ip`, `${SRP}/raiser`, 'place', 'ip', { pot: SRP, role: 'raiser', place: 'ip' }, by('raiser', 'ip'), [pot({ role: 'raiser', place: 'ip' })], 'In position');
  const raiserOop = rolled(`${SRP}/raiser/oop`, `${SRP}/raiser`, 'place', 'oop', { pot: SRP, role: 'raiser', place: 'oop' }, by('raiser', 'oop'), [pot({ role: 'raiser', place: 'oop' })], 'Out of position');
  const callerOop = rolled(`${SRP}/caller/oop`, `${SRP}/caller`, 'place', 'oop', { pot: SRP, role: 'caller', place: 'oop' }, by('caller', 'oop'), [pot({ role: 'caller', place: 'oop' })], 'Out of position');
  const callerIp = rolled(`${SRP}/caller/ip`, `${SRP}/caller`, 'place', 'ip', { pot: SRP, role: 'caller', place: 'ip' }, by('caller', 'ip'), [pot({ role: 'caller', place: 'ip' })], 'In position');
  const raiser = rolled(`${SRP}/raiser`, SRP, 'role', 'raiser', { pot: SRP, role: 'raiser' }, by('raiser'), [pot({ role: 'raiser' })], 'As raiser');
  const caller = rolled(`${SRP}/caller`, SRP, 'role', 'caller', { pot: SRP, role: 'caller' }, by('caller'), [pot({ role: 'caller' })], 'As caller');
  const other = node(`${SRP}/other`, SRP, 'role', 'other', { pot: SRP, role: 'other' }, 2000, -1, null, { label: 'Other' });
  const top = rolled(SRP, null, 'pot', SRP, { pot: SRP }, [...leaves, other], [pot()], 'Single-raised pot');
  return [top, raiser, raiserIp, ...by('raiser', 'ip'), raiserOop, ...by('raiser', 'oop'), caller, callerOop, ...by('caller', 'oop'), callerIp, ...by('caller', 'ip'), other];
}

/** The pot tree: 25,608 hands saw a flop, 199,012 didn't. */
function potTree(leaves?: SpotNode[]): SpotTreeResponse {
  return tree('pot', [
    node('no_flop', null, 'pot', 'no_flop', { pot: 'no_flop' }, 199_012, -6.78, [pot({ v: ['no_flop'] })], { label: 'No flop' }),
    node('limped', null, 'pot', 'limped', { pot: 'limped' }, 1951, 20.76, [pot({ v: ['limped'] })], { label: 'Limped pot' }),
    node('four_bet_plus', null, 'pot', 'four_bet_plus', { pot: 'four_bet_plus' }, 417, 242.69, [pot({ v: ['four_bet_plus'] })], { label: '4-bet+ pot' }),
    ...srpTree(leaves),
    node('three_bet', null, 'pot', 'three_bet', { pot: 'three_bet' }, 4206, 85.59, [pot({ v: ['three_bet'] })], { label: '3-bet pot' }),
  ], 224_620, ['role', 'place', 'pair']);
}

const LEAF_ID = `${SRP}/raiser/ip/BTN_vs_BB`;
const LEAF_KEYS: SpotKeys = { pot: SRP, role: 'raiser', place: 'ip', pair: 'BTN_vs_BB' };
const LEAF_STEPS: Step[] = [pot({ role: 'raiser', place: 'ip', ...HU('BB') }), { k: 'pos', v: ['BTN'] }];
const sline = (street: 'preflop' | 'flop' | 'turn' | 'river', ...v: string[]): Step => ({ k: 'sline', street, v });

const rate = (hits: number, opps: number, of: string, who: 'you' | 'they', field: number | null = null): LineRate => ({
  hits, opps, pct: (hits / opps) * 100, ci: null, of, who,
  field: field === null ? null : { hits: 0, opps: 0, pct: field, ci: null, coverage: 1 },
});

const fk = (first: string, line?: string): SpotKeys => ({ ...LEAF_KEYS, flop_first: first, ...(line ? { flop_line: line } : {}) });
const g = (key: string, hands: number, ev: number, r: LineRate | null): SpotNode =>
  node(`${LEAF_ID}/${key}`, LEAF_ID, 'flop_first', key, fk(key), hands, ev, [...LEAF_STEPS, sline('flop', `${key}*`)], { rate: r });
const l = (group: string, key: string, hands: number, r: LineRate | null, steps?: Step[]): SpotNode =>
  node(`${LEAF_ID}/${group}/${key}`, `${LEAF_ID}/${group}`, 'flop_line', key, fk(group, key), hands, 0, steps ?? [...LEAF_STEPS, sline('flop', key)], { rate: r });

/** The flop under BTN vs BB, as the design's mockup: 2,141 hands. */
const FLOP: SpotNode[] = [
  g('xB', 1368, 28.0, rate(1368, 2005, 'x', 'you', 64)),
  l('xB', 'xBc', 622, rate(622, 1368, 'xB', 'they', 41)),
  l('xB', 'xBf', 578, rate(578, 1368, 'xB', 'they', 48)),
  l('xB', 'xBrF', 100, rate(100, 165, 'xBr', 'you')),
  l('xB', 'xBrC', 65, rate(65, 165, 'xBr', 'you')),
  l('xB', 'more', 3, null, [...LEAF_STEPS, sline('flop', 'xBrRc', 'xBrRf')]),
  g('xX', 637, -50.5, rate(637, 2005, 'x', 'you')),
  l('xX', 'xX', 637, rate(637, 2005, 'x', 'you')),
  g('bF', 67, -35.8, rate(67, 135, 'b', 'you')),
  l('bF', 'bF', 67, rate(67, 135, 'b', 'you')),
  g('bC', 38, -28.9, rate(38, 135, 'b', 'you')),
  l('bC', 'bC', 38, rate(38, 135, 'b', 'you')),
  g('bR', 30, 136.7, rate(30, 135, 'b', 'you')),
  l('bR', 'bRc', 20, rate(20, 30, 'bR', 'they')),
  l('bR', 'bRf', 10, rate(10, 30, 'bR', 'they')),
  g('A', 1, 600, null),
];

const street = (nodes: SpotNode[], under: SpotKeys): SpotTreeResponse => ({ ...tree('pot', nodes, 224_620, ['role', 'place', 'pair']), under });

/** The turn under the flop's x·B·c. */
const TURN_UNDER: SpotKeys = { ...LEAF_KEYS, flop_line: 'xBc' };
const tk = (first: string): SpotKeys => ({ ...TURN_UNDER, turn_first: first });
const TURN: SpotNode[] = [
  node(`${LEAF_ID}/xB/xBc/xB`, `${LEAF_ID}/xB/xBc`, 'turn_first', 'xB', tk('xB'), 241, 78.8, [...LEAF_STEPS, sline('flop', 'xBc'), sline('turn', 'xB*')], { rate: rate(241, 477, 'x', 'you', 55) }),
  node(`${LEAF_ID}/xB/xBc/xX`, `${LEAF_ID}/xB/xBc`, 'turn_first', 'xX', tk('xX'), 236, -37.3, [...LEAF_STEPS, sline('flop', 'xBc'), sline('turn', 'xX*')]),
];

function sources(streets: Record<string, SpotTreeResponse> = {}): { pot: Source<SpotTreeResponse>; street: (u: SpotKeys) => Source<SpotTreeResponse> | undefined } {
  const all: Record<string, SpotTreeResponse> = { [underId(LEAF_KEYS)]: street(FLOP, LEAF_KEYS), [underId(TURN_UNDER)]: street(TURN, TURN_UNDER), ...streets };
  return { pot: { data: potTree() }, street: (u) => (all[underId(u)] ? { data: all[underId(u)] } : undefined) };
}

const build = (path: SpotPath, extra?: Partial<Parameters<typeof buildColumns>[0]>): SpotColumns => buildColumns({ path, ...sources(), ...extra });
const items = (c: SpotColumn): ColumnItem[] => c.sections.flatMap((s) => s.items);
const ids = (c: SpotColumn) => items(c).map((i) => i.id);
const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);
const potPath = (...steps: Step[]): SpotPath => ({ branch: 'pot', steps });

// ── the root and the levels ───────────────────────────────────────────────────────────────────

test('root: two entry points; the pots that saw a flop and No flop add up to all hands', () => {
  const { columns } = build({ branch: null, steps: [] });
  assert.equal(columns.length, 1);
  const root = columns[0];
  assert.deepEqual(ids(root), ['branch:start', 'branch:pot', 'no_flop']);
  const [start, pots, noFlop] = items(root);
  assert.equal(pots.hands, 25_608);
  assert.equal(noFlop.hands, 199_012);
  assert.equal(noFlop.kind, 'footer');
  assert.equal(noFlop.opens, false);
  assert.equal(pots.hands + noFlop.hands, root.total?.hands);
  assert.equal(start.opens, true);
  assert.equal(root.selected, null);
  assert.deepEqual(pots.path, { branch: 'pot', steps: [FLOP_POTS_STEP] });
  assert.ok(isFlopPots(FLOP_POTS_STEP));
});

test('pots: SRP, 3-bet, 4-bet+, Limped; they add up to the pots that saw a flop, money too', () => {
  const { columns } = build(potPath(FLOP_POTS_STEP));
  assert.equal(columns[0].selected, 'branch:pot');
  const pots = columns[1];
  assert.equal(pots.kind, 'pots');
  assert.deepEqual(ids(pots), [SRP, 'three_bet', 'four_bet_plus', 'limped']);
  assert.equal(sum(items(pots).map((i) => i.hands)), 25_608);
  const root = items(columns[0])[1];
  const rowsEv = sum(items(pots).map((i) => evBb(i.hands, i.ev_bb100) as number));
  assert.ok(Math.abs(rowsEv - (evBb(root.hands, root.ev_bb100) as number)) < 1e-6);
  assert.equal(Math.round((items(pots)[0].share as number) * 100), 74);
  assert.equal(pots.selected, null);
  assert.equal(columns.length, 2);
});

test('matchup: the last level gives the rows, the upper ones the heads, each section adds up', () => {
  const { columns } = build(potPath(pot()));
  const m = columns[2];
  assert.equal(m.kind, 'matchup');
  assert.equal(m.place, 'SRP');
  assert.equal(m.selected, null);
  assert.deepEqual(m.sections.map((s) => s.head), [
    'As raiser · In position', 'As raiser · Out of position', 'As caller · In position', 'As caller · Out of position', null,
  ]);
  const raiserIp = m.sections[0];
  assert.deepEqual(raiserIp.items.map((i) => i.label), ['CO vs BB', 'BTN vs BB', 'Multiway']);
  for (const s of m.sections) {
    assert.equal(sum(s.items.map((i) => i.hands)), s.hands, `hands of ${s.head}`);
    const ev = sum(s.items.map((i) => evBb(i.hands, i.ev_bb100) as number));
    assert.ok(Math.abs(ev - (evBb(s.hands, s.ev_bb100) as number)) < 1e-6, `EV of ${s.head}`);
  }
  assert.equal(sum(m.sections.map((s) => s.hands)), 19_034);
  // shares are of the top row: BTN vs BB is 11% of SRP
  assert.equal(Math.round((raiserIp.items[1].share as number) * 100), 11);
  // Other closes the column, without a next column
  const other = m.sections[4].items[0];
  assert.equal(other.kind, 'other');
  assert.equal(other.opens, false);
});

test('order is fixed: counts that change never move a row', () => {
  const swapped = LEAVES.map((n) => (n.key === 'CO_vs_BB' ? { ...n, hands: 10 } : n.key === 'BTN_vs_BB' ? { ...n, hands: 5000 } : n));
  const a = build(potPath(pot()));
  const b = buildColumns({ path: potPath(pot()), pot: { data: potTree(swapped) } });
  assert.deepEqual(ids(b.columns[2]), ids(a.columns[2]));
  assert.ok(levelRank('pair', 'multiway')[0] > levelRank('pair', 'BB_vs_BTN')[0]);
  assert.ok(levelRank('pot', 'single_raised')[0] < levelRank('pot', 'limped')[0]);
  assert.ok(levelRank('pos', 'other')[0] > levelRank('pos', 'BBHU')[0]);
});

// ── streets ───────────────────────────────────────────────────────────────────────────────────

test('flop, your move: x·B 1,368 + x·X 637 + b·F 67 + b·C 38 + b·R 30 + A 1 = 2,141, in sections', () => {
  const { columns, streets } = build(potPath(...LEAF_STEPS));
  assert.equal(columns[2].selected, LEAF_ID);
  const move = columns[3];
  assert.equal(move.kind, 'move');
  assert.equal(move.place, 'BTN vs BB');
  assert.deepEqual(streets.map(underId), [underId(LEAF_KEYS)]);
  assert.deepEqual(move.sections.map((s) => [s.head, s.hands]), [['After their check', 2005], ['Facing a bet', 135], ['All in', 1]]);
  assert.deepEqual(items(move).map((i) => [i.label, i.letters, i.hands]), [
    ['Bet', 'x·B', 1368], ['Check', 'x·X', 637], ['Fold', 'b·F', 67], ['Call', 'b·C', 38], ['Raise', 'b·R', 30], ['All in', 'A', 1],
  ]);
  assert.equal(sum(items(move).map((i) => i.hands)), 2141);
  assert.equal(move.total?.hands, 2141);
  // your moves carry money and their rate
  const bet = items(move)[0];
  assert.equal(bet.money, true);
  assert.equal(Math.round(bet.rate?.pct as number), 68);
  assert.equal(bet.rate?.field?.pct, 64);
});

test('one-line collapse: b·F ends the hand, b·C opens the turn, A is all in; x·B opens its answers', () => {
  const move = build(potPath(...LEAF_STEPS)).columns[3];
  const by = (label: string) => items(move).find((i) => i.label === label) as ColumnItem;
  assert.equal(by('Fold').end, 'folded');
  assert.equal(by('Fold').opens, false);
  assert.equal(by('Call').opens, true);
  assert.equal(by('Call').line?.key, 'bC');
  assert.deepEqual(by('Call').path.steps.at(-1), sline('flop', 'bC'));
  assert.equal(by('All in').end, 'allin');
  assert.equal(by('All in').opens, false);
  assert.equal(by('Bet').opens, true);
  assert.equal(by('Bet').line, null);
  assert.deepEqual(by('Bet').path.steps.at(-1), sline('flop', 'xB*'));
});

test('their answer: c 622 + f 578 + r 165 + other 3 = 1,368; no money; raise summed', () => {
  const { columns, selection } = build(potPath(...LEAF_STEPS, sline('flop', 'xB*')));
  assert.equal(columns[3].selected, `${LEAF_ID}/xB`);
  assert.equal(selection.item?.label, 'Bet');
  const answer = columns[4];
  assert.equal(answer.kind, 'answer');
  assert.equal(answer.money, false);
  assert.equal(answer.selected, null);
  assert.deepEqual(items(answer).map((i) => [i.label, i.hands]), [['call', 622], ['fold', 578], ['raise', 165], ['Other lines (2)', 3]]);
  assert.equal(sum(items(answer).map((i) => i.hands)), 1368);
  for (const i of items(answer)) assert.equal(i.money, false);
  const raise = items(answer)[2];
  assert.equal(raise.summed, true);
  assert.equal(raise.rate?.field, null);
  assert.equal(raise.rate?.who, 'they');
  assert.equal(Math.round(raise.rate?.pct as number), 12);
  assert.deepEqual(raise.members, [`${LEAF_ID}/xB/xBrF`, `${LEAF_ID}/xB/xBrC`]);
  assert.deepEqual(raise.path.steps.at(-1), sline('flop', 'xBr*'));
  assert.equal(items(answer)[1].end, 'won');
  assert.equal(items(answer)[3].opens, false);
  assert.equal(columns.length, 5);
});

test('their raise opens your answer: Fold, Call', () => {
  const { columns } = build(potPath(...LEAF_STEPS, sline('flop', 'xBr*')));
  assert.equal(columns[4].selected, `${LEAF_ID}/xB/xBr*`);
  const reply = columns[5];
  assert.equal(reply.kind, 'reply');
  assert.deepEqual(items(reply).map((i) => [i.label, i.hands, i.yours]), [['Fold', 100, true], ['Call', 65, true]]);
  assert.equal(sum(items(reply).map((i) => i.hands)), 165);
});

test('a line that goes on opens the next street under it', () => {
  const { columns, streets, selection } = build(potPath(...LEAF_STEPS, sline('flop', 'xBc')));
  assert.equal(columns[4].selected, `${LEAF_ID}/xB/xBc`);
  const turn = columns[5];
  assert.equal(turn.kind, 'move');
  assert.equal(turn.street, 'turn');
  assert.deepEqual(turn.under, TURN_UNDER);
  assert.deepEqual(streets.map(underId), [underId(LEAF_KEYS), underId(TURN_UNDER)]);
  assert.deepEqual(items(turn).map((i) => i.label), ['Bet', 'Check']);
  assert.deepEqual(selection.path, potPath(...LEAF_STEPS, sline('flop', 'xBc')));
  // the eager requests, before any answer: the same streets
  assert.deepEqual(pathStreets(potPath(...LEAF_STEPS, sline('flop', 'xBc')), ['role', 'place', 'pair']).map(underId), streets.map(underId));
});

test('merged lines: the path of "Other lines" selects that row', () => {
  const { columns } = build(potPath(...LEAF_STEPS, sline('flop', 'xBrRc', 'xBrRf')));
  assert.equal(columns[4].selected, `${LEAF_ID}/xB/more`);
  assert.equal(columns.length, 5);
});

test('a street still out: the column is there, loading, and ends the list', () => {
  const { columns } = buildColumns({ path: potPath(...LEAF_STEPS, sline('flop', 'xB*')), pot: { data: potTree() } });
  assert.equal(columns.length, 4);
  assert.equal(columns[3].status, 'loading');
  const failed = buildColumns({ path: potPath(...LEAF_STEPS), pot: { data: potTree() }, street: () => ({ error: new Error('timeout') }) });
  assert.equal(failed.columns[3].status, 'error');
});

// ── the path ──────────────────────────────────────────────────────────────────────────────────

test('stale path: a seat pair the scope dropped falls back to its pot', () => {
  const steps: Step[] = [pot({ role: 'raiser', place: 'ip', ...HU('BB') }), { k: 'pos', v: ['EP'] }];
  const { columns, cut, selection } = build(potPath(...steps));
  assert.equal(columns.length, 3);
  assert.equal(columns[1].selected, SRP);
  assert.equal(columns[2].selected, null);
  assert.equal(selection.item?.id, SRP);
  assert.ok(cut);
  assert.match(cut.missing, /EP vs BB/);
  assert.equal(cut.shown, 'Single-raised pot');
});

test('stale line: a group the flop no longer has cuts at the flop column', () => {
  const { columns, cut, selection } = build(potPath(...LEAF_STEPS, sline('flop', 'B*')));
  assert.equal(columns.length, 4);
  assert.equal(columns[3].selected, null);
  assert.equal(selection.item?.id, LEAF_ID);
  assert.match(cut?.missing ?? '', /Flop B/);
});

test('levels: a path read under fewer levels lands on the same seats', () => {
  // the tree asked without Place: the leaf has no place key
  const noPlace = LEAVES.filter((n) => n.keys.role === 'raiser' && n.keys.place === 'ip').map((n) => {
    const keys = { pot: SRP, role: 'raiser', pair: n.key };
    return { ...n, id: `${SRP}/raiser/${n.key}`, parent: `${SRP}/raiser`, keys, steps: n.steps };
  });
  const raiser = rolled(`${SRP}/raiser`, SRP, 'role', 'raiser', { pot: SRP, role: 'raiser' }, noPlace, [pot({ role: 'raiser' })], 'As raiser');
  const top = rolled(SRP, null, 'pot', SRP, { pot: SRP }, noPlace, [pot()], 'Single-raised pot');
  const t2 = tree('pot', [top, raiser, ...noPlace], 4675, ['role', 'pair']);
  const { columns, cut } = buildColumns({ path: potPath(...LEAF_STEPS), pot: { data: t2 } });
  assert.equal(cut, null);
  assert.equal(columns[2].selected, `${SRP}/raiser/BTN_vs_BB`);
  assert.deepEqual(columns[2].sections.map((s) => s.head), ['As raiser']);
});

test('an upper level (a link\'s role) opens the matchup with its section in view', () => {
  const { columns, selection, cut } = build(potPath(pot({ role: 'caller' })));
  assert.equal(cut, null);
  assert.equal(columns[2].selected, null);
  assert.equal(columns[2].focus, `section:${SRP}/caller/ip`);
  assert.equal(selection.node?.id, `${SRP}/caller`);
});

test('readPath: map node, lines, and the chain past it', () => {
  const r = readPath(potPath({ k: 'hv', street: 'flop', cats: ['top_pair'] } as Step, ...LEAF_STEPS, sline('flop', 'xB*'), { k: 'faced', street: 'flop', a: 'call' } as Step));
  assert.equal(r.branch, 'pot');
  assert.deepEqual(r.keys, LEAF_KEYS);
  assert.deepEqual(r.lines, [{ street: 'flop', key: 'xB', values: ['xB*'], prefix: true }]);
  assert.equal(r.chain.length, 1);
  assert.equal(r.base.length, 1);
  assert.equal(readPath({ branch: 'start', steps: [] }).branch, 'start');
  assert.equal(groupOf('mxBrC'), 'mxB');
  assert.equal(groupOf('bC*'), 'bC');
  assert.equal(groupOf('A'), 'A');
});

test('pathStreets: none above the leaves, one per open street, none for No flop', () => {
  const dims = ['role', 'place', 'pair'] as const;
  assert.deepEqual(pathStreets(potPath(pot({ role: 'raiser' })), dims), []);
  assert.deepEqual(pathStreets(potPath(...LEAF_STEPS), dims), [LEAF_KEYS]);
  assert.deepEqual(pathStreets(potPath(...LEAF_STEPS, sline('flop', 'xB*')), dims), [LEAF_KEYS]);
  assert.deepEqual(pathStreets(potPath(...LEAF_STEPS, sline('flop', 'xBf')), dims), [LEAF_KEYS]);
  assert.deepEqual(pathStreets(potPath(pot({ v: ['no_flop'] })), []), []);
  // levels changed since: the steps are no leaf of the new ones, nothing is asked early
  assert.deepEqual(pathStreets(potPath(...LEAF_STEPS), ['role', 'pair']), []);
});

// ── chains past the map ───────────────────────────────────────────────────────────────────────

test('a chain from a Stats link: map columns to the anchor, then Faced Next / Next Actions', () => {
  const faced: Step = { k: 'faced', street: 'flop', a: 'call' } as Step;
  const next: Step = { k: 'next', street: 'turn', a: 'bet' } as Step;
  const path = potPath(...LEAF_STEPS, sline('flop', 'xB*'), faced, next);
  const { columns, unmapped, selection } = build(path);
  // the map's own answer column after x·B gives way to the chain's columns
  assert.deepEqual(columns.map((c) => c.kind), ['root', 'pots', 'matchup', 'move', 'split', 'split', 'split']);
  assert.equal(columns[3].selected, `${LEAF_ID}/xB`);
  assert.deepEqual(columns.slice(4).map((c) => c.split?.type), ['faced_next', 'next_actions', 'faced_next']);
  assert.deepEqual(columns[4].split?.selected, faced);
  assert.deepEqual(columns[4].split?.chain, [...LEAF_STEPS, sline('flop', 'xB*')]);
  assert.deepEqual(columns[6].split?.chain, path.steps);
  assert.equal(columns[6].split?.selected, null);
  assert.deepEqual(unmapped, []);
  assert.deepEqual(selection.path.steps, path.steps);
});

test('a chain with no map node: the root, then the chain; a row step is a path-line part', () => {
  const row: Step = { k: 'row', key: 'cbet_flop' };
  const { columns, unmapped } = build({ branch: null, steps: [row] });
  assert.deepEqual(columns.map((c) => c.kind), ['root', 'split']);
  assert.equal(columns[1].split?.type, 'next_actions');
  assert.deepEqual(unmapped, [row]);
});

// ── the preflop branch ────────────────────────────────────────────────────────────────────────

test('the preflop branch: situations in action order and groups, the preflop stops with a link to the pot', () => {
  const faced = (a: string): Step => ({ k: 'faced', street: 'preflop', a } as Step);
  const s = (key: string, group: SpotNode['group'], hands: number) => node(key, null, 'spot', key, { spot: key }, hands, 0, [faced(key)], { group, label: key });
  const leafKeys: SpotKeys = { spot: 'open_raise', pos: 'BB', raiser: 'BTN' };
  const leafSteps: Step[] = [faced('open_raise'), { k: 'pos', v: ['BB'] }, { k: 'raiser', v: ['BTN'] }];
  const start = tree('start', [
    s('open_raise', 'one_raiser', 500),
    node('open_raise/BB', 'open_raise', 'pos', 'BB', { spot: 'open_raise', pos: 'BB' }, 500, 0, [faced('open_raise'), { k: 'pos', v: ['BB'] }], { label: 'BB' }),
    node('open_raise/BB/BTN', 'open_raise/BB', 'raiser', 'BTN', leafKeys, 500, 0, leafSteps, { label: 'vs BTN' }),
    s('unopened', 'unopened', 1000),
    s('one_limp', 'limped', 100),
  ], 1600, ['pos', 'raiser']);
  const pk = (first: string, line?: string): SpotKeys => ({ ...leafKeys, preflop_first: first, ...(line ? { preflop_line: line } : {}) });
  const id = 'open_raise/BB/BTN';
  const pre = { ...tree('start', [
    node(`${id}/F`, id, 'preflop_first', 'F', pk('F'), 300, -100, [...leafSteps, sline('preflop', 'F*')]),
    node(`${id}/F/F`, `${id}/F`, 'preflop_line', 'F', pk('F', 'F'), 300, -100, [...leafSteps, sline('preflop', 'F')]),
    node(`${id}/C`, id, 'preflop_first', 'C', pk('C'), 150, 10, [...leafSteps, sline('preflop', 'C*')]),
    node(`${id}/C/C`, `${id}/C`, 'preflop_line', 'C', pk('C', 'C'), 150, 10, [...leafSteps, sline('preflop', 'C')]),
    node(`${id}/R`, id, 'preflop_first', 'R', pk('R'), 50, 40, [...leafSteps, sline('preflop', 'R*')]),
    node(`${id}/R/Rc`, `${id}/R`, 'preflop_line', 'Rc', pk('R', 'Rc'), 20, 0, [...leafSteps, sline('preflop', 'Rc')]),
    node(`${id}/R/Rf`, `${id}/R`, 'preflop_line', 'Rf', pk('R', 'Rf'), 30, 0, [...leafSteps, sline('preflop', 'Rf')]),
  ], 1600, ['pos', 'raiser']), under: leafKeys };
  const { columns } = buildColumns({
    path: { branch: 'start', steps: [...leafSteps, sline('preflop', 'R*')] },
    pot: { data: potTree() }, start: { data: start },
    street: (u) => (underId(u) === underId(leafKeys) ? { data: pre } : undefined),
  });
  assert.deepEqual(columns.map((c) => c.kind), ['root', 'situations', 'matchup', 'move', 'answer']);
  assert.equal(columns[0].selected, 'branch:start');
  assert.deepEqual(columns[1].sections.map((x) => [x.head, x.items.map((i) => i.id)]), [
    ['Nobody in front', ['unopened']], ['Limped', ['one_limp']], ['One raiser', ['open_raise']],
  ]);
  assert.deepEqual(items(columns[3]).map((i) => i.label), ['Fold', 'Call', 'Raise']);
  assert.equal(columns[3].sections[0].head, null);
  // Call is its one line, which goes on to the flop: no next column here, a link to the pot
  const call = items(columns[3])[1];
  assert.equal(call.opens, false);
  // BB against one raiser, everyone else folded in front: the matchup is known (BB vs BTN, as caller, out of position)
  assert.deepEqual(call.pot, { branch: 'pot', steps: [
    { k: 'pot', v: ['single_raised'], role: 'caller', place: 'oop', players: 'heads_up', opp: ['BTN'] }, { k: 'pos', v: ['BB'] },
  ] });
  const answers = items(columns[4]);
  assert.deepEqual(answers.map((i) => i.label), ['call', 'fold']);
  assert.equal(answers[0].opens, false);
  assert.deepEqual(answers[0].pot, { branch: 'pot', steps: [
    { k: 'pot', v: ['three_bet'], role: 'raiser', place: 'oop', players: 'heads_up', opp: ['BTN'] }, { k: 'pos', v: ['BB'] },
  ] });
  assert.equal(answers[1].pot, null);
});

test('potOfPreflopLine: raises in front and in the line count the pot, the last raise the role', () => {
  const potOf = (spot: string, key: string) => potOfPreflopLine({ spot, pos: 'CO' }, key)?.steps[0];
  assert.deepEqual(potOf('unopened', 'Rc'), { k: 'pot', v: ['single_raised'], role: 'raiser' });
  assert.deepEqual(potOf('unopened', 'RrC'), { k: 'pot', v: ['three_bet'], role: 'caller' });
  assert.deepEqual(potOf('open_raise_3bet', 'C'), { k: 'pot', v: ['three_bet'], role: 'caller' });
  assert.deepEqual(potOf('open_raise', 'RrRc'), { k: 'pot', v: ['four_bet_plus'], role: 'raiser' });
  assert.deepEqual(potOf('one_limp', 'X'), { k: 'pot', v: ['limped'] });
  assert.equal(potOfPreflopLine({ spot: 'open_raise' }, 'F'), null);
  assert.equal(potOfPreflopLine({ spot: 'unopened' }, 'Rf'), null);
});

test('potOfPreflopLine: the matchup where only one opponent can be left; base and stack go along', () => {
  const pos = (v: string): Step => ({ k: 'pos', v: [v] } as Step);
  // BB against one raiser: heads-up, out of position (SB raised: BB is in position)
  assert.deepEqual(potOfPreflopLine({ spot: 'open_raise', pos: 'BB', raiser: 'BTN' }, 'C')?.steps, [
    { k: 'pot', v: ['single_raised'], role: 'caller', place: 'oop', players: 'heads_up', opp: ['BTN'] }, pos('BB'),
  ]);
  assert.deepEqual(potOfPreflopLine({ spot: 'open_raise', pos: 'BB', raiser: 'SB' }, 'C')?.steps?.[0], {
    k: 'pot', v: ['single_raised'], role: 'caller', place: 'ip', players: 'heads_up', opp: ['SB'],
  });
  // the small blind first in: only the big blind behind
  assert.deepEqual(potOfPreflopLine({ spot: 'unopened', pos: 'SB' }, 'Rc')?.steps?.[0], {
    k: 'pot', v: ['single_raised'], role: 'raiser', place: 'oop', players: 'heads_up', opp: ['BB'],
  });
  // heads-up tables: the small blind is the button, in position
  assert.equal((potOfPreflopLine({ spot: 'unopened', pos: 'SBHU' }, 'Rc')?.steps?.[0] as { place?: string }).place, 'ip');
  // the cutoff calling an open: players behind may still come in, so the role only
  assert.deepEqual(potOfPreflopLine({ spot: 'open_raise', pos: 'CO', raiser: 'EP' }, 'C')?.steps, [{ k: 'pot', v: ['single_raised'], role: 'caller' }]);
  const base: Step = { k: 'cells', v: ['AA'] } as Step;
  const stack: Step = { k: 'stack', v: ['40'] } as unknown as Step;
  assert.deepEqual(potOfPreflopLine({ spot: 'open_raise', pos: 'CO' }, 'C', [base], [stack])?.steps, [base, stack, { k: 'pot', v: ['single_raised'], role: 'caller' }]);
});

// ── thin rows, your moves' cells, a multiway fold ─────────────────────────────────────────────

/** The flop with two thin groups facing a bet (12 and 9 hands) and a thin all in. */
const THIN_FLOP: SpotNode[] = [
  ...FLOP.filter((n) => !['bF', 'bC'].includes(n.keys.flop_first ?? '')),
  g('bF', 12, -35.8, rate(12, 51, 'b', 'you')),
  l('bF', 'bF', 12, rate(12, 51, 'b', 'you')),
  g('bC', 9, -28.9, rate(9, 51, 'b', 'you')),
  l('bC', 'bC', 9, rate(9, 51, 'b', 'you')),
];
const thinBuild = (path: SpotPath, expanded?: ReadonlySet<string>) =>
  build(path, { ...sources({ [underId(LEAF_KEYS)]: street(THIN_FLOP, LEAF_KEYS) }), expanded });

test('thin rows: under 20 hands merge per section into one row that adds up; a click shows them; the selected one stays', () => {
  const { columns } = thinBuild(potPath(...LEAF_STEPS));
  const move = columns[3];
  const facing = move.sections.find((s) => s.id === 'lead:b');
  assert.ok(facing);
  // bR 30 stays; bF 12 and bC 9 merge (the all in's 1 hand sits in its own section, alone)
  const merged = facing.items.find((i) => i.toggle);
  assert.ok(merged);
  assert.equal(merged.label, '2 rows under 20 hands');
  assert.equal(merged.hands, 21);
  assert.equal(merged.kind, 'more');
  assert.equal(merged.opens, false);
  assert.deepEqual(merged.toggle, { key: `${move.id}|lead:b`, open: false });
  assert.equal(sum(facing.items.map((i) => i.hands)), facing.hands);
  const ev = evBb(merged.hands, merged.ev_bb100) as number;
  assert.ok(Math.abs(ev - ((12 * -35.8) / 100 + (9 * -28.9) / 100)) < 1e-6);
  // shown: the rows in their place, then the row that hides them again
  const open = thinBuild(potPath(...LEAF_STEPS), new Set([`${move.id}|lead:b`])).columns[3].sections.find((s) => s.id === 'lead:b');
  assert.deepEqual(open?.items.map((i) => i.label), ['Fold', 'Call', 'Raise', 'Hide rows under 20 hands']);
  assert.deepEqual(open?.items.at(-1)?.toggle, { key: `${move.id}|lead:b`, open: true });
  // a thin row on the path is never merged away
  const chosen = thinBuild(potPath(...LEAF_STEPS, sline('flop', 'bF'))).columns[3].sections.find((s) => s.id === 'lead:b');
  assert.deepEqual(chosen?.items.map((i) => i.label), ['Fold', 'Call', 'Raise']);
});

test('your moves have no % cell: the rate line is their number', () => {
  const { columns } = build(potPath(...LEAF_STEPS));
  assert.ok(items(columns[3]).every((i) => i.share === null));
});

test('a multiway fold ends the hand: ●, no next column', () => {
  const mk = (first: string, line?: string): SpotKeys => ({ ...LEAF_KEYS, flop_first: first, ...(line ? { flop_line: line } : {}) });
  const nodes: SpotNode[] = [
    node(`${LEAF_ID}/mxB`, LEAF_ID, 'flop_first', 'mxB', mk('mxB'), 300, 10, [...LEAF_STEPS, sline('flop', 'mxB*')], { rate: rate(300, 400, 'mx', 'you') }),
    node(`${LEAF_ID}/mxB/mxBf`, `${LEAF_ID}/mxB`, 'flop_line', 'mxBf', mk('mxB', 'mxBf'), 120, 0, [...LEAF_STEPS, sline('flop', 'mxBf')], { rate: rate(120, 300, 'mxB', 'they') }),
    node(`${LEAF_ID}/mxB/mxBc`, `${LEAF_ID}/mxB`, 'flop_line', 'mxBc', mk('mxB', 'mxBc'), 180, 0, [...LEAF_STEPS, sline('flop', 'mxBc')], { rate: rate(180, 300, 'mxB', 'they') }),
  ];
  const { columns } = build(potPath(...LEAF_STEPS, sline('flop', 'mxB*')), sources({ [underId(LEAF_KEYS)]: street(nodes, LEAF_KEYS) }));
  const answers = items(columns[4]);
  const fold = answers.find((i) => i.key === 'mxBf');
  assert.equal(fold?.end, 'won');
  assert.equal(fold?.opens, false);
  assert.equal(answers.find((i) => i.key === 'mxBc')?.opens, true);
});
