/**
 * Made-up spot trees for the Spots columns demo on /design/spot-columns: the design's BTN vs BB in
 * a single-raised pot (2,141 hands, a flop and the turn after x·B·c) and a small preflop branch.
 * Numbers add up as the real trees do; nothing is read from a database.
 */
import type { LineRate, SpotKeys, SpotNode, SpotTreeResponse } from '@/lib/focus/types';
import type { Step } from '@/lib/reports/types';
import { underId, type ColumnItem, type Source } from '@/lib/spots/columns';
import type { ItemCompare } from '@/lib/spots/column-row';

type PotStep = Extract<Step, { k: 'pot' }>;

const TOTAL = 224_620;

function node(id: string, parent: string | null, dim: SpotNode['dim'], key: string, keys: SpotKeys, hands: number, ev: number, steps: Step[] | null, over: Partial<SpotNode> = {}): SpotNode {
  return {
    id, parent, dim, key, keys, group: null, label: key, title: key, steps, hands, share: hands / TOTAL,
    bb100: ev - 2, bb100_se: 5, bb100_ci: [ev - 12, ev + 8], ev_bb100: ev, ev_se: 5, ev_ci: [ev - 10, ev + 10],
    contribution_bb100: (hands / TOTAL) * ev, contribution_se: 0.01, contribution_ci: null,
    actions: [], norm: null, gain_bb100: null, gain_se: null, gain_ci: null, rate: null, first: null,
    ...over,
  };
}

function tree(view: 'pot' | 'start', nodes: SpotNode[], dims: SpotTreeResponse['dims'], under?: SpotKeys): SpotTreeResponse {
  return {
    view, dims, session_type: 'cash', total_hands: TOTAL, bb100: null, bb100_se: null, bb100_ci: null, ev_bb100: -2.03, ev_se: 1, ev_ci: [-3.5, -0.6],
    unstored_hands: 0, norm_source: 'none', norm: null, cohort: null, ignored_steps: [], blocked_steps: [],
    rules: { ci_z: 1.96, stack_cuts: [], min_player_hands: 0, min_node_hands: 0, min_players: 0, min_coverage: 0, min_gain_hands: 0 },
    nodes, overlaps: [], ...(under ? { under } : {}),
  };
}

const SRP = 'single_raised';
const pot = (extra: Partial<PotStep> = {}): PotStep => ({ k: 'pot', v: [SRP], ...extra });
const HU = (opp: string): Partial<PotStep> => ({ players: 'heads_up', opp: [opp as 'BB'] });
const sline = (street: 'preflop' | 'flop' | 'turn' | 'river', ...v: string[]): Step => ({ k: 'sline', street, v });
const rate = (hits: number, opps: number, of: string, who: 'you' | 'they', field: number | null = null): LineRate => ({
  hits, opps, pct: (hits / opps) * 100, ci: null, of, who,
  field: field === null ? null : { hits: 0, opps: 0, pct: field, ci: null, coverage: 1 },
});

function leaf(role: 'raiser' | 'caller', place: 'ip' | 'oop', pair: string, hands: number, ev: number): SpotNode {
  const [own, opp] = pair.split('_vs_');
  const steps: Step[] = pair === 'multiway'
    ? [pot({ role, place, players: 'multiway' })]
    : [pot({ role, place, ...HU(opp) }), { k: 'pos', v: [own as 'BTN'] }];
  return node(`${SRP}/${role}/${place}/${pair}`, `${SRP}/${role}/${place}`, 'pair', pair, { pot: SRP, role, place, pair }, hands, ev, steps,
    { label: pair === 'multiway' ? 'Multiway' : pair.replace('_vs_', ' vs ') });
}

const LEAVES = [
  leaf('raiser', 'ip', 'CO_vs_BB', 1630, 12.88),
  leaf('raiser', 'ip', 'BTN_vs_BB', 2141, 6.26),
  leaf('raiser', 'ip', 'multiway', 904, -9.73),
  leaf('raiser', 'oop', 'SB_vs_BB', 2000, -5),
  leaf('caller', 'oop', 'BB_vs_BTN', 8000, -20),
  leaf('caller', 'ip', 'BTN_vs_CO', 2359, 30),
];

