/** Run: cd frontend && npx tsx --test tests/reports-steps.test.ts */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { daysLabel, daysOfWeek, daysRange, findPreset, hasAllinStep, lastLabel, lastPresetId, monthsLabel, monthsOf, monthsRange, normaliseOwnSteps, parseLastId, periodLabel, periodOfStep, sessionPresets, splitOwnSteps, stepChips, stepLabel, stepOfPeriod, stripUiFields, timeOfDayHours, timeOfDayLabel, timeOfDayRange, withoutChipPart } from '../src/lib/reports/steps.ts';
import { actionsLineStep, type LineStep } from '../src/lib/lines/step.ts';
import type { Step } from '../src/lib/reports/types.ts';

process.env.TZ = 'Europe/Moscow';

test('stepLabel prefers label, else falls back', () => {
  assert.equal(stepLabel({ k: 'pos', v: ['BTN', 'CO'], label: 'x' }), 'x');
  assert.equal(stepLabel({ k: 'pos', v: ['BTN', 'CO'] }), 'Position: BTN, CO');
  // one chip per table type, named as Hand2Note shows it
  assert.equal(stepLabel({ k: 'mode', v: 'fast' }), 'Zoom');
  assert.equal(stepLabel({ k: 'mode', v: 'regular' }), 'Regular');
  assert.equal(stepLabel({ k: 'tsize', v: [6] }), '6-max');
  assert.equal(stepLabel({ k: 'tsize', v: [2] }), 'Heads-up');
  assert.equal(stepLabel({ k: 'stack', lo: 40, hi: 80 }), '40-80 bb');
  assert.equal(stepLabel({ k: 'stack', lo: 100, hi: null }), '100+ bb');
  assert.equal(stepLabel({ k: 'stack', lo: 0, hi: 20 }), '< 20 bb');
  // the dialog's inclusive step: Hand2Note's Stack Size chip (default ends left out)
  assert.equal(stepLabel({ k: 'stack', lo: 40, hi: 80, incl: true }), '40 ≤ Stack Size ≤ 80');
  assert.equal(stepLabel({ k: 'stack', lo: 0, hi: 100, incl: true }), 'Stack Size ≤ 100');
  assert.equal(stepLabel({ k: 'stack', lo: 50, hi: null, incl: true }), '50 ≤ Stack Size');
  assert.equal(stepLabel({ k: 'stack', lo: 50, hi: 50, incl: true }), 'Stack Size = 50');
  assert.equal(stepLabel({ k: 'room', v: [1] }), 'Room: 1');
  assert.equal(stepLabel({ k: 'date', from: '2026-01-01', to: '2026-02-08' }), 'From 01-01-2026 to 08-02-2026');
  assert.equal(stepLabel({ k: 'date', from: '2026-01-01' }), 'Since 01-01-2026');
  assert.equal(stepLabel({ k: 'date', to: '2026-02-08' }), 'Until 08-02-2026');
  assert.equal(stepLabel({ k: 'date', from: '2026-10-27T20:10:00' }), 'Since 27-10-2026 20:10');
  assert.equal(stepLabel({ k: 'date', last_session: true }), 'Last Session');
});

test('a session chip is captioned in the interface language, not by the stored (English) label', () => {
  const year = new Date().getFullYear();
  const step = { k: 'session', start: `${year}-11-07T22:19:00`, end: `${year}-11-07T23:58:00`, label: 'whatever the backend said' } as Step;
  assert.equal(stepLabel(step), 'November 7, Saturday 22:19'.replace('Saturday', ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][new Date(year, 10, 7).getDay()]));
  assert.equal(stepLabel({ k: 'session', start: 'junk', end: 'junk', label: 'Kept' } as Step), 'Kept');
});

test('normalise orders, drops empties, labels, keeps others', () => {
  const next: Step = { k: 'next', street: 'flop', a: 'bet' };
  const out = normaliseOwnSteps([
    { k: 'date', from: '2026-01-01' },
    next,
    { k: 'pos', v: [] },
    { k: 'stakes', v: ['NL10', 'NL25'] },
    { k: 'row', key: 'P01', label: 'Raise 1st In' },
    { k: 'stack', lo: 0, hi: null },
  ]);
  assert.deepEqual(out.map((s) => s.k), ['row', 'stakes', 'date', 'next']);
  assert.equal(out[1].label, 'NL10, NL25');
  assert.equal(out[0].label, 'Raise 1st In');
  assert.equal(out[3], next);
});

