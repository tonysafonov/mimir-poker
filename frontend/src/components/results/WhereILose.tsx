/**
 * "Where it comes from", the lower half of the Results tab: one breakdown at a time, each row its hands,
 * bb/100 as a 95% range around zero, the result in the graph's unit and EV bb/100; a thin sample
 * muted and named. A row click narrows the global filter (the report leaves its own step out, so
 * the picked row stays highlighted among the others). Cash rows add Rake and Rake bb/100 and a Total
 * line closes the table. One view: the player's rakeback and payouts are the Money tab's.
 * Tournaments add the money groups of the tournament numbers. Model: lib/results/breakdown.ts.
 */
import { useCallback, useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useBaselineFor } from '@/components/reports/compare-context';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { grouped, signed } from '@/lib/format';
import { reportGraphQuery, splitQuery } from '@/lib/reports/queries';
import { rakeCells, totalRow } from '@/lib/results/money-columns';
import type { ReportQuery, SplitRow, SplitType, Step } from '@/lib/reports/types';
import {
  barGeometry, barLabel, barScale, baselineMarks, baselineText, breakdownOptions, breakdownRows, moneyGroup,
  readBreakdown, storeBreakdown, type BarScale, type BreakdownKey, type BreakdownRowView, type MoneyBreakdown, type RowUnit,
} from '@/lib/results/breakdown';
import { SPOT_SAMPLE_WORDS } from '@/lib/spots/row';
import { reportQueryFor, rowStep, selectedRowKey } from '@/lib/spots/splits';
import { tournamentFocusQuery } from '@/lib/tournaments/api';
import { DEFAULT_READING, focusToneClass, groupRowViews, tournamentRowViews } from '@/lib/tournaments/focus';
import { cn } from '@/lib/utils';
import IntervalBar from './IntervalBar';
import { HintWord } from './ResultsAnswer';
import { t } from '@/lib/i18n';
import { cashUnit } from '@/lib/results/graph-prefs';

// Abbreviations players read in English (lib/i18n/README.md): not translated
const BB100 = 'bb/100';
const EV_BB100 = 'EV bb/100';
const ROI = 'ROI';
const ITM = 'ITM';

const ROW_CLASS = 'cursor-pointer outline-none hover:bg-overlay-hover focus-visible:bg-overlay-focus data-[state=selected]:bg-overlay-selected';

/** Enter / Space on a focused row opens it, as a click. */
function rowKeys(open: () => void) {
  return (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); }
  };
}

/** The bar column's header: the scale's ends and zero. */
function ScaleHead({ scale }: { scale: BarScale }) {
  const zero = ((0 - scale.lo) / (scale.hi - scale.lo)) * 100;
  return (
    <div className="relative h-4 w-full text-2xs font-normal text-subtle-foreground">
      <span className="absolute left-0">{signed(scale.lo, 0)}</span>
      {zero > 12 && zero < 88 && <span className="absolute -translate-x-1/2" style={{ left: `${zero}%` }}>0</span>}
      <span className="absolute right-0">{signed(scale.hi, 0)}</span>
    </div>
  );
}

function Note({ children }: { children: ReactNode }) {
  return <p className="text-xs text-muted-foreground">{children}</p>;
}

/** The global filter as the block reads it: its steps, the clean view's steps, and a way to narrow it. */
export interface BreakdownFilter {
  steps: readonly Step[];
  /** The clean view's steps: they stay on every report (lib/spots/splits.ts reportQueryFor). */
  clean: readonly Step[];
  /** Push steps onto the filter (a row click). */
  narrow: (steps: readonly Step[]) => void;
}

/** Rake and Rake bb/100 after EV bb/100 (cash breakdowns): rake alone, a cost, never a money colour. */
function RakeCells({ row, unit, muted, strong }: { row: SplitRow; unit: RowUnit; muted: boolean; strong: boolean }) {
  const m = rakeCells(row, unit);
  const cls = cn('text-right tabular-nums', muted ? 'text-subtle-foreground' : 'text-muted-foreground', strong && 'font-semibold');
  return (
    <>
      <TableCell className={cls}>{m.rake}</TableCell>
      <TableCell className={cls}>{m.rakeBb100}</TableCell>
    </>
  );
}

