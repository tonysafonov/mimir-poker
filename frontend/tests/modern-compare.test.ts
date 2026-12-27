/** Run: cd frontend && npx tsx --test tests/modern-compare.test.ts */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SpotTreeResponse } from '../src/lib/focus/types.ts';
import { SUMMARY_CELL_IDS } from '../src/lib/h2n-layout.ts';
import {
  COMPARE_THIN_SAMPLE, FIELD_WHERE, NO_COMPARE, REGULARS_TOURNAMENT, REGULARS_WHERE, baselineFor, compareBlock, compareCellView, compareColumn,
  compareNote, compareOptions, compareSource, isDeadCheckpoint, localDay, matrixCompareCells, periodTarget, plainChain, rateChange, rateCompare,
  referenceSource, regularsGate, splitCompareCells, wilsonBand, type RegularsGate,
} from '../src/lib/modern/compare.ts';
import { compareQuery, type CompareTarget, type ModernFilter } from '../src/lib/modern/filter.ts';
import type { PlayerTarget } from '../src/lib/players/types.ts';
import { SUMMARY_KEY } from '../src/lib/reports/split-grid.ts';
import type { ReportQuery, SplitColumn, SplitRow, Step } from '../src/lib/reports/types.ts';

const NOW = new Date(2026, 10, 5, 12, 0, 0);
const date: Step = { k: 'date', from: '2026-03-01', to: '2026-03-31' };
const session: Step = { k: 'session', start: '2026-03-02T10:00:00', end: '2026-03-02T12:00:00', label: 'Session' } as Step;
const btn: Step = { k: 'pos', v: ['BTN'], label: 'BTN' };
const rfi: Step = { k: 'row', key: 'P01', label: 'Raise 1st In' };
const other: PlayerTarget = { kind: 'player', id: 9, username: 'rival', site: 'GGPoker' };

const f = (...steps: Step[]): ModernFilter => ({ player: null, steps });
const closed: RegularsGate = { open: false, reason: 'Too few regulars.' };
const options = (x: ModernFilter, checkpoints: { id: number; checkpoint_at: string }[] = [], regulars = closed) =>
  compareOptions({ filter: x, workspaceId: 1, now: NOW, session: 'cash', checkpoints, regulars });
const option = (x: ModernFilter, id: string, checkpoints: { id: number; checkpoint_at: string }[] = [], regulars = closed) =>
  options(x, checkpoints, regulars).find((o) => o.id === id)!;

test('the bar offers the own past first, then the field, then regulars, then anyone else', () => {
  assert.deepEqual(options(f(date)).map((o) => o.id), ['previous_period', 'period', 'checkpoint', 'field', 'regulars', 'player']);
  assert.deepEqual([...new Set(options(f(date)).map((o) => o.group))], ['past', 'field', 'regulars', 'other']);
});

test('previous period: closed without a start, under Last Session or with a session, and each says why', () => {
  assert.equal(option(f(date), 'previous_period').disabled, null);
  assert.match(option(f(), 'previous_period').disabled ?? '', /start date/);
  assert.match(option(f({ k: 'date', to: '2026-03-31' }), 'previous_period').disabled ?? '', /start date/);
  assert.match(option(f({ k: 'date', last_session: true }), 'previous_period').disabled ?? '', /Last Session/);
  assert.match(option(f(date, session), 'previous_period').disabled ?? '', /session/);
  assert.match(option(f({ k: 'date', from: '2026-03-31', to: '2026-03-01' }), 'previous_period').disabled ?? '', /no length/);
});

test('a period and another player are always open; a checkpoint needs one to exist', () => {
  assert.equal(option(f(), 'period').disabled, null);
  assert.equal(option(f(), 'player').disabled, null);
  assert.match(option(f(), 'checkpoint').disabled ?? '', /No checkpoints/);
  assert.equal(option(f(), 'checkpoint', [{ id: 1, checkpoint_at: '2026-03-15T10:00:00' }]).disabled, null);
});

test('the field is closed and says where its numbers are', () => {
  assert.equal(option(f(date), 'field').disabled, FIELD_WHERE);
});