test('split: quick-filter rows are a list (repeats go to other), one step per other kind', () => {
  const p = splitOwnSteps([{ k: 'row', key: 'a' }, { k: 'row', key: 'b' }, { k: 'row', key: 'a' }, { k: 'hour', v: [1] }, { k: 'hour', v: [2] }]);
  assert.deepEqual(p.rows.map((r) => r.key), ['a', 'b']);
  assert.deepEqual(p.hour?.v, [1]);
  assert.deepEqual(p.other, [{ k: 'row', key: 'a' }, { k: 'hour', v: [2] }]);
});

test("own steps follow Hand2Note's chip order", () => {
  const out = normaliseOwnSteps([
    { k: 'stack', lo: 40, hi: 80, incl: true }, { k: 'date', from: '2026-01-01' }, { k: 'lastact', street: 'flop' },
    { k: 'reached', street: 'flop' }, { k: 'month', v: [3] }, { k: 'dow', v: [1] }, { k: 'hour', v: [9] }, { k: 'cells', v: ['AA'] },
    { k: 'known' }, { k: 'mode', v: 'fast' }, { k: 'tsize', v: [6] }, { k: 'wonbb', lo: 2, hi: null }, { k: 'stakes', v: ['NL10'] },
    { k: 'room', v: [1] }, { k: 'allin', street: 'flop' }, { k: 'pos', v: ['BTN'] }, { k: 'row', key: 'P01' },
  ]);
  assert.deepEqual(out.map((s) => s.k), [
    'row', 'pos', 'allin', 'room', 'stakes', 'wonbb', 'tsize', 'mode', 'known', 'cells', 'hour', 'dow', 'month',
    'reached', 'lastact', 'date', 'stack',
  ]);
  // a room step of several rooms (not the dialog's one-room select) passes through as another step
  const two: Step = { k: 'room', v: [1, 2] };
  assert.deepEqual(splitOwnSteps([two]).other, [two]);
});

test('normalise keeps every quick-filter row first, in the given order (the last is the hit point)', () => {
  const out = normaliseOwnSteps([
    { k: 'month', v: [3, 4] }, { k: 'known' }, { k: 'row', key: 'P07', label: '3-Bet' }, { k: 'dow', v: [] },
    { k: 'row', key: 'C01', label: 'Continuation Bet Flop' }, { k: 'hour', v: [9, 10] },
  ]);
  assert.deepEqual(out.map((s) => s.k), ['row', 'row', 'known', 'hour', 'month']);
  assert.deepEqual(out.map((s) => s.label), ['3-Bet', 'Continuation Bet Flop', 'Cards are known', 'From 09:00 to 11:00', 'March to April']);
});

test('time of a day: hours of a range (wraps past midnight), labels in Hand2Note\'s format', () => {
  assert.deepEqual(timeOfDayHours(9, 17), [9, 10, 11, 12, 13, 14, 15, 16]);
  assert.deepEqual(timeOfDayHours(22, 2), [22, 23, 0, 1]);
  assert.deepEqual(timeOfDayHours(0, 24), []);
  assert.deepEqual(timeOfDayHours(5, 5), []);
  assert.deepEqual(timeOfDayRange([22, 23, 0, 1]), { from: 22, to: 2 });
  assert.deepEqual(timeOfDayRange([20, 21, 22, 23]), { from: 20, to: 24 });
  assert.equal(timeOfDayRange([9, 11]), null);
  assert.equal(timeOfDayLabel(timeOfDayHours(9, 17)), 'From 09:00 to 17:00');
  assert.equal(timeOfDayLabel([20, 21, 22, 23]), 'From 20:00 to 24:00');
  assert.equal(timeOfDayLabel([11, 9]), 'Hours 9, 11');
  assert.equal(stepLabel({ k: 'hour', v: [9] }), 'From 09:00 to 10:00');
});

test('day of a week: both ends taken, wraps past Sunday; Hand2Note\'s chip texts', () => {
  assert.deepEqual(daysOfWeek(2, 4), [2, 3, 4]);
  assert.deepEqual(daysOfWeek(6, 7), [6, 7]);
  assert.deepEqual(daysOfWeek(7, 1), [7, 1]);
  assert.equal(daysOfWeek(1, 7).length, 7);
  assert.equal(daysLabel(daysOfWeek(1, 5)), 'Weekdays');
  assert.equal(daysLabel([7, 6]), 'Weekends');
  assert.equal(daysLabel([2]), 'Tuesday');
  assert.equal(daysLabel([2, 3, 4]), 'Tuesday to Thursday');
  assert.equal(daysLabel([5, 6, 7, 1]), 'Friday to Monday');
  assert.equal(daysLabel([1, 3]), 'Monday, Wednesday');
  assert.deepEqual(daysRange([7, 1]), { from: 7, to: 1 });
});