/** One split report as rows with interval bars, Rake and Rake bb/100, and a Total line. */
function SplitBars({ type, query, unit: preference, filter }: { type: SplitType; query: ReportQuery; unit: RowUnit; filter: BreakdownFilter }) {
  const { steps, clean, narrow } = filter;
  // a facet breakdown leaves its own step out: every option stays, the picked one highlighted
  const reportQuery = useMemo(() => reportQueryFor(type, query, clean), [type, query, clean]);
  const q = useQuery({ ...splitQuery(type, reportQuery), placeholderData: keepPreviousData });
  const data = q.data?.type === type ? q.data : undefined;
  const unit = cashUnit(preference, data?.currency);
  const rows = useMemo(() => (data ? breakdownRows(data.rows, unit, type) : []), [data, unit, type]);
  const cash = query.session_type !== 'tournament';
  // the Total: the graph of the breakdown's own query (the answer's when no row is picked)
  const graph = useQuery({ ...reportGraphQuery(reportQuery), enabled: cash });
  const total = useMemo(() => {
    const r = cash && !q.isPlaceholderData ? totalRow(graph.data) : null;
    return r ? breakdownRows([r], unit, type)[0] : null;
  }, [cash, graph.data, unit, type, q.isPlaceholderData]);
  const scale = useMemo(() => barScale(total ? [...rows, total] : rows), [rows, total]);
  const selected = data ? selectedRowKey(type, steps, data.rows) : null;

  const baseline = useBaselineFor(reportQuery);
  const past = useQuery({ ...splitQuery(type, baseline?.over ?? reportQuery), enabled: !!baseline?.over, placeholderData: keepPreviousData });
  const marks = useMemo(() => (baseline?.over && past.data?.type === type ? baselineMarks(past.data.rows) : null), [baseline, past.data, type]);

  const openRow = useCallback((row: SplitRow) => narrow([rowStep(type, row)]), [narrow, type]);

  if (q.isError) return <Note>{t("Couldn't load this report.")} {q.error.message}</Note>;
  if (!data) return <div className="flex flex-col gap-1" aria-busy>{Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-row-report w-full" />)}</div>;
  if (rows.length === 0) return <Note>{t('No hands match this filter.')}</Note>;

  const head = 'h-row-header text-right text-label text-muted-foreground';
  const anyMuted = rows.some((r) => r.muted);
  const anyRange = rows.some((r) => r.range !== null);
  return (
    <div className={cn('flex flex-col gap-1.5', q.isFetching && 'opacity-60')}>
      <Table className="text-cell">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="h-row-header w-[24%] min-w-40 text-label text-muted-foreground" />
            <TableHead className={head}>{t('Hands')}</TableHead>
            <TableHead className="h-row-header w-[26%] min-w-40 text-label text-muted-foreground">
              <span className="sr-only">{t('bb/100, 95% range')}</span>
              <ScaleHead scale={scale} />
            </TableHead>
            <TableHead className={head}>{BB100}</TableHead>
            <TableHead className={head}>{unit !== 'bb' ? t('Won') : t('Won, bb')}</TableHead>
            <TableHead className={head}>{EV_BB100}</TableHead>
            {cash && <TableHead className={head} title={t('Rake taken from the pots won (the jackpot fee apart)')}>{t('Rake')}</TableHead>}
            {cash && <TableHead className={head}>{t('Rake bb/100')}</TableHead>}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => (
            <BarRow
              key={r.key}
              row={r}
              scale={scale}
              selected={r.key === selected}
              onOpen={openRow}
              mark={marks?.[r.key] ?? null}
              source={baseline?.source.name ?? null}
              extra={cash ? <RakeCells row={r.src} unit={unit} muted={r.muted} strong={false} /> : null}
            />
          ))}
          {total && (
            <BarRow
              row={total}
              scale={scale}
              selected={false}
              onOpen={null}
              mark={null}
              source={null}
              strong
              extra={<RakeCells row={total.src} unit={unit} muted={false} strong />}
            />
          )}
        </TableBody>
      </Table>
      {anyMuted && <Note>{t('Muted rows: {hint}', { hint: SPOT_SAMPLE_WORDS.thin.hint })}</Note>}
      {!anyRange && <Note>{t('This report has no ranges: the dots show the win rate alone.')}</Note>}
      {baseline && (
        <Note>
          {baseline.stopped ? t('{name}: {reason}', { name: baseline.source.name, reason: baseline.stopped })
            : past.isError ? t("Couldn't load {source}. {error}", { source: baseline.source.name, error: past.error.message })
              : marks && Object.keys(marks).length === 0 ? t('{source}: no hands to compare in this breakdown.', { source: baseline.source.name })
                : t('The hollow band above each bar: {source}, its 95% range on the same scale; the tick is its win rate.', { source: baseline.source.name })}
        </Note>
      )}
    </div>
  );
}

