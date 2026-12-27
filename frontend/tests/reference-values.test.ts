/** Run from frontend with npx tsx --test tests/reference-values.test.ts. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readReferenceValues, writeReferenceValues } from '../src/hooks/useReferenceValues.ts';
import { GENERAL_CELLS, GENERAL_CELL_IDS } from '../src/lib/h2n-layout.ts';
import {
  DEFAULT_RANGES, referencePoint, REFERENCE_IDS, REFERENCE_MIN_SAMPLE, parseReferenceForm, readReferenceRanges,
  referenceDeviationIds, referenceGapText, referenceGlow, referenceLine, referenceScale,
  referenceSummary, referenceVerdict, referenceVerdicts,
} from '../src/lib/statistics/reference-values.ts';

import { REFERENCE_POINTS } from '../src/lib/statistics/reference-points.ts';

const vpip = 'summary.vpip.Total';
const af = 'postflop.af.Flop';
const action = (cases: number, opps: number) => ({ value: (cases / opps) * 100, sample: opps, cases, opps });
// An arbitrary test band centred on half the percentage scale, identical for every frequency.
const ref = { low: 40, high: 60 };
const ranges = Object.fromEntries(REFERENCE_IDS.map((id) => [id, ref]));
const options = { ranges };

test('a new profile has the preset ready and restores an explicit legacy opt-in', () => {
  const initial = { on: false, ranges: DEFAULT_RANGES };
  for (const raw of [null, 'broken', 'null', '{"on":true,"ranges":[]}']) {
    assert.deepEqual(readReferenceValues({ getItem: () => raw }), initial);
  }
  assert.deepEqual(readReferenceValues({ getItem: (key) => key === 'ohm.stats.referenceValues' ? '1' : null }), { ...initial, on: true });
  assert.deepEqual(readReferenceValues({ getItem() { throw new Error('unavailable'); } }), initial);
  assert.deepEqual(parseReferenceForm(new FormData()), { ranges: {} });
});

test('the cash preset covers 95 cells, counts repeats once and keeps personal bounds independent', () => {
  const cells = Object.fromEntries(GENERAL_CELL_IDS.map((id) => [id, action(1, 10)]));
  const verdicts = referenceVerdicts(cells, { ranges: DEFAULT_RANGES });
  assert.equal(Object.keys(REFERENCE_POINTS).length, 95);
  assert.equal(Object.keys(DEFAULT_RANGES).length, 90);
  assert.equal(referenceSummary(verdicts).judged, 90);
  assert.deepEqual(Object.keys(verdicts).sort(), Object.keys(REFERENCE_POINTS).sort());
  assert.deepEqual(DEFAULT_RANGES[vpip], { low: 21, high: 27 });
  assert.equal(referencePoint(vpip, DEFAULT_RANGES[vpip])?.mid, 24);
  assert.equal(referencePoint(vpip, ref), undefined);
  assert.deepEqual(referenceVerdicts(cells, { ranges: DEFAULT_RANGES, session: 'tournament' }), {});
  for (const [id, point] of Object.entries(REFERENCE_POINTS)) {
    const canonical = GENERAL_CELLS[id].sameAs ?? id;
    assert.deepEqual(referencePoint(id, DEFAULT_RANGES[canonical]), point);
    assert.ok(point.low <= point.mid && point.mid <= point.high);
  }
});

test('each reference has a matching point, range, basis and explanation in the public spec', () => {
  const spec = readFileSync(new URL('../../docs/specs/REFERENCE-VALUES.md', import.meta.url), 'utf8');
  const documented = new Set<string>();
  for (const row of spec.split(/\r?\n/)) {
    if (!row.startsWith('| `')) continue;
    const [, key, mid, low, high, basis, explanation] = row.split('|').map((part) => part.trim());
    const id = key.slice(1, -1);
    assert.ok(!documented.has(id), id);
    assert.ok(explanation, id);
    assert.deepEqual(REFERENCE_POINTS[id], { mid: Number(mid), low: Number(low), high: Number(high), basis }, id);
    documented.add(id);
  }
  assert.deepEqual(documented, new Set(Object.keys(REFERENCE_POINTS)));
});

test('one editable pair per measurement, excluding only hand count and win rate', () => {
  assert.equal(new Set(REFERENCE_IDS).size, REFERENCE_IDS.length);
  assert.deepEqual(GENERAL_CELL_IDS.filter((id) => !ranges[GENERAL_CELLS[id].sameAs ?? id]).sort(), [
    'summary.bb100.Total',
    'summary.hands.Total',
  ]);
  for (const id of REFERENCE_IDS) assert.equal(GENERAL_CELLS[id].sameAs, undefined, id);
  assert.deepEqual(readReferenceRanges(ranges), ranges);
});

test('BB and EP ranges survive zero opportunities and apply once the player has a decision', () => {
  for (const id of ['preflop.open_raise.BB', 'preflop.fold_to_3bet.BB',
    'preflop.call_open_raise.EP', 'preflop.three_bet.EP']) {
    const fields = new FormData();
    fields.set(id + '.low', String(ref.low));
    fields.set(id + '.high', String(ref.high));
    const parsed = parseReferenceForm(fields);
    assert.deepEqual(parsed, { ranges: { [id]: ref } });
    const saved = { ranges: readReferenceRanges(parsed.ranges) };
    assert.equal(referenceVerdict(id, { cases: 0, opps: 0 }, saved), null, id);
    assert.equal(referenceVerdict(id, { cases: 0, opps: 1 }, saved)?.place, 'below', id);
    assert.equal(referenceVerdict(id, { cases: 1, opps: 1 }, saved)?.place, 'above', id);
  }
  assert.equal(referenceVerdict('preflop.three_bet_ip.EP', action(1, 1), {
    ranges: { 'preflop.three_bet.EP': ref },
  })?.place, 'above');
});

test('the form saves sparse ranges, accepts both decimal separators and leaves AF uncapped', () => {
  const fields = new FormData();
  fields.set(vpip + '.low', '0');
  fields.set(vpip + '.high', '100');
  fields.set(af + '.low', '0,5');
  fields.set(af + '.high', '100.5');
  fields.set('summary.pfr.Total.low', ' ');
  fields.set('summary.pfr.Total.high', '');
  const parsed = parseReferenceForm(fields);
  assert.deepEqual(parsed, { ranges: { [vpip]: { low: 0, high: 100 }, [af]: { low: 0.5, high: 100.5 } } });
  fields.set(vpip + '.low', '');
  fields.set(vpip + '.high', '');
  assert.deepEqual(parseReferenceForm(fields), { ranges: { [af]: { low: 0.5, high: 100.5 } } });
});

test('invalid pairs block the entire edit, even with other valid rows', () => {
  const fields = new FormData();
  fields.set(af + '.low', '0');
  fields.set(af + '.high', '1');
  for (const [a, b] of [['1', ''], ['', '1'], ['1', '1'], ['1', '0'], ['-1', '1'], ['0', '101'],
    ['1', 'Infinity'], ['0', '0x10'], ['1.11', '2'], ['2%', '3']]) {
    fields.set(vpip + '.low', a);
    fields.set(vpip + '.high', b);
    assert.deepEqual(parseReferenceForm(fields), { invalid: vpip });
  }
});

test('storage admits only valid, known, original ranges and explicit opt-in', () => {
  const stock = {
    [vpip]: { ...ref, ignored: 'discard' },
    [af]: { low: 0, high: NaN },
    'summary.pfr.Total': { low: '0', high: 1 },
    'summary.bb100.Total': ref,
    'steal.fold_to_3bet.BTN': ref,
    'summary.hands.Total': ref,
    unknown: ref,
  };
  assert.deepEqual(readReferenceRanges(stock), { [vpip]: ref });
  const storage = { getItem: () => JSON.stringify({ on: 'true', ranges: stock }) };
  assert.deepEqual(readReferenceValues(storage), { on: false, ranges: { [vpip]: ref } });
});

test('sparse, cleared and restored ranges survive reload without overwriting one another', () => {
  const data = new Map<string, string>();
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
  };
  for (const on of [true, false]) {
    const pref = { on, ranges: { [vpip]: ref } };
    writeReferenceValues(pref, storage);
    assert.deepEqual(readReferenceValues(storage), pref);
    assert.deepEqual([...data.keys()], ['ohm.stats.personalRanges.v1']);
  }
  const fields = new FormData();
  for (const id of REFERENCE_IDS) {
    fields.set(id + '.low', '');
    fields.set(id + '.high', '');
  }
  const cleared = parseReferenceForm(fields);
  assert.deepEqual(cleared, { ranges: {} });
  writeReferenceValues({ on: false, ranges: cleared.ranges }, storage);
  assert.deepEqual(readReferenceValues(storage), { on: false, ranges: {} });
  writeReferenceValues({ on: true, ranges: DEFAULT_RANGES }, storage);
  assert.deepEqual(readReferenceValues(storage), { on: true, ranges: DEFAULT_RANGES });
  assert.ok(![...data.values()][0].includes(vpip));
});

test('the landing demo neither reads, saves nor clears the local profile', () => {
  const html = readFileSync(new URL('../landing/demo.html', import.meta.url), 'utf8');
  assert.match(html, /<html\b[^>]*\sdata-demo(?=[\s=>])/);
  const calls: string[] = [];
  const storage = {
    getItem() { calls.push('read'); return null; },
    setItem() { calls.push('write'); },
    removeItem() { calls.push('remove'); },
  };
  assert.deepEqual(readReferenceValues(storage, true), { on: false, ranges: DEFAULT_RANGES });
  writeReferenceValues({ on: true, ranges: { [vpip]: ref } }, storage, true);
  writeReferenceValues({ on: false, ranges: {} }, storage, true);
  assert.deepEqual(calls, []);
});

test('cash comparisons are inclusive and read only the configured, finite observed values', () => {
  for (const cases of [40, 50, 60]) {
    const v = referenceVerdict(vpip, action(cases, 100), options);
    assert.equal(v?.place, 'inside');
    assert.equal(v?.clear, false);
    assert.match(referenceLine(v!), /Your range is 40 to 60/);
  }
  assert.equal(referenceVerdict(vpip, { value: null, sample: 0 }, options), null);
  assert.equal(referenceVerdict(vpip, { value: null, sample: 10 }, options), null);
  assert.equal(referenceVerdict(vpip, {}, options), null);
  assert.deepEqual(referenceVerdicts({}, options), {});
  assert.equal(referenceVerdict(vpip, undefined, options), null);
  assert.equal(referenceVerdict(vpip, action(1, 10), { ranges: { [af]: ref } }), null);
  assert.equal(referenceVerdict(vpip, action(1, 10), { ranges, session: 'tournament' }), null);
  assert.equal(referenceVerdict(af, { value: 'inf', sample: 500 }, options), null);
});

test('WTSD on an inclusive bound tolerates machine noise without rounding away real gaps', () => {
  const id = 'postflop.wtsd.Total';
  const bounds = { low: 29, high: 55 };
  const compare = (value: number) => referenceVerdict(id, { value, sample: 100 }, { ranges: { [id]: bounds } });
  for (const value of [(29 / 100) * 100, (55 / 100) * 100]) {
    const verdict = compare(value);
    assert.equal(verdict?.place, 'inside');
    assert.equal(verdict?.value, value);
    assert.equal(referenceGapText(verdict!), null);
    assert.equal(referenceGlow(verdict!), null);
  }
  assert.equal(compare(bounds.low - 1e-8)?.place, 'below');
  assert.equal(compare(bounds.high + 1e-8)?.place, 'above');
});

test('a share is clear only when its entire Wilson interval is outside the range', () => {
  for (const id of [vpip, 'postflop.afq.Flop', 'postflop.wtsd.Total', 'postflop.wsd.Total',
    'postflop.wwsf.Total', 'postflop.vs_missed_cbet.Flop']) {
    const v = referenceVerdict(id, { value: 65, sample: 100 }, options);
    assert.equal(v?.place, 'above', id);
    assert.ok(v?.interval && v.interval[0] < ref.high && v.interval[1] > ref.high, id);
    assert.equal(v.clear, false, id);
    assert.equal(referenceVerdict(id, { value: 65, sample: 100000 }, options)?.clear, true, id);
    assert.equal(referenceVerdict(id, { value: 65, sample: null }, options)?.clear, false, id);
    assert.equal(referenceVerdict(id, { value: 65, sample: 0 }, options), null, id);
  }
});

test('Aggression and 4-Bet Range use minimum samples, including the smaller side of a product', () => {
  const custom = { ranges: { [af]: { low: 0, high: 1 }, 'preflop.four_bet_range.Total': { low: 0, high: 1 } } };
  const big = referenceVerdict(af, { value: 2, sample: REFERENCE_MIN_SAMPLE }, custom);
  assert.equal(big?.interval, null);
  assert.equal(big?.clear, true);
  const small = referenceVerdict(af, { value: 2, sample: REFERENCE_MIN_SAMPLE - 1 }, custom);
  assert.equal(small?.place, 'above');
  assert.equal(small?.clear, false);
  const input = { value: 2, sample: 1000, inputs: { open_raise_opps: 1000, four_bet_opps: 10 } };
  assert.equal(referenceVerdict('preflop.four_bet_range.Total', input, custom)?.clear, false);
  input.inputs.four_bet_opps = 1000;
  assert.equal(referenceVerdict('preflop.four_bet_range.Total', input, custom)?.clear, true);
});

test('the reference uses the overall figure and sample even with a versus-Hero result', () => {
  const input = { ...action(500, 1000), vs_user: action(320, 400) };
  const verdict = referenceVerdicts({ [vpip]: input }, options)[vpip];
  assert.equal(verdict.place, 'inside');
  assert.equal(verdict.sample, 1000);
});

test('repeated cells share one personal range and one stop in summary and navigation', () => {
  const original = 'preflop.fold_to_3bet.BTN';
  const repeat = 'steal.fold_to_3bet.BTN';
  const cells = { [original]: action(900, 1000), [repeat]: action(900, 1000) };
  const shared = { ranges: { [original]: ref } };
  const verdicts = referenceVerdicts(cells, shared);
  assert.equal(verdicts[original].ref, verdicts[repeat].ref);
  assert.deepEqual(referenceSummary(verdicts), { above: 1, below: 0, unsure: 0, inside: 0, judged: 1 });
  assert.deepEqual(referenceDeviationIds(verdicts, [repeat, original]), [original]);
  const onlyRepeat = referenceVerdicts({ [repeat]: cells[repeat] }, shared);
  assert.equal(referenceSummary(onlyRepeat).above, 1);
  assert.deepEqual(referenceDeviationIds(onlyRepeat, [original, repeat]), [repeat]);
});

test('the summary counts SRP and all pots separately and keeps uncertain gaps apart', () => {
  const cells = {
    'postflop.fold_to_cbet.Flop': action(900, 1000),
    'postflop.vs_cbet_raised.Fold': action(900, 1000),
    [vpip]: action(100, 1000),
    'summary.pfr.Total': action(500, 1000),
    'preflop.squeeze.Total': action(13, 20),
  };
  const verdicts = referenceVerdicts(cells, options);
  assert.deepEqual(referenceSummary(verdicts), { above: 2, below: 1, unsure: 1, inside: 1, judged: 5 });
  assert.deepEqual(
    referenceDeviationIds(verdicts, [vpip, 'preflop.squeeze.Total', 'postflop.fold_to_cbet.Flop']),
    [vpip, 'postflop.fold_to_cbet.Flop'],
  );
});

test('the scale centres the range, clamps off-track values and can widen to fit', () => {
  const inside = referenceScale({ ref, value: 50, interval: null });
  assert.ok(Math.abs(inside.band[0] - 1 / 3) < 1e-9 && Math.abs(inside.band[1] - 2 / 3) < 1e-9);
  assert.equal(inside.dot, 0.5);
  assert.equal(inside.beyond, false);
  const distant = { ref, value: 95, interval: [90, 99] as [number, number] };
  const far = referenceScale(distant);
  assert.equal(far.dot, 1);
  assert.equal(far.beyond, true);
  assert.deepEqual(far.interval, [1, 1]);
  const fit = referenceScale(distant, { fit: true });
  assert.equal(fit.beyond, false);
  assert.ok(fit.dot < 1 && fit.interval![1] < 1 && fit.band[1] < far.band[1]);
});

test('gaps measure from the crossed edge and remain visible after rounding', () => {
  assert.equal(referenceGapText({ ref, value: 70.2, place: 'above' }), '▲10');
  assert.equal(referenceGapText({ ref, value: 65.7, place: 'above' }, 66), '▲6');
  assert.equal(referenceGapText({ ref, value: 30, place: 'below' }, 30), '▼10');
  assert.equal(referenceGapText({ ref, value: 39.4, place: 'below' }, 39.4), '▼0.6');
  assert.equal(referenceGapText({ ref, value: 60.3, place: 'above' }, 60), '▲0.3');
  assert.equal(referenceGapText({ ref, value: 60.01, place: 'above' }, 60), '▲0.1');
  assert.equal(referenceGapText({ ref, value: 50, place: 'inside' }, 50), null);
});

test('the glow marks direction and confidence', () => {
  assert.equal(referenceGlow({ ref, value: 50, place: 'inside', clear: false }), null);
  const near = referenceGlow({ ref, value: 61, place: 'above', clear: true })!;
  const far = referenceGlow({ ref, value: 99, place: 'above', clear: true })!;
  assert.equal(near.side, 'top');
  assert.ok(near.strength < far.strength);
  assert.equal(far.strength, 1);
  assert.equal(referenceGlow({ ref, value: 10, place: 'below', clear: true })!.side, 'bottom');
  const unsure = referenceGlow({ ref, value: 65, place: 'above', clear: false })!;
  assert.equal(unsure.clear, false);
  assert.ok(unsure.strength < near.strength);
});
