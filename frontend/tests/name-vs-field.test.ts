/**
 * "Next to the field" in the Names panel (lib/opponents/name-vs-field.ts; docs/specs/FIELD.md
 * §14.7): the 13 cells, the scope-only chain, the three requests, the rows with their columns, and
 * the neutral "worth a look" mark.
 * Run: cd frontend && npx tsx --test tests/name-vs-field.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { GeneralCell } from '../src/lib/api-general';
import { FIELD_ROWS } from '../src/lib/opponents/field.ts';
import {
  NAME_VS_FIELD_CELLS, NAME_VS_TOURNAMENT_LINE, SCOPE_ONLY_KINDS, heroFieldParams, himParams, nameVsCohort, nameVsRows, scopeOnlyChain, showsVsYou, vsUserFigure,
  worthALookHint,
} from '../src/lib/opponents/name-vs-field.ts';
import type { CohortKey, FieldGroup, FieldResponse } from '../src/lib/opponents/types';
import type { Step } from '../src/lib/reports/types';

const VPIP = 'summary.vpip.Total';
const WTSD = 'postflop.wtsd.Total';

const action = (cases: number, opps: number, vs_user?: GeneralCell['vs_user']): GeneralCell =>
  ({ cases, opps, sample: opps, value: opps ? (cases / opps) * 100 : null, ...(vs_user !== undefined ? { vs_user } : {}) });
const expr = (value: number, sample: number, vs_user?: GeneralCell['vs_user']): GeneralCell =>
  ({ value, sample, ...(vs_user !== undefined ? { vs_user } : {}) });

function grp(key: CohortKey, cells: Record<string, GeneralCell>): FieldGroup {
  return { key, seats: 1000, players: 100, hands: 300, top5_share: 0.1, cells, vs_me: null };
}
function field(groups: FieldGroup[]): FieldResponse {
  const scope = { rooms: [], stakes: [], table_sizes: [], all_rooms: [], all_stakes: [], all_table_sizes: [] };
  return { hands: 300, session_type: 'cash', groups, vs_me: 'ok', vs_me_unstored: 0, type_rule: { min_hands: 200 }, scope };
}

test('the 13 cells, in the order of the spec, each a row of the field table', () => {
  assert.equal(NAME_VS_FIELD_CELLS.length, 13);
  assert.equal(new Set(NAME_VS_FIELD_CELLS).size, 13);
  const fieldIds = new Set(FIELD_ROWS.map((r) => r.id));
  for (const id of NAME_VS_FIELD_CELLS) assert.ok(fieldIds.has(id), `${id} is not a field cell`);
  assert.deepEqual(NAME_VS_FIELD_CELLS, [
    'summary.vpip.Total', 'summary.pfr.Total', 'preflop.three_bet.Total', 'preflop.fold_to_3bet.Total', 'steal.steal.Total',
    'steal.vs_steal_fold.BB', 'postflop.cbet.Flop', 'postflop.cbet.Turn', 'postflop.cbet.River', 'postflop.fold_to_cbet.Flop',
    'postflop.afq.Flop', 'postflop.wtsd.Total', 'postflop.wsd.Total',
  ]);
});

const CHAIN: Step[] = [
  { k: 'date', from: '2026-01-01', to: '2026-02-01' },
  { k: 'pos', v: ['BTN'] },
  { k: 'stakes', v: ['$0.50/$1'] },
  { k: 'stack', lo: 40, hi: 100 },
  { k: 'game', stakes: '', bb: 1, mode: 'regular', tsize: 6 },
  { k: 'with', player_id: 9 },
  { k: 'mode', v: 'fast' },
  { k: 'vs', v: 'fish' },
  { k: 'room', v: [3] },
  { k: 'tsize', v: [6] },
];

test('scope-only chain: date, stakes, game, mode and room kept in order; the hero\'s own steps dropped', () => {
  assert.deepEqual(scopeOnlyChain(CHAIN).map((s) => s.k), ['date', 'stakes', 'game', 'mode', 'room']);
  assert.deepEqual([...SCOPE_ONLY_KINDS].sort(), ['date', 'game', 'mode', 'room', 'stakes']);
  assert.deepEqual(scopeOnlyChain([{ k: 'pos', v: ['SB'] }]), []);
  assert.deepEqual(scopeOnlyChain(undefined), []);
  // the steps themselves are kept as they are
  assert.deepEqual(scopeOnlyChain(CHAIN)[0], CHAIN[0]);
});

test('Him: the name as the player, the scope-only chain, session only for tournaments; no chain when nothing is left', () => {
  assert.deepEqual(himParams({ workspace_id: 2, alias_id: 5, chain: CHAIN }, 77), {
    workspace_id: 2, player_id: 77, chain: scopeOnlyChain(CHAIN),
  });
  assert.deepEqual(himParams({ workspace_id: 2, player_id: 4, session_type: 'tournament', chain: [{ k: 'pos', v: ['BB'] }] }, 77), {
    workspace_id: 2, player_id: 77, session_type: 'tournament',
  });
  assert.deepEqual(himParams({ workspace_id: 1, session_type: 'cash' }, 3), { workspace_id: 1, player_id: 3 });
});

test('His cohort / All opponents: the hero\'s field (no target) over the same scope', () => {
  assert.deepEqual(heroFieldParams({ workspace_id: 2, player_id: 4, chain: CHAIN }), { workspace_id: 2, chain: scopeOnlyChain(CHAIN) });
  assert.deepEqual(heroFieldParams({ workspace_id: 2, player_ids: [1, 2], session_type: 'tournament' }), { workspace_id: 2, session_type: 'tournament' });
});

test('vs_user as a figure: an action cell by its counts, an expression by value and sample, none without one', () => {
  const a = vsUserFigure(action(10, 40, { sample: 20, cases: 5, opps: 20 }));
  assert.equal(a?.value, 25);
  assert.equal(a?.sample, 20);
  assert.ok(a?.band);
  const e = vsUserFigure(expr(30, 100, { value: 40, sample: 50 }));
  assert.equal(e?.value, 40);
  assert.equal(e?.sample, 50);
  assert.equal(vsUserFigure(action(10, 40)), null);
  assert.equal(vsUserFigure(action(10, 40, null)), null);
  assert.equal(vsUserFigure(undefined), null);
  // no opportunity against you: "--"
  assert.equal(vsUserFigure(action(10, 40, { sample: 0, cases: 0, opps: 0 }))?.value, null);
});

test('rows: every cell, Him / Against you / his cohort / all; the cohort column reads his type cohort', () => {
  const him = { [VPIP]: action(60, 100, { sample: 30, cases: 20, opps: 30 }), [WTSD]: expr(35, 80) };
  const f = field([grp('all', { [VPIP]: action(250, 1000) }), grp('reg', { [VPIP]: action(200, 1000) }), grp('fish', { [VPIP]: action(450, 1000) }), grp('untyped', {})]);
  const rows = nameVsRows({ him, field: f, cohort: 'fish', isHero: false });
  assert.deepEqual(rows.map((r) => r.id), NAME_VS_FIELD_CELLS);
  const vpip = rows[0];
  assert.equal(vpip.label, 'VPIP');
  assert.equal(vpip.him?.value, 60);
  assert.ok(Math.abs((vpip.vsYou?.value ?? 0) - 66.67) < 0.01);
  assert.equal(vpip.cohort?.value, 45);
  assert.equal(vpip.all?.value, 25);
  // a cell the response doesn't carry: "--", not a crash
  const pfr = rows[1];
  assert.equal(pfr.him?.value, null);
  assert.equal(pfr.cohort?.value, null);
  assert.equal(rows.find((r) => r.id === 'steal.vs_steal_fold.BB')?.label, 'Fold to Steal BB');
});

test('loading: Him null while his cells load, the field columns null while the field loads', () => {
  const rows = nameVsRows({ him: undefined, field: undefined, cohort: 'reg', isHero: false });
  assert.ok(rows.every((r) => r.him === null && r.vsYou === null && r.cohort === null && r.all === null));
  assert.ok(rows.every((r) => !r.apart.cohort && !r.apart.all));
});

test('a hero account: no Against you, even when the cells carry vs_user', () => {
  const him = { [VPIP]: action(60, 100, { sample: 30, cases: 20, opps: 30 }) };
  const rows = nameVsRows({ him, field: undefined, cohort: 'reg', isHero: true });
  assert.equal(rows[0].vsYou, null);
  assert.equal(showsVsYou(rows, true), false);
  const other = nameVsRows({ him, field: undefined, cohort: 'reg', isHero: false });
  assert.equal(showsVsYou(other, false), true);
  // a backend that sends no vs_user: no column
  assert.equal(showsVsYou(nameVsRows({ him: { [VPIP]: action(1, 2) }, field: undefined, cohort: 'reg', isHero: false }), false), false);
});

test('worth a look only where the intervals do not overlap, never on a thin overlap', () => {
  const f = field([
    grp('all', { [VPIP]: action(2500, 10000), [WTSD]: expr(30, 5000) }),
    grp('reg', { [VPIP]: action(2200, 10000) }),
    grp('fish', {}),
    grp('untyped', {}),
  ]);
  // 60% over 1,000 chances against 25%: apart; WTSD 31% over 20 against 30%: overlapping
  const rows = nameVsRows({ him: { [VPIP]: action(600, 1000), [WTSD]: expr(31, 20) }, field: f, cohort: 'reg', isHero: false });
  assert.deepEqual(rows[0].apart, { cohort: true, all: true });
  const wtsd = rows.find((r) => r.id === WTSD);
  assert.deepEqual(wtsd?.apart, { cohort: false, all: false });
  // 40% over 5 chances: the interval is wide (12-77%), nothing is marked
  const thin = nameVsRows({ him: { [VPIP]: action(2, 5) }, field: f, cohort: 'reg', isHero: false });
  assert.deepEqual(thin[0].apart, { cohort: false, all: false });
});

test('words: neutral, no verdict', () => {
  assert.match(worthALookHint('Regs'), /^Worth a look: .*Regs/);
  assert.match(NAME_VS_TOURNAMENT_LINE, /not split by type/);
  for (const w of [worthALookHint('Fish'), NAME_VS_TOURNAMENT_LINE]) assert.doesNotMatch(w, /exploit|leak|mistake|good|bad|should/i);
});

test('nameVsCohort: his type in cash, No type in tournaments (§14.7, §3.3)', () => {
  assert.equal(nameVsCohort('reg', 'cash'), 'reg');
  assert.equal(nameVsCohort('fish', 'cash'), 'fish');
  assert.equal(nameVsCohort('reg', 'tournament'), 'untyped');
  assert.equal(nameVsCohort('untyped', 'tournament'), 'untyped');
});