test('month: a range without wrap; one month reads its name (not "March to March")', () => {
  assert.deepEqual(monthsOf(3, 6), [3, 4, 5, 6]);
  assert.deepEqual(monthsOf(6, 3), [3, 4, 5, 6]);
  assert.equal(monthsLabel([3, 4, 5, 6]), 'March to June');
  assert.equal(monthsLabel([3]), 'March');
  assert.equal(monthsLabel([12, 1]), 'January, December');
  assert.deepEqual(monthsRange([5, 4]), { from: 4, to: 5 });
  assert.equal(monthsRange([1, 3]), null);
});

test('new kinds: tabs, labels', () => {
  assert.equal(stepLabel({ k: 'known' }), 'Cards are known');
  assert.equal(stepLabel({ k: 'dow', v: [6, 7] }), 'Weekends');
});

// ── Actions tab chips: one per part (Hand2Note chips) ────────────────────────────

const actions = actionsLineStep({
  streets: { preflop: ['raise'], flop: ['bet_call'], turn: ['check_fold'] },
  last: { flop: true },
  faced: ['open_raise'],
})!;

test('an Actions line gives Faced, Preflop and one chip per postflop street', () => {
  assert.deepEqual(stepChips(actions), [
    { label: 'Faced Open Raise', part: 'faced' },
    { label: 'Preflop: Raise', part: 'preflop' },
    { label: 'Flop: Bet Call (last)', part: 'flop' },
    { label: 'Turn: Check Fold', part: 'turn' },
  ]);
  // any other step: one chip with its label
  assert.deepEqual(stepChips({ k: 'pos', v: ['BTN'] }), [{ label: 'Position: BTN', part: null }]);
  assert.deepEqual(stepChips({ k: 'pos', v: ['BTN'] }, () => 'x'), [{ label: 'x', part: null }]);
});

test('a chip\'s × removes only its part; the rest stays one line step', () => {
  const noFlop = withoutChipPart(actions, 'flop') as LineStep;
  assert.equal(noFlop.k, 'line');
  assert.deepEqual(noFlop.rows, { streets: { preflop: ['raise'], turn: ['check_fold'] }, last: {}, faced: ['open_raise'] });
  assert.equal(noFlop.dsl, actionsLineStep(noFlop.rows!)!.dsl);
  assert.deepEqual(stepChips(noFlop).map((c) => c.part), ['faced', 'preflop', 'turn']);
  const noFaced = withoutChipPart(actions, 'faced') as LineStep;
  assert.equal(noFaced.rows?.faced, undefined);
  assert.deepEqual(stepChips(noFaced).map((c) => c.part), ['preflop', 'flop', 'turn']);
  // the last part: the step goes
  const only = actionsLineStep({ streets: { river: ['bet'] }, last: {} })!;
  assert.equal(withoutChipPart(only, 'river'), null);
  assert.equal(withoutChipPart({ k: 'pos', v: ['BTN'] }, null), null);
});

test('session presets: Hand2Note\'s two rows', () => {
  const list = sessionPresets(new Date(2026, 1, 11, 15, 30));
  assert.deepEqual(list.filter((x) => x.row === 1).map((x) => x.label), ['All Time', 'Today', 'This Week', 'This Month', 'This Year']);
  assert.deepEqual(list.filter((x) => x.row === 2).map((x) => x.label), ['Last 24 Hours', 'Last Week', 'Last Month', 'Last Year', 'Last Session']);
  const p = Object.fromEntries(list.map((x) => [x.id, x]));
  assert.deepEqual([p.today.from, p.today.to], ['2026-02-11', '2026-02-11']);
  assert.equal(p.week.from, '2026-02-09');
  assert.deepEqual([p.last24h.from, p.last24h.to], ['2026-02-10T15:30:00', undefined]);
  assert.deepEqual([p.lastweek.from, p.lastweek.to], ['2026-02-04T15:30:00', undefined]);
  assert.deepEqual([p.lastmonth.from, p.lastmonth.to], ['2026-01-11T15:30:00', undefined]);
  assert.deepEqual([p.lastsession.from, p.lastsession.to], [undefined, undefined]);
  assert.equal(p.all.from, undefined);
});

