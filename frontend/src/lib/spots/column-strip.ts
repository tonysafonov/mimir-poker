/**
 * The Spots columns as a strip on screen (docs/specs/MODERN-UI.md "Spots" › "Columns" › "Strip"):
 * which columns fit and which fold into the path line, the path line's parts, and what a key press
 * in a column does. Pure; the components are components/spots/columns/, tests in
 * tests/spots-column-strip.test.ts.
 *
 * - **Widths**: a column is 240–300 px, the root 180 px. Columns that don't fit fold from the left
 *   into the path line; the selection's column and its right neighbour never fold (when even they
 *   don't fit, the strip scrolls). Under 900 px one column is shown: the focused one, else the last.
 * - **Path line**: once a column folds, "All hands" and each folded column's selected row, clickable
 *   (hands and EV in the tooltip); then the steps no column says (`SpotColumns.unmapped`), not
 *   clickable.
 * - **Keys** (each column a listbox): ↑ / ↓ / Home / End move and select (an arrow move replaces the
 *   history entry), typing jumps to a row by its words, → or Enter open the row's column and focus
 *   it, ← goes to the parent row (closing its child), ⌫ closes the last column. A preflop line that stops at preflop
 *   follows its link to the pot on Enter or →. Space selects the row under the cursor. A merged
 *   thin row is no spot: the arrows put the cursor on it without selecting, Space, Enter or → open
 *   its rows (`toggle`).
 *
 * Not checked against Hand2Note: our own layout and keys (Finder's column view).
 */
import { t } from '@/lib/i18n';
import { grouped, signedGrouped } from '@/lib/format';
import { stepLabel } from '@/lib/reports/steps';
import type { Step } from '@/lib/reports/types';
import { evBb, type ColumnItem, type SpotColumn, type SpotColumns, type SpotPath } from '@/lib/spots/columns';
import { pathLabel } from '@/lib/spots/decisions';

// ── widths ────────────────────────────────────────────────────────────────────────────────────

export const COLUMN_MIN_PX = 240;
export const COLUMN_MAX_PX = 300;
export const ROOT_COLUMN_PX = 180;
/** Below this strip width one column is shown. */
export const SINGLE_COLUMN_BELOW_PX = 900;
/** From this window width the panel sits beside the columns, below it under them. */
export const PANEL_BESIDE_FROM_PX = 1600;

type LayoutColumn = Pick<SpotColumn, 'kind' | 'selected'>;

export interface ColumnLayout {
  /** The columns `0..folded-1` sit in the path line. */
  folded: number;
  /** The shown columns' indexes, left to right. */
  shown: number[];
  /** Width in px of each shown column, in `shown`'s order. */
  widths: number[];
  /** One column shown (narrow strip). */
  single: boolean;
  /** Even the kept columns don't fit at their least width: the strip scrolls. */
  overflow: boolean;
}

/** The deepest column with a selected row; -1 when none is selected. */
export function selectionColumn(columns: readonly LayoutColumn[]): number {
  for (let i = columns.length - 1; i >= 0; i -= 1) if (columns[i].selected !== null) return i;
  return -1;
}

const leastWidth = (c: LayoutColumn) => (c.kind === 'root' ? ROOT_COLUMN_PX : COLUMN_MIN_PX);

/**
 * Which columns fit a strip `width` px wide. `focus`: the focused column (the one shown when only
 * one fits); null or out of range = the last.
 */
export function columnLayout(columns: readonly LayoutColumn[], width: number, focus: number | null = null): ColumnLayout {
  const n = columns.length;
  if (n === 0) return { folded: 0, shown: [], widths: [], single: false, overflow: false };
  if (width < SINGLE_COLUMN_BELOW_PX) {
    const one = focus !== null && focus >= 0 && focus < n ? focus : n - 1;
    return { folded: one, shown: [one], widths: [Math.max(0, Math.floor(width))], single: true, overflow: false };
  }
  const sel = selectionColumn(columns);
  // the selection's column and its right neighbour stay; with nothing selected, the last column
  const keepFrom = sel < 0 ? n - 1 : Math.min(sel, n - 1);
  const need = (from: number) => columns.slice(from).reduce((s, c) => s + leastWidth(c), 0);
  let folded = 0;
  while (folded < keepFrom && need(folded) > width) folded += 1;
  const shown = Array.from({ length: n - folded }, (_, i) => folded + i);
  const overflow = need(folded) > width;
  const root = shown.some((i) => columns[i].kind === 'root') ? ROOT_COLUMN_PX : 0;
  const others = shown.filter((i) => columns[i].kind !== 'root').length;
  const each = others > 0 ? Math.min(COLUMN_MAX_PX, Math.max(COLUMN_MIN_PX, Math.floor((width - root) / others))) : 0;
  const widths = shown.map((i) => (columns[i].kind === 'root' ? ROOT_COLUMN_PX : each));
  return { folded, shown, widths, single: false, overflow };
}

