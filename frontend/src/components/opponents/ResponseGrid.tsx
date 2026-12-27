/**
 * Field tab: Response to your bets (spec docs/specs/FIELD.md §7.3; model lib/opponents/responses.ts,
 * client lib/opponents/api-bets.ts). A grid of the target's and the field's bets by spot and size:
 * each cell says what the bet needs (the fold share risk ÷ (pot + risk)), how the field answered
 * other players' bets (Against everyone) and how it answered the target's (Against you), under the
 * share the toggle picks. A block of the Field part (lib/opponents/blocks.ts): it reads only its
 * `ctx`, owns its requests and states. No colour judges a number; a share wholly outside the needed
 * band gets a neutral caret with its numbers.
 */
import { useState, type ReactNode } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Panel, PanelHeader } from '@/components/ui/panel';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { PINNED_CELL, WIDE_TABLE_PROPS } from '@/components/opponents/table-pin';
import { responsesQuery } from '@/lib/opponents/api-bets';
import type { FieldBlockProps } from '@/lib/opponents/blocks';
import { loadErrorWords } from '@/lib/opponents/model';
import {
  AGAINST_EVERYONE, BUCKET_KIND_WORDS, fieldLineHint, NEEDS_HINT, NEEDS_WORD, NO_BETS, NO_ROOM_HINT, OPEN_HANDS, OPEN_IN_RESULTS,
  RESPONSES_CAPTION, RESPONSES_MEASURE, RESPONSE_ROW_LABELS, RESPONSE_VIEWS, RESPONSE_VIEW_WORDS,
  againstTargetWord, answeredByLine, bucketLabel, cellOf, cellView, clickable, cohortNoun, cohortRuleHint, noOpenHint,
  betsText, cohortTooThin, compareShare, flatBadgeText, flatResponse, hiddenRowsLine, openWords, responseGroups,
  responsesHeading, rowOf, sampleWords, shareLine, tooThinLine, totalInput, unstoredLine, yourSizes, yourSizesWord,
  type CellInput, type ResponseTable, type ResponseView, type ShareView, type SideCellView, type YourSizes,
} from '@/lib/opponents/responses';
import type { ResponseCell, ResponseRow, ResponsesResponse } from '@/lib/opponents/types';
import { cn } from '@/lib/utils';
import { t } from '@/lib/i18n';

/** One line of a cell: every cell's lines share this height so the rows line up across columns. */
const LINE = 'flex h-4 items-center justify-end gap-1 whitespace-nowrap text-xs leading-4';

function Caret({ position, label }: { position: 'above' | 'below' | null; label: string | null }) {
  if (!position) return null;
  const Icon = position === 'above' ? ChevronUp : ChevronDown;
  return <Icon className="size-3 shrink-0 text-muted-foreground" aria-label={label ?? undefined} />;
}

/**
 * "57% [53–61]": the sample sits in the tooltip, and beside the value only while it is faint (under
 * the thin threshold); the count alone under the hide threshold. Keeps the size columns on screen.
 */
function Share({ v }: { v: ShareView }) {
  if (v.state !== 'value') return <span className="text-subtle-foreground">{v.text}</span>;
  return (
    <span className="tabular-nums">
      <span className={v.faint ? 'text-subtle-foreground' : 'text-foreground'}>{v.text}</span>
      {v.band && <span className="ml-1 text-muted-foreground">{v.band}</span>}
      {v.faint && v.sample && <span className="ml-1 text-2xs text-sample">· {v.sample}</span>}
    </span>
  );
}

/** A line with a tooltip. Only the line names take keyboard focus: a grid of focusable numbers would bury the links. */
function HintLine({ hint, children, className, focusable = false }: { hint: string; children: ReactNode; className?: string; focusable?: boolean }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={focusable ? 0 : undefined} className={cn(LINE, 'rounded-control outline-none focus-visible:ring-2 focus-visible:ring-ring', className)}>{children}</span>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs">{hint}</TooltipContent>
    </Tooltip>
  );
}

/** Tooltip sentences joined; each ends with a full stop. */
const joinHints = (...parts: (string | null | undefined)[]) => parts
  .filter((x): x is string => !!x)
  .map((x) => (/[.!?…]$/.test(x) ? x : `${x}.`))
  .join(' ');

