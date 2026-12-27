/**
 * Review tab: how the session differed from the usual game, as a differences chart (model:
 * lib/review/usual.ts). Fifteen stats in fixed groups; each row: the session's number, its
 * difference from usual with the 95% interval on one shared scale (the centre line is the usual
 * game), the usual number, and an arrow only for a clear difference. A thin sample is dashed and
 * quiet, with no arrow. Neutral colours: a higher frequency is not better. "Open in Stats" opens the
 * whole grid of the session.
 */
import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { MoveDown, MoveUp } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { generalQueryKey, getGeneral, type GeneralFilterParams } from '@/lib/api-general';
import { formatNumber, formatPercent, grouped, signed } from '@/lib/format';
import { COMPARE_THIN_SAMPLE } from '@/lib/modern/compare';
import { SESSION_LINK } from '@/lib/modern/filter';
import { HEAVY_QUERY } from '@/lib/query-policy';
import {
  FOREST_AXIS_POINTS, USUAL_GROUPS, clearDifferences, forestPosition, forestSpan, usualRows, type UsualGroup, type UsualRow,
} from '@/lib/review/usual';
import { cn } from '@/lib/utils';
import { t } from '@/lib/i18n';

const GROUP_TITLES: Record<UsualGroup, string> = {
  preflop: t('Preflop'),
  postflop: t('Postflop'),
  showdown: t('Showdown'),
};

/** The same options as the Stats tab's grid: a cached grid costs no request. */
const generalQuery = (params: GeneralFilterParams) => ({
  queryKey: generalQueryKey(params),
  queryFn: ({ signal }: { signal: AbortSignal }) => getGeneral(params, signal),
  staleTime: Infinity,
  refetchOnMount: (q: { state: { isInvalidated: boolean } }) => q.state.isInvalidated,
  refetchOnWindowFocus: false,
  ...HEAVY_QUERY,
});

const valueText = (r: UsualRow, v: number | null) => (r.kind === 'ratio' ? formatNumber(v) : formatPercent(v));

function rowHint(r: UsualRow): string {
  const now = r.kind === 'rate' && r.sample !== null
    ? t('This session: {value} on {n} chances.', { value: valueText(r, r.value), n: grouped(r.sample) })
    : t('This session: {value}.', { value: valueText(r, r.value) });
  const usual = r.usual === null
    ? ''
    : r.kind === 'rate' && r.usualSample !== null
      ? ` ${t('Usually {value} on {n} chances.', { value: valueText(r, r.usual), n: grouped(r.usualSample) })}`
      : ` ${t('Usually {value}.', { value: valueText(r, r.usual) })}`;
  const gap = r.ci ? ` ${t('Difference {diff} points, 95%: {low} to {high}.', { diff: signed(r.diff ?? 0, 1), low: signed(r.ci[0], 1), high: signed(r.ci[1], 1) })}` : '';
  const verdict = r.verdict === 'thin'
    ? ` ${t('Under {n} chances: too few to tell.', { n: grouped(COMPARE_THIN_SAMPLE) })}`
    : r.kind === 'ratio' ? ` ${t('A ratio: no interval.')}` : '';
  return `${now}${usual}${gap}${verdict}`;
}

function Axis({ row, pending }: { row: UsualRow; pending: boolean }) {
  if (pending) return <Skeleton className="h-2 w-full" />;
  if (row.kind === 'ratio') return <span className="text-2xs text-subtle-foreground">{t('ratio, no interval')}</span>;
  const clear = row.verdict === 'higher' || row.verdict === 'lower';
  const thin = row.verdict === 'thin';
  const span = row.ci ? forestSpan(row.ci) : null;
  return (
    <div className="relative h-4 w-full" aria-hidden>
      <span className="absolute inset-y-0 left-1/2 border-l border-border" />
      {span && (
        <span
          className={cn('absolute top-1/2 border-t', thin ? 'border-dashed border-subtle-foreground' : clear ? 'border-foreground' : 'border-muted-foreground')}
          style={{ left: `${span.from}%`, width: `${Math.max(span.to - span.from, 0.5)}%` }}
        />
      )}
      {span?.cutLow && <span className="absolute top-1/2 left-0 -translate-y-1/2 text-2xs leading-none text-subtle-foreground">‹</span>}
      {span?.cutHigh && <span className="absolute top-1/2 right-0 -translate-y-1/2 text-2xs leading-none text-subtle-foreground">›</span>}
      {row.diff !== null && (
        <span
          className={cn(
            'absolute top-1/2 size-2 -translate-x-1/2 -translate-y-1/2 rounded-pill',
            thin ? 'border border-subtle-foreground bg-card' : clear ? 'bg-foreground' : 'bg-muted-foreground',
          )}
          style={{ left: `${forestPosition(row.diff)}%` }}
        />
      )}
    </div>
  );
}