// ── the path line ─────────────────────────────────────────────────────────────────────────────

export interface PathLinePart {
  id: string;
  label: string;
  /** Hands and EV of the row; null on a step part. */
  title: string | null;
  /** Where a click goes; null: a step no column says (not clickable). */
  path: SpotPath | null;
}

/** The selected row of a column, if it is one of its rows. */
export function selectedItem(column: Pick<SpotColumn, 'sections' | 'selected'>): ColumnItem | null {
  if (column.selected === null) return null;
  for (const s of column.sections) for (const it of s.items) if (it.id === column.selected) return it;
  return null;
}

/** A row's hands and EV for a tooltip: "2,141 hands · EV +134 bb". */
export function handsEvTitle(it: Pick<ColumnItem, 'hands' | 'ev_bb100'>): string {
  const ev = evBb(it.hands, it.ev_bb100);
  return ev === null
    ? t('{hands} hands', { hands: grouped(it.hands) })
    : t('{hands} hands · EV {ev} bb', { hands: grouped(it.hands), ev: signedGrouped(ev, 0) });
}

/** The path at the root: no branch, the plain steps the trees are read over. */
export const rootPathOf = (model: Pick<SpotColumns, 'base'>): SpotPath => ({ branch: null, steps: [...model.base] });

/** The path line: "All hands" and the folded columns' selections, then the steps no column says. */
export function pathLineParts(model: Pick<SpotColumns, 'columns' | 'unmapped' | 'base'>, folded: number): PathLinePart[] {
  const parts: PathLinePart[] = [];
  if (folded > 0 && model.columns.length > 0) {
    const root = model.columns[0];
    parts.push({ id: 'root', label: root.place, title: root.total ? handsEvTitle(root.total) : null, path: rootPathOf(model) });
    model.columns.slice(0, folded).forEach((col) => {
      const it = selectedItem(col);
      if (it) parts.push({ id: `${col.id}/${it.id}`, label: it.label, title: `${it.words}\n${handsEvTitle(it)}`, path: it.path });
    });
  }
  model.unmapped.forEach((step: Step, i) => {
    parts.push({ id: `step:${i}`, label: pathLabel(step, stepLabel), title: null, path: null });
  });
  return parts;
}

// ── keys ──────────────────────────────────────────────────────────────────────────────────────

export type SelectHow = 'click' | 'move';

export interface ColumnKeyResult {
  select?: { path: SpotPath; how: SelectHow };
  /** Show or hide a section's thin rows (`ColumnItem.toggle.key`). */
  toggle?: string;
  /** The column to focus and its cursor row (null: its selection, else its first row). */
  focus?: { column: number; cursor: string | null };
}

/** A column's rows in order (sections flattened). */
export const columnItems = (column: Pick<SpotColumn, 'sections'>): ColumnItem[] => column.sections.flatMap((s) => s.items);

/** The row under a column's cursor: the cursor's, else the selection, else none (-1). */
export function cursorIndex(column: Pick<SpotColumn, 'sections' | 'selected'>, cursor: string | null): number {
  const items = columnItems(column);
  const byCursor = cursor === null ? -1 : items.findIndex((i) => i.id === cursor);
  if (byCursor >= 0) return byCursor;
  return column.selected === null ? -1 : items.findIndex((i) => i.id === column.selected);
}

/** The key names handled (KeyboardEvent.key). */
export const COLUMN_KEYS = new Set(['ArrowUp', 'ArrowDown', 'Home', 'End', 'ArrowRight', 'ArrowLeft', 'Enter', ' ', 'Backspace']);

