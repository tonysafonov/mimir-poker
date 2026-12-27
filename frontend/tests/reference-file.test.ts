/** Run: cd frontend && npx tsx --test tests/reference-file.test.ts */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SpotNode } from '../src/lib/focus/types.ts';
import { SUMMARY_CELL_IDS } from '../src/lib/h2n-layout.ts';
import {
  NO_REFERENCE, REFERENCE_FILE_KIND, REFERENCE_FILE_VERSION, REFERENCE_LIMITS, buildReference, parseReference, parseStoredReference, referenceBlock,
  referenceCompareCells, referenceNodeCompare, referenceStorageKey, serializeReference, serializeStoredReference, type ReferenceFile,
} from '../src/lib/reference-file.ts';

const OPEN = 'preflop.open_raise.Total';

const node = (over: Partial<SpotNode>): SpotNode => ({
  id: 'open_raise/BB', parent: 'open_raise', dim: 'pos', key: 'BB', keys: { spot: 'open_raise', pos: 'BB' }, group: 'one_raiser',
  label: 'BB', title: 'One raise · BB', steps: [{ k: 'pos', v: ['BB'], label: 'hero_nick' }], hands: 1200, share: 0.1,
  bb100: -20, bb100_se: 5, bb100_ci: [-30, -10], ev_bb100: -18.456, ev_se: 5, ev_ci: [-28.2, -8.7],
  contribution_bb100: -1.8, contribution_se: 0.5, contribution_ci: [-2.8, -0.8], actions: [], norm: null,
  gain_bb100: null, gain_se: null, gain_ci: null,
  ...over,
});

const built = () => buildReference({
  label: '  2025 database ',
  session_type: 'cash',
  created_on: '2026-11-05',
  hands: 50_000,
  cells: {
    [OPEN]: { value: 25.123, sample: 2000, vs_user: { value: 10, sample: 40 } },
    [SUMMARY_CELL_IDS.bb100]: { value: 9, sample: 2000 },
    [SUMMARY_CELL_IDS.hands]: { value: 2000, sample: null },
    'preflop.open_raise.EP': { value: null, sample: 0 },
  },
  trees: [{
    view: 'start',
    dims: ['pos', 'raiser'],
    nodes: [node({}), node({ id: 'other', ev_ci: null, ev_bb100: null })],
  }],
});

const file = (over: object = {}) => JSON.stringify({
  version: REFERENCE_FILE_VERSION, kind: REFERENCE_FILE_KIND, label: 'Friend', session_type: 'cash', created_on: null, hands: null,
  stats: { [OPEN]: { value: 25, low: 20, high: 30, sample: null } }, trees: [],
  ...over,
});

test('a saved file loads back with the same numbers', () => {
  const f = built();
  assert.deepEqual(parseReference(serializeReference(f)), f);
});

test('a file keeps a frequency with its band, and leaves out what has none', () => {
  const f = built();
  assert.deepEqual(Object.keys(f.stats), [OPEN]);
  assert.equal(f.stats[OPEN].value, 25.12);
  assert.equal(f.stats[OPEN].sample, 2000);
  assert.ok(f.stats[OPEN].low < 25.12 && f.stats[OPEN].high > 25.12);
  assert.deepEqual(Object.keys(f.trees[0].nodes), ['open_raise/BB']);
  assert.deepEqual(f.trees[0].nodes['open_raise/BB'], { value: -18.46, low: -28.2, high: -8.7, hands: 1200 });
  assert.equal(f.label, '2025 database');
});

test('numbers only: nothing of a node or a cell but its numbers reaches the file', () => {
  const text = serializeReference(built());
  for (const word of ['hero_nick', 'steps', 'title', 'vs_user', 'bb100_se', 'contribution', 'actions']) assert.ok(!text.includes(word), word);
});

