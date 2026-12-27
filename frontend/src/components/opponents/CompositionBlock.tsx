/**
 * Field part, "Who sits with you" (docs/specs/FIELD.md §5.1-§5.2; block contract §2.5, states §2.7,
 * headings §2.8). Now: the frame's field response as opponents per hand per type, a stacked bar of
 * the types' seats and their names (FieldMixBar), the comparison's B side as a line (§12). Over
 * time: GET /api/opponents/composition by month or week, a stacked bar chart of opponents per hand
 * by type with the target's bb/100 on a right axis; a click on a bucket opens its hands in Results.
 * Tournaments: no type split (§3.3), opponents per hand together and hands per bucket.
 *
 * The block owns its request, skeleton, error and empty states, and never reads the global filter.
 * Model: lib/opponents/composition.ts.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { keepPreviousData, useQuery, type UseQueryResult } from '@tanstack/react-query';
import { Bar, CartesianGrid, Cell, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Button } from '@/components/ui/button';
import { Panel, PanelHeader } from '@/components/ui/panel';
import { Skeleton } from '@/components/ui/skeleton';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { ChartTooltipBox } from '@/components/ChartTooltipBox';
import { FieldMixBar, TYPE_SWATCH } from './FieldMixBar';
import { THIN_FILL_OPACITY, axisTick, chartColors } from '@/lib/chart-theme';
import { count, fixed, grouped, handCount, trimmed } from '@/lib/format';
import { opponentFieldQuery } from '@/lib/opponents/api';
import { compositionQuery } from '@/lib/opponents/api-composition';
import type { FieldBlockContext } from '@/lib/opponents/blocks';
import {
  COMPOSITION_BYS, COMPOSITION_BY_WORDS, COMPOSITION_RATE_MAX_HALF_WIDTH, COMPOSITION_THIN_HANDS, COMPOSITION_TYPE_WORDS, TOURNAMENT_SPLIT_LINE, TYPES_TODAY_LINE, TYPE_COHORTS,
  bucketLine, bucketOpenable, bucketSpan, cappedLine, compositionChartRows, compositionHeading, compositionNow, compositionPoints, namesText,
  costText, nowLine, parseCompositionBy, perHandText, rateDrawn, rateText, readCompositionBy, shareText, showsChart, tournamentNowLine, writeCompositionBy,
  type CompositionPoint,
} from '@/lib/opponents/composition';
import { loadErrorWords } from '@/lib/opponents/model';
import type { CompositionBy, CompositionResponse, FieldResponse, TypeCohort } from '@/lib/opponents/types';
import type { SessionType } from '@/lib/players/types';
import { cn } from '@/lib/utils';
import { t } from '@/lib/i18n';

const CHART_HEIGHT = 224;

function Failed({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
      <span>{loadErrorWords(error)}</span>
      <Button variant="outline" size="sm" onClick={onRetry}>{t('Try again')}</Button>
    </div>
  );
}

// ── Now ─────────────────────────────────────────────────────────────────────────────────────

function NowPart({ ctx, field }: { ctx: FieldBlockContext; field: FieldResponse | undefined }) {
  const tournament = ctx.sessionType === 'tournament';
  const compare = ctx.compare;
  // The B side's field: the same request the field table makes for it, so one fetch serves both
  const b = useQuery({ ...opponentFieldQuery(compare?.params ?? ctx.params), enabled: compare !== null });
  const now = useMemo(() => (field ? compositionNow(field) : null), [field]);
  const bNow = useMemo(() => (compare && b.data ? compositionNow(b.data) : null), [compare, b.data]);

  if (!now) {
    return (
      <div className="flex flex-col gap-2" aria-busy>
        <Skeleton className="h-4 w-72" />
        <Skeleton className="h-2 w-full" />
        <Skeleton className="h-4 w-96" />
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      {compare?.aName && <span className="text-label text-muted-foreground">{compare.aName}</span>}
      {tournament ? <p className="text-sm text-foreground tabular-nums">{tournamentNowLine(now)}</p> : <FieldMixBar now={now} />}
      {compare && (
        <div className="flex flex-wrap items-center gap-x-1 text-sm text-muted-foreground tabular-nums">
          <span className="text-foreground">{compare.name}:</span>
          {b.isError ? loadErrorWords(b.error)
            : !bNow ? <Skeleton className="h-4 w-64" aria-busy />
            : bNow.hands === 0 ? t('No hands for {name}.', { name: compare.name })
            : nowLine(bNow, ctx.sessionType)}
        </div>
      )}
    </div>
  );
}

// ── Over time ───────────────────────────────────────────────────────────────────────────────

function TipLine({ swatch, children, muted }: { swatch?: string; children: ReactNode; muted?: boolean }) {
  return (
    <div className={cn('flex items-center gap-1.5', muted && 'text-muted-foreground')}>
      {swatch && <span aria-hidden className={cn('inline-block size-2 shrink-0 rounded-pill', swatch)} />}
      <span>{children}</span>
    </div>
  );
}

function BucketTip({ active, label, byKey, session, openable }: {
  active?: boolean;
  label?: string | number;
  byKey: ReadonlyMap<string, CompositionPoint>;
  session: SessionType;
  openable: (p: CompositionPoint) => boolean;
}) {
  const p = active && label !== undefined ? byKey.get(String(label)) : undefined;
  if (!p) return null;
  const cash = session === 'cash';
  // Compact: dates and hands on one line, the two shares on one, the money on one or two; the
  // chart is short, and the tooltip must fit beside it
  return (
    <ChartTooltipBox>
      <div className="flex max-w-96 flex-col gap-0.5 text-xs tabular-nums">
        <div className="font-semibold">{p.title}</div>
        <TipLine muted>
          {`${bucketSpan(p.from, p.to)} · ${handCount(p.hands, grouped)}`}
          {p.thin && ` · ${t('under {n} hands: drawn faint', { n: grouped(COMPOSITION_THIN_HANDS) })}`}
        </TipLine>
        <div className="mt-1 flex flex-col gap-0.5">
          {cash ? TYPE_COHORTS.map((type) => (
            <TipLine key={type} swatch={TYPE_SWATCH[type]}>
              {t('{type}: {n} per hand · {names}', { type: COMPOSITION_TYPE_WORDS[type], n: perHandText(p.perHand[type]), names: namesText(p.players[type]) })}
            </TipLine>
          )) : (
            <TipLine swatch={TYPE_SWATCH.reg}>
              {t('Opponents: {n} per hand · {names}', { n: perHandText(p.all), names: namesText(p.players.reg + p.players.fish + p.players.untyped) })}
            </TipLine>
          )}
        </div>
        {cash && (
          <TipLine>
            {`${t('Hands with a fish: {share}', { share: shareText(p.withFish) })} · ${t('Hands with only regs: {share}', { share: shareText(p.regsOnly) })}`}
          </TipLine>
        )}
        <div className="mt-1 flex flex-col gap-0.5">
          <TipLine>
            {t('Won: {value} bb/100', { value: rateText(p.bb100, p.bb100Ci) })}
            {p.bb100 !== null && !rateDrawn(p) && <span className="text-muted-foreground">{` · ${t('interval too wide to draw')}`}</span>}
          </TipLine>
          {cash && (
            <TipLine>
              {`${t('All-in EV: {value} bb/100', { value: rateText(p.ev, p.evCi) })} · ${t('Rake paid: {value} bb/100', { value: costText(p.rake, p.rakeCi) })}`}
            </TipLine>
          )}
        </div>
        <div className="mt-1 text-muted-foreground">
          {t('Intervals are 95%.')}
          {p.steps.length > 0 && ` ${openable(p) ? t('Click to open these hands in Results.') : t("Outside the filter's dates: nothing to open.")}`}
        </div>
      </div>
    </ChartTooltipBox>
  );
}

function CompositionChart({ points, by, session, ctx }: { points: CompositionPoint[]; by: CompositionBy; session: SessionType; ctx: FieldBlockContext }) {
  const cash = session === 'cash';
  const rows = useMemo(() => compositionChartRows(points, by), [points, by]);
  const byKey = useMemo(() => new Map(points.map((p) => [p.key, p])), [points]);
  const labelOf = useMemo(() => new Map(rows.map((r) => [r.key, r.label])), [rows]);
  const openable = (p: CompositionPoint) => bucketOpenable(p, ctx.canOpen);
  const anyOpen = points.some(openable);
  const open = (index: unknown) => {
    // A click outside every bucket has no index (Number(null) would read as the first bucket)
    if (index === null || index === undefined || index === '') return;
    const i = typeof index === 'number' ? index : Number(index);
    // Rows include the empty months drawn in between, so the row's key finds the bucket
    const p = Number.isInteger(i) && rows[i] ? byKey.get(rows[i].key) : undefined;
    if (p && openable(p)) ctx.openSteps(p.steps, 'results');
  };
  const bars: readonly (TypeCohort | 'all')[] = cash ? TYPE_COHORTS : ['all'];
  const fill: Readonly<Record<TypeCohort | 'all', string>> = { reg: chartColors.reg, fish: chartColors.fish, untyped: chartColors.untyped, all: chartColors.reg };

  return (
    <div className={cn('w-full', anyOpen && 'cursor-pointer')} style={{ height: CHART_HEIGHT }}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={rows} margin={{ top: 8, right: 4, bottom: 0, left: -8 }} onClick={(s) => open(s?.activeIndex)}>
          <CartesianGrid stroke={chartColors.grid} vertical={false} />
          <XAxis dataKey="key" tickFormatter={(k: string) => labelOf.get(k) ?? k} tick={axisTick()} stroke={chartColors.grid} tickLine={false} minTickGap={12} />
          <YAxis yAxisId="field" tick={axisTick()} stroke={chartColors.grid} tickLine={false} width={40} tickFormatter={(v: number) => trimmed(v, 1)} allowDecimals />
          <YAxis
            yAxisId="right"
            orientation="right"
            tick={axisTick()}
            stroke={chartColors.grid}
            tickLine={false}
            width={44}
            tickFormatter={(v: number) => (cash ? fixed(v, 0) : count(v))}
          />
          {cash && <ReferenceLine yAxisId="right" y={0} stroke={chartColors.zeroLine} />}
          <Tooltip
            cursor={{ fill: chartColors.grid }}
            content={<BucketTip byKey={byKey} session={session} openable={openable} />}
            isAnimationActive={false}
            // Above the next panel: a later sibling paints over an unlayered tooltip that runs past the chart
            wrapperStyle={{ zIndex: 30 }}
          />
          {bars.map((k) => (
            <Bar key={k} yAxisId="field" dataKey={k} stackId="field" fill={fill[k]} isAnimationActive={false} maxBarSize={40}>
              {rows.map((r) => <Cell key={r.key} fillOpacity={r.thin ? THIN_FILL_OPACITY : 1} />)}
            </Bar>
          ))}
          <Line
            yAxisId="right"
            dataKey={cash ? 'bb100' : 'hands'}
            stroke={cash ? chartColors.main : chartColors.norm}
            strokeWidth={1.5}
            dot={{ r: 2, fill: cash ? chartColors.main : chartColors.norm, strokeWidth: 0 }}
            activeDot={{ r: 3 }}
            connectNulls={false}
            isAnimationActive={false}
          />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

function Legend({ session, thin, wide, name }: { session: SessionType; thin: boolean; wide: boolean; name: string | null }) {
  const cash = session === 'cash';
  return (
    <ul className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
      {cash ? TYPE_COHORTS.map((type) => (
        <li key={type} className="flex items-center gap-1.5">
          <span aria-hidden className={cn('inline-block size-2 rounded-pill', TYPE_SWATCH[type])} />
          {t('{type} per hand', { type: COMPOSITION_TYPE_WORDS[type] })}
        </li>
      )) : (
        <li className="flex items-center gap-1.5">
          <span aria-hidden className={cn('inline-block size-2 rounded-pill', TYPE_SWATCH.reg)} />
          {t('Opponents per hand')}
        </li>
      )}
      <li className="flex items-center gap-1.5">
        <span aria-hidden className={cn('inline-block h-0.5 w-3 rounded-pill', cash ? 'bg-chart-main' : 'bg-chart-norm')} />
        {!cash ? t('Hands, right axis') : name ? t("{name}'s bb/100, right axis", { name }) : t('Your bb/100, right axis')}
      </li>
      {thin && <li>{t('Faint: under {n} hands', { n: grouped(COMPOSITION_THIN_HANDS) })}</li>}
      {cash && wide && <li>{t('No point where the bb/100 interval is wider than ±{n}', { n: grouped(COMPOSITION_RATE_MAX_HALF_WIDTH) })}</li>}
    </ul>
  );
}

function OverTime({ ctx, q }: { ctx: FieldBlockContext; q: UseQueryResult<CompositionResponse> }) {
  const points = useMemo(() => (q.data ? compositionPoints(q.data) : []), [q.data]);

  if (q.isError) return <Failed error={q.error} onRetry={() => void q.refetch()} />;
  if (!q.data) return <Skeleton className="w-full rounded-control" style={{ height: CHART_HEIGHT }} aria-busy />;

  // The response's own type and session, so a kept placeholder is drawn as what it is
  const session = q.data.session_type;
  const lines: string[] = [];
  if (session === 'cash') lines.push(TYPES_TODAY_LINE);
  if (q.data.capped) lines.push(cappedLine(q.data.by, points.length));
  if (session === 'tournament') lines.push(TOURNAMENT_SPLIT_LINE);

  return (
    <div className="flex flex-col gap-2">
      {points.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('No hands in these dates.')}</p>
      ) : showsChart(points) ? (
        <>
          <CompositionChart points={points} by={q.data.by} session={session} ctx={ctx} />
          <Legend session={session} thin={points.some((p) => p.thin)} wide={points.some((p) => p.bb100 !== null && !rateDrawn(p))} name={ctx.targetName} />
        </>
      ) : (
        <p className="text-sm text-foreground tabular-nums">{bucketLine(points[0], session)}</p>
      )}
      {lines.map((line) => <p key={line} className="text-xs text-subtle-foreground">{line}</p>)}
    </div>
  );
}

// ── The block ───────────────────────────────────────────────────────────────────────────────

export default function CompositionBlock({ ctx, field }: { ctx: FieldBlockContext; field: FieldResponse | undefined }) {
  const [by, setBy] = useState<CompositionBy>(() => readCompositionBy());
  const pick = (v: string) => {
    if (!v) return;
    const next = parseCompositionBy(v);
    setBy(next);
    writeCompositionBy(next);
  };
  // A refresh (another filter, the other bucket size, new hands) keeps the old chart and says "Updating…"
  const q = useQuery({ ...compositionQuery(ctx.params, by), placeholderData: keepPreviousData });
  const updating = q.isFetching && q.data !== undefined;
  const heading = compositionHeading(ctx.targetName);

  // A panel with its title, as every block of the part (§2.2)
  return (
    <Panel aria-label={heading} className="gap-4">
      <PanelHeader
        title={heading}
        actions={(
          <>
            {updating && <span role="status" className="text-xs text-subtle-foreground">{t('Updating…')}</span>}
            <ToggleGroup type="single" variant="outline" size="sm" value={by} onValueChange={pick} aria-label={t('Buckets')}>
              {COMPOSITION_BYS.map((b) => (
                <ToggleGroupItem key={b} value={b} className="px-3">{COMPOSITION_BY_WORDS[b]}</ToggleGroupItem>
              ))}
            </ToggleGroup>
          </>
        )}
      />
      <NowPart ctx={ctx} field={field} />
      <OverTime ctx={ctx} q={q} />
    </Panel>
  );
}