function Row({ row, pending }: { row: UsualRow; pending: boolean }) {
  const clear = row.verdict === 'higher' || row.verdict === 'lower';
  const quiet = row.verdict === 'thin' || row.value === null;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <li
          tabIndex={0}
          className="grid h-row-dense grid-cols-[minmax(0,7.5rem)_2.75rem_minmax(3rem,1fr)_2.75rem_1rem] items-center gap-x-2 rounded-control px-1 text-sm tabular-nums outline-none hover:bg-overlay-hover focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className={cn('truncate', quiet ? 'text-subtle-foreground' : 'text-muted-foreground')}>{row.caption}</span>
          <span className={cn('text-right', clear ? 'font-medium text-foreground' : quiet ? 'text-subtle-foreground' : 'text-foreground')}>{valueText(row, row.value)}</span>
          <Axis row={row} pending={pending} />
          <span className="text-right text-xs text-subtle-foreground">{pending ? '' : valueText(row, row.usual)}</span>
          <span className="flex justify-center text-foreground">
            {row.verdict === 'higher' && <MoveUp aria-label={t('higher than usual')} className="size-3" />}
            {row.verdict === 'lower' && <MoveDown aria-label={t('lower than usual')} className="size-3" />}
          </span>
        </li>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs">{rowHint(row)}</TooltipContent>
    </Tooltip>
  );
}

export default function UsualStats({ session, usual, ignored }: {
  /** The session's General request (the filter with the session). */
  session: GeneralFilterParams;
  /** The usual game's: the Stats tab's own request, the filter without the session. */
  usual: GeneralFilterParams;
  /** Steps of the filter the General grid can't apply (situations): named, not dropped silently. */
  ignored: string[];
}) {
  const now = useQuery({ ...generalQuery(session), placeholderData: keepPreviousData });
  const then = useQuery(generalQuery(usual));
  const rows = useMemo(() => (now.data ? usualRows(now.data.cells, then.data?.cells ?? null) : []), [now.data, then.data]);
  const clear = clearDifferences(rows);
  const usualPending = then.isPending;

  if (now.isPending) {
    return (
      <div className="flex flex-col gap-2" aria-busy>
        {Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-row-dense" />)}
      </div>
    );
  }
  if (now.isError) {
    return <p role="alert" className="text-sm text-money-neg">{t('Failed to load stats: {message}', { message: now.error.message })}</p>;
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        {then.isError ? (
          <p className="text-xs text-subtle-foreground">{t('Your usual numbers did not load: {message}', { message: then.error.message })}</p>
        ) : usualPending ? null : clear.length > 0 ? (
          <p className="flex flex-wrap items-baseline gap-x-2 text-sm text-foreground">
            <span className="text-muted-foreground">{t('Clearly different:')}</span>
            {clear.map((r) => <span key={r.id} className="whitespace-nowrap">{r.caption} {r.verdict === 'higher' ? '↑' : '↓'}</span>)}
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">{t('No clear difference from your usual game: a session moves these numbers by chance as much as by play.')}</p>
        )}
        <p className="text-xs text-subtle-foreground">
          {t('The line in the middle is your usual game: every hand of this filter. Each bar is the session\'s difference with its 95% interval, ±{n} points; dashed under {thin} chances.', { n: grouped(FOREST_AXIS_POINTS), thin: grouped(COMPARE_THIN_SAMPLE) })}
        </p>
        {ignored.length > 0 && (
          <p className="text-xs text-subtle-foreground">{t('Not applied here: {steps}. These stats count the session without them.', { steps: ignored.join(', ') })}</p>
        )}
      </div>
      <div className="grid grid-cols-[minmax(0,7.5rem)_2.75rem_minmax(3rem,1fr)_2.75rem_1rem] gap-x-2 px-1 text-2xs text-subtle-foreground uppercase">
        <span />
        <span className="text-right">{t('Session')}</span>
        <span className="text-center">{t('vs usual')}</span>
        <span className="text-right">{t('Usual')}</span>
        <span />
      </div>
      {USUAL_GROUPS.map((g) => {
        const inGroup = rows.filter((r) => r.group === g);
        if (inGroup.length === 0) return null;
        return (
          <section key={g} aria-label={GROUP_TITLES[g]} className="flex flex-col">
            <h4 className="px-1 pb-0.5 text-label font-medium text-muted-foreground uppercase">{GROUP_TITLES[g]}</h4>
            <ul className="flex flex-col">
              {inGroup.map((r) => <Row key={r.id} row={r} pending={usualPending} />)}
            </ul>
          </section>
        );
      })}
      <Button variant="link" size="sm" className="self-start px-1" asChild>
        <Link to="/explore/stats" state={SESSION_LINK}>{t('Open in Stats')}</Link>
      </Button>
    </div>
  );
}