test('anything extra in a loaded file is left behind', () => {
  const text = file({
    player: 'rival',
    hand_ids: ['RC1'],
    stats: { [OPEN]: { value: 25, low: 20, high: 30, name: 'rival', raw_text: 'Poker Hand #RC1' } },
    trees: [{ view: 'start', dims: ['pos'], title: 'rival', nodes: { BB: { value: 1, low: 0, high: 2, player: 'rival' } } }],
  });
  const f = parseReference(text);
  assert.ok(f);
  assert.ok(!serializeReference(f).includes('rival'));
  assert.ok(!serializeReference(f).includes('RC1'));
});

test('bad JSON and other files are ignored', () => {
  assert.equal(parseReference('{not json'), null);
  assert.equal(parseReference('null'), null);
  assert.equal(parseReference('[1,2]'), null);
  assert.equal(parseReference(JSON.stringify({ version: 1, steps: [] })), null);
  assert.equal(parseReference(JSON.stringify({ version: 1, kind: 'mimir-spot', name: 'x', steps: [] })), null);
});

test('a wrong version or kind, no label, no session type: not a reference', () => {
  assert.equal(parseReference(file({ version: 2 })), null);
  assert.equal(parseReference(file({ kind: 'other' })), null);
  assert.equal(parseReference(file({ label: '   ' })), null);
  assert.equal(parseReference(file({ label: 5 })), null);
  assert.equal(parseReference(file({ session_type: 'spin' })), null);
});

test('a file with no number with a band is not a reference', () => {
  assert.equal(parseReference(file({ stats: {} })), null);
  assert.equal(parseReference(file({ stats: { [OPEN]: { value: 25 } } })), null);
  assert.equal(parseReference(file({ stats: 5, trees: 'x' })), null);
});

test('a bad entry is dropped and the rest kept', () => {
  const f = parseReference(file({
    stats: {
      [OPEN]: { value: 25, low: 20, high: 30 },
      'preflop.open_raise.EP': { value: 5, low: 20, high: 30 },   // outside its own band
      'preflop.open_raise.MP': { value: 25, low: 30, high: 20 },  // reversed
      'preflop.open_raise.CO': { low: -5, high: 30 },             // a percent below 0
      'preflop.open_raise.BTN': { low: 20, high: 130 },           // a percent over 100
      [SUMMARY_CELL_IDS.hands]: { value: 5, low: 1, high: 9 },    // a count has no band
      'no.such.cell': { value: 5, low: 1, high: 9 },
      constructor: { value: 5, low: 1, high: 9 },
    },
  }));
  assert.deepEqual(Object.keys(f?.stats ?? {}), [OPEN]);
});

test('a corridor with no point in it is a valid entry; money may go below zero', () => {
  const f = parseReference(file({ stats: { [OPEN]: { low: 20, high: 35 }, [SUMMARY_CELL_IDS.bb100]: { value: 3, low: -2, high: 8 } } }));
  assert.deepEqual(f?.stats[OPEN], { value: null, low: 20, high: 35, sample: null });
  assert.equal(f?.stats[SUMMARY_CELL_IDS.bb100].low, -2);
});

test('a prototype key in a file changes nothing', () => {
  const nodes = '{"__proto__": {"value": 1, "low": 0, "high": 2}, "BB": {"value": 1, "low": 0, "high": 2}}';
  const text = file({ trees: [{ view: 'start', dims: ['pos'], nodes: 0 }] }).replace('"nodes":0', `"nodes":${nodes}`);
  const f = parseReference(text);
  assert.deepEqual(Object.keys(f?.trees[0].nodes ?? {}), ['BB']);
  assert.equal(({} as { value?: number }).value, undefined);
  assert.equal(referenceNodeCompare(f!, 'start', ['pos'], '__proto__').value, null);
  assert.equal(referenceNodeCompare(f!, 'start', ['pos'], 'constructor').value, null);
});

