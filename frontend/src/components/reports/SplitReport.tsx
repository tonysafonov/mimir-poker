/**
 * One split-report lower tab: POST /api/reports/split rendered with DataGrid. Columns come from the
 * response; the summary row is pinned last; a row click selects it and opens the next page.
 */
import { t } from '@/lib/i18n';
import { useCallback, useEffect, useMemo } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { DataGrid, createDataGridColumns, type DataGridColumnDef, type GridSorting } from '@/components/ui/data-grid';
import { splitQuery } from '@/lib/reports/queries';
import { sampleOpacity } from '@/lib/format/h2n';
import { compareCellView, NO_COMPARE } from '@/lib/modern/compare';
import { st } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { useStatAppearanceVersion } from '@/lib/format/use-appearance';
import { formatReportValue, NO_VALUE } from '@/lib/reports/format-value';
import { LOWER_TAB_CAPTION } from '@/lib/reports/catalog';
import { splitCellHover } from '@/lib/reports/no-tables';
import { timeStatHint } from '@/lib/sessions/time-hints';
import {
  compareSplitValues, ENTRY_COLUMN, ENTRY_SORT_DESC_FIRST, SPLIT_DEFAULT_SORTING, splitGridRows, splitSortValue, splitSummaryRow,
  type SplitGridRow,
} from '@/lib/reports/split-grid';
import type { ReportQuery, SplitColumn, SplitRow, SplitType } from '@/lib/reports/types';
import { useSplitCompare, type SplitCompare } from './compare-context';

type GridRow = SplitGridRow;

const GRID_MAX_HEIGHT = 'max(18rem, calc(var(--app-h) - 20rem))';
const col = createDataGridColumns<GridRow>();
const rowId = (r: GridRow) => r.key;

/** The compare column's id. Not hideable, so it stays out of the `report.<type>` prefs. */
const COMPARE_COLUMN = '__compare__';
const COMPARE_COLUMN_WIDTH = 224;

/**
 * A split cell as Hand2Note draws it (a bare value: no sample number, never dimmed, since Reports
 * turn small-sample opacity off). The sample only decides "--" for a percent with no
 * opportunities. Winnings columns take their colour from the grid's 'winnings' tone, "--" included.
 */
function valueCell(c: SplitColumn, dimSmall: boolean, percentSign = false) {
  const hint = timeStatHint(c.id);
  return function ValueCell({ row }: { row: { original: GridRow } }) {
    useStatAppearanceVersion();
    const vals = row.original.values;
    const value = (c.id === 'stat_value' ? row.original.shareText : undefined)
      ?? formatReportValue(vals[c.id], c.format, c.sample ? (vals[c.sample] ?? null) : null, c.currency);
    const text = percentSign && c.format === 'pct' && value !== NO_VALUE ? `${value}%` : value;
    if (text === NO_VALUE && !c.winnings) {
      return <span className="text-subtle-foreground" title={splitCellHover(c.id, vals)}>{NO_VALUE}</span>;
    }
    // Sessions' Tables / Players dim a value below 10 hands (the sample key, else the row's hands)
    const o = dimSmall ? sampleOpacity(vals[c.sample ?? 'hands'] ?? null) : 1;
    return o < 1 || hint ? <span title={hint} style={{ opacity: o }}>{text}</span> : text;
  };
}

/** The second number of a row: the baseline, its band and, for the own past, which way it moved. */
function compareCell(compare: SplitCompare) {
  return function CompareValue({ row }: { row: { original: GridRow } }) {
    useStatAppearanceVersion();
    if (compare.loading) return <span className="text-subtle-foreground" aria-label={t('Loading comparison')}>…</span>;
    const v = compareCellView(compare.cells[row.original.key] ?? NO_COMPARE, compare.source);
    return (
      <span title={v.title} className={cn('inline-flex items-baseline gap-1.5', (v.thin || v.band === null) && 'text-subtle-foreground')}>
        {v.text && <span>{v.text}</span>}
        {v.band && <span className="text-xs text-muted-foreground">{v.band}</span>}
        {v.change && (
          <span aria-label={`${v.change.label} ${v.change.text}`} className={cn('text-xs', v.change.clear ? 'text-foreground' : 'text-subtle-foreground')}>
            {v.change.arrow} {v.change.text}
          </span>
        )}
      </span>
    );
  };
}

/** Optional presentation of a screen (Spots): which stat columns, their headers, the rows' names. Absent = the report as sent. */
export interface SplitPresentation {
  /** Stat column ids to show, a subset of the response's; null / absent = every column. */
  columnIds?: readonly string[] | null;
  /** Header text per column id, in place of the report's abbreviation. */
  headers?: Readonly<Record<string, string>>;
  /** A row's name, in place of its caption. */
  rowCaption?: (row: SplitRow) => string;
  /** Column prefs key in place of `report.<type>` (a subset of columns keeps its own widths and hidden ids). */
  persistKey?: string;
  /** Percent cells with a "%" sign (Hand2Note draws the bare number). */
  percentSign?: boolean;
  /** The first column's header and width, in place of the report's (200 px). */
  entryHeader?: string;
  entryWidth?: number;
}

