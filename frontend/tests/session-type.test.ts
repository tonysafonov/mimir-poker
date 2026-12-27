/**
 * Tournaments 2: the Cash / Tournament selector (lib/session-type.ts and the shared models that
 * carry the session type). Rules from Hand2Note: a session type change closes the pages after the
 * first and resets page 0's tabs with Hands selected; the gear menu's
 * "Cash Mode (N Hands)" / "Tournaments Mode (N Hands)" items appear only for types with hands;
 * the default type is the most relevant one.
 * Cash requests and keys stay what they were before session types.
 *
 * Run: cd frontend && npx tsx --test tests/session-type.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handsOf, isSessionType, parseSessionType, resolveSessionType, sessionLabel, sessionParam } from '../src/lib/session-type.ts';
import { targetOf } from '../src/lib/players/target.ts';
import { queryKeyOf } from '../src/lib/reports/api.ts';
import { EMPTY_FILTER, parseFilter, serializeFilter, toQuery, withSessionType } from '../src/lib/modern/filter.ts';
import { formatChips, formatHandAmount, formatHandChips, setStatAppearance } from '../src/lib/format/index.ts';
import { formatStakes, isChipStakes } from '../src/lib/utils.ts';
import { wonColumnCaption } from '../src/lib/sessions/format.ts';
import { formatReportValue } from '../src/lib/reports/format-value.ts';
import type { SessionTypeCounts } from '../src/lib/players/types.ts';
import type { Step } from '../src/lib/reports/types.ts';
import { isStep } from '../src/lib/reports/step-guard.ts';

const BTN: Step = { k: 'pos', v: ['BTN'] };
const counts = (cash: number, tour: number): SessionTypeCounts => ({
  cash_hands: cash, tournament_hands: tour, most_relevant: tour > cash ? 'tournament' : 'cash',
});

test('session type values and labels', () => {
  assert.ok(isSessionType('cash') && isSessionType('tournament') && !isSessionType('mtt'));
  assert.equal(parseSessionType('tournament'), 'tournament');
  assert.equal(parseSessionType('x'), null);
  assert.equal(sessionLabel('cash'), 'Cash');
  assert.equal(sessionLabel('tournament'), 'Tournament');
  assert.equal(handsOf(counts(5, 7), 'tournament'), 7);
});

test('resolveSessionType: the pick, else the most relevant, else cash', () => {
  assert.equal(resolveSessionType('cash', counts(1, 9)), 'cash');
  assert.equal(resolveSessionType(null, counts(1, 9)), 'tournament');
  assert.equal(resolveSessionType(null, counts(9, 1)), 'cash');
  assert.equal(resolveSessionType(null, null), 'cash');
});

test('sessionParam: only tournaments carry session_type', () => {
  assert.deepEqual(sessionParam('cash'), {});
  assert.deepEqual(sessionParam(null), {});
  assert.deepEqual(sessionParam('tournament'), { session_type: 'tournament' });
});

test('targetOf keeps the session type; cash adds nothing', () => {
  assert.deepEqual(targetOf({ player_id: 3, session_type: 'tournament' }), { player_id: 3, session_type: 'tournament' });
  assert.deepEqual(targetOf({ alias_id: 2, session_type: 'cash' }), { alias_id: 2 });
  assert.deepEqual(targetOf({ session_type: 'tournament' }), { session_type: 'tournament' });
});

test('modern withSessionType keeps player, dates, stakes; drops the session and the situation', () => {
  const date: Step = { k: 'date', from: '2026-01-01' };
  const stakes: Step = { k: 'stakes', v: ['$0.05/$0.10'] };
  const session: Step = { k: 'session', start: '2026-01-02T10:00:00', end: '2026-01-02T12:00:00' };
  const f = { ...EMPTY_FILTER, steps: [date, stakes, session, BTN, { k: 'row', key: 'V02' } as Step] };
  const t = withSessionType(f, 'tournament');
  assert.equal(t.session_type, 'tournament');
  // a cash session is not in the tournament list: its time window must not scope the new type
  assert.deepEqual(t.steps, [date, stakes]);
  assert.equal(withSessionType(t, 'tournament'), t);
  assert.deepEqual(toQuery(t, 1, new Date(2026, 5, 1)).session_type, 'tournament');
  assert.equal(toQuery(f, 1).session_type, undefined);
  // the resolved most relevant type is passed in when nothing is picked
  assert.equal(toQuery(f, 1, new Date(), 'tournament').session_type, 'tournament');
  assert.equal(parseFilter(serializeFilter(t)).session_type, 'tournament');
  assert.equal(parseFilter(serializeFilter(f)).session_type, undefined);
});

test('chips: Hand2Note\'s chips units (the Count rule); report format "chips"', () => {
  // Hand2Note: Chips and Count are cut to an integer, then shortened or shown with thousands separators
  setStatAppearance({ shorten_amounts: true } as never);
  assert.equal(formatChips(12_345), '12k');
  assert.equal(formatChips(-801.7), '-801');
  assert.equal(formatChips(null), '--');
  assert.equal(formatReportValue(1500, 'chips'), '1.5k');
  assert.equal(formatReportValue(1500, 'money'), '$1.5k');
  setStatAppearance({ shorten_amounts: false } as never);
  assert.equal(formatChips(12_345.9), '12,345');
  setStatAppearance({ shorten_amounts: true } as never);
  // ChipEV/T has no units in Hand2Note (format 'ratio'), like Aggression. One decimal inside
  // (-10, 10), else whole.
  assert.equal(formatReportValue(5.37, 'ratio'), '5.4');
  assert.equal(formatReportValue(55.3, 'ratio'), '55');
  assert.equal(formatReportValue(100, 'ratio'), '100');
  assert.equal(formatReportValue(100, 'pct'), '100');
  assert.equal(formatReportValue((23 / 40) * 100, 'pct'), '58');
  // hand list: rounded to 0 decimals (no currency), then shortened
  assert.equal(formatHandChips(-350), '-350');
  assert.equal(formatHandChips(1234.5), '1235');
});

test('hand list rows: a tournament target shows chips, never "$"', () => {
  // the stat popup / Statistics Hands tab (GeneralHandRow) reads won / ev_diff in chips there
  assert.equal(formatHandAmount(1500, true), '1.5k');
  assert.equal(formatHandAmount(-350, true), '-350');
  assert.equal(formatHandAmount(1500, false), '1.5k$');
  assert.equal(formatHandAmount(null, true), '');
});

test('tournament blinds are not a cash limit', () => {
  assert.ok(isChipStakes('125/250') && isChipStakes('12.5/25'));
  assert.ok(!isChipStakes('$0.05/$0.10') && !isChipStakes('\u20ac0.05/\u20ac0.10'));
  assert.equal(formatStakes('125/250'), '125/250');
  // Hand2Note's tournament blinds: rounded to a whole number, then shortened
  assert.equal(formatStakes('1500/3000'), '1.5k/3k');
  assert.equal(formatStakes('12.5/25'), '12/25');
  assert.equal(formatStakes('25000/50000'), '25k/50k');
  assert.equal(formatStakes('$0.05/$0.10'), 'NL10');
});

test('sessions Won column: Chips Won for tournaments (not Hand2Note\'s Net Won)', () => {
  assert.deepEqual(wonColumnCaption(false), { header: 'Won' });
  assert.equal(wonColumnCaption(true).header, 'Chips Won');
});

test('queryKeyOf: cash unchanged, tournament keyed apart', () => {
  const cash = { workspace_id: 1, chain: [] };
  assert.equal(queryKeyOf(cash), JSON.stringify([1, null, '[]']));
  assert.notEqual(queryKeyOf({ ...cash, session_type: 'tournament' }), queryKeyOf(cash));
});

test('a Tournaments row step is a stored step', () => {
  // a Tournaments split row adds { k: 'tourn', v: [id] }
  assert.ok(isStep({ k: 'tourn', v: [150000010] }));
  assert.ok(!isStep({ k: 'tourn', v: [] }));
  assert.ok(!isStep({ k: 'tourn', v: ['150000010'] }));
});
