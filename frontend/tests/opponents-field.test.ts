/**
 * Tests for the Field part's "How the field plays" (lib/opponents/field.ts) and "How you do
 * against them" (lib/opponents/tables.ts). Spec: docs/specs/FIELD.md §4.2, §4.4, §10.
 * Run: cd frontend && npx tsx --test tests/opponents-field.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { GeneralCell } from '../src/lib/api-general';
import type { SpotTreeResponse } from '../src/lib/focus/types';
import { FOCUS_MIN_DECISIONS } from '../src/lib/focus/rank';
import { EMPTY_FILTER, setCleanField, toQuery } from '../src/lib/modern/filter';
import { wilsonBand } from '../src/lib/modern/compare';
import { referenceCompareCells, type ReferenceFile } from '../src/lib/reference-file';
import type { CohortKey, FieldGroup, FieldResponse, FieldVsCell } from '../src/lib/opponents/types';
import {
  FIELD_GAPS_SHOWN, FIELD_ROWS, TOP5_WARN_SHARE, bandWords, cellBand, expressionCounts, fieldColumnHeads, fieldColumns, fieldFigure, fieldGaps,
  fieldRows, fromPlayers, gapWords, notHeroLine, othersFigure, shownColumn, top5Note, vsMeFigure, youFigure,
} from '../src/lib/opponents/field.ts';
import {
  TABLE_KINDS, TABLE_STEPS, TABLE_WORDS, tableClean, tableHint, tableRow, tableTreeQuery, untypedHands, withoutCashClean,
} from '../src/lib/opponents/tables.ts';
import type { ReportQuery } from '../src/lib/reports/types';

const VPIP = 'summary.vpip.Total';
const WTSD = 'postflop.wtsd.Total';

const action = (cases: number, opps: number): GeneralCell => ({ cases, opps, sample: opps, value: opps ? (cases / opps) * 100 : null });
const expr = (value: number, sample: number): GeneralCell => ({ value, sample });
const vs = (cases: number, opps: number): FieldVsCell => ({ cases, opps, value: opps ? (cases / opps) * 100 : null });

function grp(key: CohortKey, seats: number, cells: Record<string, GeneralCell> = {}, extra: Partial<FieldGroup> = {}): FieldGroup {
  return { key, seats, players: Math.ceil(seats / 10), hands: Math.ceil(seats / 4), top5_share: 0.1, cells, vs_me: null, ...extra };
}

function response(groups: FieldGroup[], extra: Partial<FieldResponse> = {}): FieldResponse {
  const scope = { rooms: [], stakes: [], table_sizes: [], all_rooms: [], all_stakes: [], all_table_sizes: [] };
  return { hands: 100, session_type: 'cash', groups, vs_me: 'ok', vs_me_unstored: 0, type_rule: { min_hands: 200 }, scope, ...extra };
}

const base4 = (cells: Partial<Record<'all' | 'reg' | 'fish' | 'untyped', Record<string, GeneralCell>>> = {}, vsMe: Partial<Record<'all' | 'reg' | 'fish' | 'untyped', Record<string, FieldVsCell>>> = {}) =>
  (['all', 'reg', 'fish', 'untyped'] as const).map((k) => grp(k, k === 'all' ? 1000 : 300, cells[k] ?? {}, { vs_me: vsMe[k] ?? null }));

// ── rows and columns ────────────────────────────────────────────────────────────────────────

test('FIELD_ROWS: every stat once, in sections in order', () => {
  const ids = FIELD_ROWS.map((r) => r.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual([...new Set(FIELD_ROWS.map((r) => r.section))], ['preflop', 'postflop', 'showdown']);
  assert.ok(ids.includes(VPIP) && ids.includes('postflop.wsd.Total'));
});

test('fieldColumns: All, the cohort (cash, not All), the two Against columns for a hero, B, reference, You', () => {
  const f = response(base4());
  assert.deepEqual(fieldColumns({ field: f, cohort: 'all', session: 'cash', compare: false, reference: false }), ['all', 'others', 'vs_me', 'you']);
  assert.deepEqual(fieldColumns({ field: f, cohort: 'fish', session: 'cash', compare: true, reference: true }), ['all', 'cohort', 'others', 'vs_me', 'b', 'reference', 'you']);
  // an opponent target: no Against columns
  const opp = response(base4(), { vs_me: 'not_hero' });
  assert.deepEqual(fieldColumns({ field: opp, cohort: 'reg', session: 'cash', compare: false, reference: false }), ['all', 'cohort', 'you']);
  // tournaments: never a cohort column
  assert.deepEqual(fieldColumns({ field: opp, cohort: 'fish', session: 'tournament', compare: false, reference: false }), ['all', 'you']);
  assert.equal(shownColumn(['all', 'cohort', 'you']), 'cohort');
  assert.equal(shownColumn(['all', 'you']), 'all');
});

// ── figures and intervals ───────────────────────────────────────────────────────────────────

test('fieldFigure: one decimal, the sample and its level, Wilson on cases / opps', () => {
  const f = fieldFigure(action(238, 1000));
  assert.equal(f.text, '23.8');
  assert.ok(Math.abs((f.value ?? 0) - 23.8) < 1e-9);
  assert.equal(f.sample, 1000);
  assert.equal(f.level, 'ok');
  assert.deepEqual(f.band, wilsonBand((238 / 1000) * 100, 1000));
  assert.match(bandWords(f.band!), /^21\.\d–26\.\d$/);
  assert.equal(bandWords([23.14, 24.46]), '23.1–24.5');
  assert.deepEqual(fieldFigure(undefined), { text: '--', value: null, sample: 0, level: 'none', band: null });
  assert.equal(fieldFigure(action(0, 0)).text, '--');
  assert.equal(fieldFigure(action(1, 5)).level, 'faint');
});

test('cellBand: expression cells get Wilson on round(value × sample / 100) of the sample', () => {
  // WTSD 28.37% of 1,000: 284 of 1,000 (rounded)
  assert.deepEqual(cellBand(expr(28.37, 1000)), wilsonBand((284 / 1000) * 100, 1000));
  assert.deepEqual(fieldFigure(expr(28.37, 1000)).band, wilsonBand((284 / 1000) * 100, 1000));
  assert.equal(cellBand(expr(30, 0)), null);
  assert.equal(cellBand({ value: '--' as unknown as number, sample: 100 }), null);
  assert.equal(cellBand(undefined), null);
});

test('W$SD: interval and sample from its inputs (showdowns), not from the hands of its sample (§4.2)', () => {
  // Of 80 hands in the sample, only three went to showdown. The player won all three.
  const wsd = { value: 100, sample: 80, inputs: { won_at_showdown: 3, went_to_showdown: 3 } };
  assert.deepEqual(expressionCounts(wsd), { cases: 3, opps: 3 });
  const f = fieldFigure(wsd);
  assert.equal(f.sample, 3);
  assert.equal(f.level, 'faint');
  assert.deepEqual(f.band, wilsonBand(100, 3));
  assert.ok((f.band?.[0] ?? 100) < 50, 'three showdowns leave the interval wide');
  assert.equal(youFigure(wsd).sample, 3);
  // Inputs that are not the value's count and denominator are not read
  assert.equal(expressionCounts({ value: 40, inputs: { a: 3, b: 3 } }), null);
  assert.equal(expressionCounts({ value: 40, inputs: { a: 1, b: 2, c: 3 } }), null);
  assert.equal(expressionCounts({ value: 40, inputs: null }), null);
});

test('youFigure: the Stats tab text, with an interval for the gaps', () => {
  const y = youFigure(action(31, 100));
  assert.equal(y.text, '31');
  assert.equal(y.value, 31);
  assert.deepEqual(y.band, wilsonBand(31, 100));
});

test('othersFigure / vsMeFigure: the column minus the against-me counts; expressions have none', () => {
  const cell = action(300, 1000);
  const others = othersFigure(cell, vs(100, 200))!;
  assert.deepEqual([Math.round(others.value ?? 0), others.sample], [25, 800]);
  const me = vsMeFigure(cell, vs(100, 200))!;
  assert.deepEqual([me.value, me.sample, me.text], [50, 200, '50.0']);
  assert.equal(othersFigure(expr(30, 100), vs(1, 2)), null);
  assert.equal(vsMeFigure(expr(30, 100), undefined), null);
  // an action cell with no against-me row: no chances against you
  assert.equal(vsMeFigure(cell, undefined)!.text, '--');
  assert.equal(othersFigure(cell, undefined), null);
});

test('fieldRows: All, cohort, Against others / you from the shown cohort, B, reference, You', () => {
  const f = response(base4(
    { all: { [VPIP]: action(300, 1000), [WTSD]: expr(30, 400) }, fish: { [VPIP]: action(150, 300) } },
    { all: { [VPIP]: vs(60, 200) }, fish: { [VPIP]: vs(40, 100) } },
  ));
  const b = response(base4({ fish: { [VPIP]: action(90, 300) } }));
  const file: ReferenceFile = {
    version: 1, kind: 'mimir-reference', label: 'Coach', session_type: 'cash', created_on: null, hands: null,
    stats: { [VPIP]: { value: 27, low: 25, high: 29, sample: 5000 } }, trees: [],
  };
  const columns = fieldColumns({ field: f, cohort: 'fish', session: 'cash', compare: true, reference: true });
  const rows = fieldRows({ field: f, cohort: 'fish', columns, you: { [VPIP]: action(24, 100) }, b, reference: referenceCompareCells(file) });
  const vpip = rows.find((r) => r.id === VPIP)!;
  assert.equal(vpip.figures.all?.text, '30.0');
  assert.equal(vpip.figures.cohort?.text, '50.0');
  // Against others / you read the shown cohort (fish), not all
  assert.deepEqual([Math.round(vpip.figures.others?.value ?? 0), vpip.figures.others?.sample], [55, 200]);
  assert.deepEqual([Math.round(vpip.figures.vs_me?.value ?? 0), vpip.figures.vs_me?.sample], [40, 100]);
  assert.equal(vpip.figures.b?.text, '30.0');
  assert.deepEqual([vpip.figures.reference?.text, vpip.figures.reference?.band], ['27.0', [25, 29]]);
  assert.equal(vpip.figures.you?.text, '24');
  // fish 50 [44-56] over 300, B 30 over 300: both over the minimum and apart
  assert.equal(vpip.diff, 'up');
  const wtsd = rows.find((r) => r.id === WTSD)!;
  assert.equal(wtsd.figures.vs_me, null);
  assert.equal(wtsd.figures.others, null);
  assert.equal(wtsd.diff, null);
});

test('fieldRows: the B side and You absent while they load; no mark without a B number', () => {
  const f = response(base4({ all: { [VPIP]: action(300, 1000) } }));
  const columns = fieldColumns({ field: f, cohort: 'all', session: 'cash', compare: true, reference: false });
  const vpip = fieldRows({ field: f, cohort: 'all', columns, you: undefined, b: undefined }).find((r) => r.id === VPIP)!;
  assert.equal(vpip.figures.b, undefined);
  assert.equal(vpip.figures.you, undefined);
  assert.equal(vpip.diff, null);
  // a reference id the file lacks: "--"
  const ref = fieldColumns({ field: f, cohort: 'all', session: 'cash', compare: false, reference: true });
  assert.equal(fieldRows({ field: f, cohort: 'all', columns: ref, you: undefined, reference: {} }).find((r) => r.id === VPIP)!.figures.reference?.text, '--');
});

// ── captions ────────────────────────────────────────────────────────────────────────────────

test('fieldColumnHeads: All says the target is included; cohort "from N players"; Against words name the target', () => {
  const f = response([grp('all', 1000), grp('reg', 300), grp('fish', 300, {}, { players: 1234, top5_share: 0.62 }), grp('untyped', 400)]);
  const columns = fieldColumns({ field: f, cohort: 'fish', session: 'cash', compare: true, reference: false });
  const heads = fieldColumnHeads({ field: f, cohort: 'fish', columns, targetName: null, bName: '$0.10/$0.25' });
  const by = (c: string) => heads.find((h) => h.column === c)!;
  assert.equal(by('all').label, 'All opponents');
  assert.equal(by('all').sub, 'all their decisions, those against you included');
  assert.equal(by('cohort').label, 'Fish');
  assert.equal(by('cohort').sub, 'from 1,234 players');
  assert.match(by('cohort').note ?? '', /^Five players hold most of these seats/);
  assert.equal(by('vs_me').label, 'Against you');
  assert.match(by('vs_me').hint, /counted as the Stats tab counts its vs-you values/);
  assert.doesNotMatch(by('vs_me').hint, /Hand2Note/);
  assert.equal(by('b').label, '$0.10/$0.25');
  assert.equal(by('b').sub, 'Fish');
  assert.equal(by('you').label, 'You');
  const named = fieldColumnHeads({ field: f, cohort: 'fish', columns, targetName: 'Alias A' });
  assert.equal(named.find((h) => h.column === 'vs_me')!.label, 'Against Alias A');
  assert.equal(named.find((h) => h.column === 'you')!.label, 'Alias A');
  assert.equal(named.find((h) => h.column === 'all')!.sub, 'all their decisions, those against Alias A included');
  assert.match(named.find((h) => h.column === 'all')!.hint, /the answers to Alias A included/);
  assert.equal(fromPlayers(1), 'from 1 player');
});

test('top5Note: only over TOP5_WARN_SHARE and with seats', () => {
  assert.equal(TOP5_WARN_SHARE, 0.5);
  assert.equal(top5Note({ top5_share: 0.5, seats: 100 }), null);
  assert.ok(top5Note({ top5_share: 0.51, seats: 100 }));
  assert.equal(top5Note({ top5_share: 0.9, seats: 0 }), null);
});

test('notHeroLine: an opponent target says the Against columns are absent', () => {
  assert.equal(notHeroLine(response([], { vs_me: 'not_hero' }), 'villain1'), 'Against villain1: counted against your accounts only.');
  assert.equal(notHeroLine(response([], { vs_me: 'ok' }), null), null);
});

// ── where you differ (§4.4) ─────────────────────────────────────────────────────────────────

test('fieldGaps: Focus\'s rule against the shown column, widest first; a thin side or a small gap says nothing', () => {
  const big = FOCUS_MIN_DECISIONS * 5;
  const allCells = {
    'summary.vpip.Total': action(240, 1000), // you 24 vs 24: no gap
    'summary.pfr.Total': action(170, 1000), // you 27 vs 17: +10
    'preflop.fold_to_3bet.Total': action(500, 1000), // you 69 vs 50: +19
    'preflop.three_bet.Total': action(80, 1000), // you 30 on a thin sample
    'steal.steal.Total': action(380, 1000), // you 41 vs 38: under the points
  };
  const f = response(base4({ all: allCells, fish: { 'summary.pfr.Total': action(270, 1000) } }));
  const you = {
    'summary.vpip.Total': action(big * 0.24, big),
    'summary.pfr.Total': action(big * 0.27, big),
    'preflop.fold_to_3bet.Total': action(big * 0.69, big),
    'preflop.three_bet.Total': action(30, 100),
    'steal.steal.Total': action(big * 0.41, big),
  };
  const rows = fieldRows({ field: f, cohort: 'all', columns: ['all', 'you'], you });
  const gaps = fieldGaps(rows);
  assert.deepEqual(gaps.map((g) => [g.label, g.gap_text]), [['Fold to 3-Bet', '+19'], ['PFR', '+10']]);
  assert.deepEqual([gaps[1].you, gaps[1].field], ['27', '17']);
  assert.equal(gapWords(gaps[1]), '+10 points');
  // against the fish column: PFR is the same, so no gap there
  const fishRows = fieldRows({ field: f, cohort: 'fish', columns: ['all', 'cohort', 'you'], you });
  assert.deepEqual(fieldGaps(fishRows, 'cohort').map((g) => g.label), []);
  assert.equal(fieldGaps(fieldRows({ field: f, cohort: 'all', columns: ['all', 'you'], you: undefined })).length, 0);
  assert.equal(FIELD_GAPS_SHOWN, 5);
});

// ── tables (§10) ────────────────────────────────────────────────────────────────────────────

const base: ReportQuery = {
  workspace_id: 1,
  chain: [{ k: 'date', from: '2026-11-07', to: '2026-11-07' }, { k: 'row', key: 'P01' }],
};

test('tableTreeQuery: plain steps plus the row\'s own, no levels, no field', () => {
  const all = tableTreeQuery(base, null);
  assert.deepEqual(all.chain, [{ k: 'date', from: '2026-11-07', to: '2026-11-07' }]);
  assert.deepEqual([all.dims, all.field], [[], false]);
  for (const kind of TABLE_KINDS) assert.deepEqual(tableTreeQuery(base, kind).chain.at(-1), TABLE_STEPS[kind]);
  assert.deepEqual(TABLE_STEPS.heads_up, { k: 'pos', v: ['SBHU', 'BBHU'] });
});

test('tables wording: Fish and Reg are the Field\'s classes, short names are No type (FIELD.md §3.2, §10)', () => {
  assert.equal(TABLE_WORDS.fish.name, 'Tables with a Fish');
  assert.equal(TABLE_WORDS.fish.plain, 'at least one opponent is Fish');
  assert.equal(tableHint('fish', 200), 'At least one opponent is Fish, as on the Field: set as Fish by you, matched by your Fish rule, '
    + 'or called a fish by your reg rule with at least 200 hands. Names with fewer hands are No type.');
  assert.match(tableHint('fish', null), /too few hands for it are No type/);
  assert.match(tableHint('regs', 200), /set as Reg by you, matched by your Reg rule/);
  assert.match(tableHint('regs', 200), /Settings › Regular/);
  assert.match(tableHint('regs', 200), /No type opponent leaves the hand out/);
  for (const k of TABLE_KINDS) assert.doesNotMatch(tableHint(k, 200), /short names included|Game Types/);
});

test('withoutCashClean: the rows read past the cash clean view, the rest stays', () => {
  const f = setCleanField(setCleanField(setCleanField(EMPTY_FILTER, 'vs', 'fish'), 'no_hu', true), 'max_stack_bb', 60);
  const q = toQuery(withoutCashClean(f), 1, new Date(2026, 10, 12), 'cash');
  assert.deepEqual(q.chain, []);
  assert.equal(withoutCashClean(f).clean?.tournament?.max_stack_bb, 60);
});

test('tableClean: fish and regs keep only these hands, heads-up leaves them out; a second click undoes', () => {
  assert.deepEqual(tableClean('fish', {}), { field: 'vs', value: 'fish', active: false });
  assert.deepEqual(tableClean('fish', { vs: 'fish' }), { field: 'vs', value: null, active: true });
  assert.deepEqual(tableClean('regs', { vs: 'fish' }), { field: 'vs', value: 'regs', active: false });
  assert.deepEqual(tableClean('heads_up', {}), { field: 'no_hu', value: true, active: false });
  assert.deepEqual(tableClean('heads_up', { no_hu: true }), { field: 'no_hu', value: null, active: true });
});

const tree = (hands: number, ev: number | null, ci: [number, number] | null): SpotTreeResponse => ({
  view: 'start', dims: [], session_type: 'cash', total_hands: hands, bb100: null, bb100_se: null, bb100_ci: null,
  ev_bb100: ev, ev_se: null, ev_ci: ci, unstored_hands: 0, norm_source: 'none', norm: null, cohort: null,
  ignored_steps: [], blocked_steps: [], rules: { ci_z: 1.96, stack_cuts: [], min_player_hands: 200, min_node_hands: 500, min_players: 10, min_coverage: 0.5, min_gain_hands: 5000 },
  nodes: [], overlaps: [],
});

test('tableRow: share of the base, the tree\'s EV and interval, share x EV', () => {
  const row = tableRow('fish', tree(978, 10, [-30, 50]), 1000);
  assert.equal(row.share, 0.978);
  assert.deepEqual([row.hands, row.ev_bb100, row.ev_ci], [978, 10, [-30, 50]]);
  assert.ok(Math.abs((row.contribution_bb100 ?? 0) - 9.78) < 1e-9);
  assert.deepEqual(row.contribution_ci?.map((x) => Math.round(x * 1000) / 1000), [-29.34, 48.9]);
  const empty = tableRow('regs', tree(0, null, null), 0);
  assert.deepEqual([empty.share, empty.ev_bb100, empty.contribution_bb100, empty.contribution_ci], [null, null, null, null]);
});

test('untypedHands: what neither row holds, never below zero', () => {
  assert.equal(untypedHands(1000, 978, 20), 2);
  assert.equal(untypedHands(1000, 980, 20), 0);
  assert.equal(untypedHands(10, 9, 5), 0);
});