function buildColumns(
  entryHeader: string, columns: SplitColumn[], dimSmall: boolean, compare: SplitCompare | null, view: SplitPresentation = {},
): DataGridColumnDef<GridRow>[] {
  const comparing = compare?.column ? compare : null;
  const shownIds = view.columnIds ? new Set(view.columnIds) : null;
  const shown = shownIds ? columns.filter((c) => shownIds.has(c.id)) : columns;
  const { rowCaption, headers } = view;
  return col.columns([
    // Hand2Note sorts the first column in the report's own row order, never alphabetically, and
    // like every other column it sorts descending when it becomes the sorted one
    // (lib/reports/split-grid.ts).
    col.accessor('order', {
      id: ENTRY_COLUMN,
      header: view.entryHeader ?? entryHeader,
      size: view.entryWidth ?? 200,
      meta: { hideable: false, sortDescFirst: ENTRY_SORT_DESC_FIRST },
      cell: ({ row }) => (rowCaption && row.original.src ? rowCaption(row.original.src) : st(row.original.caption)),
    }),
    ...shown.flatMap((c) => [
      col.accessor((r) => r.values[c.id] ?? null, {
        id: c.id,
        header: headers?.[c.id] ?? c.abbrev ?? c.caption,
        size: 96,
        meta: { numeric: true, title: c.caption, tone: c.winnings ? 'winnings' : undefined },
        // No sample sorts below every number, a missing stat as 0 (split-grid.ts splitSortValue)
        sortFn: (a, b) => compareSplitValues(splitSortValue(a.original.values, c), splitSortValue(b.original.values, c)),
        cell: valueCell(c, dimSmall, view.percentSign),
      }),
      // Right after the stat it compares, always named. Unsorted: a sort kept by the page would
      // outlive the column
      ...(comparing?.column?.id === c.id ? [col.accessor((r) => comparing.cells[r.key]?.value ?? null, {
        id: COMPARE_COLUMN,
        header: comparing.source.name,
        size: COMPARE_COLUMN_WIDTH,
        enableSorting: false,
        meta: { numeric: true, hideable: false, title: `${c.caption}: ${comparing.source.name}. ${comparing.source.hint}` },
        cell: compareCell(comparing),
      })] : []),
    ]),
  ]);
}

export default function SplitReport({ dimSmall = false, type, query, selectedKey, onOpenRow, onRows, sorting, onSortingChange, presentation }: {
  /**
   * Sort rule kept by the page per tab (Hand2Note keeps each tab's sort too), so a tab switch
   * keeps it. Without it the grid keeps its own, starting at entry ascending.
   */
  sorting?: GridSorting;
  /** Draw values at half opacity below 10 hands (Hand2Note's Sessions pages; Reports turn it off). */
  dimSmall?: boolean;
  onSortingChange?: (s: GridSorting) => void;
  type: SplitType;
  /** Full chain of the page (inherited + own + range selections). */
  query: ReportQuery;
  selectedKey: string | null;
  onOpenRow: (row: SplitRow) => void;
  /** The row keys of a settled response (Reports: a selected row that is gone closes the pages after it). */
  onRows?: (keys: string[]) => void;
  /** A screen's columns, headers and row names (Spots); absent = the report as sent. Keep it stable (memoised). */
  presentation?: SplitPresentation;
}) {
  const q = useQuery({ ...splitQuery(type, query), placeholderData: keepPreviousData });
  const data = q.data?.type === type ? q.data : undefined;

  const entryHeader = (data?.entry_header ? st(data.entry_header) : undefined) ?? LOWER_TAB_CAPTION[type];
  const responseColumns = data?.columns;
  const compare = useSplitCompare(type, query, data);
  const columns = useMemo(
    () => buildColumns(entryHeader, responseColumns ?? [], dimSmall, compare, presentation),
    [entryHeader, responseColumns, dimSmall, compare, presentation],
  );
  const responseRows = data?.rows;
  const rows = useMemo<GridRow[]>(
    () => splitGridRows(responseRows ?? []),
    [responseRows],
  );
  const settled = !!data && !q.isFetching && !q.isPlaceholderData;
  useEffect(() => {
    if (settled && responseRows) onRows?.(responseRows.map((r) => r.key));
  }, [settled, responseRows, onRows]);
  const responseSummary = data?.summary;
  const summary = useMemo<GridRow | null>(
    () => splitSummaryRow(responseSummary, rows.length),
    [responseSummary, rows.length],
  );
  const selectedIds = useMemo(() => (selectedKey ? [selectedKey] : []), [selectedKey]);

  const open = useCallback((r: GridRow) => { if (r.src) onOpenRow(r.src); }, [onOpenRow]);
  const onSelectionChange = useCallback((ids: string[]) => {
    const r = rows.find((x) => x.key === ids[0]);
    if (r) open(r);
  }, [rows, open]);

  return (
    <div className="flex flex-col gap-2">
      <DataGrid
        ariaLabel={LOWER_TAB_CAPTION[type]}
        columns={columns}
        data={rows}
        getRowId={rowId}
        summary={summary}
        stickySummary
        density="default"
        sorting={sorting}
        defaultSorting={SPLIT_DEFAULT_SORTING}
        onSortingChange={onSortingChange}
        selection="single"
        selectedRowIds={selectedIds}
        onSelectionChange={onSelectionChange}
        onRowActivate={open}
        persistKey={presentation?.persistKey ?? `report.${type}`}
        loading={q.isFetching}
        error={q.isError ? <span className="text-sm text-muted-foreground">{t("Couldn't load this report.")} {q.error.message}</span> : undefined}
        empty={t('No results yet')}
        maxHeight={GRID_MAX_HEIGHT}
        stickyFirstColumn
        className="w-full"
      />
      {compare?.note && <p className="text-xs text-muted-foreground">{compare.note}</p>}
    </div>
  );
}