test('regulars follow their gate and show its words either way', () => {
  assert.equal(option(f(), 'regulars').disabled, 'Too few regulars.');
  const open = { open: true, reason: '12 regulars.' };
  assert.equal(option(f(), 'regulars', [], open).disabled, null);
  assert.equal(option(f(), 'regulars', [], open).hint, '12 regulars.');
});

const RULES = { ci_z: 1.96, stack_cuts: [], min_player_hands: 200, min_node_hands: 500, min_players: 10, min_coverage: 0.5, min_gain_hands: 5000 };
const tree = (over: Partial<SpotTreeResponse>) => ({
  session_type: 'cash', norm_source: 'regs', rules: RULES,
  cohort: { players: 14, hands: 120_000, used: true, games: [] },
  ...over,
}) as Pick<SpotTreeResponse, 'session_type' | 'norm_source' | 'cohort' | 'rules'>;

test('the regulars gate opens only on a read regulars norm, and states the rule', () => {
  const open = regularsGate(tree({}));
  assert.equal(open.open, true);
  assert.match(open.reason, /14 regulars/);
  assert.match(open.reason, /200\+ hands/);
  assert.match(open.reason, /50%/);
});

test('the regulars gate stays closed on too few, a pool fallback, no cohort and tournaments', () => {
  const few = regularsGate(tree({ norm_source: 'pool', cohort: { players: 3, hands: 900, used: false, games: [] } }));
  assert.equal(few.open, false);
  assert.match(few.reason, /Needs 10 regulars/);
  assert.match(few.reason, /Found 3/);
  assert.equal(regularsGate(tree({ norm_source: 'pool' })).open, false);
  assert.match(regularsGate(tree({ cohort: null })).reason, /Found 0/);
  assert.deepEqual(regularsGate(tree({ session_type: 'tournament', norm_source: 'none' })), REGULARS_TOURNAMENT);
});

test('every baseline has a name, and only the own past reads as a change', () => {
  const past = compareQuery(f(date), { kind: 'previous_period' }, 1, NOW, 'cash');
  const previous = compareSource({ kind: 'previous_period' }, past);
  assert.equal(previous.name, 'Previous period');
  assert.match(previous.hint, /From 29-01-2026 to 28-02-2026/);
  assert.equal(previous.ownPast, true);
  assert.equal(compareSource({ kind: 'period', from: '2026-01-01', to: '2026-01-31' }).name, 'From 01-01-2026 to 31-01-2026');
  assert.equal(compareSource({ kind: 'checkpoint', id: 2 }, null, [{ id: 2, name: 'New 3-bet range' }]).name, 'Before New 3-bet range');
  assert.equal(compareSource({ kind: 'checkpoint', id: 2 }).name, 'Before the checkpoint');
  assert.equal(compareSource({ kind: 'player', player: other }).name, 'rival');
  assert.equal(compareSource({ kind: 'player', player: other }).ownPast, false);
  assert.equal(compareSource({ kind: 'regulars' }).ownPast, false);
});

test('a file is named as a file and says it is from outside', () => {
  const s = referenceSource({ label: 'Friend', created_on: '2026-10-01', hands: 50_000 });
  assert.equal(s.name, 'File: Friend');
  assert.match(s.hint, /not from this database, saved 2026-10-01, 50,000 hands/);
  assert.equal(s.ownPast, false);
  assert.match(referenceSource({ label: 'Friend', created_on: null, hands: null }).hint, /^Numbers loaded from a file, not from this database\.$/);
});

test('compareBlock: nothing when the hands are known, else the reason', () => {
  const q: ReportQuery = { workspace_id: 1, chain: [] };
  assert.equal(compareBlock(f(), { kind: 'previous_period' }, q), null);
  assert.match(compareBlock(f(), { kind: 'previous_period' }, null) ?? '', /start date/);
  assert.equal(compareBlock(f(), { kind: 'regulars' }, null), REGULARS_WHERE);
  assert.match(compareBlock(f(), { kind: 'checkpoint', id: 1 }, null) ?? '', /no longer exists/);
  assert.match(compareBlock(f(), { kind: 'checkpoint', id: 1 }, null, { checkpoints: 'loading' }) ?? '', /Loading/);
  assert.match(compareBlock(f(), { kind: 'checkpoint', id: 1 }, null, { checkpoints: 'failed' }) ?? '', /could not be read/);
  assert.equal(compareBlock(f(), { kind: 'regulars' }, null, { session: 'tournament' }), REGULARS_TOURNAMENT.reason);
});

