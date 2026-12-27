import { useQuery } from '@tanstack/react-query';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { barHeight, getWorkspaceMonths, labelled, monthSeries } from '@/lib/databases/months';
import { queryKeys } from '@/lib/query-keys';
import { count, formatMonth, grouped, plural } from '@/lib/format';
import { t } from '@/lib/i18n';

/** Height of the strip's tallest bar, px (h-8). */
const STRIP_PX = 32;

/**
 * A database's hands by month: one bar per month from its first month with hands to its last
 * (square-root heights with a floor, so a small month never reads as empty), the months without
 * hands as a dotted tick, cash below and tournament hands on top (no cash / tournament colour
 * tokens exist: cash in the chart's main colour, tournaments in the highlight). A label under
 * every month up to a year, under each quarter's first month beyond. Hover: "Mar 2026 · 8.7k
 * hands". Hidden for a database without hands.
 */
export default function MonthStrip({ workspaceId }: { workspaceId: number }) {
  const { data } = useQuery({ queryKey: queryKeys.workspaceMonths(workspaceId), queryFn: () => getWorkspaceMonths(workspaceId) });
  const bars = monthSeries(data?.months ?? []);
  if (bars.length === 0) return null;
  const max = Math.max(...bars.map((b) => b.total));
  const tournaments = bars.some((b) => b.tournament > 0);
  return (
    <figure aria-label={t('Hands by month')} className="flex w-fit min-w-56 max-w-full flex-col gap-1">
      <div className="flex h-8 items-end gap-1">
        {bars.map((b) => {
          const h = barHeight(b.total, max, STRIP_PX);
          const th = b.total === 0 ? 0 : Math.round((b.tournament / b.total) * h);
          return (
            <Tooltip key={b.month}>
              <TooltipTrigger asChild>
                <div
                  tabIndex={0}
                  aria-label={`${formatMonth(b.month)} · ${grouped(b.total)} ${plural(b.total, 'hand')}`}
                  className="group flex h-full w-6 min-w-1 shrink flex-col justify-end outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {b.total === 0 ? (
                    <div className="border-b-2 border-dotted border-subtle-foreground" />
                  ) : (
                    <div className="flex flex-col overflow-hidden rounded-cell opacity-80 group-hover:opacity-100" style={{ height: h }}>
                      {th > 0 && <div className="bg-highlight" style={{ height: th }} />}
                      <div className="flex-1 bg-chart-main" />
                    </div>
                  )}
                </div>
              </TooltipTrigger>
              <TooltipContent>
                {formatMonth(b.month)} · {t('{n} {hands}', { n: count(b.total), hands: plural(b.total, 'hand') })}
                {b.tournament > 0 && ` · ${count(b.tournament)} ${plural(b.tournament, 'tournament hand')}`}
              </TooltipContent>
            </Tooltip>
          );
        })}
      </div>
      <div aria-hidden className="flex gap-1">
        {bars.map((b, i) => (
          <span key={b.month} className="w-6 min-w-1 shrink overflow-visible text-center text-2xs whitespace-nowrap text-subtle-foreground">
            {labelled(bars, i) ? formatMonth(b.month, true) : ''}
          </span>
        ))}
      </div>
      <figcaption className="flex justify-between gap-3 text-2xs text-subtle-foreground">
        <span>{bars.length > 1 ? `${formatMonth(bars[0].month)} – ${formatMonth(bars[bars.length - 1].month)}` : formatMonth(bars[0].month)}</span>
        {tournaments && (
          <span className="flex items-center gap-2">
            <span className="flex items-center gap-1"><span aria-hidden className="size-1.5 rounded-pill bg-chart-main" />{t('cash')}</span>
            <span className="flex items-center gap-1"><span aria-hidden className="size-1.5 rounded-pill bg-highlight" />{t('tournaments')}</span>
          </span>
        )}
      </figcaption>
    </figure>
  );
}
