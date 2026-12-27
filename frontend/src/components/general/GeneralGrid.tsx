import { useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { GENERAL_CELLS, GENERAL_LAYOUT, layoutStatIds } from '@/lib/h2n-layout';
import type { CellAlign, LayoutCell, LayoutTable } from '@/lib/h2n-layout';
import type { H2NCellInput } from '@/lib/h2n-format';
import { useStatAppearanceVersion } from '@/lib/format/use-appearance';
import { compareCellView, type CompareCell, type CompareSource } from '@/lib/modern/compare';
import { labelStatKeys, rowDefinitionLines, statKey } from '@/lib/statistics/definitions';
import type { ReferenceVerdict } from '@/lib/statistics/reference-values';
import { TooltipProvider } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { H2NEmptyCell, H2NStatCell, H2NTextCell } from './H2NCell';
import { RowInfoCard } from './StatInfoCard';
import { st, t } from '@/lib/i18n';

interface GeneralGridProps {
  cells: Record<string, H2NCellInput>;
  playerName: string;
  selectedCellId: string | null;
  onSelectCell: (id: string) => void;
  layout?: readonly LayoutTable[];
  /**
   * The second line of each stat, by cell id (components/reports/compare-context.ts). Absent: the
   * grid is exactly the General screen. A stat with no entry keeps an empty line, so rows line up.
   */
  compareCells?: Record<string, CompareCell>;
  /** Names the second line; goes with `compareCells`. */
  compareSource?: CompareSource;
  /** What the second line is, or why there is none. */
  compareNote?: string;
  /**
   * The Stats screen's reading aids (docs/specs/MODERN-UI.md "Stats"), none of which moves a cell:
   * row names and cells explain what they count on hover, small samples are a hollow dot, and a
   * comparison sits beside each number on its own row instead of a second line.
   */
  readable?: boolean;
  /** Find-a-stat matches, by cell id: the cells and their row names are highlighted. */
  foundIds?: ReadonlySet<string>;
  /** Personal ranges by cell id (lib/statistics/reference-values.ts), with `readable`. */
  references?: Readonly<Record<string, ReferenceVerdict>>;
  /** Fade every stat that is not a clear deviation from its reference value. */
  onlyOutside?: boolean;
  /** Reference values' peek: each stat's gap from the personal range drawn over its number. */
  peek?: boolean;
}

/** Tooltip timing of a readable grid: a pointer passing over the matrix opens nothing. */
const INFO_DELAY_MS = 500;

/** Cells whose centres are this close vertically are treated as one row. */
const ROW_TOLERANCE_PX = 6;

const NAV_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']);

/**
 * Next cell for an arrow key, found from the rendered geometry so it works
 * across the separate tables: Left/Right stay in the visual row, Up/Down jump
 * to the nearest row above/below and pick the horizontally closest cell.
 */
function neighbour(cells: HTMLElement[], from: HTMLElement, key: string): HTMLElement | null {
  const centre = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  };
  const c = centre(from);
  const others = cells.filter((el) => el !== from).map((el) => ({ el, ...centre(el) }));
  const sameRow = others.filter((o) => Math.abs(o.y - c.y) <= ROW_TOLERANCE_PX);
  const nearestX = (list: typeof others) =>
    list.reduce<(typeof others)[number] | null>((best, o) => (!best || Math.abs(o.x - c.x) < Math.abs(best.x - c.x) ? o : best), null)?.el ?? null;

  switch (key) {
    case 'ArrowRight':
      return nearestX(sameRow.filter((o) => o.x > c.x));
    case 'ArrowLeft':
      return nearestX(sameRow.filter((o) => o.x < c.x));
    case 'Home':
      return sameRow.filter((o) => o.x < c.x).sort((a, b) => a.x - b.x)[0]?.el ?? null;
    case 'End':
      return sameRow.filter((o) => o.x > c.x).sort((a, b) => b.x - a.x)[0]?.el ?? null;
    case 'ArrowDown':
    case 'ArrowUp': {
      const down = key === 'ArrowDown';
      const candidates = others.filter((o) => (down ? o.y - c.y : c.y - o.y) > ROW_TOLERANCE_PX);
      if (candidates.length === 0) return null;
      const rowY = down ? Math.min(...candidates.map((o) => o.y)) : Math.max(...candidates.map((o) => o.y));
      return nearestX(candidates.filter((o) => Math.abs(o.y - rowY) <= ROW_TOLERANCE_PX));
    }
    default:
      return null;
  }
}

/** The band under a stat and, for the own past, which way the stat moved. The number itself is in the tooltip. */
function CompareLine({ cell, source, align }: { cell: CompareCell | undefined; source: CompareSource; align?: CellAlign }) {
  useStatAppearanceVersion();
  const v = cell && compareCellView(cell, source);
  return (
    <div title={v?.title} className={cn('flex gap-1 px-1 pb-1 text-2xs text-muted-foreground', align === 'center' && 'justify-center', v?.thin && 'text-subtle-foreground')}>
      {v?.band ?? '\u00a0'}
      {v?.change && (
        <span aria-label={`${st(v.change.label)} ${v.change.text}`} className={v.change.clear ? 'text-foreground' : 'text-subtle-foreground'}>
          {v.change.arrow}
        </span>
      )}
    </div>
  );
}