function BarRow({ row, scale, selected, onOpen, mark, source, extra, strong = false }: {
  row: BreakdownRowView;
  scale: BarScale;
  selected: boolean;
  /** A row click narrows the filter; null on the Total line. */
  onOpen: ((row: SplitRow) => void) | null;
  mark: ReturnType<typeof baselineMarks>[string] | null;
  source: string | null;
  extra: ReactNode;
  /** The Total line: stronger, not clickable. */
  strong?: boolean;
}) {
  const open = onOpen ? () => onOpen(row.src) : undefined;
  const geometry = barGeometry(row.range, row.rate, scale);
  const base = mark ? barGeometry(mark.range, mark.rate, scale) : null;
  const tone = (cls: string) => cn('text-right tabular-nums', row.muted ? 'text-subtle-foreground' : cls, strong && 'font-semibold');
  return (
    <TableRow
      tabIndex={open ? 0 : undefined}
      data-state={selected ? 'selected' : undefined}
      aria-selected={open ? selected : undefined}
      title={open ? t('Narrow the filter to {label}', { label: row.caption }) : undefined}
      onClick={open}
      onKeyDown={open ? rowKeys(open) : undefined}
      className={cn(open ? ROW_CLASS : 'hover:bg-transparent', 'h-row-report', strong && 'border-t-2 border-border bg-surface-sunken')}
    >
      <TableCell className={cn('max-w-0 truncate', row.muted ? 'text-subtle-foreground' : 'text-foreground', strong && 'font-semibold')}>
        <span className="flex items-baseline gap-1">
          <span className="truncate">{row.caption}</span>
          {row.word && <HintWord word={row.word} hint={row.hint} className="text-2xs text-subtle-foreground" />}
        </span>
      </TableCell>
      <TableCell className={tone('text-muted-foreground')}>{row.handsText}</TableCell>
      <TableCell>
        <IntervalBar
          geometry={geometry}
          tone={row.rateTone}
          label={barLabel(row)}
          baseline={base}
          baselineLabel={mark && source ? baselineText(source, mark) : undefined}
        />
      </TableCell>
      <TableCell className={tone(focusToneClass(row.rateTone))}>{row.rateText}</TableCell>
      <TableCell className={tone(focusToneClass(row.resultTone))}>{row.result}</TableCell>
      <TableCell className={tone('text-muted-foreground')}>{row.evRate}</TableCell>
      {extra}
    </TableRow>
  );
}