test('a tree with a foreign view or dim, or too many nodes, is left out', () => {
  const nodes = { BB: { value: 1, low: 0, high: 2 } };
  assert.equal(parseReference(file({ trees: [{ view: 'other', dims: [], nodes }] }))?.trees.length, 0);
  assert.equal(parseReference(file({ trees: [{ view: 'start', dims: ['nope'], nodes }] }))?.trees.length, 0);
  const many = Object.fromEntries(Array.from({ length: REFERENCE_LIMITS.MAX_NODES + 1 }, (_, i) => [`n${i}`, nodes.BB]));
  assert.equal(parseReference(file({ trees: [{ view: 'start', dims: [], nodes: many }] }))?.trees.length, 0);
  assert.equal(parseReference(file({ trees: [{ view: 'start', dims: [], nodes: { '<script>': nodes.BB } }] }))?.trees.length, 0);
});

test('limits: a long label is cut, an oversized file is not read', () => {
  assert.equal(parseReference(file({ label: 'x'.repeat(500) }))?.label.length, REFERENCE_LIMITS.MAX_LABEL);
  assert.equal(parseReference(file({ padding: 'x'.repeat(REFERENCE_LIMITS.MAX_BYTES) })), null);
});

test('referenceCompareCells: a band and the source units, never a direction', () => {
  const f = parseReference(file({ stats: { [OPEN]: { low: 20, high: 35 }, [SUMMARY_CELL_IDS.bb100]: { value: 3, low: -2, high: 8, sample: 9000 } } }))!;
  const cells = referenceCompareCells(f);
  assert.deepEqual(cells[OPEN], { units: 'percent', value: null, band: [20, 35], sample: null, change: null });
  assert.deepEqual(cells[SUMMARY_CELL_IDS.bb100], { units: 'bb100', value: 3, band: [-2, 8], sample: 9000, change: null });
});

test('referenceNodeCompare: joins on view, dims and id, and always names the file', () => {
  const f = built();
  const hit = referenceNodeCompare(f, 'start', ['pos', 'raiser'], 'open_raise/BB');
  assert.equal(hit.source, 'File: 2025 database');
  assert.equal(hit.value, -18.46);
  assert.deepEqual(hit.ci, [-28.2, -8.7]);
  assert.equal(hit.hands, 1200);
  assert.equal(hit.change, null);
});

test('referenceNodeCompare: other dims or an unknown spot show no number, not a wrong one', () => {
  const f = built();
  for (const miss of [
    referenceNodeCompare(f, 'start', ['raiser', 'pos'], 'open_raise/BB'),
    referenceNodeCompare(f, 'start', ['pos'], 'open_raise/BB'),
    referenceNodeCompare(f, 'pot', ['pos', 'raiser'], 'open_raise/BB'),
    referenceNodeCompare(f, 'start', ['pos', 'raiser'], 'unopened/BTN'),
  ]) {
    assert.equal(miss.value, null);
    assert.equal(miss.ci, null);
    assert.equal(miss.source, 'File: 2025 database');
  }
});

test('referenceBlock: cash numbers do not read against tournaments', () => {
  assert.equal(referenceBlock({ session_type: 'cash' }, 'cash'), null);
  assert.match(referenceBlock({ session_type: 'cash' }, 'tournament') ?? '', /cash numbers .* shows tournament/);
});

test('the kept file: per workspace, round trip, anything bad is no file', () => {
  assert.notEqual(referenceStorageKey(1), referenceStorageKey(2));
  const f: ReferenceFile = built();
  assert.deepEqual(parseStoredReference(serializeStoredReference({ file: f, active: true })), { file: f, active: true });
  assert.deepEqual(parseStoredReference(serializeStoredReference({ file: f, active: false })), { file: f, active: false });
  assert.deepEqual(parseStoredReference(null), NO_REFERENCE);
  assert.deepEqual(parseStoredReference('{not json'), NO_REFERENCE);
  assert.deepEqual(parseStoredReference(JSON.stringify({ active: true, file: '{}' })), NO_REFERENCE);
  assert.deepEqual(parseStoredReference(serializeStoredReference(NO_REFERENCE)), NO_REFERENCE);
});