interface LinesProps {
  input: CellInput;
  /** The cell itself (for the click-through); null on a row total. */
  cell: ResponseCell | null;
  view: ResponseView;
  /** The B side's same cell (or total) when the comparison is on. */
  compare: CellInput | null | undefined;
  compareNames: { a: string | null; b: string } | null;
  /** The target's sizes of the row: this column's share (the total column: his bets). */
  sizes: YourSizes | null;
  ctx: FieldBlockProps['ctx'];
}

/** A cell's lines: Needs (Everyone folded only), Against everyone, Against you, and the B side. */
function CellLines({ input, cell, view, compare, compareNames, sizes, ctx }: LinesProps) {
  const v = cellView(input, view);
  const rule = cohortRuleHint(ctx.cohort);
  const sideHint = (side: SideCellView, base: string | null) => joinHints(
    side.caret ?? (side.state === 'value' ? shareLine(side) : null), side.state === 'value' ? null : sampleWords(side), base, rule,
  );
  const open = cell && clickable(cell, ctx) ? { steps: cell.steps as NonNullable<ResponseCell['steps']>, words: openWords(cell, ctx) } : null;
  const mine = (
    <>
      <Caret position={v.vs_me.position} label={v.vs_me.caret} />
      <Share v={v.vs_me} />
    </>
  );
  const cmp = compare && compareNames ? compareShare(input.field, compare.field, view, compareNames) : null;
  return (
    <div className="flex flex-col items-end">
      {view === 'fold' && (v.needs
        ? <HintLine hint={NEEDS_HINT} className="text-muted-foreground">{v.needs}</HintLine>
        : <span className={LINE} aria-hidden>{' '}</span>)}
      <HintLine hint={sideHint(v.field, fieldLineHint(ctx.targetName))}>
        <Caret position={v.field.position} label={v.field.caret} />
        <Share v={v.field} />
      </HintLine>
      {open ? (
        <DropdownMenu>
          <Tooltip>
            <TooltipTrigger asChild>
              <DropdownMenuTrigger asChild>
                <button type="button" className={cn(LINE, 'cursor-pointer rounded-control underline decoration-border decoration-dotted underline-offset-2 outline-none hover:bg-overlay-hover focus-visible:ring-2 focus-visible:ring-ring')}>
                  {mine}
                </button>
              </DropdownMenuTrigger>
            </TooltipTrigger>
            <TooltipContent className="max-w-xs">{joinHints(v.vs_me.caret ?? shareLine(v.vs_me), open.words.label, open.words.hint, rule)}</TooltipContent>
          </Tooltip>
          <DropdownMenuContent align="end">
            <DropdownMenuLabel className="text-xs text-muted-foreground">{open.words.label}</DropdownMenuLabel>
            {open.words.hint && <p className="px-2 pb-1 text-2xs text-subtle-foreground">{open.words.hint}</p>}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => ctx.openSteps(open.steps, 'hands')}>{OPEN_HANDS}</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => ctx.openSteps(open.steps, 'results')}>{OPEN_IN_RESULTS}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <HintLine hint={joinHints(sideHint(v.vs_me, null), noOpenHint(cell)) || againstTargetWord(ctx.targetName)}>{mine}</HintLine>
      )}
      {cmp && (
        <HintLine hint={cmp.hint} className="text-muted-foreground">
          <Caret position={cmp.direction} label={cmp.hint} />
          <span className={cmp.view.state === 'value' && !cmp.view.faint ? 'text-muted-foreground' : 'text-subtle-foreground'}>{cmp.text}</span>
        </HintLine>
      )}
      {sizes && <SizeShare sizes={sizes} bucket={input.bucket} />}
    </div>
  );
}

/** The cell's "Your sizes" line: the share of the target's bets of the row in this size; his bets on the total. */
function SizeShare({ sizes, bucket }: { sizes: YourSizes; bucket: CellInput['bucket'] }) {
  if (bucket === null) {
    return <HintLine hint={sizes.hint} className="text-muted-foreground">{betsText(sizes.total)}</HintLine>;
  }
  const part = sizes.parts.find((p) => p.bucket === bucket);
  return <span className={cn(LINE, part ? 'text-muted-foreground' : 'text-subtle-foreground')}>{part ? part.shareText : '--'}</span>;
}

