/** Winnings graph gear settings. Run: npx tsx --test tests/graph-prefs.test.ts */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_GRAPH_PREFS, graphLines, graphUnit, parseGraphPrefs, serializeGraphPrefs, unitPatch, chartAmount } from '../src/lib/results/graph-prefs';

// Hand2Note's graph units: cash unset -> the main currency, tournaments = Chips.
test('defaults: money on cash graphs, chips on tournament graphs, all-in EV and showdown lines, rakeback off; nothing stored for them', () => {
  assert.deepEqual(parseGraphPrefs(null), DEFAULT_GRAPH_PREFS);
  assert.equal(DEFAULT_GRAPH_PREFS.unit, 'usd');
  assert.equal(graphUnit(DEFAULT_GRAPH_PREFS, false), 'usd');
  assert.equal(graphUnit(DEFAULT_GRAPH_PREFS, true), 'chips');
  assert.equal(DEFAULT_GRAPH_PREFS.tournamentUnit, 'chips');
  assert.equal(DEFAULT_GRAPH_PREFS.rakeback, false);
  assert.equal(serializeGraphPrefs(DEFAULT_GRAPH_PREFS), null);
  assert.deepEqual([...graphLines(DEFAULT_GRAPH_PREFS)].sort(), ['ev', 'nonshowdown', 'poi', 'showdown']);
});

test('stored settings round-trip; unreadable fields fall back one by one', () => {
  const p = { unit: 'bb' as const, tournamentUnit: 'bb' as const, ev: false, showdown: true, nonShowdown: false, rakeback: false, poi: false };
  assert.deepEqual(parseGraphPrefs(serializeGraphPrefs(p)), p);
  assert.deepEqual(parseGraphPrefs('{"unit":"x","ev":"no"}'), DEFAULT_GRAPH_PREFS);
  assert.deepEqual(parseGraphPrefs('not json'), DEFAULT_GRAPH_PREFS);
  assert.deepEqual([...graphLines(p)], ['showdown']);
});

test('settings stored before the lines were split: one showdown switch drove both', () => {
  const p = parseGraphPrefs('{"unit":"bb","ev":true,"showdown":false}');
  assert.equal(p.showdown, false);
  assert.equal(p.nonShowdown, false);
  assert.equal(p.poi, true);
});

test('each graph type keeps its own unit: Big Blinds / Money on cash, Big Blinds / Chips on tournaments', () => {
  const p = { ...DEFAULT_GRAPH_PREFS, ...unitPatch('bb', false) };
  assert.equal(graphUnit(p, false), 'bb');
  assert.equal(graphUnit(p, true), 'chips');
  // picking a unit in a tournament graph's gear leaves the cash unit alone, and back
  const t = { ...p, ...unitPatch('bb', true) };
  assert.equal(graphUnit(t, true), 'bb');
  assert.equal(graphUnit(t, false), 'bb');
  assert.equal(graphUnit({ ...t, ...unitPatch('usd', false) }, true), 'bb');
  assert.deepEqual(unitPatch('usd', false), { unit: 'usd' });
  assert.deepEqual(unitPatch('chips', true), { tournamentUnit: 'chips' });
  assert.deepEqual(unitPatch('bb', false), { unit: 'bb' });
  assert.deepEqual(parseGraphPrefs(serializeGraphPrefs(t)), t);
  assert.equal(parseGraphPrefs('{"tournamentUnit":"usd"}').tournamentUnit, 'chips');
  // settings stored while big blinds were the cash default keep their explicit unit
  assert.equal(parseGraphPrefs('{"unit":"bb","ev":false}').unit, 'bb');
  assert.equal(parseGraphPrefs('{"unit":"x"}').unit, 'usd');
});

test('the rakeback line: off by default, stored, drawn on cash graphs only', () => {
  const p = { ...DEFAULT_GRAPH_PREFS, rakeback: true };
  assert.equal(parseGraphPrefs(serializeGraphPrefs(p)).rakeback, true);
  assert.ok(graphLines(p).has('rakeback'));
  assert.ok(!graphLines(p, true).has('rakeback'));
  assert.ok(!graphLines(DEFAULT_GRAPH_PREFS).has('rakeback'));
});

test('chart amounts: money with its symbol, chips and big blinds without one', () => {
  assert.equal(chartAmount(12.5, 'usd', 2), '$12.50');
  assert.equal(chartAmount(-1500, 'chips', 0), '-1500');
  assert.equal(chartAmount(3.26, 'bb', 1), '3.3');
});
