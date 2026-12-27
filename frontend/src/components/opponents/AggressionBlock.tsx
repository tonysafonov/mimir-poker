/**
 * Field tab: How they fight back (spec docs/specs/FIELD.md §8.5; model lib/opponents/aggression.ts,
 * client lib/opponents/api-bets.ts). Four small tables of per-answer shares: raises of bets by size,
 * answers to a first raise by position (the blinds split by opener on demand), blinds against a
 * steal by size, and the raiser's answer to a 3-bet and to a 4-bet. Each cell reads "Against
 * everyone · Against you" (two lines), the B side's field value under them when the comparison is
 * on. No click-through: no step selects the field's answers. A block of the Field part
 * (lib/opponents/blocks.ts): it reads only its `ctx`.
 */
import { useState, type ReactNode } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronUp, Info } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Panel, PanelHeader } from '@/components/ui/panel';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Toggle } from '@/components/ui/toggle';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { positionClass } from '@/lib/general-notation';
import {
  AGGRESSION_HEADING, BY_OPENER, NO_ANSWERS, raisesHint, RAISE_ROW_LABELS, RERAISE_COLUMNS, RERAISE_HINT, RERAISE_PARTS,
  RERAISE_WORDS, STEAL_COLUMNS, STEAL_VIEWS, STEAL_VIEW_WORDS, VS_OPEN_COLUMNS, VS_OPEN_HINT, VS_OPEN_WORDS, VS_STEAL_HINT,
  aggressionEmpty, answersText, cellLegend, compareFreq, freqView, hasOpenerRows, raiseRows, raisesHeading, reraiseHeading,
  reraiseRowOf, reraiseRows, stealCell, stealRowLabel, vsOpenHeading, vsOpenLines, vsOpenRowOf, vsStealHeading, vsStealRowOf,
  vsStealRows, type FreqView, type StealView,
} from '@/lib/opponents/aggression';
import { PINNED_CELL, WIDE_TABLE_PROPS } from '@/components/opponents/table-pin';
import { aggressionQuery } from '@/lib/opponents/api-bets';
import type { FieldBlockProps } from '@/lib/opponents/blocks';
import { loadErrorWords } from '@/lib/opponents/model';
import { answeredByLine, bucketLabel, cohortRuleHint, unstoredLine } from '@/lib/opponents/responses';
import { POST_SIZE_BUCKETS, type AggressionResponse, type SidePair } from '@/lib/opponents/types';
import type { Pos } from '@/lib/reports/types';
import { cn } from '@/lib/utils';
import { t } from '@/lib/i18n';

type Ctx = FieldBlockProps['ctx'];
type Names = { a: string | null; b: string } | null;

const LINE = 'flex h-4 items-center justify-end gap-1 whitespace-nowrap text-xs leading-4';

const posClass = (pos: Pos) => positionClass(pos.replace('HU', ''));

/** "12% [9–15]", its answers in the tooltip (as the response grid: the size columns fit the screen). */
function Freq({ v, strong }: { v: FreqView; strong: boolean }) {
  if (v.state !== 'value') return <span className="text-subtle-foreground">{v.text}</span>;
  return (
    <span className="tabular-nums" title={answersText(v.answers)}>
      <span className={strong ? 'text-foreground' : 'text-muted-foreground'}>{v.text}</span>
      {v.band && <span className="ml-1 text-muted-foreground">{v.band}</span>}
    </span>
  );
}

