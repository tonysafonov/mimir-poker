/**
 * Tests for the pure helpers behind DataGrid.
 * Run: cd frontend && npx tsx --test tests/data-grid.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ariaSortValue,
  clampWidth,
  computeSelection,
  defaultHiddenFor,
  pickTabStop,
  prefsForAddedColumns,
  pruneSelection,
  resetEndReachedMarker,
  rowClickChange,
  visibleIndexes,
  endReachedIndex,
  hiddenFromVisibility,
  mergeSeen,
  nextRowIndex,
  nextSorting,
  parseGridPrefs,
  pinSummaryLast,
  resizeByKey,
  revealScrollTop,
  rowsPerPage,
  selectAllState,
  serializeGridPrefs,
  shouldFireEndReached,
  shouldVirtualize,
  sortDirection,
  splitSummary,
  visibilityFromHidden,
  type ColumnPrefSpec,
} from '../src/components/ui/data-grid/logic.ts';
import { COMPACT_HIDDEN_COLUMNS, HAND_ADDED_HIDDEN, HAND_DEFAULT_HIDDEN } from '../src/lib/hands/hand-columns.ts';

test('nextSorting: a new column starts desc when descFirst, asc otherwise', () => {
  assert.deepEqual(nextSorting([], 'won', true), [{ id: 'won', desc: true }]);
  assert.deepEqual(nextSorting([], 'name', false), [{ id: 'name', desc: false }]);
  assert.deepEqual(nextSorting([{ id: 'name', desc: false }], 'won', true), [{ id: 'won', desc: true }]);
});

test('nextSorting: same column toggles and never clears', () => {
  assert.deepEqual(nextSorting([{ id: 'won', desc: true }], 'won', true), [{ id: 'won', desc: false }]);
  assert.deepEqual(nextSorting([{ id: 'won', desc: false }], 'won', true), [{ id: 'won', desc: true }]);
  // descFirst only matters for the first click
  assert.deepEqual(nextSorting([{ id: 'name', desc: false }], 'name', false), [{ id: 'name', desc: true }]);
});

test('sortDirection / ariaSortValue', () => {
  assert.equal(sortDirection([{ id: 'a', desc: true }], 'a'), 'desc');
  assert.equal(sortDirection([{ id: 'a', desc: false }], 'a'), 'asc');
  assert.equal(sortDirection([{ id: 'a', desc: false }], 'b'), false);
  assert.equal(ariaSortValue('desc'), 'descending');
  assert.equal(ariaSortValue('asc'), 'ascending');
  assert.equal(ariaSortValue(false), 'none');
});

test('nextRowIndex: arrows clamp at the ends', () => {
  assert.equal(nextRowIndex('ArrowDown', 0, 5, 10), 1);
  assert.equal(nextRowIndex('ArrowDown', 4, 5, 10), 4);
  assert.equal(nextRowIndex('ArrowUp', 0, 5, 10), 0);
  assert.equal(nextRowIndex('ArrowUp', 3, 5, 10), 2);
});

test('nextRowIndex: Home/End and pages', () => {
  assert.equal(nextRowIndex('Home', 3, 50, 10), 0);
  assert.equal(nextRowIndex('End', 3, 50, 10), 49);
  assert.equal(nextRowIndex('PageDown', 3, 50, 10), 13);
  assert.equal(nextRowIndex('PageDown', 45, 50, 10), 49);
  assert.equal(nextRowIndex('PageUp', 13, 50, 10), 3);
  assert.equal(nextRowIndex('PageUp', 5, 50, 10), 0);
  assert.equal(nextRowIndex('PageDown', 0, 50, 0), 1, 'page size is at least 1');
});

test('nextRowIndex: no active row lands on a row; other keys and empty grids return null', () => {
  assert.equal(nextRowIndex('ArrowDown', -1, 5, 10), 0);
  assert.equal(nextRowIndex('ArrowUp', -1, 5, 10), 0);
  assert.equal(nextRowIndex('End', -1, 5, 10), 4);
  assert.equal(nextRowIndex('ArrowDown', 99, 5, 10), 0, 'stale index restarts');
  assert.equal(nextRowIndex('Enter', 1, 5, 10), null);
  assert.equal(nextRowIndex('a', 1, 5, 10), null);
  assert.equal(nextRowIndex('ArrowDown', 0, 0, 10), null);
});

test('rowsPerPage keeps one row of overlap and is at least 1', () => {
  assert.equal(rowsPerPage(28 + 340, 28, 34), 9);
  assert.equal(rowsPerPage(40, 28, 34), 1);
  assert.equal(rowsPerPage(400, 28, 0), 1);
});

test('pinSummaryLast: the summary leaves the body wherever sorting put it', () => {
  const rows = [{ id: 'b' }, { id: '__s' }, { id: 'a' }];
  const r = pinSummaryLast(rows, '__s');
  assert.deepEqual(r.body.map((x) => x.id), ['b', 'a']);
  assert.equal(r.summary?.id, '__s');
  const none = pinSummaryLast(rows, null);
  assert.equal(none.body.length, 3);
  assert.equal(none.summary, null);
  assert.notEqual(none.body, rows, 'returns a copy');
  assert.equal(pinSummaryLast([{ id: 'x' }], '__s').summary, null);
});

test('splitSummary: flagged row in data or explicit summary', () => {
  type R = { id: string; total?: boolean };
  const data: R[] = [{ id: 'a' }, { id: 't', total: true }, { id: 'b' }];
  const flagged = splitSummary(data, undefined, (r) => !!r.total);
  assert.deepEqual(flagged.rows.map((r) => r.id), ['a', 'b']);
  assert.equal(flagged.summary?.id, 't');
  const explicit = splitSummary(data, { id: 'x' }, (r) => !!r.total);
  assert.equal(explicit.summary?.id, 'x', 'explicit summary wins');
  assert.equal(explicit.rows.length, 2);
  const plain = splitSummary(data, null);
  assert.equal(plain.rows.length, 3);
  assert.equal(plain.summary, null);
});

const ORDER = ['a', 'b', 'c', 'd', 'e'];

test('computeSelection: single replaces, none clears', () => {
  assert.deepEqual(computeSelection({ mode: 'single', current: ['a'], anchor: 'a', target: 'c', order: ORDER, toggle: true }), {
    ids: ['c'],
    anchor: 'c',
  });
  assert.deepEqual(computeSelection({ mode: 'none', current: ['a'], anchor: null, target: 'c', order: ORDER }), {
    ids: [],
    anchor: null,
  });
});

test('computeSelection: multi click, toggle and ranges', () => {
  const click = computeSelection({ mode: 'multi', current: ['a', 'b'], anchor: 'a', target: 'd', order: ORDER });
  assert.deepEqual(click, { ids: ['d'], anchor: 'd' });
  const add = computeSelection({ mode: 'multi', current: ['a'], anchor: 'a', target: 'c', order: ORDER, toggle: true });
  assert.deepEqual(add, { ids: ['a', 'c'], anchor: 'c' });
  const remove = computeSelection({ mode: 'multi', current: ['a', 'c'], anchor: 'a', target: 'a', order: ORDER, toggle: true });
  assert.deepEqual(remove, { ids: ['c'], anchor: 'a' });
  const range = computeSelection({ mode: 'multi', current: ['b'], anchor: 'b', target: 'd', order: ORDER, range: true });
  assert.deepEqual(range, { ids: ['b', 'c', 'd'], anchor: 'b' });
  const back = computeSelection({ mode: 'multi', current: [], anchor: 'd', target: 'b', order: ORDER, range: true });
  assert.deepEqual(back.ids, ['b', 'c', 'd']);
  const addRange = computeSelection({
    mode: 'multi', current: ['a', 'c'], anchor: 'c', target: 'e', order: ORDER, range: true, toggle: true,
  });
  assert.deepEqual(addRange.ids, ['a', 'c', 'd', 'e']);
  const noAnchor = computeSelection({ mode: 'multi', current: [], anchor: null, target: 'c', order: ORDER, range: true });
  assert.deepEqual(noAnchor, { ids: ['c'], anchor: 'c' });
});

test('selectAllState', () => {
  assert.equal(selectAllState([], ORDER), false);
  assert.equal(selectAllState(['a'], ORDER), 'indeterminate');
  assert.equal(selectAllState(ORDER, ORDER), true);
  assert.equal(selectAllState(['zz'], ORDER), false);
  assert.equal(selectAllState([], []), false);
});

const SPEC: ColumnPrefSpec[] = [
  { id: 'cards', hideable: false, minSize: 60, maxSize: 200 },
  { id: 'won', hideable: true, minSize: 40, maxSize: 300 },
  { id: 'date', hideable: true, minSize: 40, maxSize: 300 },
];

test('parseGridPrefs: round trip', () => {
  const raw = serializeGridPrefs({ hidden: ['date'], widths: { won: 90 } });
  assert.deepEqual(parseGridPrefs(raw, SPEC), { hidden: ['date'], widths: { won: 90 } });
});

test('parseGridPrefs: validates and drops what no longer applies', () => {
  const raw = JSON.stringify({
    v: 1,
    hidden: ['cards', 'gone', 'won', 'won', 7],
    widths: { won: 5000, date: 'wide', cards: 10, gone: 100, x: NaN },
  });
  // 'gone' is not a column right now: it stays hidden for when it is (Reports split columns
  // follow the rows); 'cards' can't be hidden
  assert.deepEqual(parseGridPrefs(raw, SPEC), { hidden: ['gone', 'won'], widths: { won: 300, cards: 60 } });
});

test('parseGridPrefs: hidden ids survive a grid without those columns', () => {
  const raw = serializeGridPrefs({ hidden: ['next:flop:bet', 'won'], widths: {} });
  const loading: ColumnPrefSpec[] = [{ id: 'entry', hideable: false, minSize: 60, maxSize: 300 }];
  assert.deepEqual(parseGridPrefs(raw, loading).hidden, ['next:flop:bet', 'won']);
});

test('parseGridPrefs: malformed input yields empty prefs', () => {
  const empty = { hidden: [], widths: {} };
  assert.deepEqual(parseGridPrefs(null, SPEC), empty);
  assert.deepEqual(parseGridPrefs('', SPEC), empty);
  assert.deepEqual(parseGridPrefs('{not json', SPEC), empty);
  assert.deepEqual(parseGridPrefs('[1,2]', SPEC), empty);
  assert.deepEqual(parseGridPrefs('"str"', SPEC), empty);
  assert.deepEqual(parseGridPrefs(JSON.stringify({ v: 99, hidden: ['won'] }), SPEC), empty, 'unknown version');
  assert.deepEqual(parseGridPrefs(JSON.stringify({ v: 1, hidden: 'won', widths: [1] }), SPEC), empty);
});

test('parseGridPrefs: a default-hidden column added after the prefs were stored starts hidden', () => {
  // prefs stored before the 'date' column existed (it is default-hidden): hidden on arrival
  const before = serializeGridPrefs({ hidden: [], widths: {}, seen: ['cards', 'won'] });
  assert.deepEqual(parseGridPrefs(before, SPEC, ['date']).hidden, ['date']);
  // stored after the user showed it: it stays shown
  const shown = serializeGridPrefs({ hidden: [], widths: {}, seen: ['cards', 'won', 'date'] });
  assert.deepEqual(parseGridPrefs(shown, SPEC, ['date']).hidden, []);
  // a column the user hid himself stays hidden once, not twice
  const hid = serializeGridPrefs({ hidden: ['won'], widths: {}, seen: ['cards'] });
  assert.deepEqual(parseGridPrefs(hid, SPEC, ['won']).hidden, ['won']);
  // the stored ids come back for the next save
  assert.deepEqual(parseGridPrefs(shown, SPEC, ['date']).seen, ['cards', 'won', 'date']);
});

test('parseGridPrefs: prefs stored without seen ids: an added column starts hidden unless it has a width', () => {
  const resized = JSON.stringify({ v: 1, hidden: [], widths: { date: 90 } });
  // both are added columns: the resized one was shown, the other starts hidden
  assert.deepEqual(parseGridPrefs(resized, SPEC, ['date', 'won'], ['date', 'won']).hidden, ['won']);
  assert.equal(parseGridPrefs(resized, SPEC, ['date'], ['date']).seen, undefined);
  // a default-hidden column the grid doesn't mark as added keeps the stored choice
  assert.deepEqual(parseGridPrefs(resized, SPEC, ['date', 'won']).hidden, []);
});

test('parseGridPrefs: an old pref that showed a default-hidden column without a width keeps it shown', () => {
  // the modern session list case: Won EV shown from the gear, never resized, Won (bb) hidden
  const spec: ColumnPrefSpec[] = [
    { id: 'won', hideable: true, minSize: 40, maxSize: 400 },
    { id: 'won_ev', hideable: true, minSize: 40, maxSize: 400 },
    { id: 'won_bb', hideable: true, minSize: 40, maxSize: 400 },
  ];
  const old = JSON.stringify({ v: 1, hidden: ['won_bb'], widths: {} });
  assert.deepEqual(parseGridPrefs(old, spec, ['won_ev', 'won_bb']).hidden, ['won_bb']);
  // also when another column is marked as added
  assert.deepEqual(parseGridPrefs(old, spec, ['won_ev', 'won_bb'], ['won_bb']).hidden, ['won_bb']);
});

test('hands grid: columns added since prefs were stored without seen ids start hidden where hidden by default', () => {
  // The hands grid's columns before Won (bb) and Hand Value existed ("ohm.grid.hands" prefs could be stored then)
  const OLD_HAND_COLUMNS = [
    'tags', 'replay', 'preflop', 'preflop_actions', 'flop', 'flop_pot', 'flop_actions', 'turn', 'turn_pot',
    'turn_actions', 'river', 'river_pot', 'river_actions', 'stakes', 'won_usd', 'ev_diff', 'played_at',
  ];
  // every default-hidden column (any screen) the old grid didn't have is marked as added
  for (const id of [...HAND_DEFAULT_HIDDEN, ...COMPACT_HIDDEN_COLUMNS]) {
    if (!OLD_HAND_COLUMNS.includes(id)) assert.ok(HAND_ADDED_HIDDEN.includes(id), `${id} missing from HAND_ADDED_HIDDEN`);
  }
  const spec: ColumnPrefSpec[] = [...OLD_HAND_COLUMNS, 'hand_value', 'won_bb'].map((id) => ({ id, hideable: true, minSize: 40, maxSize: 600 }));
  const old = JSON.stringify({ v: 1, hidden: ['stakes'], widths: {} });
  // the compact list (modern Stats tab, same stored prefs) keeps Hand Value and Won (bb) hidden
  const compact = parseGridPrefs(old, spec, [...HAND_DEFAULT_HIDDEN, ...COMPACT_HIDDEN_COLUMNS], HAND_ADDED_HIDDEN).hidden;
  assert.ok(compact.includes('hand_value'));
  assert.ok(compact.includes('won_bb'));
  // the other compact defaults the old prefs knew keep the stored choice (shown)
  assert.ok(!compact.includes('flop_pot'));
  // the full lists show Hand Value (shown by default there) and hide Won (bb)
  const full = parseGridPrefs(old, spec, HAND_DEFAULT_HIDDEN, HAND_ADDED_HIDDEN).hidden;
  assert.deepEqual([...full].sort(), ['stakes', 'won_bb']);
});

test('mergeSeen: stored ids plus the current columns, once each', () => {
  assert.deepEqual(mergeSeen(undefined, SPEC), ['cards', 'won', 'date']);
  assert.deepEqual(mergeSeen(['next:flop:bet', 'won'], SPEC), ['next:flop:bet', 'won', 'cards', 'date']);
});

test('parseGridPrefs: never hides every column', () => {
  const spec: ColumnPrefSpec[] = [{ id: 'a', hideable: true, minSize: 10, maxSize: 100 }];
  assert.deepEqual(parseGridPrefs(JSON.stringify({ v: 1, hidden: ['a'], widths: {} }), spec).hidden, []);
});

test('visibility <-> hidden ids', () => {
  assert.deepEqual(visibilityFromHidden(['a', 'b']), { a: false, b: false });
  assert.deepEqual(hiddenFromVisibility({ a: false, b: true, c: false }), ['a', 'c']);
  assert.deepEqual(hiddenFromVisibility({}), []);
});

test('clampWidth / resizeByKey', () => {
  assert.equal(clampWidth(12.6, 10, 100), 13);
  assert.equal(clampWidth(5, 10, 100), 10);
  assert.equal(clampWidth(500, 10, 100), 100);
  const lim = { min: 40, max: 200 };
  assert.equal(resizeByKey('ArrowRight', 100, lim), 108);
  assert.equal(resizeByKey('ArrowLeft', 100, lim), 92);
  assert.equal(resizeByKey('ArrowRight', 100, lim, true), 132);
  assert.equal(resizeByKey('ArrowLeft', 50, lim, true), 40);
  assert.equal(resizeByKey('ArrowRight', 199, lim), 200);
  assert.equal(resizeByKey('Home', 150, lim), 40);
  assert.equal(resizeByKey('ArrowUp', 100, lim), null);
});

test('revealScrollTop: below the sticky header and above the sticky footer', () => {
  const base = { viewHeight: 300, itemHeight: 30, headerHeight: 28, footerHeight: 30 };
  assert.equal(revealScrollTop({ ...base, scrollTop: 0, itemTop: 100 }), null, 'already visible');
  assert.equal(revealScrollTop({ ...base, scrollTop: 100, itemTop: 110 }), 82, 'hidden under the header');
  assert.equal(revealScrollTop({ ...base, scrollTop: 0, itemTop: 260 }), 20, 'hidden under the footer');
  assert.equal(revealScrollTop({ ...base, scrollTop: 50, itemTop: 20 }), 0, 'never negative');
  assert.equal(revealScrollTop({ scrollTop: 0, viewHeight: 100, itemTop: 120, itemHeight: 20 }), 40);
});

test('endReached: once per row count, within the last rows, not while loading', () => {
  assert.equal(endReachedIndex(100), 90);
  assert.equal(endReachedIndex(5), 0);
  assert.equal(endReachedIndex(100, 20), 80);
  const base = { count: 100, firedForCount: null as number | null };
  assert.equal(shouldFireEndReached({ ...base, lastRenderedIndex: 40 }), false);
  assert.equal(shouldFireEndReached({ ...base, lastRenderedIndex: 90 }), true);
  assert.equal(shouldFireEndReached({ ...base, lastRenderedIndex: 99, firedForCount: 100 }), false);
  assert.equal(shouldFireEndReached({ ...base, lastRenderedIndex: 99, loading: true }), false);
  assert.equal(shouldFireEndReached({ ...base, lastRenderedIndex: 99, firedForCount: 50 }), true);
  assert.equal(shouldFireEndReached({ count: 0, lastRenderedIndex: -1, firedForCount: null }), false);
});

test('shouldVirtualize: explicit flag or auto above 200 rows', () => {
  assert.equal(shouldVirtualize(true, 3), true);
  assert.equal(shouldVirtualize(false, 5000), false);
  assert.equal(shouldVirtualize('auto', 200), false);
  assert.equal(shouldVirtualize('auto', 201), true);
  assert.equal(shouldVirtualize(undefined, 201), true);
});

test('computeSelection: shift range without an anchor uses the active row', () => {
  const order = ['a', 'b', 'c', 'd'];
  const res = computeSelection({ mode: 'multi', current: [], anchor: null, activeId: 'b', target: 'c', order, range: true });
  assert.deepEqual(res.ids, ['b', 'c']);
  assert.equal(res.anchor, 'b');
  const res2 = computeSelection({ mode: 'multi', current: [], anchor: 'a', activeId: 'b', target: 'c', order, range: true });
  assert.deepEqual(res2.ids, ['a', 'b', 'c']);
  assert.deepEqual(computeSelection({ mode: 'multi', current: [], anchor: null, target: 'c', order, range: true }).ids, ['c']);
});

test('pruneSelection: null when nothing is stale, else the kept ids in order', () => {
  assert.equal(pruneSelection([], ['a']), null);
  assert.equal(pruneSelection(['a', 'b'], ['b', 'a', 'c']), null);
  assert.deepEqual(pruneSelection(['a', 'x', 'b'], ['a', 'b']), ['a', 'b']);
  assert.deepEqual(pruneSelection(['x'], []), []);
});

test('resetEndReachedMarker: kept while the same list grows, reset on replace or shrink', () => {
  const m = { count: 50, firstId: 'a' };
  assert.equal(resetEndReachedMarker(null, 50, 'a'), null);
  assert.equal(resetEndReachedMarker(m, 50, 'a'), m);
  assert.equal(resetEndReachedMarker(m, 100, 'a'), m);
  assert.equal(resetEndReachedMarker(m, 50, 'z'), null); // same length, replaced data
  assert.equal(resetEndReachedMarker(m, 30, 'a'), null); // shrank
  assert.equal(resetEndReachedMarker(m, 0, null), null);
});

test('visibleIndexes / pickTabStop: the tab stop is a visible rendered row, not overscan', () => {
  const items = Array.from({ length: 20 }, (_, i) => ({ index: i + 5, start: 28 + (i + 5) * 36, end: 28 + (i + 6) * 36 }));
  const vis = visibleIndexes(items, 360, 200, 28, 0);
  assert.ok(vis.length > 0 && vis[0] === 10);
  const rendered = items.map((v) => v.index);
  assert.equal(pickTabStop(vis[1], rendered, vis), vis[1]);
  assert.equal(pickTabStop(5, rendered, vis), vis[0]); // preferred is overscan
  assert.equal(pickTabStop(0, rendered, vis), vis[0]); // preferred not rendered
  assert.equal(pickTabStop(2, [], []), -1);
  assert.equal(pickTabStop(7, [5, 6, 7], []), 7);
  assert.equal(pickTabStop(1, [5, 6, 7], []), 5);
});

test('parseGridPrefs: default hidden columns apply unless the stored prefs knew the column', () => {
  const spec: ColumnPrefSpec[] = [
    { id: 'a', hideable: false, minSize: 40, maxSize: 400 },
    { id: 'b', hideable: true, minSize: 40, maxSize: 400 },
    { id: 'c', hideable: true, minSize: 40, maxSize: 400 },
  ];
  assert.deepEqual(parseGridPrefs(null, spec, ['b', 'a', 'zz']).hidden, ['b']);
  assert.deepEqual(parseGridPrefs('not json', spec, ['c']).hidden, ['c']);
  // stored prefs that knew 'b' and show it win over the default
  assert.deepEqual(parseGridPrefs(serializeGridPrefs({ hidden: [], widths: {}, seen: ['a', 'b', 'c'] }), spec, ['b']).hidden, []);
  // prefs stored without seen ids win for a default-hidden column the grid doesn't mark as added
  assert.deepEqual(parseGridPrefs(serializeGridPrefs({ hidden: [], widths: {} }), spec, ['b']).hidden, []);
  // a column marked as added after those prefs (no width stored for it) starts hidden
  assert.deepEqual(parseGridPrefs(serializeGridPrefs({ hidden: [], widths: {} }), spec, ['b'], ['b']).hidden, ['b']);
  // ... unless the prefs stored a width for it (it was shown and resized)
  assert.deepEqual(parseGridPrefs(serializeGridPrefs({ hidden: [], widths: { b: 90 } }), spec, ['b'], ['b']).hidden, []);
  assert.deepEqual(defaultHiddenFor(spec, ['b', 'c']), ['b', 'c']);
  assert.deepEqual(defaultHiddenFor([spec[1]], ['b']), []);
});

test('rowClickChange: a plain click replaces, clickToggles makes it a toggle in multi grids', () => {
  const plain = { shiftKey: false, metaKey: false, ctrlKey: false };
  assert.deepEqual(rowClickChange(plain, 'multi'), { range: false, toggle: false });
  assert.deepEqual(rowClickChange({ ...plain, metaKey: true }, 'multi'), { range: false, toggle: true });
  assert.deepEqual(rowClickChange({ ...plain, shiftKey: true }, 'multi'), { range: true, toggle: false });
  assert.deepEqual(rowClickChange(plain, 'multi', true), { range: false, toggle: true });
  assert.deepEqual(rowClickChange(plain, 'single', true), { range: false, toggle: false });
  // Hand2Note's Multiple Players grid: clicks tick and untick rows one by one
  const order = ['a', 'b', 'c'];
  const click = (current: string[], target: string) =>
    computeSelection({ mode: 'multi', current, anchor: null, target, order, ...rowClickChange(plain, 'multi', true) }).ids;
  assert.deepEqual(click([], 'a'), ['a']);
  assert.deepEqual(click(['a'], 'c'), ['a', 'c']);
  assert.deepEqual(click(['a', 'c'], 'a'), ['c']);
});

test('prefsForAddedColumns: columns that arrive later take their default or stored visibility', () => {
  const spec = (ids: string[]): ColumnPrefSpec[] => ids.map((id) => ({ id, hideable: id !== 'name', minSize: 40, maxSize: 600 }));
  const later = spec(['name', 'type', 'vpip', 'wtsd', 'rake']);
  // mounted with the fixed columns only, then the response's columns arrive
  const fresh = parseGridPrefs(null, later, ['wtsd', 'rake']);
  const next = prefsForAddedColumns(['name', 'type'], later, fresh, { visibility: {}, widths: {} });
  assert.deepEqual(next, { visibility: { wtsd: false, rake: false }, widths: {} });
  // a stored choice wins for the columns it knew, and what the grid already had stays as it is now
  const stored = parseGridPrefs(serializeGridPrefs({ hidden: ['vpip'], widths: { wtsd: 120 }, seen: ['name', 'type', 'vpip', 'wtsd', 'rake'] }), later, ['wtsd', 'rake']);
  const kept = prefsForAddedColumns(['name', 'type'], later, stored, { visibility: { type: false }, widths: { type: 90 } });
  assert.deepEqual(kept, { visibility: { type: false, vpip: false }, widths: { type: 90, wtsd: 120 } });
  // nothing added: nothing to do
  assert.equal(prefsForAddedColumns(['name', 'type', 'vpip', 'wtsd', 'rake'], later, fresh, { visibility: {}, widths: {} }), null);
});