function rolled(id: string, parent: string | null, dim: SpotNode['dim'], key: string, keys: SpotKeys, under: SpotNode[], steps: Step[] | null, label: string): SpotNode {
  const hands = under.reduce((s, n) => s + n.hands, 0);
  const ev = under.reduce((s, n) => s + n.hands * (n.ev_bb100 as number), 0) / hands;
  return node(id, parent, dim, key, keys, hands, ev, steps, { label });
}

function srpTree(): SpotNode[] {
  const by = (role: string, place?: string) => LEAVES.filter((l) => l.keys.role === role && (!place || l.keys.place === place));
  const place = (role: 'raiser' | 'caller', p: 'ip' | 'oop', label: string) =>
    rolled(`${SRP}/${role}/${p}`, `${SRP}/${role}`, 'place', p, { pot: SRP, role, place: p }, by(role, p), [pot({ role, place: p })], label);
  const raiser = rolled(`${SRP}/raiser`, SRP, 'role', 'raiser', { pot: SRP, role: 'raiser' }, by('raiser'), [pot({ role: 'raiser' })], 'As raiser');
  const caller = rolled(`${SRP}/caller`, SRP, 'role', 'caller', { pot: SRP, role: 'caller' }, by('caller'), [pot({ role: 'caller' })], 'As caller');
  const other = node(`${SRP}/other`, SRP, 'role', 'other', { pot: SRP, role: 'other' }, 2000, -1, null, { label: 'Other' });
  const top = rolled(SRP, null, 'pot', SRP, { pot: SRP }, [...LEAVES, other], [pot()], 'Single-raised pot');
  return [
    top, raiser, place('raiser', 'ip', 'In position'), ...by('raiser', 'ip'), place('raiser', 'oop', 'Out of position'), ...by('raiser', 'oop'),
    caller, place('caller', 'oop', 'Out of position'), ...by('caller', 'oop'), place('caller', 'ip', 'In position'), ...by('caller', 'ip'), other,
  ];
}

export const DEMO_POT_TREE: SpotTreeResponse = tree('pot', [
  node('no_flop', null, 'pot', 'no_flop', { pot: 'no_flop' }, 199_012, -6.78, [pot({ v: ['no_flop'] })], { label: 'No flop' }),
  node('limped', null, 'pot', 'limped', { pot: 'limped' }, 1951, 20.76, [pot({ v: ['limped'] })], { label: 'Limped pot' }),
  node('four_bet_plus', null, 'pot', 'four_bet_plus', { pot: 'four_bet_plus' }, 417, 242.69, [pot({ v: ['four_bet_plus'] })], { label: '4-bet+ pot' }),
  ...srpTree(),
  node('three_bet', null, 'pot', 'three_bet', { pot: 'three_bet' }, 4206, 85.59, [pot({ v: ['three_bet'] })], { label: '3-bet pot' }),
], ['role', 'place', 'pair']);

// ── the flop and turn under BTN vs BB ─────────────────────────────────────────────────────────

const LEAF_ID = `${SRP}/raiser/ip/BTN_vs_BB`;
const LEAF_KEYS: SpotKeys = { pot: SRP, role: 'raiser', place: 'ip', pair: 'BTN_vs_BB' };
const LEAF_STEPS: Step[] = [pot({ role: 'raiser', place: 'ip', ...HU('BB') }), { k: 'pos', v: ['BTN'] }];

const fk = (first: string, line?: string): SpotKeys => ({ ...LEAF_KEYS, flop_first: first, ...(line ? { flop_line: line } : {}) });
const g = (key: string, hands: number, ev: number, r: LineRate | null): SpotNode =>
  node(`${LEAF_ID}/${key}`, LEAF_ID, 'flop_first', key, fk(key), hands, ev, [...LEAF_STEPS, sline('flop', `${key}*`)], { rate: r });
