import { t } from '@/lib/i18n';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { preflopRangeQuery } from '@/lib/reports/queries';
import type { PreflopRangeResponse, RangeCell, ReportQuery } from '@/lib/reports/types';
import {
  ALL_CLASSES,
  GRID_SIZE,
  applyPaint,
  classAt,
  gtoWizardText,
  invertClasses,
  moveFocus,
  paintMode,
  rangeExportCells,
  rangeExportFileName,
  rangeText,
  rectClasses,
  toggleClass,
  unionClasses,
  type GridPos,
} from '@/lib/reports/range-grid';
import { cellProfit, profitTone, setShowActionProfit, useShowActionProfit } from '@/lib/reports/range-prefs';
import { rangeLevelShade, rangeProfitShade } from '@/lib/chart-theme';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';
import { downloadJson } from '@/lib/statistics/export';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { count, formatBb100, handCount, shortenAlways } from '@/lib/format';
import { cn } from '@/lib/utils';

interface PreflopRangeTabProps {
  query: ReportQuery;
  /** Selected hand classes ("AKs", "QQ"). */
  selected: string[];
  onSelect: (cells: string[]) => void;
  /** A heat map's own response (the stat popup's Fold / Raise / Call / Check tabs): no request for `query`. */
  data?: PreflopRangeResponse;
  /**
   * The heat map's action ("fold", "raise", ...) when `data` is a stat popup heat map: its
   * right-click menu is Hand2Note's heat map one (no plain Copy, heat map weights,
   * "<Action> Range.json", caption "Export As Json..", a "Show Action Profit, bb/hand" check item).
   */
  heatMapAction?: string;
  /** As wide as the pane with the controls in one line above it (the Stats screen's stat panel). */
  wide?: boolean;
}

interface Drag {
  anchor: GridPos;
  over: GridPos;
  mode: 'rect' | 'paint' | 'erase';
  /** Classes the pointer passed over, in order (the painted / erased ones). */
  path: string[];
}

const GRID_POSITIONS: GridPos[] = Array.from({ length: GRID_SIZE * GRID_SIZE }, (_, i) => ({
  row: Math.floor(i / GRID_SIZE),
  col: i % GRID_SIZE,
}));

/**
 * Preflop Range upper tab: 13x13 grid shaded by frequency level. A press paints
 * (or, on a selected class, erases) along the pointer and the change applies on release or when
 * the pointer leaves the grid; shift+press
 * or shift+drag adds a rectangle and arrow keys + Space / Enter toggle a class (ours, not in
 * Hand2Note); right-click: Copy, Copy As GTO Wizard Range, Export As Json… (a heat map:
 * Copy As GTO Wizard Range, Export As Json.., Show Action Profit, bb/hand); Select All /
 * Unselect All / Invert; the global
 * "Show Action Profit, bb/hand" switch turns each cell's count into its profit per hand (nothing
 * when exactly 0) and its shade green / red by sign (0 counts as green).
 */