/** The tournament numbers' money breakdowns: a group (format, buy-in, ...) or one row per tournament. */
function MoneyGroup({ by, query, narrow }: { by: MoneyBreakdown; query: ReportQuery; narrow: BreakdownFilter['narrow'] }) {
  const focus = useQuery(tournamentFocusQuery(query));
  const block = focus.data?.blocks[0];
  if (focus.isError) return <Note>{t('Could not load the tournament numbers')} {focus.error.message}</Note>;
  if (!focus.data) return <div className="flex flex-col gap-1" aria-busy>{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-row-report w-full" />)}</div>;
  if (focus.data.scope === 'hand_winnings') return <Note>{t('Money can\'t be cut by position, action or hand value: a prize belongs to the whole tournament. Remove those steps to see it.')}</Note>;
  if (!block) return <Note>{t('No hands match this filter.')}</Note>;
  const others = focus.data.blocks.length - 1;
  const othersNote = others > 0 ? ` ${others === 1 ? t('{count} other currency not shown', { count: others }) : t('{count} other currencies not shown', { count: others })}.` : '';
  const head = 'h-row-header text-label text-muted-foreground';
  const row = (key: string, steps: Step[] | null, title: string, cells: ReactNode) => {
    const open = steps ? () => narrow(steps) : undefined;
    return (
      <TableRow key={key} tabIndex={open ? 0 : undefined} title={title} onClick={open} onKeyDown={open ? rowKeys(open) : undefined} className={cn('h-row-report', open && ROW_CLASS)}>
        {cells}
      </TableRow>
    );
  };

  if (by === 'tournament') {
    const rows = tournamentRowViews(focus.data.rows, block.currency);
    return (
      <div className="flex flex-col gap-1.5">
        <Table className="text-cell">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className={cn(head, 'w-[34%]')} />
              <TableHead className={head}>{t('Date')}</TableHead>
              <TableHead className={cn(head, 'text-right')}>{t('Buy-in')}</TableHead>
              <TableHead className={cn(head, 'text-right')}>{t('Place')}</TableHead>
              <TableHead className={cn(head, 'text-right')}>{t('Net won')}</TableHead>
              <TableHead className={cn(head, 'text-right')}>{t('Hands')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (row(r.id, r.filter, r.source, (
              <>
                <TableCell className="max-w-0 truncate text-foreground">{r.name}</TableCell>
                <TableCell className="text-muted-foreground">{r.date}</TableCell>
                <TableCell className="text-right tabular-nums text-muted-foreground">{r.price}</TableCell>
                <TableCell className="text-right tabular-nums text-muted-foreground">{r.place}</TableCell>
                <TableCell className={cn('text-right tabular-nums', focusToneClass(r.netTone))}>{r.net}</TableCell>
                <TableCell className="text-right tabular-nums text-muted-foreground">{r.hands}</TableCell>
              </>
            ))))}
          </TableBody>
        </Table>
        <Note>{t('Each tournament in {currency}, first played first; a row is what happened, not a reading.', { currency: block.currency ?? t('Currency not stated') })}{othersNote}</Note>
      </div>
    );
  }

  const rows = groupRowViews(block, by, DEFAULT_READING, focus.data.thresholds);
  if (rows.length === 0) return <Note>{t('No hands match this filter.')}</Note>;
  return (
    <div className="flex flex-col gap-1.5">
      <Table className="text-cell">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className={cn(head, 'w-[28%]')} />
            <TableHead className={cn(head, 'text-right')}>{t('Tournaments')}</TableHead>
            <TableHead className={cn(head, 'text-right')}>{ROI}</TableHead>
            <TableHead className={head} />
            <TableHead className={cn(head, 'text-right')}>{t('Net won')}</TableHead>
            <TableHead className={cn(head, 'text-right')}>{ITM}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => (row(r.key, r.filter, r.hint, (
            <>
              <TableCell className="text-foreground">{r.label}</TableCell>
              <TableCell className="text-right tabular-nums text-muted-foreground">{r.tournaments}</TableCell>
              <TableCell className={cn('text-right tabular-nums', focusToneClass(r.roiTone))}>{r.roi}</TableCell>
              <TableCell><HintWord word={r.reading} hint={r.readingHint} className="text-2xs text-subtle-foreground" /></TableCell>
              <TableCell className={cn('text-right tabular-nums', focusToneClass(r.netTone))}>{r.net}</TableCell>
              <TableCell className="text-right tabular-nums text-muted-foreground">{r.itm}</TableCell>
            </>
          ))))}
        </TableBody>
      </Table>
      <Note>
        {t('Money of whole tournaments in {currency}, those with a stated result. An ROI reads as good or bad only from {count} paid tournaments.', {
          currency: block.currency ?? t('Currency not stated'), count: grouped(focus.data.thresholds.roi_min_tournaments),
        })}
        {othersNote}
      </Note>
    </div>
  );
}

export default function WhereILose({ query, unit, filter }: {
  query: ReportQuery;
  /** The cash graph's unit (the result column); tournament hand breakdowns read bb. */
  unit: RowUnit;
  filter: BreakdownFilter;
}) {
  const tournament = query.session_type === 'tournament';
  const [picks, setPicks] = useState(() => ({ cash: readBreakdown(false), tournament: readBreakdown(true) }));
  const options = breakdownOptions(tournament);
  const key = tournament ? picks.tournament : picks.cash;
  const pick = (next: BreakdownKey) => {
    setPicks((p) => (tournament ? { ...p, tournament: next } : { ...p, cash: next }));
    storeBreakdown(next, tournament);
  };
  const group = moneyGroup(key);
  const type = group ? null : (key as SplitType);
  const rowUnit: RowUnit = tournament ? 'bb' : unit;
  const { narrow } = filter;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <h2 className="text-sm font-medium text-foreground">{t('Where it comes from')}</h2>
        <span className="text-xs text-muted-foreground">{t('by')}</span>
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          value={key}
          onValueChange={(v) => { const hit = options.find((o) => o.key === v); if (hit) pick(hit.key); }}
          aria-label={t('Breakdown by')}
          className="flex-wrap"
        >
          {options.map((o) => (
            <ToggleGroupItem key={o.key} value={o.key} title={o.hint}>{o.label}</ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      {group ? <MoneyGroup by={group} query={query} narrow={narrow} />
        : type ? <SplitBars type={type} query={query} unit={rowUnit} filter={filter} /> : null}
    </div>
  );
}
