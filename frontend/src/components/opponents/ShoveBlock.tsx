/**
 * Field tab, tournaments only: "Calling all-ins" (spec docs/specs/FIELD.md §13; model
 * lib/opponents/shoves.ts, client lib/opponents/api-shoves.ts). Four small tables: by stacks
 * against the shover, by the target's depth, bounty or not (hidden without bounty events), and
 * facing a re-shove by depth; columns You · Against everyone · Against your all-ins. A row with
 * steps opens the target's own hands of the row in Hands. Renders nothing in cash.
 *
 * States (§2.7): skeleton in the tables' shape while loading, "Updating…" in the header on a
 * refresh (old numbers stay as they are), the error in words with Try again, the empty line.
 */
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Panel, PanelHeader } from '@/components/ui/panel';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { t } from '@/lib/i18n';
import { shovesQuery } from '@/lib/opponents/api-shoves';
import type { FieldBlockProps } from '@/lib/opponents/blocks';
import { loadErrorWords } from '@/lib/opponents/model';
import {
  SHOVE_COLUMNS, shoveBlockView, shoveColumnCaption, shoveOpenHint, rowOpens,
  type ShoveCellView, type ShoveRowView, type ShoveTableView,
} from '@/lib/opponents/shoves';
import { cn } from '@/lib/utils';

const GRID = 'grid grid-cols-[minmax(0,1fr)_repeat(3,minmax(0,6.5rem))] items-center gap-x-3 px-cell-x';

function Cell({ cell }: { cell: ShoveCellView }) {
  return (
    <span className="flex min-w-0 flex-col items-end text-right" title={cell.hint}>
      <span className={cn('truncate text-cell', cell.level === 'value' ? 'text-foreground' : 'text-subtle-foreground')}>{cell.text}</span>
      {cell.band !== null && <span className="truncate text-2xs text-muted-foreground">{cell.band}</span>}
      {cell.sample !== null && <span className="truncate text-2xs text-sample">{cell.sample}</span>}
    </span>
  );
}

function RowCells({ row }: { row: ShoveRowView }) {
  return (
    <>
      <span className={cn('min-w-0 text-left text-cell break-words', row.total ? 'font-medium text-foreground' : 'text-muted-foreground')}>{row.label}</span>
      {SHOVE_COLUMNS.map((c) => <Cell key={c} cell={row.cells[c]} />)}
    </>
  );
}

function Row({ row, opens, openHint, onOpen }: { row: ShoveRowView; opens: boolean; openHint: string; onOpen: () => void }) {
  const line = cn(GRID, 'min-h-row py-1', row.total ? 'border-t border-border' : 'border-b border-border-subtle last:border-b-0');
  if (!opens) {
    return <div className={line}><RowCells row={row} /></div>;
  }
  return (
    <button
      type="button"
      title={openHint}
      aria-label={`${row.label}: ${openHint}`}
      onClick={onOpen}
      className={cn(line, 'w-full cursor-pointer outline-none hover:bg-overlay-hover focus-visible:ring-2 focus-visible:ring-ring')}
    >
      <RowCells row={row} />
    </button>
  );
}

// Captions and row labels wrap rather than cut: Russian "Против ваших олл-инов" or "Покрывает
// пушера" does not fit a 1280 px window's half-width table on one line (FIELD.md §13)
function Table({ table, targetName, canOpen, onOpen }: {
  table: ShoveTableView;
  targetName: string | null;
  canOpen: FieldBlockProps['ctx']['canOpen'];
  onOpen: (row: ShoveRowView) => void;
}) {
  const openHint = shoveOpenHint(targetName);
  return (
    <section aria-label={table.caption.caption} className="flex min-w-0 flex-col rounded-card border border-border-subtle py-1">
      <div className={cn(GRID, 'min-h-row-header items-end border-b border-border py-1 text-label text-muted-foreground')}>
        <Tooltip>
          <TooltipTrigger type="button" className="min-w-0 break-words rounded-control text-left text-label font-medium text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {table.caption.caption}
          </TooltipTrigger>
          <TooltipContent className="max-w-xs">{table.caption.hint}</TooltipContent>
        </Tooltip>
        {SHOVE_COLUMNS.map((c) => {
          const col = shoveColumnCaption(c, targetName);
          return (
            <Tooltip key={c}>
              <TooltipTrigger type="button" className="min-w-0 break-words rounded-control text-right text-label outline-none focus-visible:ring-2 focus-visible:ring-ring">
                {col.caption}
              </TooltipTrigger>
              <TooltipContent className="max-w-xs">{col.hint}</TooltipContent>
            </Tooltip>
          );
        })}
      </div>
      {table.rows.map((row) => (
        <Row key={row.key} row={row} opens={rowOpens(row, canOpen)} openHint={openHint} onOpen={() => onOpen(row)} />
      ))}
    </section>
  );
}

function Loading() {
  return (
    <div className="grid gap-block lg:grid-cols-2" aria-busy>
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="flex flex-col gap-1 rounded-card border border-border-subtle px-cell-x py-2">
          <Skeleton className="h-row-header" />
          {[0, 1, 2, 3].map((r) => <Skeleton key={r} className="h-row" />)}
        </div>
      ))}
    </div>
  );
}

export default function ShoveBlock({ ctx }: FieldBlockProps) {
  const tournament = ctx.sessionType === 'tournament';
  // shovesQuery is enabled only for a tournament request; the context's session type gates the block too
  const query = useQuery({ ...shovesQuery(ctx.params), enabled: tournament && ctx.params.session_type === 'tournament' });
  if (!tournament) return null;

  const title = t('Calling all-ins');
  const updating = query.isFetching && query.data !== undefined;
  const view = query.data ? shoveBlockView(query.data, ctx.targetName) : null;
  const open = (row: ShoveRowView) => {
    if (row.steps) ctx.openSteps(row.steps, 'hands');
  };

  // One panel with its title, as every block of the part; the four tables sit inside it (§13)
  return (
    <Panel aria-label={title}>
      <PanelHeader
        title={title}
        actions={updating ? <span role="status" className="text-xs text-subtle-foreground">{t('Updating…')}</span> : undefined}
      />
      {query.isError && !query.data ? (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <span>{loadErrorWords(query.error)}</span>
          <Button variant="outline" size="sm" onClick={() => void query.refetch()}>{t('Try again')}</Button>
        </div>
      ) : view === null ? (
        <Loading />
      ) : (
        <TooltipProvider delayDuration={300}>
          {view.tables.length > 0 && (
            // items-start: a table keeps its own height, never stretched to its neighbour's with an empty bordered foot
            <div className="grid items-start gap-3 lg:grid-cols-2">
              {view.tables.map((table) => (
                <Table key={table.key} table={table} targetName={ctx.targetName} canOpen={ctx.canOpen} onOpen={open} />
              ))}
            </div>
          )}
          <div className="flex flex-col gap-0.5 text-xs text-muted-foreground">
            {view.notes.map((n, i) => (
              <p key={n} className={cn(view.empty && i === 0 && 'text-sm')}>{n}</p>
            ))}
          </div>
          {query.isError && (
            <div role="alert" className="flex flex-wrap items-center gap-2 text-xs text-subtle-foreground">
              <span>{t('These numbers did not refresh: {reason}', { reason: loadErrorWords(query.error) })}</span>
              <Button variant="outline" size="sm" onClick={() => void query.refetch()}>{t('Try again')}</Button>
            </div>
          )}
        </TooltipProvider>
      )}
    </Panel>
  );
}
