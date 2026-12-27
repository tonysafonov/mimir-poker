/**
 * The Ranges tab's one 13x13 grid (docs/specs/MODERN-UI.md "Ranges"). Each cell is drawn from a look
 * the screen computes (lib/ranges/decisions.ts: the decision split, the money, or the plain count);
 * the target range is a dashed outline over the same cells with its missing / extra mark. A press
 * paints the selection (or, on a selected hand, erases) along the pointer and applies on release or
 * when the pointer leaves the grid; shift+press or shift+drag adds a rectangle; arrow keys move,
 * Space / Enter toggle, Escape clears. With `drawing` on, the same gestures draw the target instead.
 * Pointing at a cell or focusing it reports it (`onInspect`) for the line under the grid.
 */
import { t } from '@/lib/i18n';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '@/components/ui/context-menu';
import {
  GRID_SIZE,
  applyPaint,
  classAt,
  moveFocus,
  paintMode,
  rectClasses,
  toggleClass,
  unionClasses,
  type GridPos,
} from '@/lib/reports/range-grid';
import { TARGET_STATE_WORDS, type TargetCellState } from '@/lib/ranges/target';
import { cn } from '@/lib/utils';

export interface GridCellLook {
  /** CSS background image over the sunken cell; null = none. */
  fill: string | null;
  /** The number under the hand's name; null = none. */
  number: string | null;
  /** Class of the number (a money tone); default muted. */
  numberClass?: string;
  /** A thin sample: name and number in the lowest text level. */
  faded: boolean;
  /** No hands at all. */
  empty: boolean;
  /** The cell in words (its accessible name). */
  label: string;
}

export interface GridTarget {
  classes: readonly string[];
  /** Each hand's state against the filter; null = drawing only (nothing to compare). */
  states: ReadonlyMap<string, TargetCellState> | null;
}

/** The sign a target state puts in a cell's corner; explained by the target panel's legend. */
export const TARGET_MARK: Record<TargetCellState, string> = { played: '', missing: '−', unclear: '?', extra: '+', outside: '' };

interface Drag {
  anchor: GridPos;
  over: GridPos;
  mode: 'rect' | 'paint' | 'erase';
  path: string[];
}

const GRID_POSITIONS: GridPos[] = Array.from({ length: GRID_SIZE * GRID_SIZE }, (_, i) => ({
  row: Math.floor(i / GRID_SIZE),
  col: i % GRID_SIZE,
}));