test('isDeadCheckpoint: only a checkpoint comparison whose checkpoint is gone', () => {
  const points = [{ id: 1 }];
  assert.equal(isDeadCheckpoint({ kind: 'checkpoint', id: 2 }, points), true);
  assert.equal(isDeadCheckpoint({ kind: 'checkpoint', id: 1 }, points), false);
  assert.equal(isDeadCheckpoint({ kind: 'previous_period' }, []), false);
  assert.equal(isDeadCheckpoint(undefined, []), false);
});

test('periodTarget: both ends kept, an open end is today, no start is no period', () => {
  assert.deepEqual(periodTarget({ k: 'date', from: '2026-01-01', to: '2026-01-31' }, NOW), { kind: 'period', from: '2026-01-01', to: '2026-01-31' });
  assert.deepEqual(periodTarget({ k: 'date', from: '2026-01-01' }, NOW), { kind: 'period', from: '2026-01-01', to: localDay(NOW) });
  assert.equal(localDay(NOW), '2026-11-05');
  assert.equal(periodTarget(null, NOW), null);
  assert.equal(periodTarget({ k: 'date', to: '2026-01-31' }, NOW), null);
  assert.equal(periodTarget({ k: 'date', last_session: true }, NOW), null);
});

test('plainChain: spot steps go, plain steps stay', () => {
  assert.deepEqual(plainChain([date, btn, rfi]), [date, btn]);
});

test('baselineFor own past: the baseline date replaces the date and the session, the rest of the shown chain stays', () => {
  const over: Step = { k: 'date', from: '2026-01-01', to: '2026-01-31' };
  const baseline: ReportQuery = { workspace_id: 1, chain: [over, rfi] };
  const c: CompareTarget = { kind: 'period', from: '2026-01-01', to: '2026-01-31' };
  const shown: ReportQuery = { workspace_id: 1, player_id: 4, session_type: 'tournament', chain: [date, session, btn, rfi] };
  assert.deepEqual(baselineFor(shown, baseline, c), { workspace_id: 1, player_id: 4, session_type: 'tournament', chain: [over, btn, rfi] });
});

test('baselineFor another player: the target changes, the chain stays', () => {
  const baseline: ReportQuery = { workspace_id: 1, alias_id: 7, chain: [date] };
  const shown: ReportQuery = { workspace_id: 1, player_id: 4, chain: [date, session, btn] };
  assert.deepEqual(baselineFor(shown, baseline, { kind: 'player', player: other }), { workspace_id: 1, alias_id: 7, chain: [date, session, btn] });
});

test('baselineFor takes a matrix request without a chain', () => {
  const over: Step = { k: 'date', to: '2026-01-31T10:00:00' };
  assert.deepEqual(baselineFor({ workspace_id: 1 }, { workspace_id: 1, chain: [over] }, { kind: 'checkpoint', id: 1 }), { workspace_id: 1, chain: [over] });
});

const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 0.01, `${a} is not ${b}`);

test('wilsonBand: a known interval, a width at the edges, nothing without a sample', () => {
  const [low, high] = wilsonBand(50, 100)!;
  near(low, 40.38);
  near(high, 59.62);
  const [zero, zeroHigh] = wilsonBand(0, 20)!;
  near(zero, 0);
  assert.ok(zeroHigh > 10, 'a zero on 20 samples still has a width');
  near(wilsonBand(100, 20)![1], 100);
  assert.equal(wilsonBand(50, 0), null);
  assert.equal(wilsonBand(Number.NaN, 10), null);
});

test('a wider sample gives a narrower band', () => {
  const small = wilsonBand(30, 100)!;
  const big = wilsonBand(30, 10_000)!;
  assert.ok(big[1] - big[0] < small[1] - small[0]);
});