/** The names of a cell's lines, once per row: the grid's first column, pinned while the sizes scroll. */
function LineNames({ view, sizes, ctx }: { view: ResponseView; sizes: boolean; ctx: FieldBlockProps['ctx'] }) {
  return (
    <div className="flex flex-col items-start text-muted-foreground">
      {view === 'fold' && <HintLine hint={NEEDS_HINT} className="justify-start" focusable>{NEEDS_WORD}</HintLine>}
      <HintLine hint={fieldLineHint(ctx.targetName)} className="justify-start" focusable>{AGAINST_EVERYONE}</HintLine>
      <span className={cn(LINE, 'justify-start')}>{againstTargetWord(ctx.targetName)}</span>
      {ctx.compare && <span className={cn(LINE, 'max-w-40 justify-start truncate text-subtle-foreground')}>{ctx.compare.name}</span>}
      {sizes && <span className={cn(LINE, 'justify-start text-subtle-foreground')}>{yourSizesWord(ctx.targetName)}</span>}
    </div>
  );
}

/**
 * A row's name, across the whole table above its lines (so the size columns keep the width), with
 * the flat-response notes after it. Pinned to the left edge while the sizes scroll.
 */
function RowHead({ row, view, thin, ctx }: { row: ResponseRow; view: ResponseView; thin: boolean; ctx: FieldBlockProps['ctx'] }) {
  const flats = view === 'fold' && !thin
    ? (['field', 'vs_me'] as const).map((side) => flatResponse(row, side)).filter((f) => f !== null)
    : [];
  return (
    <div className="sticky left-0 flex w-max max-w-full flex-wrap items-baseline gap-x-3 gap-y-0.5 px-cell-x">
      <span className="text-cell font-medium text-foreground">{RESPONSE_ROW_LABELS[row.key] ?? row.key}</span>
      {flats.map((f) => (
        <span key={f.side} className="text-2xs text-muted-foreground">{flatBadgeText(f, ctx.targetName)}</span>
      ))}
    </div>
  );
}