test('Last N units: ids, labels, windows; legacy ids', () => {
  const now = new Date(2026, 9, 28, 9, 5);
  assert.equal(lastPresetId(3, 'days'), 'last:3:days');
  assert.deepEqual(parseLastId('last:3:days'), { n: 3, unit: 'days' });
  assert.equal(parseLastId('last:0:days'), null);
  assert.equal(parseLastId('last:3:weeks'), null);
  assert.equal(lastLabel(1, 'hours'), 'Last hour');
  const at = (id: string) => { const x = findPreset(id, now, 0)!; return [x.label, x.from, x.to]; };
  assert.deepEqual(at('last:3:days'), ['Last 3 days', '2026-10-25T09:05:00', undefined]);
  assert.deepEqual(at('last:6:hours'), ['Last 6 hours', '2026-10-28T03:05:00', undefined]);
  assert.deepEqual(at('last:2:months'), ['Last 2 months', '2026-08-28T09:05:00', undefined]);
  assert.deepEqual(at('last:1:years'), ['Last year', '2025-10-28T09:05:00', undefined]);
  assert.deepEqual(at('last3'), ['Last 3 months', '2026-07-28T09:05:00', undefined]);
  assert.equal(findPreset('yesterday', now), undefined);
  // the day start hour moves calendar presets, not the exact "Last …" windows
  const early = new Date(2026, 9, 28, 3, 0);
  assert.equal(findPreset('today', early, 5)!.from, '2026-10-27');
  assert.equal(findPreset('last24h', early, 5)!.from, '2026-10-27T03:00:00');
});

test('periods <-> date steps', () => {
  const now = new Date(2026, 9, 28, 9, 5);
  const ls = stepOfPeriod({ kind: 'preset', id: 'lastsession' }, now)!;
  assert.deepEqual(stripUiFields([ls], false), [{ k: 'date', last_session: true }]);
  assert.deepEqual(periodOfStep(ls, now), { kind: 'preset', id: 'lastsession' });
  const n = stepOfPeriod({ kind: 'preset', id: 'last:3:days' }, now)!;
  assert.deepEqual(n, { k: 'date', from: '2026-10-25T09:05:00', to: undefined, label: 'Last 3 days', preset: 'last:3:days' });
  assert.deepEqual(periodOfStep(n, now), { kind: 'preset', id: 'last:3:days' });
  const r = stepOfPeriod({ kind: 'range', from: '2026-10-01' }, now)!;
  assert.deepEqual(periodOfStep(r, now), { kind: 'range', from: '2026-10-01', to: undefined });
  assert.equal(stepOfPeriod({ kind: 'all' }, now), null);
  assert.equal(stepOfPeriod({ kind: 'range' }, now), null);
  assert.equal(periodLabel({ kind: 'preset', id: 'last:2:hours' }, now), 'Last 2 hours');
  // a stored legacy preset step keeps working: "last3" re-derives, "yesterday" keeps its dates
  const legacy = { k: 'date', from: '2026-01-01', to: '2026-01-31', preset: 'yesterday' } as Step;
  assert.deepEqual(periodOfStep(legacy, now), { kind: 'range', from: '2026-01-01', to: '2026-01-31' });
});

test('all-in step: Hand2Note chip text, General tab, chip order after the position (date and stack last)', () => {
  assert.equal(stepLabel({ k: 'allin', street: 'flop' }), 'All-in Flop');
  assert.equal(stepLabel({ k: 'allin', street: 'preflop' }), 'All-in Preflop');
  const own = splitOwnSteps([{ k: 'allin', street: 'turn' }]);
  assert.deepEqual(own.allin, { k: 'allin', street: 'turn' });
  assert.deepEqual(own.other, []);
  const out = normaliseOwnSteps([
    { k: 'date', from: '2026-01-01' },
    { k: 'allin', street: 'turn' },
    { k: 'stack', lo: 40, hi: null },
  ]);
  assert.deepEqual(out.map((s) => s.k), ['allin', 'date', 'stack']);
  assert.equal(out[0].label, 'All-in Turn');
  assert.deepEqual(normaliseOwnSteps([{ k: 'tsize', v: [6] }, { k: 'allin', street: 'turn' }, { k: 'pos', v: ['BTN'] }]).map((s) => s.k),
    ['pos', 'allin', 'tsize']);
});