test('rateChange: a clear move has a direction, and it is the sign of now minus then', () => {
  assert.equal(rateChange({ value: 40, sample: 2000 }, { value: 30, sample: 2000 })?.direction, 'up');
  assert.equal(rateChange({ value: 30, sample: 2000 }, { value: 40, sample: 2000 })?.direction, 'down');
  near(rateChange({ value: 40, sample: 2000 }, { value: 30, sample: 2000 })?.value ?? 0, 10);
});

test('rateChange: unclear when the interval holds 0, or a side is thin, whatever the size of the move', () => {
  assert.equal(rateChange({ value: 31, sample: 500 }, { value: 30, sample: 500 })?.direction, 'unclear');
  const thin = COMPARE_THIN_SAMPLE - 1;
  assert.equal(rateChange({ value: 90, sample: thin }, { value: 10, sample: 5000 })?.direction, 'unclear');
  assert.equal(rateChange({ value: 90, sample: 5000 }, { value: 10, sample: thin })?.direction, 'unclear');
  assert.equal(rateChange({ value: 90, sample: COMPARE_THIN_SAMPLE }, { value: 10, sample: COMPARE_THIN_SAMPLE })?.direction, 'up');
});

test('rateChange: no number on a side is no change; no sample is no direction', () => {
  assert.equal(rateChange({ value: null, sample: 0 }, { value: 30, sample: 100 }), null);
  assert.equal(rateChange({ value: 30, sample: 100 }, { value: null, sample: 0 }), null);
  assert.deepEqual(rateChange({ value: 40, sample: null }, { value: 30, sample: 100 }), { value: 10, ci: null, direction: 'unclear' });
});

test('rateCompare: a band always, a change only for the own past', () => {
  const now = { value: 40, sample: 2000 };
  const past = { value: 30, sample: 2000 };
  const own = rateCompare(now, past, true);
  assert.equal(own.value, 30);
  assert.ok(own.band);
  assert.equal(own.change?.direction, 'up');
  assert.equal(rateCompare(now, past, false).change, null);
  assert.deepEqual(rateCompare(now, { value: null, sample: 0 }, true), NO_COMPARE);
  assert.deepEqual(rateCompare(now, { value: 30, sample: null }, true), NO_COMPARE);
});

const money: SplitColumn = { id: 'bb100', caption: 'bb/100', format: 'bb100', winnings: true, sample: 'hands' };
const bare: SplitColumn = { id: 'x', caption: 'X', format: 'pct' };
const vpip: SplitColumn = { id: 'vpip', caption: 'VPIP', format: 'pct', sample: 'vpip_opps' };
const pfr: SplitColumn = { id: 'pfr', caption: 'PFR', format: 'pct', sample: 'pfr_opps' };

test('compareColumn: the first percent with a sample, so a report gets one, and money never', () => {
  assert.equal(compareColumn([money, bare, vpip, pfr]), vpip);
  assert.equal(compareColumn([money, bare]), null);
  assert.equal(compareColumn([]), null);
});

const row = (key: string, value: number | null, sample: number): SplitRow =>
  ({ key, caption: key, filter: btn, values: { vpip: value, vpip_opps: sample } }) as SplitRow;

test('splitCompareCells: joined on the row key, a row the baseline lacks has no cell', () => {
  const now = { rows: [row('BTN', 40, 2000), row('CO', 30, 2000)], summary: null };
  const past = { rows: [row('BTN', 30, 2000), row('SB', 20, 2000)], summary: null };
  const cells = splitCompareCells(now, past, vpip, true);
  assert.deepEqual(Object.keys(cells), ['BTN']);
  assert.equal(cells.BTN.value, 30);
  assert.equal(cells.BTN.sample, 2000);
  assert.equal(cells.BTN.change?.direction, 'up');
});

test('splitCompareCells: a sample of 0 is no number, whatever the value says', () => {
  const now = { rows: [row('BTN', 40, 2000)], summary: null };
  const past = { rows: [row('BTN', 0, 0)], summary: null };
  assert.deepEqual(splitCompareCells(now, past, vpip, true).BTN, NO_COMPARE);
});