const moveTo = (col: SpotColumn, index: number, items: readonly ColumnItem[], k: number): ColumnKeyResult => {
  const it = items[index];
  return {
    ...(col.selected === it.id || it.toggle ? {} : { select: { path: it.path, how: 'move' as const } }),
    focus: { column: k, cursor: it.id },
  };
};

/** A merged thin row's open or close: the cursor goes to the row that takes its place. */
export function toggleResult(it: ColumnItem, k: number): ColumnKeyResult | null {
  if (!it.toggle) return null;
  const merged = `thin:${it.toggle.key}`;
  return { toggle: it.toggle.key, focus: { column: k, cursor: it.toggle.open ? merged : `${merged}:hide` } };
}

/**
 * What a key does in column `k` with the cursor on `cursor` (null: none moved yet). Null: nothing
 * (the key goes on to the page). `focus.column` -1: the deepest column with a selection.
 */
export function columnKey(columns: readonly SpotColumn[], k: number, cursor: string | null, key: string, rootPath: SpotPath): ColumnKeyResult | null {
  const col = columns[k];
  if (!col) return null;
  const items = columnItems(col);
  const cur = cursorIndex(col, cursor);
  switch (key) {
    case 'ArrowDown':
      if (items.length === 0) return null;
      return moveTo(col, cur < 0 ? 0 : Math.min(cur + 1, items.length - 1), items, k);
    case 'ArrowUp':
      if (items.length === 0) return null;
      return moveTo(col, cur <= 0 ? 0 : cur - 1, items, k);
    case 'Home':
      return items.length ? moveTo(col, 0, items, k) : null;
    case 'End':
      return items.length ? moveTo(col, items.length - 1, items, k) : null;
    case ' ': {
      const it = items[cur < 0 ? 0 : cur];
      if (!it) return null;
      if (it.toggle) return toggleResult(it, k);
      return { ...(col.selected === it.id ? {} : { select: { path: it.path, how: 'click' as const } }), focus: { column: k, cursor: it.id } };
    }
    case 'Enter':
    case 'ArrowRight': {
      const it = items[cur < 0 ? 0 : cur];
      if (!it) return null;
      if (it.toggle) return toggleResult(it, k);
      const how: SelectHow = key === 'Enter' ? 'click' : 'move';
      const select = col.selected === it.id ? {} : { select: { path: it.path, how } };
      if (it.opens) return { ...select, focus: { column: k + 1, cursor: null } };
      if (it.pot) return { select: { path: it.pot, how: 'click' }, focus: { column: -1, cursor: null } };
      return key === 'Enter' ? { ...select, focus: { column: k, cursor: it.id } } : null;
    }
    case 'ArrowLeft': {
      if (k === 0) return null;
      const parent = selectedItem(columns[k - 1]);
      // nothing selected here: the parent row is the path already, only the focus moves
      if (!parent || col.selected === null) return { focus: { column: k - 1, cursor: parent?.id ?? null } };
      return { select: { path: parent.path, how: 'move' }, focus: { column: k - 1, cursor: parent.id } };
    }
    case 'Backspace': {
      const d = selectionColumn(columns);
      if (d < 0) return null;
      const parent = d === 0 ? null : selectedItem(columns[d - 1]);
      return {
        select: { path: parent ? parent.path : rootPath, how: 'click' },
        focus: { column: Math.max(0, d - 1), cursor: parent?.id ?? null },
      };
    }
    default:
      return null;
  }
}

const fold = (s: string) => s.toLocaleLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');

/**
 * The row typing jumps to: the first whose words start with `typed`, searched after the cursor and
 * wrapping (a new letter: from the next row; more letters of a word: from the cursor itself).
 */
export function typeaheadIndex(items: readonly Pick<ColumnItem, 'label'>[], cursor: number, typed: string): number {
  if (!typed || items.length === 0) return -1;
  const want = fold(typed);
  const start = typed.length > 1 ? Math.max(cursor, 0) : cursor + 1;
  for (let i = 0; i < items.length; i += 1) {
    const at = (start + i + items.length) % items.length;
    if (fold(items[at].label).startsWith(want)) return at;
  }
  return -1;
}

/** Time in ms after which typed letters start a new search. */
export const TYPEAHEAD_RESET_MS = 600;