/** One share as two lines (against everyone, against the target), and the B side's field value. */
function PairLines({ pair, other, names }: { pair: SidePair | null | undefined; other: SidePair | null | undefined; names: Names }) {
  const field = freqView(pair?.field);
  const mine = freqView(pair?.vs_me);
  const cmp = names ? compareFreq(pair?.field, other?.field, names) : null;
  return (
    <div className="flex flex-col items-end">
      {/* Every cell says its own state, as the other tables do: a count-only side shows its count in each column */}
      <span className={LINE}><Freq v={field} strong /></span>
      <span className={LINE}><Freq v={mine} strong={false} /></span>
      {cmp && (
        <Tooltip>
          <TooltipTrigger asChild>
            <span className={LINE}>
              {cmp.direction === 'above' && <ChevronUp className="size-3 text-muted-foreground" aria-label={cmp.hint} />}
              {cmp.direction === 'below' && <ChevronDown className="size-3 text-muted-foreground" aria-label={cmp.hint} />}
              <span className={cmp.view.state === 'value' ? 'text-muted-foreground' : 'text-subtle-foreground'}>{cmp.text}</span>
            </span>
          </TooltipTrigger>
          <TooltipContent className="max-w-xs">{cmp.hint}</TooltipContent>
        </Tooltip>
      )}
    </div>
  );
}

function SubTable({ title, hint, actions, empty, children }: { title: string; hint: string; actions?: ReactNode; empty: boolean; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex min-w-0 flex-col gap-1">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pl-1">
        <h3 className="text-label font-medium text-muted-foreground uppercase">{title}</h3>
        <Tooltip>
          <TooltipTrigger className="rounded-control text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={hint}>
            <Info className="size-3" />
          </TooltipTrigger>
          <TooltipContent className="max-w-xs">{hint}</TooltipContent>
        </Tooltip>
        {actions && <div className="ml-auto flex items-center gap-2">{actions}</div>}
      </div>
      {empty ? <p className="pl-1 text-xs text-subtle-foreground">{NO_ANSWERS}</p> : children}
    </section>
  );
}

const HEAD = 'px-2 text-right text-label font-normal text-muted-foreground';
const ROW = 'border-border-subtle align-top hover:bg-transparent';