export default function DecisionGrid({ look, selected, onSelect, target, drawing, onDraw, onInspect, menu, label }: {
  look: (cls: string) => GridCellLook;
  selected: readonly string[];
  onSelect: (classes: string[]) => void;
  target: GridTarget | null;
  /** The gestures draw the target instead of selecting. */
  drawing: boolean;
  onDraw: (classes: string[]) => void;
  onInspect: (cls: string | null) => void;
  /** The right-click menu's items. */
  menu?: ReactNode;
  label: string;
}) {
  const [focus, setFocus] = useState<GridPos>({ row: 0, col: 0 });
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const additiveRef = useRef(false);
  const lastClicked = useRef<GridPos | null>(null);
  const cellRefs = useRef<(HTMLButtonElement | null)[]>([]);

  // What the gestures change: the selection, or the target while drawing
  const painted = useMemo(() => (drawing ? target?.classes ?? [] : selected), [drawing, target, selected]);
  const commitTo = drawing ? onDraw : onSelect;

  const updateDrag = useCallback((d: Drag | null) => {
    dragRef.current = d;
    setDrag(d);
  }, []);

  const finishDrag = useCallback((d: Drag, additive: boolean) => {
    updateDrag(null);
    const previous = lastClicked.current;
    lastClicked.current = d.anchor;
    if (d.mode !== 'rect') {
      commitTo(applyPaint(painted, d.path, d.mode));
      return;
    }
    const same = d.anchor.row === d.over.row && d.anchor.col === d.over.col;
    if (!same) {
      const rect = rectClasses(d.anchor, d.over);
      commitTo(additive ? unionClasses(painted, rect) : rect);
    } else if (additive && previous) {
      commitTo(unionClasses(painted, rectClasses(previous, d.anchor)));
    } else {
      commitTo(toggleClass(painted, classAt(d.anchor.row, d.anchor.col)));
    }
  }, [commitTo, painted, updateDrag]);

  const commitDrag = useCallback(() => {
    if (dragRef.current) finishDrag(dragRef.current, additiveRef.current);
  }, [finishDrag]);
  useEffect(() => {
    if (!drag) return;
    window.addEventListener('pointerup', commitDrag);
    return () => window.removeEventListener('pointerup', commitDrag);
  }, [drag, commitDrag]);

  const preview = useMemo(() => {
    if (!drag) return null;
    return new Set(drag.mode === 'rect' ? rectClasses(drag.anchor, drag.over) : applyPaint(painted, drag.path, drag.mode));
  }, [drag, painted]);
  const selectedSet = useMemo(() => new Set(!drawing && preview ? preview : selected), [drawing, preview, selected]);
  const targetSet = useMemo(() => new Set(drawing && preview ? preview : target?.classes ?? []), [drawing, preview, target]);

  const focusCell = (pos: GridPos) => {
    setFocus(pos);
    cellRefs.current[pos.row * GRID_SIZE + pos.col]?.focus();
  };

  const onKeyDown = (e: React.KeyboardEvent, pos: GridPos) => {
    if (e.key.startsWith('Arrow')) {
      e.preventDefault();
      focusCell(moveFocus(pos, e.key));
    } else if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      commitTo(toggleClass(painted, classAt(pos.row, pos.col)));
      lastClicked.current = pos;
    } else if (e.key === 'Escape' && !drawing && selected.length) {
      onSelect([]);
    }
  };

  const grid = (
    <div
      onPointerLeave={() => {
        commitDrag();
        onInspect(null);
      }}
      role="grid"
      aria-label={label}
      aria-multiselectable
      // a container: the numbers show only where a cell has room for two lines
      className={cn('@container grid w-full select-none gap-px', drawing && 'cursor-crosshair')}
      style={{ gridTemplateColumns: `repeat(${GRID_SIZE}, minmax(0, 1fr))` }}
    >
      {GRID_POSITIONS.map((pos) => {
        const cls = classAt(pos.row, pos.col);
        const i = pos.row * GRID_SIZE + pos.col;
        const l = look(cls);
        const isSelected = selectedSet.has(cls);
        const inTarget = targetSet.has(cls);
        // while a stroke is drawn, the marks belong to the target before it
        const state = drawing && drag ? undefined : target?.states?.get(cls);
        const mark = state ? TARGET_MARK[state] : '';
        const words = [
          l.label,
          ...(target ? [inTarget ? t('in the target') : t('not in the target')] : []),
          ...(state && mark ? [TARGET_STATE_WORDS[state]] : []),
        ].join(', ');
        return (
          <button
            key={cls}
            ref={(el) => {
              cellRefs.current[i] = el;
            }}
            type="button"
            role="gridcell"
            aria-selected={drawing ? inTarget : isSelected}
            aria-label={words}
            tabIndex={focus.row === pos.row && focus.col === pos.col ? 0 : -1}
            onFocus={() => {
              setFocus(pos);
              onInspect(cls);
            }}
            onKeyDown={(e) => onKeyDown(e, pos)}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.preventDefault();
              additiveRef.current = e.shiftKey;
              setFocus(pos);
              cellRefs.current[i]?.focus();
              updateDrag(e.shiftKey
                ? { anchor: pos, over: pos, mode: 'rect', path: [cls] }
                : { anchor: pos, over: pos, mode: paintMode(painted, cls), path: [cls] });
            }}
            onPointerEnter={() => {
              onInspect(cls);
              const d = dragRef.current;
              if (d) updateDrag({ ...d, over: pos, path: d.path.includes(cls) ? d.path : [...d.path, cls] });
            }}
            className={cn(
              'relative flex aspect-square min-w-0 flex-col items-center justify-center overflow-hidden rounded-cell bg-surface-sunken leading-tight outline-none',
              'focus-visible:ring-2 focus-visible:ring-foreground',
              isSelected ? 'ring-2 ring-primary ring-inset' : 'hover:ring-1 hover:ring-border',
            )}
            style={l.fill ? { backgroundImage: l.fill } : undefined}
          >
            {inTarget && <span aria-hidden className="pointer-events-none absolute inset-1 rounded-cell border border-dashed border-foreground" />}
            {mark && (
              <span aria-hidden className={cn('absolute top-0.5 right-1 text-2xs leading-none font-semibold', state === 'missing' ? 'text-highlight' : 'text-foreground')}>
                {mark}
              </span>
            )}
            <span className={cn('text-xs font-medium', l.empty || l.faded ? 'text-subtle-foreground' : 'text-foreground')}>{cls}</span>
            {l.number !== null && (
              <span className={cn('hidden text-2xs tabular-nums @sm:block', l.faded ? 'text-subtle-foreground' : l.numberClass ?? 'text-muted-foreground')}>{l.number}</span>
            )}
          </button>
        );
      })}
    </div>
  );

  if (!menu) return grid;
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{grid}</ContextMenuTrigger>
      <ContextMenuContent>{menu}</ContextMenuContent>
    </ContextMenu>
  );
}
