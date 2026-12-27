/**
 * The Spots column strip (lib/spots/column-strip.ts, docs/specs/MODERN-UI.md "Spots" › "Columns" ›
 * "Strip"): widths and folding (240–300 px columns, the root 180 px, the selection's column and its
 * right neighbour never fold, one column under 900 px), the path line's parts, the keys of a column
 * and typeahead. Our own rules, not checked against Hand2Note.
 * Run: cd frontend && npx tsx --test tests/spots-column-strip.test.ts
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Step } from '../src/lib/reports/types';
import {
  COLUMN_MAX_PX, COLUMN_MIN_PX, ROOT_COLUMN_PX, columnKey, columnLayout, handsEvTitle, pathLineParts, selectionColumn, typeaheadIndex,
} from '../src/lib/spots/column-strip';
import type { ColumnItem, ColumnKind, SpotColumn, SpotColumns, SpotPath } from '../src/lib/spots/columns';

// ── fixtures ──────────────────────────────────────────────────────────────────────────────────

const pathOf = (id: string): SpotPath => ({ branch: 'pot', steps: [{ k: 'tag', v: [id] } as unknown as Step] });

function item(id: string, label: string, over: Partial<ColumnItem> = {}): ColumnItem {
  return {
    id, kind: 'level', key: id, label, letters: null, multiway: false, yours: false, words: `${label} words`,
    hands: 100, share: 0.5, ev_bb100: 10, ev_se: 1, ev_ci: [5, 15], bb100: 8, contribution_bb100: null, contribution_ci: null,
    norm: null, rate: null, summed: false, money: true, node: null, line: null, members: [id], path: pathOf(id),
    opens: true, end: null, pot: null, toggle: null, ...over,
  };
}

function column(id: string, kind: ColumnKind, items: ColumnItem[], selected: string | null = null): SpotColumn {
  return {
    id, kind, street: null, place: id === 'root' ? 'All hands' : id, what: '', hint: '', status: 'ready',
    sections: [{ id: `${id}:s`, head: null, hands: 0, ev_bb100: null, items }], selected, focus: null,
    total: { hands: 1000, ev_bb100: -2 }, money: true,
  };
}

const ROOT = column('root', 'root', [item('branch:start', 'Preflop: what you faced'), item('branch:pot', 'Pots that saw a flop', { hands: 25_608, ev_bb100: 15.3 })], 'branch:pot');
const POTS = column('pots', 'pots', [item('srp', 'SRP', { hands: 19_034 }), item('3bet', '3-bet pot'), item('4bet', '4-bet+'), item('limped', 'Limped')], 'srp');
const MATCHUP = column('matchup', 'matchup', [item('btn', 'BTN vs BB', { hands: 2141, ev_bb100: 6.26 }), item('co', 'CO vs BB'), item('bb', 'BB vs BTN'), item('mw', 'Multiway')], 'btn');
const MOVE = column('move', 'move', [item('xB', 'Bet'), item('xX', 'Check'), item('bF', 'Fold', { opens: false, end: 'folded' })], 'xB');
const ANSWER = column('answer', 'answer', [item('c', 'call'), item('f', 'fold', { opens: false }), item('r', 'raise')]);

const FIVE = [ROOT, POTS, MATCHUP, MOVE, ANSWER];
const ROOT_PATH: SpotPath = { branch: null, steps: [] };

// ── layout ────────────────────────────────────────────────────────────────────────────────────

test('selectionColumn: the deepest column with a selected row', () => {
  assert.equal(selectionColumn(FIVE), 3);
  assert.equal(selectionColumn([column('root', 'root', [item('a', 'A')])]), -1);
});

test('everything fits: nothing folds, the root keeps 180 px, the others share the rest within 240–300', () => {
  const l = columnLayout(FIVE, 2000);
  assert.equal(l.folded, 0);
  assert.deepEqual(l.shown, [0, 1, 2, 3, 4]);
  assert.equal(l.widths[0], ROOT_COLUMN_PX);
  assert.ok(l.widths.slice(1).every((w) => w >= COLUMN_MIN_PX && w <= COLUMN_MAX_PX));
  assert.equal(l.widths[1], COLUMN_MAX_PX);
  assert.equal(l.overflow, false);
  assert.equal(l.single, false);
});

test('a narrower strip folds from the left, the root first', () => {
  // 180 + 4 × 240 = 1,140: fits exactly
  assert.equal(columnLayout(FIVE, 1140).folded, 0);
  assert.equal(columnLayout(FIVE, 1139).folded, 1);
  // without the root 4 × 240 = 960 fits; one px less folds the pots too, and the three left share 959 px up to 300 each
  assert.equal(columnLayout(FIVE, 960).folded, 1);
  const l = columnLayout(FIVE, 959);
  assert.equal(l.folded, 2);
  assert.deepEqual(l.shown, [2, 3, 4]);
  assert.deepEqual(l.widths, [300, 300, 300]);
});

test('the selection\'s column and its right neighbour never fold; past that the strip scrolls', () => {
  // narrow but not single: 900 px holds 3 columns of 240 px, the move column (3) and the answer (4) stay
  const l = columnLayout(FIVE, 900);
  assert.equal(l.folded, 2);
  assert.ok(l.shown.includes(3) && l.shown.includes(4));
  // what stays doesn't fit at its least width (columns past the selection's neighbour) → the strip scrolls
  const tight = columnLayout([{ ...ROOT, selected: 'branch:pot' }, { ...POTS, selected: null }, MATCHUP, MOVE, ANSWER].map((c, i) => (i > 0 ? { ...c, selected: null } : c)), 1000);
  assert.equal(tight.folded, 0);
  assert.equal(tight.overflow, true);
  assert.ok(tight.widths.slice(1).every((w) => w === COLUMN_MIN_PX));
});

test('nothing selected: the last column stays', () => {
  const cols = [column('root', 'root', [item('a', 'A')])];
  assert.deepEqual(columnLayout(cols, 1000), { folded: 0, shown: [0], widths: [ROOT_COLUMN_PX], single: false, overflow: false });
  assert.deepEqual(columnLayout([], 1000).shown, []);
});

test('under 900 px one column: the focused one, else the last; the rest sit in the path line', () => {
  const l = columnLayout(FIVE, 899);
  assert.equal(l.single, true);
  assert.deepEqual(l.shown, [4]);
  assert.equal(l.folded, 4);
  assert.deepEqual(l.widths, [899]);
  assert.deepEqual(columnLayout(FIVE, 600, 2).shown, [2]);
  assert.equal(columnLayout(FIVE, 600, 2).folded, 2);
  // a focus out of range falls back to the last
  assert.deepEqual(columnLayout(FIVE, 600, 9).shown, [4]);
});

// ── the path line ─────────────────────────────────────────────────────────────────────────────

const model = (columns: SpotColumn[], unmapped: Step[] = []): Pick<SpotColumns, 'columns' | 'unmapped' | 'base'> => ({ columns, unmapped, base: [] });

test('path line: nothing while nothing folds', () => {
  assert.deepEqual(pathLineParts(model(FIVE), 0), []);
});

test('path line: All hands, then each folded column\'s selection, each a click back to it', () => {
  const parts = pathLineParts(model(FIVE), 2);
  assert.deepEqual(parts.map((p) => p.label), ['All hands', 'Pots that saw a flop', 'SRP']);
  assert.deepEqual(parts[0].path, ROOT_PATH);
  assert.deepEqual(parts[1].path, pathOf('branch:pot'));
  assert.deepEqual(parts[2].path, pathOf('srp'));
  // hands and EV in the tooltip: 25,608 × 15.3 / 100 = 3,918 bb
  assert.match(parts[1].title ?? '', /25,608 hands · EV \+3,918 bb/);
});

test('path line: steps no column says come last, not clickable', () => {
  const hv: Step = { k: 'stack', v: ['20-40'] } as unknown as Step;
  const parts = pathLineParts(model(FIVE, [hv]), 0);
  assert.equal(parts.length, 1);
  assert.equal(parts[0].path, null);
  assert.equal(parts[0].title, null);
});

test('handsEvTitle: no EV, no money part', () => {
  assert.equal(handsEvTitle({ hands: 2141, ev_bb100: null }), '2,141 hands');
  assert.equal(handsEvTitle({ hands: 2141, ev_bb100: 6.26 }), '2,141 hands · EV +134 bb');
});

// ── keys ──────────────────────────────────────────────────────────────────────────────────────

test('↓ / ↑ move the cursor and select the row (an arrow move: replace)', () => {
  assert.deepEqual(columnKey(FIVE, 2, null, 'ArrowDown', ROOT_PATH), { select: { path: pathOf('co'), how: 'move' }, focus: { column: 2, cursor: 'co' } });
  assert.deepEqual(columnKey(FIVE, 2, 'mw', 'ArrowUp', ROOT_PATH), { select: { path: pathOf('bb'), how: 'move' }, focus: { column: 2, cursor: 'bb' } });
  // at the top: stays, nothing to select again
  assert.deepEqual(columnKey(FIVE, 2, 'btn', 'ArrowUp', ROOT_PATH), { focus: { column: 2, cursor: 'btn' } });
  // a column with nothing selected: ↓ selects its first row
  assert.deepEqual(columnKey(FIVE, 4, null, 'ArrowDown', ROOT_PATH)?.select, { path: pathOf('c'), how: 'move' });
  assert.deepEqual(columnKey(FIVE, 2, null, 'End', ROOT_PATH)?.focus, { column: 2, cursor: 'mw' });
  assert.deepEqual(columnKey(FIVE, 2, 'mw', 'Home', ROOT_PATH), { focus: { column: 2, cursor: 'btn' } });
  assert.deepEqual(columnKey(FIVE, 4, 'r', 'Home', ROOT_PATH)?.select, { path: pathOf('c'), how: 'move' });
});

test('→ / Enter open the row\'s column and focus it; a row that opens nothing stays', () => {
  // the selected row: no new selection, the focus goes right
  assert.deepEqual(columnKey(FIVE, 2, null, 'ArrowRight', ROOT_PATH), { focus: { column: 3, cursor: null } });
  // another row under the cursor: Enter selects it as a click, → as a move
  assert.deepEqual(columnKey(FIVE, 2, 'co', 'Enter', ROOT_PATH), { select: { path: pathOf('co'), how: 'click' }, focus: { column: 3, cursor: null } });
  assert.deepEqual(columnKey(FIVE, 2, 'co', 'ArrowRight', ROOT_PATH)?.select?.how, 'move');
  // a row that ends the hand
  assert.equal(columnKey(FIVE, 3, 'bF', 'ArrowRight', ROOT_PATH), null);
  assert.deepEqual(columnKey(FIVE, 3, 'bF', 'Enter', ROOT_PATH), { select: { path: pathOf('bF'), how: 'click' }, focus: { column: 3, cursor: 'bF' } });
});

test('→ / Enter on a preflop line that goes on follow its link to the pot', () => {
  const pot: SpotPath = { branch: 'pot', steps: [{ k: 'pot', v: ['single_raised'], role: 'caller' }] };
  const cols = [ROOT, column('move', 'move', [item('C', 'Call', { opens: false, pot })])];
  assert.deepEqual(columnKey(cols, 1, null, 'Enter', ROOT_PATH), { select: { path: pot, how: 'click' }, focus: { column: -1, cursor: null } });
  assert.deepEqual(columnKey(cols, 1, null, 'ArrowRight', ROOT_PATH)?.select?.path, pot);
});

test('← selects the parent row and focuses its column; nothing left of the root', () => {
  // a row selected here: the parent row is selected again, this column's child closes
  assert.deepEqual(columnKey(FIVE, 3, null, 'ArrowLeft', ROOT_PATH), { select: { path: pathOf('btn'), how: 'move' }, focus: { column: 2, cursor: 'btn' } });
  // nothing selected here: the path already ends on the parent row, only the focus moves
  assert.deepEqual(columnKey(FIVE, 4, null, 'ArrowLeft', ROOT_PATH), { focus: { column: 3, cursor: 'xB' } });
  assert.equal(columnKey(FIVE, 0, null, 'ArrowLeft', ROOT_PATH), null);
});

test('⌫ closes the last column: the path goes back to the parent of the deepest selection', () => {
  // deepest selection in column 3 (Bet): back to the matchup's BTN vs BB, the answer column closes
  assert.deepEqual(columnKey(FIVE, 4, null, 'Backspace', ROOT_PATH), { select: { path: pathOf('btn'), how: 'click' }, focus: { column: 2, cursor: 'btn' } });
  // only the root selected: back to the root path
  assert.deepEqual(columnKey([ROOT, POTS].map((c, i) => (i === 1 ? { ...c, selected: null } : c)), 1, null, 'Backspace', ROOT_PATH), {
    select: { path: ROOT_PATH, how: 'click' }, focus: { column: 0, cursor: null },
  });
  // nothing selected: nothing to close
  assert.equal(columnKey([{ ...ROOT, selected: null }], 0, null, 'Backspace', ROOT_PATH), null);
});

test('Space selects the row under the cursor; other keys pass through', () => {
  assert.deepEqual(columnKey(FIVE, 2, 'bb', ' ', ROOT_PATH), { select: { path: pathOf('bb'), how: 'click' }, focus: { column: 2, cursor: 'bb' } });
  assert.equal(columnKey(FIVE, 2, null, 'Tab', ROOT_PATH), null);
  assert.equal(columnKey(FIVE, 2, null, 'Escape', ROOT_PATH), null);
  assert.equal(columnKey(FIVE, 9, null, 'ArrowDown', ROOT_PATH), null);
});

test('a cursor on a row that is gone falls back to the selection', () => {
  assert.deepEqual(columnKey(FIVE, 2, 'gone', 'ArrowDown', ROOT_PATH)?.focus, { column: 2, cursor: 'co' });
});

// ── typeahead ─────────────────────────────────────────────────────────────────────────────────

test('typeahead: "b" jumps to the next row starting with it, wrapping; more letters refine from the cursor', () => {
  const rows = [{ label: 'BTN vs BB' }, { label: 'CO vs BB' }, { label: 'BB vs BTN' }, { label: 'Multiway' }];
  assert.equal(typeaheadIndex(rows, -1, 'b'), 0);
  assert.equal(typeaheadIndex(rows, 0, 'b'), 2);
  assert.equal(typeaheadIndex(rows, 2, 'b'), 0);
  assert.equal(typeaheadIndex(rows, 0, 'bb'), 2);
  assert.equal(typeaheadIndex(rows, 0, 'bt'), 0);
  assert.equal(typeaheadIndex(rows, 0, 'M'), 3);
  assert.equal(typeaheadIndex(rows, 0, 'z'), -1);
  assert.equal(typeaheadIndex([], 0, 'a'), -1);
  assert.equal(typeaheadIndex(rows, 0, ''), -1);
});

test('a merged thin row: the arrows put the cursor on it without selecting; Space, Enter or → open it', () => {
  const merged = item('thin:m|s', '2 rows under 20 hands', { kind: 'more', opens: false, toggle: { key: 'm|s', open: false } });
  const col = column('m', 'matchup', [item('btn', 'BTN vs BB'), merged], 'btn');
  const cols = [ROOT, POTS, col];
  assert.deepEqual(columnKey(cols, 2, 'btn', 'ArrowDown', ROOT_PATH), { focus: { column: 2, cursor: 'thin:m|s' } });
  for (const key of [' ', 'Enter', 'ArrowRight']) {
    assert.deepEqual(columnKey(cols, 2, 'thin:m|s', key, ROOT_PATH), { toggle: 'm|s', focus: { column: 2, cursor: 'thin:m|s:hide' } }, key);
  }
  const hide = item('thin:m|s:hide', 'Hide rows under 20 hands', { kind: 'more', opens: false, toggle: { key: 'm|s', open: true } });
  const open = column('m', 'matchup', [item('btn', 'BTN vs BB'), hide], 'btn');
  assert.deepEqual(columnKey([ROOT, POTS, open], 2, 'thin:m|s:hide', 'Enter', ROOT_PATH), { toggle: 'm|s', focus: { column: 2, cursor: 'thin:m|s' } });
});