function RaisesTable({ data, b, names, ctx }: { data: AggressionResponse; b: AggressionResponse | undefined; names: Names; ctx: Ctx }) {
  const rows = raiseRows(data.raises);
  return (
    <SubTable title={raisesHeading(ctx.targetName)} hint={raisesHint(ctx.targetName)} empty={rows.length === 0}>
      <Table className="text-xs" {...WIDE_TABLE_PROPS}>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className={cn(PINNED_CELL, 'px-cell-x')}><span className="sr-only">{t('Bet')}</span></TableHead>
            <TableHead className={HEAD}>{t('All sizes')}</TableHead>
            {POST_SIZE_BUCKETS.map((bk) => <TableHead key={bk} className={HEAD}>{bucketLabel(bk)}</TableHead>)}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => {
            const other = b?.raises.find((r) => r.key === row.key);
            return (
              <TableRow key={row.key} className={ROW}>
                <TableCell className={cn(PINNED_CELL, 'max-w-44 px-cell-x text-cell whitespace-normal text-foreground')}>{RAISE_ROW_LABELS[row.key] ?? row.key}</TableCell>
                <TableCell className="px-2"><PairLines pair={row.total} other={other?.total} names={names} /></TableCell>
                {POST_SIZE_BUCKETS.map((bk) => (
                  <TableCell key={bk} className="px-2">
                    <PairLines pair={row.cells.find((c) => c.bucket === bk)} other={other?.cells.find((c) => c.bucket === bk)} names={names} />
                  </TableCell>
                ))}
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </SubTable>
  );
}

function VsOpenTable({ data, b, names }: { data: AggressionResponse; b: AggressionResponse | undefined; names: Names }) {
  const [byOpener, setByOpener] = useState(false);
  const lines = vsOpenLines(data.vs_open, byOpener);
  const canSplit = hasOpenerRows(data.vs_open);
  return (
    <SubTable
      title={vsOpenHeading()}
      hint={VS_OPEN_HINT}
      empty={lines.length === 0}
      actions={canSplit && (
        <Toggle variant="outline" size="sm" pressed={byOpener} onPressedChange={setByOpener}>{BY_OPENER}</Toggle>
      )}
    >
      <Table className="text-xs" {...WIDE_TABLE_PROPS}>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className={cn(PINNED_CELL, 'px-cell-x')}><span className="sr-only">{t('Position')}</span></TableHead>
            {VS_OPEN_COLUMNS.map((c) => <TableHead key={c} className={HEAD}>{VS_OPEN_WORDS[c]}</TableHead>)}
          </TableRow>
        </TableHeader>
        <TableBody>
          {lines.map((line) => {
            const other = vsOpenRowOf(b?.vs_open, line.pos, line.opener);
            return (
              <TableRow key={line.key} className={ROW}>
                <TableCell className={cn(PINNED_CELL, 'px-cell-x text-cell', line.nested ? 'pl-6 text-muted-foreground' : posClass(line.pos))}>{line.label}</TableCell>
                {VS_OPEN_COLUMNS.map((c) => (
                  <TableCell key={c} className="px-2"><PairLines pair={line.row[c]} other={other?.[c]} names={names} /></TableCell>
                ))}
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </SubTable>
  );
}

function VsStealTable({ data, b, names }: { data: AggressionResponse; b: AggressionResponse | undefined; names: Names }) {
  const [view, setView] = useState<StealView>('fold');
  const rows = vsStealRows(data.vs_steal);
  return (
    <SubTable
      title={vsStealHeading()}
      hint={VS_STEAL_HINT}
      empty={rows.length === 0}
      actions={rows.length > 0 && (
        <ToggleGroup type="single" variant="outline" size="sm" value={view} onValueChange={(v) => { if (v) setView(v as StealView); }} aria-label={t('Which answer the cells show')}>
          {STEAL_VIEWS.map((k) => <ToggleGroupItem key={k} value={k}>{STEAL_VIEW_WORDS[k]}</ToggleGroupItem>)}
        </ToggleGroup>
      )}
    >
      <Table className="text-xs" {...WIDE_TABLE_PROPS}>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className={cn(PINNED_CELL, 'px-cell-x')}><span className="sr-only">{t('Blind against stealer')}</span></TableHead>
            {STEAL_COLUMNS.map((c) => <TableHead key={c} className={HEAD}>{c === 'all' ? t('All sizes') : bucketLabel(c)}</TableHead>)}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => {
            const other = vsStealRowOf(b?.vs_steal, row);
            return (
              <TableRow key={`${row.defender}-${row.stealer}`} className={ROW}>
                <TableCell className={cn(PINNED_CELL, 'px-cell-x text-cell whitespace-nowrap', posClass(row.defender))}>{stealRowLabel(row)}</TableCell>
                {STEAL_COLUMNS.map((c) => (
                  <TableCell key={c} className="px-2">
                    <PairLines pair={stealCell(row, c)?.[view]} other={stealCell(other, c)?.[view]} names={names} />
                  </TableCell>
                ))}
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </SubTable>
  );
}

function ReraiseTables({ data, b, names }: { data: AggressionResponse; b: AggressionResponse | undefined; names: Names }) {
  const parts = RERAISE_PARTS.map((p) => ({ ...p, rows: reraiseRows(data[p.key]) }));
  return (
    <SubTable title={reraiseHeading()} hint={RERAISE_HINT} empty={parts.every((p) => p.rows.length === 0)}>
      <div className="grid min-w-0 gap-3 xl:grid-cols-2">
        {parts.map((part) => (
          <div key={part.key} className="flex min-w-0 flex-col gap-1">
            <span className="pl-1 text-xs text-muted-foreground">{part.title}</span>
            {part.rows.length === 0 ? <p className="pl-1 text-xs text-subtle-foreground">{NO_ANSWERS}</p> : (
              <Table className="text-xs" {...WIDE_TABLE_PROPS}>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className={cn(PINNED_CELL, 'px-cell-x')}><span className="sr-only">{t('Position')}</span></TableHead>
                    {RERAISE_COLUMNS.map((c) => <TableHead key={c} className={HEAD}>{c === 'raise' ? part.raise : RERAISE_WORDS[c]}</TableHead>)}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {part.rows.map((row) => {
                    const other = reraiseRowOf(b?.[part.key], row.pos);
                    return (
                      <TableRow key={row.pos} className={ROW}>
                        <TableCell className={cn(PINNED_CELL, 'px-cell-x text-cell', posClass(row.pos))}>{row.pos}</TableCell>
                        {RERAISE_COLUMNS.map((c) => (
                          <TableCell key={c} className="px-2"><PairLines pair={row[c]} other={other?.[c]} names={names} /></TableCell>
                        ))}
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </div>
        ))}
      </div>
    </SubTable>
  );
}

function BlockSkeleton() {
  return (
    <div className="flex flex-col gap-1" aria-busy>
      {Array.from({ length: 4 }, (_, i) => (
        <div key={i} className="flex flex-col gap-1 pb-2">
          <Skeleton className="h-4 w-48" />
          <Skeleton className="h-row w-full" />
          <Skeleton className="h-row w-full" />
        </div>
      ))}
    </div>
  );
}

export default function AggressionBlock({ ctx }: FieldBlockProps) {
  const main = useQuery({ ...aggressionQuery(ctx.params, ctx.cohort), placeholderData: keepPreviousData });
  // No placeholder on the B side: while it loads it shows nothing, never the A side's (or the previous B's) numbers under its name
  const bq = useQuery({ ...aggressionQuery(ctx.compare?.params ?? ctx.params, ctx.cohort), enabled: ctx.compare !== null });
  const data = main.data;
  const b = ctx.compare ? bq.data : undefined;
  const names: Names = ctx.compare ? { a: ctx.compare.aName, b: ctx.compare.name } : null;
  const updating = !!data && (main.isFetching || (!!ctx.compare && bq.isFetching));
  const cohortLine = answeredByLine(ctx.cohort);
  const unstored = data ? unstoredLine(data.unstored, ctx.targetName) : null;

  let body: ReactNode;
  if (!data && main.isError) {
    body = (
      <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        <span>{loadErrorWords(main.error)}</span>
        <Button variant="outline" size="sm" onClick={() => void main.refetch()}>{t('Try again')}</Button>
      </div>
    );
  } else if (!data) {
    body = <BlockSkeleton />;
  } else if (aggressionEmpty(data)) {
    body = <p className="text-sm text-muted-foreground">{NO_ANSWERS}</p>;
  } else {
    body = (
      <div className="flex min-w-0 flex-col gap-4">
        <RaisesTable data={data} b={b} names={names} ctx={ctx} />
        <VsOpenTable data={data} b={b} names={names} />
        <VsStealTable data={data} b={b} names={names} />
        <ReraiseTables data={data} b={b} names={names} />
      </div>
    );
  }

  return (
    <Panel aria-label={AGGRESSION_HEADING}>
      <PanelHeader
        title={AGGRESSION_HEADING}
        meta={cellLegend(ctx.targetName)}
        actions={updating ? <span role="status" className="text-xs text-subtle-foreground">{t('Updating…')}</span> : undefined}
      />
      {cohortLine && (
        <p className="text-xs text-muted-foreground">
          {cohortLine}
          <span className="text-subtle-foreground"> · {cohortRuleHint(ctx.cohort, 'answer')}</span>
        </p>
      )}
      {ctx.compare && <p className="text-xs text-subtle-foreground">{t('B: {name}, against everyone.', { name: ctx.compare.name })}</p>}
      {ctx.compare && bq.isError && <p className="text-xs text-subtle-foreground">{`${ctx.compare.name}: ${loadErrorWords(bq.error)}`}</p>}
      {unstored && <p className="text-xs text-subtle-foreground">{unstored}</p>}
      {body}
    </Panel>
  );
}