export default function PreflopRangeTab({ query, selected, onSelect, data: given, heatMapAction, wide }: PreflopRangeTabProps) {
  const showAp = useShowActionProfit();
  const [focus, setFocus] = useState<GridPos>({ row: 0, col: 0 });
  // A press on an unselected cell paints along the pointer's path, on a selected one erases; shift+press selects a rectangle
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const lastClicked = useRef<GridPos | null>(null);
  const cellRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const fetched = useQuery({ ...preflopRangeQuery(query), enabled: !given });
  const data = given ?? fetched.data;
  const isPending = !given && fetched.isPending;
  const isError = !given && fetched.isError;
  const error = fetched.error;

  const byClass = useMemo(() => {
    const m = new Map<string, RangeCell>();
    for (const c of data?.cells ?? []) m.set(c.cls, c);
    return m;
  }, [data]);

  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const preview = useMemo(() => {
    if (!drag) return null;
    return new Set(drag.mode === 'rect' ? rectClasses(drag.anchor, drag.over) : applyPaint(selected, drag.path, drag.mode));
  }, [drag, selected]);

  const updateDrag = useCallback((d: Drag | null) => {
    dragRef.current = d;
    setDrag(d);
  }, []);

  const finishDrag = useCallback(
    (d: Drag, additive: boolean) => {
      updateDrag(null);
      if (d.mode !== 'rect') {
        onSelect(applyPaint(selected, d.path, d.mode));
        lastClicked.current = d.anchor;
        return;
      }
      const sameCell = d.anchor.row === d.over.row && d.anchor.col === d.over.col;
      if (sameCell) {
        const cls = classAt(d.anchor.row, d.anchor.col);
        if (additive && lastClicked.current) {
          onSelect(unionClasses(selected, rectClasses(lastClicked.current, d.anchor)));
        } else {
          onSelect(toggleClass(selected, cls));
        }
        lastClicked.current = d.anchor;
      } else {
        const rect = rectClasses(d.anchor, d.over);
        onSelect(additive ? unionClasses(selected, rect) : rect);
        lastClicked.current = d.anchor;
      }
    },
    [onSelect, selected, updateDrag],
  );

  // The change is sent when the pointer is released (anywhere) or leaves the grid
  const additiveRef = useRef(false);
  const commitDrag = useCallback(() => {
    if (dragRef.current) finishDrag(dragRef.current, additiveRef.current);
  }, [finishDrag]);
  useEffect(() => {
    if (!drag) return;
    window.addEventListener('pointerup', commitDrag);
    return () => window.removeEventListener('pointerup', commitDrag);
  }, [drag, commitDrag]);

  // Right-click menu (the stat popup's heat map has its own variant)
  const source = heatMapAction ? 'heatmap' : 'report';
  const copyText = (text: string) => {
    navigator.clipboard.writeText(text).then(
      () => toast.success(t('Range copied')),
      () => toast.error(t('Could not copy the range')),
    );
  };
  const exportRange = () => {
    if (!data) return;
    downloadJson(rangeExportCells(data.cells, data.total, source), rangeExportFileName(heatMapAction));
    toast.success(t('Export successful'), { description: t('Preflop range with {hands} has been exported', { hands: handCount(data.total) }) });
  };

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
      onSelect(toggleClass(selected, classAt(pos.row, pos.col)));
      lastClicked.current = pos;
    } else if (e.key === 'Escape' && selected.length) {
      onSelect([]);
    }
  };

  if (isPending) {
    return (
      <div className="p-3" aria-busy>
        <Skeleton className="aspect-square w-full max-w-xl" />
      </div>
    );
  }
  if (isError) {
    return (
      <p role="alert" className="p-4 text-sm text-money-neg">
        {t('Failed to load range')}{error instanceof Error ? `: ${error.message}` : ''}
      </p>
    );
  }
  if (!data) return null;
  if (data.total === 0) return <p className="p-4 text-sm text-muted-foreground">{t('No hands match this page.')}</p>;

  return (
    <div className="flex flex-wrap items-start gap-6 p-3">
      <ContextMenu>
      <ContextMenuTrigger asChild>
      <div
        onPointerLeave={commitDrag}
        role="grid"
        aria-label={t('Preflop range')}
        aria-multiselectable
        // A stat popup heat map has a fixed size (~26px cells, 13 x 26 + gaps);
        // the Reports tab fills its pane
        // `wide` (the Stats screen's panel): as wide as the pane, the controls in one line above it
        className={cn('grid select-none gap-px', wide ? 'w-full flex-none' : heatMapAction ? 'w-88 flex-none' : 'w-full max-w-xl min-w-72 flex-1')}
        style={{ gridTemplateColumns: `repeat(${GRID_SIZE}, minmax(0, 1fr))` }}
      >
        {GRID_POSITIONS.map((pos) => {
          const cls = classAt(pos.row, pos.col);
          const cell = byClass.get(cls);
          const isSelected = preview ? preview.has(cls) : selectedSet.has(cls);
          const empty = !cell || cell.hands === 0;
          const i = pos.row * GRID_SIZE + pos.col;
          return (
            <button
              key={cls}
              ref={(el) => {
                cellRefs.current[i] = el;
              }}
              type="button"
              role="gridcell"
              aria-selected={isSelected}
              aria-label={`${cls}: ${handCount(cell?.hands ?? 0, String)}`}
              tabIndex={focus.row === pos.row && focus.col === pos.col ? 0 : -1}
              onFocus={() => setFocus(pos)}
              onKeyDown={(e) => onKeyDown(e, pos)}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                e.preventDefault();
                additiveRef.current = e.shiftKey;
                setFocus(pos);
                cellRefs.current[i]?.focus();
                updateDrag(
                  e.shiftKey
                    ? { anchor: pos, over: pos, mode: 'rect', path: [cls] }
                    : { anchor: pos, over: pos, mode: paintMode(selected, cls), path: [cls] },
                );
              }}
              onPointerEnter={() => {
                const d = dragRef.current;
                if (!d) return;
                updateDrag({ ...d, over: pos, path: d.path.includes(cls) ? d.path : [...d.path, cls] });
              }}
              className={cn(
                'flex aspect-square min-w-0 flex-col items-center justify-center overflow-hidden rounded-cell leading-tight outline-none',
                wide ? 'text-xs' : 'text-2xs',
                'focus-visible:ring-2 focus-visible:ring-foreground',
                isSelected && 'ring-2 ring-primary ring-inset',
                !isSelected && 'hover:ring-1 hover:ring-border',
              )}
              style={{
                background: showAp
                  ? rangeProfitShade(cell?.level ?? 0, cell ? profitTone(cell.ap_bb, cell.hands) : null)
                  : rangeLevelShade(cell?.level ?? 0),
              }}
            >
              <span className={cn('font-medium', empty ? 'text-subtle-foreground' : 'text-foreground')}>{cls}</span>
              {cell && cell.hands > 0 && <CellNumber cell={cell} showAp={showAp} />}
            </button>
          );
        })}
      </div>
      </ContextMenuTrigger>
      <ContextMenuContent>
        {!heatMapAction && (
          <ContextMenuItem disabled={selected.length === 0} onSelect={() => copyText(rangeText(selected))}>
            {t('Copy')}
          </ContextMenuItem>
        )}
        <ContextMenuItem disabled={data.total === 0} onSelect={() => copyText(gtoWizardText(data.cells))}>
          {t('Copy As GTO Wizard Range')}
        </ContextMenuItem>
        {/* Hand2Note's captions: "Export As Json..." on the Reports tab, "Export As Json.." (two dots) on a stat popup heat map */}
        <ContextMenuItem onSelect={exportRange}>{heatMapAction ? t('Export As Json..') : t('Export As Json…')}</ContextMenuItem>
        {/* The heat map's check item, same setting as the switch below; Hand2Note also hides it under
            a database option we don't have (exclude hand strength when the next action is a bet or raise) */}
        {heatMapAction && (
          <ContextMenuCheckboxItem checked={showAp} onCheckedChange={(on) => setShowActionProfit(on === true)}>
            Show Action Profit, bb/hand
          </ContextMenuCheckboxItem>
        )}
      </ContextMenuContent>
      </ContextMenu>
      <div className={cn('flex gap-3', wide ? 'order-first w-full flex-row flex-wrap items-center' : 'flex-col')}>
        {!wide && <span className="text-xs font-light uppercase text-muted-foreground">Texas Hold&apos;em</span>}
        <div className={cn('flex', wide ? 'items-baseline gap-1.5' : 'flex-col')}>
          <span className={cn('text-foreground tabular-nums', wide ? 'text-sm' : 'text-lg')}>{shortenAlways(data.total)}</span>
          <span className="text-xs text-muted-foreground">{t('Known Hands')}</span>
        </div>
        <div className={cn('flex gap-2', wide ? 'flex-row items-center' : 'flex-col items-start')}>
          <Button variant="outline" size="sm" onClick={() => onSelect([...ALL_CLASSES])}>{t('Select All')}</Button>
          <Button variant="outline" size="sm" onClick={() => onSelect([])} disabled={selected.length === 0}>
            {t('Unselect All')}
          </Button>
          <Button variant="outline" size="sm" onClick={() => onSelect(invertClasses(selected))}>{t('Invert')}</Button>
        </div>
        {/* Hand2Note also hides the switch under a database option we don't have */}
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          <Switch checked={showAp} onCheckedChange={setShowActionProfit} aria-label="Show Action Profit, bb/hand" />
          Show Action Profit, bb/hand
        </label>
      </div>
    </div>
  );
}

/**
 * The number under a class label: its hand count, or with the Action Profit switch its profit per
 * hand (nothing when exactly 0), drawn the same on a selected cell (Hand2Note keeps the plain
 * number style there).
 */
function CellNumber({ cell, showAp }: { cell: RangeCell; showAp: boolean }) {
  if (showAp) {
    const v = cellProfit(cell.ap_bb, cell.hands);
    if (v === null) return null;
    return <span className="tabular-nums text-foreground">{formatBb100(v)}</span>;
  }
  return (
    <span
      className={cn(
        'tabular-nums',
        cell.level >= 3 ? 'text-foreground' : 'text-muted-foreground',
        cell.level === 4 && 'font-semibold',
      )}
    >
      {count(cell.hands)}
    </span>
  );
}