function GridTable({ table, view, thin, compare, ctx }: {
  table: ResponseTable;
  view: ResponseView;
  thin: boolean;
  compare: ResponsesResponse | undefined;
  ctx: FieldBlockProps['ctx'];
}) {
  const names = ctx.compare ? { a: ctx.compare.aName, b: ctx.compare.name } : null;
  const buckets = thin ? [] : table.buckets;
  const span = buckets.length + 2;
  return (
    <Table className="text-xs" {...WIDE_TABLE_PROPS}>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead className={cn(PINNED_CELL, 'w-0 px-cell-x text-label leading-tight font-normal whitespace-normal text-muted-foreground')}>{BUCKET_KIND_WORDS[table.kind]}</TableHead>
          <TableHead className="px-1 text-right text-label text-muted-foreground">{t('All sizes')}</TableHead>
          {buckets.map((b) => (
            <TableHead key={b} className="px-1 text-right text-label text-muted-foreground">
              {b === 'no_room' ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span tabIndex={0} className="rounded-control underline decoration-border decoration-dotted underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring">{bucketLabel(b)}</span>
                  </TooltipTrigger>
                  <TooltipContent className="max-w-xs font-normal">{NO_ROOM_HINT}</TooltipContent>
                </Tooltip>
              ) : bucketLabel(b)}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {table.rows.flatMap((row) => {
          const other = compare ? rowOf(compare, row.key) : undefined;
          const sizes = thin ? null : yourSizes(row, ctx.targetName);
          return [
            <TableRow key={`${row.key}-head`} className="border-0 hover:bg-transparent">
              <TableCell colSpan={span} className="px-0 pt-2 pb-0.5"><RowHead row={row} view={view} thin={thin} ctx={ctx} /></TableCell>
            </TableRow>,
            <TableRow key={row.key} className="border-border-subtle align-top hover:bg-transparent">
              <TableCell className={cn(PINNED_CELL, 'px-cell-x align-top')}><LineNames view={view} sizes={sizes !== null} ctx={ctx} /></TableCell>
              <TableCell className="px-1 align-top">
                <CellLines input={totalInput(row)} cell={null} view={view} compare={other ? totalInput(other) : null} compareNames={names} sizes={sizes} ctx={ctx} />
              </TableCell>
              {buckets.map((b) => {
                const cell = cellOf(row, b);
                const cmp = cellOf(other, b);
                return (
                  <TableCell key={b} className="px-1 align-top">
                    {cell
                      ? <CellLines input={cell} cell={cell} view={view} compare={cmp ?? null} compareNames={names} sizes={sizes} ctx={ctx} />
                      : <span className="text-subtle-foreground">--</span>}
                  </TableCell>
                );
              })}
            </TableRow>,
          ];
        })}
      </TableBody>
    </Table>
  );
}

/** The grid's shape and about its height (some twenty rows), so the lazy blocks below stay out of reach while it loads (§2.2). */
function GridSkeleton() {
  return (
    <div className="flex flex-col gap-1" aria-busy>
      <Skeleton className="h-row-header w-full" />
      {Array.from({ length: 20 }, (_, i) => <Skeleton key={i} className="h-20 w-full" />)}
    </div>
  );
}

export default function ResponseGrid({ ctx }: FieldBlockProps) {
  const [view, setView] = useState<ResponseView>('fold');
  const name = ctx.targetName;
  const heading = responsesHeading(name);
  const cohortOn = ctx.cohort !== 'all';

  const main = useQuery({ ...responsesQuery(ctx.params, ctx.cohort), placeholderData: keepPreviousData });
  // The too-thin rule reads the same grid under All (the same key the Worth a look cards read)
  const all = useQuery({ ...responsesQuery(ctx.params, 'all'), enabled: cohortOn, placeholderData: keepPreviousData });
  // No placeholder on the B side: while it loads it shows nothing, never the A side's (or the previous B's) numbers under its name
  const b = useQuery({ ...responsesQuery(ctx.compare?.params ?? ctx.params, ctx.cohort), enabled: ctx.compare !== null });

  const data = main.data;
  const compare = ctx.compare ? b.data : undefined;
  const allData = cohortOn ? all.data : undefined;
  const waitingForAll = cohortOn && all.isPending && !all.isError;
  const thinState = cohortTooThin(allData, data);
  const noun = cohortNoun(ctx.cohort);
  const { groups, hidden } = data ? responseGroups(data.rows) : { groups: [], hidden: 0 };
  const updating = !!data && (main.isFetching || (cohortOn && all.isFetching) || (!!ctx.compare && b.isFetching));
  const cohortLine = answeredByLine(ctx.cohort);
  const unstored = data ? unstoredLine(data.unstored, name) : null;
  const hiddenLine = hiddenRowsLine(hidden);

  let body: ReactNode;
  if (!data && main.isError) {
    body = (
      <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        <span>{loadErrorWords(main.error)}</span>
        <Button variant="outline" size="sm" onClick={() => void main.refetch()}>{t('Try again')}</Button>
      </div>
    );
  } else if (!data || waitingForAll) {
    body = <GridSkeleton />;
  } else if (groups.length === 0) {
    body = <p className="text-sm text-muted-foreground">{NO_BETS}</p>;
  } else {
    body = (
      <div className="flex min-w-0 flex-col gap-3">
        {thinState.thin && noun && <p className="text-xs text-muted-foreground">{tooThinLine(noun, thinState.bets)}</p>}
        {groups.map((g) => (
          <section key={g.street} aria-label={g.title} className="flex min-w-0 flex-col gap-1">
            <h3 className="pl-1 text-label font-medium text-muted-foreground uppercase">{g.title}</h3>
            {g.tables.map((table) => (
              <GridTable key={table.kind} table={table} view={view} thin={thinState.thin} compare={compare} ctx={ctx} />
            ))}
          </section>
        ))}
        {hiddenLine && <p className="text-xs text-subtle-foreground">{hiddenLine}</p>}
      </div>
    );
  }

  return (
    <Panel aria-label={heading}>
      <PanelHeader
        title={heading}
        meta={RESPONSES_MEASURE}
        actions={(
          <>
            {updating && <span role="status" className="text-xs text-subtle-foreground">{t('Updating…')}</span>}
            <ToggleGroup type="single" variant="outline" size="sm" value={view} onValueChange={(v) => { if (v) setView(v as ResponseView); }} aria-label={t('Which share the cells show')}>
              {RESPONSE_VIEWS.map((k) => <ToggleGroupItem key={k} value={k}>{RESPONSE_VIEW_WORDS[k]}</ToggleGroupItem>)}
            </ToggleGroup>
          </>
        )}
      />
      {cohortLine && (
        <p className="text-xs text-muted-foreground">
          {cohortLine}
          <span className="text-subtle-foreground"> · {cohortRuleHint(ctx.cohort)}</span>
        </p>
      )}
      {ctx.compare && b.isError && <p className="text-xs text-subtle-foreground">{`${ctx.compare.name}: ${loadErrorWords(b.error)}`}</p>}
      {unstored && <p className="text-xs text-subtle-foreground">{unstored}</p>}
      {body}
      {data && groups.length > 0 && <p className="text-xs text-subtle-foreground">{RESPONSES_CAPTION}</p>}
    </Panel>
  );
}