const l = (group: string, key: string, hands: number, r: LineRate | null, steps?: Step[]): SpotNode =>
  node(`${LEAF_ID}/${group}/${key}`, `${LEAF_ID}/${group}`, 'flop_line', key, fk(group, key), hands, 0, steps ?? [...LEAF_STEPS, sline('flop', key)], { rate: r });

const FLOP = tree('pot', [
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
], ['role', 'place', 'pair'], LEAF_KEYS);

const TURN_UNDER: SpotKeys = { ...LEAF_KEYS, flop_line: 'xBc' };
const tk = (first: string): SpotKeys => ({ ...TURN_UNDER, turn_first: first });
const TURN = tree('pot', [
  node(`${LEAF_ID}/xB/xBc/xB`, `${LEAF_ID}/xB/xBc`, 'turn_first', 'xB', tk('xB'), 241, 78.8, [...LEAF_STEPS, sline('flop', 'xBc'), sline('turn', 'xB*')], { rate: rate(241, 477, 'x', 'you', 55) }),
  node(`${LEAF_ID}/xB/xBc/xX`, `${LEAF_ID}/xB/xBc`, 'turn_first', 'xX', tk('xX'), 236, -37.3, [...LEAF_STEPS, sline('flop', 'xBc'), sline('turn', 'xX*')], { rate: rate(236, 477, 'x', 'you') }),
  node(`${LEAF_ID}/xB/xBc/bC`, `${LEAF_ID}/xB/xBc`, 'turn_first', 'bC', tk('bC'), 72, -55.6, [...LEAF_STEPS, sline('flop', 'xBc'), sline('turn', 'bC*')], { rate: rate(72, 131, 'b', 'you') }),
  node(`${LEAF_ID}/xB/xBc/bF`, `${LEAF_ID}/xB/xBc`, 'turn_first', 'bF', tk('bF'), 41, -85.4, [...LEAF_STEPS, sline('flop', 'xBc'), sline('turn', 'bF*')], { rate: rate(41, 131, 'b', 'you') }),
  node(`${LEAF_ID}/xB/xBc/bR`, `${LEAF_ID}/xB/xBc`, 'turn_first', 'bR', tk('bR'), 18, 122.2, [...LEAF_STEPS, sline('flop', 'xBc'), sline('turn', 'bR*')], { rate: rate(18, 131, 'b', 'you') }),
], ['role', 'place', 'pair'], TURN_UNDER);

// ── the preflop branch ────────────────────────────────────────────────────────────────────────

const faced = (a: string): Step => ({ k: 'faced', street: 'preflop', a } as Step);
const situation = (key: string, group: SpotNode['group'], hands: number, label: string) =>
  node(key, null, 'spot', key, { spot: key }, hands, 0, [faced(key)], { group, label });
const START_LEAF: SpotKeys = { spot: 'open_raise', pos: 'BB', raiser: 'BTN' };
const START_STEPS: Step[] = [faced('open_raise'), { k: 'pos', v: ['BB'] }, { k: 'raiser', v: ['BTN'] }];

export const DEMO_START_TREE: SpotTreeResponse = tree('start', [
  situation('unopened', 'unopened', 120_000, 'Unopened'),
  situation('one_limp', 'limped', 9_620, 'One limper'),
  situation('open_raise', 'one_raiser', 95_000, 'Open raise'),
  node('open_raise/BB', 'open_raise', 'pos', 'BB', { spot: 'open_raise', pos: 'BB' }, 30_000, -40, [faced('open_raise'), { k: 'pos', v: ['BB'] }], { label: 'BB' }),
  node('open_raise/BB/BTN', 'open_raise/BB', 'raiser', 'BTN', START_LEAF, 9_000, -35, START_STEPS, { label: 'vs BTN' }),
  node('open_raise/BB/CO', 'open_raise/BB', 'raiser', 'CO', { ...START_LEAF, raiser: 'CO' }, 21_000, -42, [faced('open_raise'), { k: 'pos', v: ['BB'] }, { k: 'raiser', v: ['CO'] }], { label: 'vs CO' }),
  node('open_raise/SB', 'open_raise', 'pos', 'SB', { spot: 'open_raise', pos: 'SB' }, 65_000, -30, [faced('open_raise'), { k: 'pos', v: ['SB'] }], { label: 'SB' }),
], ['pos', 'raiser']);