test('splitCompareCells: the summary, and a baseline of one row as its own summary', () => {
  const summary = { vpip: 35, vpip_opps: 4000 };
  const now = { rows: [row('BTN', 40, 2000), row('CO', 30, 2000)], summary };
  const two = { rows: [row('BTN', 30, 1000), row('CO', 20, 1000)], summary: { vpip: 25, vpip_opps: 2000 } };
  assert.equal(splitCompareCells(now, two, vpip, false)[SUMMARY_KEY].value, 25);
  const one = { rows: [row('BTN', 30, 1000)], summary: null };
  assert.equal(splitCompareCells(now, one, vpip, false)[SUMMARY_KEY].value, 30);
  // No summary row on screen: no cell for it
  assert.ok(!(SUMMARY_KEY in splitCompareCells({ rows: now.rows, summary: null }, two, vpip, false)));
  assert.ok(!(SUMMARY_KEY in splitCompareCells(now, { rows: [], summary: null }, vpip, false)));
});

const OPEN = 'preflop.open_raise.Total';

test('matrixCompareCells: frequencies only, by cell id', () => {
  const now = { [OPEN]: { value: 30, sample: 2000 } };
  const past = {
    [OPEN]: { value: 20, sample: 2000 },
    [SUMMARY_CELL_IDS.bb100]: { value: 9, sample: 2000 },
    [SUMMARY_CELL_IDS.hands]: { value: 2000, sample: null },
    unknown: { value: 5, sample: 100 },
  };
  const cells = matrixCompareCells(now, past, true);
  assert.deepEqual(Object.keys(cells), [OPEN]);
  assert.equal(cells[OPEN].change?.direction, 'up');
});

test('matrixCompareCells: counters win over the rounded value, and a cell without a sample has no line', () => {
  const cells = matrixCompareCells({}, { [OPEN]: { value: 33, cases: 1, opps: 4, sample: 4 } }, false);
  assert.equal(cells[OPEN].value, 25);
  assert.equal(cells[OPEN].change, null);
  assert.deepEqual(matrixCompareCells({}, { [OPEN]: { value: null, sample: 0 } }, true), {});
});

const SOURCE = { name: 'Previous period' };

test('compareCellView: the number, the band and the change, in one sentence for the tooltip', () => {
  const v = compareCellView(rateCompare({ value: 40, sample: 2000 }, { value: 30, sample: 2000 }, true), SOURCE);
  assert.equal(v.band, '28.0 to 32.0');
  assert.equal(v.change?.arrow, '↑');
  assert.equal(v.change?.label, 'Up');
  assert.equal(v.change?.text, '+10.0');
  assert.equal(v.change?.clear, true);
  assert.equal(v.thin, false);
  assert.match(v.title, /^Previous period: .+, likely 28\.0 to 32\.0, sample 2,000, Up \+10\.0$/);
});

test('compareCellView: an unclear change is said in words, and a thin baseline is marked', () => {
  const v = compareCellView(rateCompare({ value: 31, sample: 50 }, { value: 30, sample: 50 }, true), SOURCE);
  assert.equal(v.change?.label, 'No clear change');
  assert.equal(v.change?.clear, false);
  assert.equal(v.thin, true);
});

test('compareCellView: no number, a corridor with no point, and money with a sign', () => {
  assert.equal(compareCellView(NO_COMPARE, SOURCE).text, '--');
  assert.equal(compareCellView(NO_COMPARE, SOURCE).band, null);
  const corridor = compareCellView({ units: 'percent', value: null, band: [20, 35], sample: null, change: null }, { name: 'File: Friend' });
  assert.equal(corridor.text, '');
  assert.equal(corridor.band, '20.0 to 35.0');
  assert.equal(corridor.title, 'File: Friend: 20.0 to 35.0');
  const rate = compareCellView({ units: 'bb100', value: 5, band: [-1, 11], sample: null, change: null }, { name: 'File: Friend' });
  assert.equal(rate.band, '-1.0 to +11.0');
});

test('compareNote: names the source; only the own past explains the arrow', () => {
  const past = compareSource({ kind: 'previous_period' });
  assert.match(compareNote(past, 'VPIP'), /^VPIP compared with Previous period\./);
  assert.match(compareNote(past, null), /^Second line: Previous period\./);
  assert.match(compareNote(past, null), /arrow/);
  assert.doesNotMatch(compareNote(compareSource({ kind: 'player', player: other }), 'VPIP'), /arrow/);
});