test('hasAllinStep: any all-in step in the chain (Next actions then has no rows)', () => {
  assert.equal(hasAllinStep([]), false);
  assert.equal(hasAllinStep([{ k: 'pos', v: ['BTN'] }]), false);
  assert.equal(hasAllinStep([{ k: 'pos', v: ['BTN'] }, { k: 'allin', street: 'flop' }]), true);
});

test('went-to-street step: Saw {street} chip, General tab, own slot', () => {
  assert.equal(stepLabel({ k: 'reached', street: 'flop' }), 'Saw Flop');
  assert.deepEqual(splitOwnSteps([{ k: 'reached', street: 'turn' }]).reached, { k: 'reached', street: 'turn' });
});

test('last-action-street step: Hand2Note\'s "Last Action Flop" chip, General tab, own slot', () => {
  assert.equal(stepLabel({ k: 'lastact', street: 'flop' }), 'Last Action Flop');
  assert.equal(stepLabel({ k: 'lastact', street: 'preflop' }), 'Last Action Preflop');
  assert.deepEqual(splitOwnSteps([{ k: 'lastact', street: 'turn' }]).lastact, { k: 'lastact', street: 'turn' });
});

test('amount won or lost step: Hand2Note\'s range chip text (default ends left out), General tab', () => {
  // Chip text: "lo ≤ name ≤ hi", "name = v" for a point
  assert.equal(stepLabel({ k: 'wonbb', lo: 2, hi: 10 }), '2 ≤ Amount Won or Lost (bbs) ≤ 10');
  assert.equal(stepLabel({ k: 'wonbb', lo: 0, hi: 10 }), 'Amount Won or Lost (bbs) ≤ 10');
  assert.equal(stepLabel({ k: 'wonbb', lo: 2.5, hi: null }), '2.5 ≤ Amount Won or Lost (bbs)');
  assert.equal(stepLabel({ k: 'wonbb', lo: 5, hi: 5 }), 'Amount Won or Lost (bbs) = 5');
  const out = normaliseOwnSteps([
    { k: 'lastact', street: 'flop' }, { k: 'wonbb', lo: 0, hi: null }, { k: 'tsize', v: [6] }, { k: 'wonbb', lo: 3, hi: null },
  ]);
  // an empty range is dropped; a second step of a kind stays as another step
  assert.deepEqual(out.map((s) => s.k), ['tsize', 'lastact', 'wonbb']);
});

test('preflop range step: the Hand Strength tab owns it; an empty one is dropped', () => {
  assert.deepEqual(splitOwnSteps([{ k: 'cells', v: ['AA', 'KK'] }]).cells, { k: 'cells', v: ['AA', 'KK'] });
  assert.equal(stepLabel({ k: 'cells', v: ['AA', 'KK', 'QQ', 'AKs', 'AQs', 'AJs'] }), 'AA, KK, QQ, AKs +2');
  assert.deepEqual(normaliseOwnSteps([{ k: 'cells', v: [] }]), []);
});

test('Last N field: 0 = off, clamp on a unit change, bounds, stored out-of-range value stays listed', async () => {
  const { LAST_MAX, lastFieldChange, lastCountOptions } = await import('../src/lib/reports/steps.ts');
  assert.deepEqual(LAST_MAX, { hours: 23, days: 30, months: 11, years: 4 });
  for (const t of ['0', '', 'x', '-3']) assert.equal(lastFieldChange(t, 'days').n, 0);
  assert.equal(lastFieldChange('30', 'months').n, 11);
  assert.equal(lastFieldChange('30', 'days').n, 30);
  assert.equal(lastFieldChange('31', 'days').n, 30);
  assert.equal(lastFieldChange('23', 'hours').n, 23);
  assert.equal(lastFieldChange('24', 'hours').n, 23);
  assert.equal(lastFieldChange('11', 'months').n, 11);
  assert.equal(lastFieldChange('4', 'years').n, 4);
  assert.equal(lastFieldChange('5', 'years').n, 4);
  assert.equal(lastCountOptions('hours', 0).length, 24);
  assert.equal(lastCountOptions('hours', 0).at(-1), '23');
  assert.equal(lastCountOptions('years', 0).at(-1), '4');
  assert.equal(lastCountOptions('hours', 48).at(-1), '48');
  assert.ok(lastCountOptions('hours', 48).includes('48'));
});