/**
 * Each group sizes its own columns. The summary and outcome rows share the
 * same stat cells as the seat and street tables, including keyboard navigation.
 */
export default function GeneralGrid({
  cells,
  playerName,
  selectedCellId,
  onSelectCell,
  layout = GENERAL_LAYOUT,
  compareCells,
  compareSource,
  compareNote,
  readable,
  foundIds,
  references,
  onlyOutside,
  peek,
}: GeneralGridProps) {
  // Roving tabindex: the grid is a single tab stop; arrow keys move between stat cells.
  const statIds = useMemo(
    () => layoutStatIds(layout).filter((id) => GENERAL_CELLS[id]),
    [layout],
  );
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const activeId =
    (focusedId && statIds.includes(focusedId) && focusedId) ||
    (selectedCellId && statIds.includes(selectedCellId) && selectedCellId) ||
    statIds[0] ||
    null;
  const rootRef = useRef<HTMLDivElement>(null);
  // Row name -> the stat it names, per table (only the readable grid explains its rows)
  const labelKeys = useMemo(() => (readable ? layout.map(labelStatKeys) : null), [readable, layout]);
  const foundKeys = useMemo(() => new Set([...(foundIds ?? [])].map(statKey)), [foundIds]);

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!NAV_KEYS.has(e.key)) return;
    const from = (e.target as HTMLElement).closest<HTMLElement>('[data-cell-id]');
    if (!from || !rootRef.current) return;
    const all = Array.from(rootRef.current.querySelectorAll<HTMLElement>('[data-cell-id]'));
    let next: HTMLElement | null;
    if (e.key === 'Home' && e.ctrlKey) next = all[0] ?? null;
    else if (e.key === 'End' && e.ctrlKey) next = all[all.length - 1] ?? null;
    else next = neighbour(all, from, e.key);
    e.preventDefault();
    if (next && next !== from) next.focus();
  };

  const renderCell = (cell: LayoutCell, key: string, tableIndex: number) => {
    switch (cell.type) {
      case 'empty':
        return <H2NEmptyCell key={key} span={cell.span} />;
      case 'text': {
        const named = labelKeys?.[tableIndex].get(key);
        const lines = named ? rowDefinitionLines(named) : [];
        return (
          <H2NTextCell
            key={key}
            text={cell.text}
            tone={cell.tone}
            section={cell.section}
            align={cell.align}
            span={cell.span}
            info={lines.length > 0 ? <RowInfoCard name={cell.text} lines={lines} /> : undefined}
            found={!!named && foundKeys.has(named)}
          />
        );
      }
      case 'nickname':
        return <H2NTextCell key={key} text={playerName} tone={cell.tone} />;
      case 'stat': {
        const meta = GENERAL_CELLS[cell.id];
        if (!meta) return <H2NEmptyCell key={key} span={cell.span} />;
        const stat = (
          <H2NStatCell
            key={key}
            meta={meta}
            data={cells[cell.id]}
            tone={cell.tone}
            align={cell.align}
            span={cell.span}
            selected={selectedCellId === cell.id}
            onSelect={onSelectCell}
            tabIndex={cell.id === activeId ? 0 : -1}
            onFocus={setFocusedId}
            readable={readable}
            compare={readable && compareCells && compareSource ? { cell: compareCells[cell.id], source: compareSource } : undefined}
            found={foundIds?.has(cell.id)}
            reference={references?.[cell.id] ?? null}
            peek={peek}
            dimmed={!!onlyOutside && !references?.[cell.id]?.clear}
          />
        );
        if (!compareCells || !compareSource || readable) return stat;
        return (
          <div key={key} className="flex flex-col" style={cell.span && cell.span > 1 ? { gridColumn: `span ${cell.span}` } : undefined}>
            {stat}
            <CompareLine cell={compareCells[cell.id]} source={compareSource} align={cell.align} />
          </div>
        );
      }
    }
  };

  const grid = (
    <div
      ref={rootRef}
      role="group"
      aria-label={t('Statistics. Use the arrow keys to move between cells, Enter to open one.')}
      onKeyDown={handleKeyDown}
      // 14px text on an 18px line + 4px cell padding = a 26px row (h-row-dense); tables 8px apart, 16px inset.
      className="grid content-start items-start justify-start gap-2 px-4 text-sm leading-4.5 font-normal text-foreground"
    >
      {compareNote && <p className="text-xs text-muted-foreground">{compareNote}</p>}
      {layout.map((table, ti) => (
        <div
          key={table.id}
          data-table={table.id}
          className="grid"
          style={{
            gridTemplateColumns: table.tracks ? table.tracks.join(' ') : `repeat(${table.columns}, auto)`,
            gridAutoRows: 'auto',
            justifyContent: 'start',
            marginBottom: table.marginBottom,
          }}
        >
          {table.rows.flatMap((row, r) => row.map((cell, c) => renderCell(cell, `${r}-${c}`, ti)))}
        </div>
      ))}
    </div>
  );
  return readable ? <TooltipProvider delayDuration={INFO_DELAY_MS}>{grid}</TooltipProvider> : grid;
}