const pk = (first: string, line?: string): SpotKeys => ({ ...START_LEAF, preflop_first: first, ...(line ? { preflop_line: line } : {}) });
const PRE_ID = 'open_raise/BB/BTN';
const PREFLOP = tree('start', [
  node(`${PRE_ID}/F`, PRE_ID, 'preflop_first', 'F', pk('F'), 5_200, -100, [...START_STEPS, sline('preflop', 'F*')], { rate: rate(5_200, 9_000, '', 'you', 52) }),
  node(`${PRE_ID}/F/F`, `${PRE_ID}/F`, 'preflop_line', 'F', pk('F', 'F'), 5_200, -100, [...START_STEPS, sline('preflop', 'F')]),
  node(`${PRE_ID}/C`, PRE_ID, 'preflop_first', 'C', pk('C'), 2_900, 10, [...START_STEPS, sline('preflop', 'C*')], { rate: rate(2_900, 9_000, '', 'you', 34) }),
  node(`${PRE_ID}/C/C`, `${PRE_ID}/C`, 'preflop_line', 'C', pk('C', 'C'), 2_900, 10, [...START_STEPS, sline('preflop', 'C')]),
  node(`${PRE_ID}/R`, PRE_ID, 'preflop_first', 'R', pk('R'), 900, 40, [...START_STEPS, sline('preflop', 'R*')], { rate: rate(900, 9_000, '', 'you', 14) }),
  node(`${PRE_ID}/R/Rc`, `${PRE_ID}/R`, 'preflop_line', 'Rc', pk('R', 'Rc'), 380, 0, [...START_STEPS, sline('preflop', 'Rc')], { rate: rate(380, 900, 'R', 'they', 40) }),
  node(`${PRE_ID}/R/Rf`, `${PRE_ID}/R`, 'preflop_line', 'Rf', pk('R', 'Rf'), 520, 0, [...START_STEPS, sline('preflop', 'Rf')], { rate: rate(520, 900, 'R', 'they', 55) }),
], ['pos', 'raiser'], START_LEAF);

const STREETS = new Map<string, SpotTreeResponse>([
  [underId(LEAF_KEYS), FLOP],
  [underId(TURN_UNDER), TURN],
  [underId(START_LEAF), PREFLOP],
]);

/** A street the demo holds; every other street stays loading, or fails when `fail`. */
export function demoStreet(under: SpotKeys, fail: boolean): Source<SpotTreeResponse> | undefined {
  const data = STREETS.get(underId(under));
  if (data) return { data };
  return fail ? { error: new Error('Reports /spot-tree failed: timeout') } : undefined;
}

/** The comparison's made-up past: the same rows with fewer hands and a lower EV. */
export function demoCompare(item: ColumnItem): ItemCompare | null {
  if (item.hands === 0 || item.kind === 'branch') return null;
  const ev = item.ev_bb100 === null ? null : item.ev_bb100 - 17;
  const rateThen = item.rate && item.rate.pct !== null
    ? { ...item.rate, hits: Math.round(item.rate.hits * 0.6), opps: Math.round(item.rate.opps * 0.7), pct: item.rate.pct * 0.9, ci: [item.rate.pct * 0.8, item.rate.pct * 0.95] as [number, number] }
    : null;
  return {
    hands: Math.round(item.hands * 0.7),
    ev_bb100: ev,
    ev_ci: ev === null ? null : [ev - 6, ev + 6],
    rate: rateThen,
  };
}
