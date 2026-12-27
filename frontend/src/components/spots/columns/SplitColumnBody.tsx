/**
 * The rows of a Spots column past the map (docs/specs/MODERN-UI.md "Spots" › "Columns" › "Chains"):
 * one split report (Next Actions, Faced Next, Bet Sizing) over the path's steps before the column,
 * each row a button that makes the path the column's chain plus the row (a new history entry).
 * Rows from lib/spots/split-column.ts. Data: POST /api/reports/split, one per column.
 */
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { grouped } from '@/lib/format';
import { t } from '@/lib/i18n';
import { splitQuery } from '@/lib/reports/queries';
import type { ReportQuery } from '@/lib/reports/types';
import { errorWords } from '@/lib/spots/card';
import type { SpotBranch, SpotColumn, SpotPath } from '@/lib/spots/columns';
import { splitColumnRows } from '@/lib/spots/split-column';
import { cn } from '@/lib/utils';

export interface SplitColumnBodyProps {
  column: SpotColumn;
  /** The Spots tab's query (scope and the bar's steps); the column's chain is added to it. */
  query: ReportQuery;
  branch: SpotBranch | null;
  onSelect: (path: SpotPath) => void;
}

export default function SplitColumnBody({ column, query, branch, onSelect }: SplitColumnBodyProps) {
  const split = column.split;
  const q: ReportQuery = { ...query, chain: [...query.chain, ...(split?.chain ?? [])] };
  const report = useQuery({ ...splitQuery(split?.type ?? 'next_actions', q), enabled: !!split, placeholderData: keepPreviousData });
  if (!split) return null;
  if (report.isError) {
    const why = errorWords(report.error);
    return (
      <div role="alert" className="flex flex-col items-start gap-2 py-1 text-muted-foreground" title={why.detail ?? undefined}>
        <span>{why.text}</span>
        <Button variant="outline" size="xs" onClick={() => void report.refetch()}>{t('Try again')}</Button>
      </div>
    );
  }
  const data = report.data?.type === split.type ? report.data : undefined;
  if (!data) {
    return (
      <div aria-busy className="flex flex-col gap-1">
        {Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-row-dense w-full" />)}
      </div>
    );
  }
  const rows = splitColumnRows(split, branch, data.rows);
  if (rows.length === 0) return <p className="py-1 text-subtle-foreground">{t('Nothing follows here: the hand ends, or no hand went further.')}</p>;
  return (
    <ul aria-label={`${column.place} · ${column.what}`} className={cn('-mx-2 flex flex-col', report.isPlaceholderData && 'opacity-60')}>
      {rows.map((row) => (
        <li key={row.key}>
          <button
            type="button"
            aria-pressed={row.selected}
            onClick={() => !row.selected && onSelect(row.path)}
            className={cn(
              'grid w-full grid-cols-[minmax(0,1fr)_auto_auto] items-baseline gap-x-2 border-l-2 border-transparent py-1 pr-2 pl-1.5 text-left text-cell outline-none',
              'hover:bg-overlay-hover focus-visible:bg-overlay-focus focus-visible:outline focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-primary',
              row.selected && 'border-primary bg-selection hover:bg-selection',
            )}
          >
            <span className="truncate text-foreground" title={row.label}>{row.label}</span>
            <span className="text-right text-foreground">{grouped(row.hands)}</span>
            <ChevronRight aria-hidden className="size-3.5 self-center text-subtle-foreground" />
          </button>
        </li>
      ))}
    </ul>
  );
}
