/**
 * The Spots columns side by side with their path line (docs/specs/MODERN-UI.md "Spots" ›
 * "Interaction rules"): the columns that fit (240–300 px, the root 180 px), the rest folded into
 * the path line; the selection's column and its right neighbour never fold; under 900 px one
 * column. The keyboard: each column a listbox,
 * ↑ / ↓ move and select, typing jumps to a row, → or Enter open the row's column and focus it,
 * ← goes to the parent row (closing its child), ⌫ closes the last column, Tab moves between the
 * columns. Layout and keys are lib/spots/column-strip.ts; the columns come
 * from lib/spots/columns.ts `buildColumns`. The strip owns no path: every change goes to
 * `onSelect` (a click pushes a history entry, an arrow move replaces it). A path changed from
 * outside (Back / Forward, the path line) while the keyboard was in the strip brings the focus to
 * the selected row of the deepest column, as on load. A merged thin row opens and closes through
 * `onToggle`.
 */
import { useCallback, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { TooltipProvider } from '@/components/ui/tooltip';
import type { ItemCompare } from '@/lib/spots/column-row';
import {
  TYPEAHEAD_RESET_MS, columnItems, columnKey, columnLayout, cursorIndex, pathLineParts, rootPathOf, selectionColumn, toggleResult, typeaheadIndex,
  type ColumnKeyResult, type SelectHow,
} from '@/lib/spots/column-strip';
import type { ColumnItem, SpotColumn as SpotColumnModel, SpotColumns, SpotPath } from '@/lib/spots/columns';
import { cn } from '@/lib/utils';
import { PathLine } from './PathLine';
import { SpotColumn } from './SpotColumn';

export interface SpotColumnStripProps {
  model: SpotColumns;
  onSelect: (path: SpotPath, how: SelectHow) => void;
  /** The comparison is on: a row's numbers then (null: no such row then). */
  compareOf?: ((item: ColumnItem, column: SpotColumnModel) => ItemCompare | null) | null;
  /** A column's header controls (the Levels gear on the Matchup column). */
  controls?: (column: SpotColumnModel) => ReactNode;
  /** What a column past the map draws. */
  renderSplit?: (column: SpotColumnModel) => ReactNode;
  onRetry?: (column: SpotColumnModel) => void;
  /** On mount, focus the selected row of the deepest column. */
  autoFocus?: boolean;
  /** Show or hide a section's thin rows (`ColumnItem.toggle.key`). */
  onToggle?: (key: string) => void;
  className?: string;
}

interface PendingFocus {
  column: number;
  cursor: string | null;
  /** Wait for the columns after this select (the parent re-renders with a new list). */
  waitFor: readonly SpotColumnModel[] | null;
}

function useWidth<T extends HTMLElement>(): [RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.getBoundingClientRect().width);
    const ro = new ResizeObserver((entries) => setWidth(entries[0].contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

export function SpotColumnStrip({ model, onSelect, compareOf = null, controls, renderSplit, onRetry, autoFocus = false, onToggle, className }: SpotColumnStripProps) {
  const { columns } = model;
  const [boxRef, width] = useWidth<HTMLDivElement>();
  const [focusCol, setFocusCol] = useState<number | null>(null);
  const [cursors, setCursors] = useState<Readonly<Record<string, string>>>({});
  // bumped when a focus is asked for, so the focus pass runs even when the columns stay
  const [focusTick, setFocusTick] = useState(0);
  const lists = useRef(new Map<number, HTMLDivElement>());
  const pending = useRef<PendingFocus | null>(autoFocus ? { column: -1, cursor: null, waitFor: null } : null);
  const typed = useRef({ text: '', at: 0 });
  const rowBox = useRef<HTMLDivElement>(null);

  const layout = columnLayout(columns, width, focusCol);
  const shownKey = layout.shown.join(',');
  const parts = pathLineParts(model, layout.folded);

  const setCursor = useCallback((columnId: string, cursor: string | null) => {
    setCursors((prev) => {
      if ((prev[columnId] ?? null) === cursor) return prev;
      const next = { ...prev };
      if (cursor === null) delete next[columnId];
      else next[columnId] = cursor;
      return next;
    });
  }, []);

  // A focus asked for by a key lands once its column is there (after the parent's re-render)
  const seen = useRef(columns);
  const pathKey = JSON.stringify(model.selection.path);
  const seenPath = useRef(pathKey);
  useLayoutEffect(() => {
    const changed = seen.current !== columns;
    seen.current = columns;
    const moved = seenPath.current !== pathKey;
    seenPath.current = pathKey;
    // the path moved from outside (Back / Forward, the path line): the keyboard follows to the
    // deepest selection when it was in the strip (or got lost with a column that went away)
    if (!pending.current && moved) {
      const at = document.activeElement;
      if (!at || at === document.body || rowBox.current?.contains(at)) pending.current = { column: -1, cursor: null, waitFor: null };
    }
    const want = pending.current;
    // the one shown column follows to the last
    if (!want) {
      if (changed) setFocusCol(null);
      return;
    }
    if (want.waitFor === columns || width === 0) return;
    const n = columns.length;
    if (n === 0) return;
    // on load, the deepest selection: wait until no column is still loading
    if (want.column < 0 && columns.some((c) => c.status === 'loading')) return;
    const deepest = selectionColumn(columns);
    // nothing selected (a chain past the map): the last column
    const k = want.column < 0 ? (deepest >= 0 ? deepest : n - 1) : Math.min(want.column, n - 1);
    setFocusCol(k);
    setCursor(columns[k].id, want.cursor);
    const el = lists.current.get(k);
    if (el) {
      el.focus({ preventScroll: false });
      pending.current = null;
    } else if (shownKey.split(',').includes(String(k)) && columns[k].status !== 'loading') {
      // shown, but no rows to focus (an error, no hands): nothing to wait for
      pending.current = null;
    }
    // else: the column shows on the next render (one column at a time) or its rows are on the way
  }, [columns, width, setCursor, focusTick, shownKey, pathKey]);

  // A new column scrolls into view when the strip scrolls
  const count = columns.length;
  useLayoutEffect(() => {
    const box = rowBox.current;
    if (box && box.scrollWidth > box.clientWidth) box.scrollLeft = box.scrollWidth;
  }, [count]);

  const apply = useCallback((res: ColumnKeyResult) => {
    if (res.toggle) onToggle?.(res.toggle);
    if (res.select) onSelect(res.select.path, res.select.how);
    if (res.focus) {
      pending.current = { column: res.focus.column, cursor: res.focus.cursor, waitFor: res.select ? columns : null };
      setFocusTick((n) => n + 1);
    }
  }, [columns, onSelect, onToggle]);

  const onKey = useCallback((k: number, e: KeyboardEvent<HTMLDivElement>) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const col = columns[k];
    const now = Date.now();
    const typing = typed.current.text !== '' && now - typed.current.at < TYPEAHEAD_RESET_MS;
    if (e.key.length === 1 && (e.key !== ' ' || typing)) {
      const text = (typing ? typed.current.text : '') + e.key;
      typed.current = { text, at: now };
      const items = columnItems(col);
      const at = typeaheadIndex(items, cursorIndex(col, cursors[col.id] ?? null), text);
      e.preventDefault();
      if (at < 0) return;
      const it = items[at];
      apply({ ...(col.selected === it.id || it.toggle ? {} : { select: { path: it.path, how: 'move' as const } }), focus: { column: k, cursor: it.id } });
      return;
    }
    const res = columnKey(columns, k, cursors[col.id] ?? null, e.key, rootPathOf(model));
    if (!res) return;
    e.preventDefault();
    apply(res);
  }, [columns, cursors, model, apply]);

  const onRow = useCallback((k: number, item: ColumnItem) => {
    const col = columns[k];
    if (item.toggle) {
      const res = toggleResult(item, k);
      if (res) apply(res);
      return;
    }
    setCursor(col.id, item.id);
    // one column shown: a row that opens shows its column
    pending.current = layout.single && item.opens
      ? { column: k + 1, cursor: null, waitFor: col.selected === item.id ? null : columns }
      : null;
    if (pending.current) setFocusTick((n) => n + 1);
    setFocusCol(k);
    // a click on the selected row closes the columns past its own; the same path is no entry
    onSelect(item.path, 'click');
  }, [columns, layout.single, onSelect, setCursor, apply]);

  const onPot = useCallback((item: ColumnItem) => {
    if (!item.pot) return;
    pending.current = { column: -1, cursor: null, waitFor: columns };
    onSelect(item.pot, 'click');
  }, [columns, onSelect]);

  const onPathPart = useCallback((path: SpotPath) => {
    pending.current = null;
    setFocusCol(null);
    onSelect(path, 'click');
  }, [onSelect]);

  return (
    <TooltipProvider delayDuration={300}>
    <div className={cn('flex min-h-0 min-w-0 flex-col gap-1', className)}>
      <PathLine parts={parts} onSelect={onPathPart} />
      <div ref={boxRef} className="flex min-h-0 min-w-0 flex-1">
        <div
          ref={rowBox}
          className={cn(
            'flex min-h-0 flex-1 overflow-y-hidden rounded-card border border-border-subtle bg-card',
            layout.overflow ? 'overflow-x-auto' : 'overflow-x-hidden',
          )}
        >
          {layout.shown.map((k, i) => {
            const column = columns[k];
            return (
              <SpotColumn
                key={column.id}
                column={column}
                width={layout.widths[i]}
                cursor={cursors[column.id] ?? null}
                compareOf={compareOf ? (item: ColumnItem) => compareOf(item, column) : null}
                controls={controls?.(column)}
                body={column.kind === 'split' ? renderSplit?.(column) : undefined}
                listRef={(el: HTMLDivElement | null) => {
                  if (el) lists.current.set(k, el);
                  else if (lists.current.get(k)) lists.current.delete(k);
                }}
                onSelect={(item: ColumnItem) => onRow(k, item)}
                onPot={onPot}
                onKeyDown={(e: KeyboardEvent<HTMLDivElement>) => onKey(k, e)}
                onFocus={() => setFocusCol(k)}
                onRetry={onRetry ? () => onRetry(column) : undefined}
              />
            );
          })}
        </div>
      </div>
    </div>
    </TooltipProvider>
  );
}