// In Hand2Note's date filter the Last field shows 0 hours for every period but Last N; only an
// edit of the Last field itself sets another, and it applies when it differs from the shown value.
test('Last field follows the period: "0 hours" for anything but Last N, a stored count above the max shown', async () => {
  const { lastFieldOfPeriod, initLastField, syncLastField, periodKey } = await import('../src/lib/reports/steps.ts');
  const zero = { n: 0, unit: 'hours' };
  assert.deepEqual(lastFieldOfPeriod({ kind: 'all' }), zero);
  assert.deepEqual(lastFieldOfPeriod({ kind: 'preset', id: 'thismonth' }), zero);
  assert.deepEqual(lastFieldOfPeriod({ kind: 'range', from: '2026-01-01', to: '2026-02-01' }), zero);
  assert.deepEqual(lastFieldOfPeriod({ kind: 'preset', id: 'last:3:days' }), { n: 3, unit: 'days' });
  assert.deepEqual(lastFieldOfPeriod({ kind: 'preset', id: 'last:48:hours' }), { n: 48, unit: 'hours' });
  // a preset, a range or Reset replacing Last N resets the field to 0 hours
  const lastN = initLastField({ kind: 'preset', id: 'last:3:days' });
  for (const p of [{ kind: 'preset', id: 'lastweek' }, { kind: 'range', to: '2026-02-01' }, { kind: 'all' }] as const) {
    assert.deepEqual(syncLastField(lastN, p), { seen: periodKey(p), field: zero });
  }
  // an outside Last N -> Last N with another unit shows the new one
  assert.deepEqual(syncLastField(lastN, { kind: 'preset', id: 'last:2:months' }).field, { n: 2, unit: 'months' });
  // the same period keeps the state object
  assert.equal(syncLastField(lastN, { kind: 'preset', id: 'last:3:days' }), lastN);
});

test('Last field edits: 0 = All Time keeping the unit, a unit change at 0 clears a preset / range, clamp', async () => {
  const { editLastField, initLastField, syncLastField } = await import('../src/lib/reports/steps.ts');
  // Last 3 days -> 0: All Time, the field keeps "days" once the period comes back
  const off = editLastField({ kind: 'preset', id: 'last:3:days' }, '0', 'days');
  assert.deepEqual(off.next, { kind: 'all' });
  assert.deepEqual(off.state.field, { n: 0, unit: 'days' });
  assert.deepEqual(syncLastField(off.state, { kind: 'all' }).field, { n: 0, unit: 'days' });
  // All Time, unit -> days at 0: a deliberate difference. In Hand2Note the period stays
  // All Time, shows Reset and re-applies on Apply; our period carries no unit, so there is nothing to send
  // and the picked unit stays while the period is unchanged
  const unitOnly = editLastField({ kind: 'all' }, '0', 'days');
  assert.equal(unitOnly.next, null);
  assert.equal(syncLastField(unitOnly.state, { kind: 'all' }), unitOnly.state);
  assert.deepEqual(unitOnly.state.field, { n: 0, unit: 'days' });
  // a preset or a range in force shows 0 hours: a unit change goes to All Time with (0, unit)
  for (const p of [{ kind: 'preset', id: 'thismonth' }, { kind: 'range', from: '2026-01-01' }] as const) {
    const r = editLastField(p, '0', 'months');
    assert.deepEqual(r.next, { kind: 'all' });
    assert.deepEqual(syncLastField(r.state, { kind: 'all' }).field, { n: 0, unit: 'months' });
  }
  // a count sets Last N; Last N to Last N with another unit clamps to that unit's max
  assert.deepEqual(editLastField({ kind: 'all' }, '5', 'hours').next, { kind: 'preset', id: 'last:5:hours' });
  const clamped = editLastField({ kind: 'preset', id: 'last:30:days' }, '30', 'months');
  assert.deepEqual(clamped.next, { kind: 'preset', id: 'last:11:months' });
  assert.deepEqual(syncLastField(clamped.state, clamped.next!).field, { n: 11, unit: 'months' });
  // a stored value above the max (48 hours) clamps on any edit
  assert.deepEqual(editLastField({ kind: 'preset', id: 'last:48:hours' }, '48', 'days').next, { kind: 'preset', id: 'last:30:days' });
  // the panel starts from the period
  assert.deepEqual(initLastField({ kind: 'preset', id: 'last:48:hours' }).field, { n: 48, unit: 'hours' });
});

test('position chip reads "Position: BTN", also for a step stored with the bare label', () => {
  assert.equal(stepLabel({ k: 'pos', v: ['BTN', 'CO'] }), 'Position: BTN, CO');
  assert.equal(stepLabel({ k: 'pos', v: ['BTN'], label: 'BTN' }), 'Position: BTN');
});
