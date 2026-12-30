/**
 * Review tab, left: the sessions of the scope as a narrow list grouped by start day (newest first),
 * one compact row each (start time, length, hands, result), and the totals of this week and this
 * month at the foot (model: lib/review/days.ts). "All sessions" on top opens the scope's summary.
 * A tournament list counts tournaments instead of a result: chips of different tournaments never
 * add up into one number here. ↑ / ↓ move between sessions.
 */
import { useEffect, useMemo, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { count, duration, grouped, moneyClass, moneyTone, plural, signedBb, signedMoneyGrouped } from '@/lib/format';
import { clockHHMM } from '@/lib/sessions/format';
import type { SessionRow } from '@/lib/sessions/types';
import { useDayStartHour } from '@/hooks/useDayStart';
import { dayCaption, groupByDay, localDayKey, periodTotals, totalOf, type PeriodTotal } from '@/lib/review/days';
import { cn } from '@/lib/utils';
import { t } from '@/lib/i18n';

export interface SessionRibbonProps {
  rows: SessionRow[];
  loading: boolean;
  refreshing: boolean;
  error: ReactNode;
  empty: ReactNode;
  /** The open session's row id; null with none open. */
  selectedId: number | null;
  /** "All sessions" is open (no session picked). */
  allOpen: boolean;
  onSelect: (row: SessionRow) => void;
  onAll: () => void;
  onRefresh: () => void;
  numericDate: boolean;
  /** Scope steps the list can't apply (stakes, game type ...). */
  ignored: string[];
  /** A date filter limits the list: the week and month totals would be partial, so only its total shows. */
  dateLimited: boolean;
  tournament: boolean;
  /** The Home eye: results in bb. */
  hideMoney?: boolean;
  className?: string;
}

function Result({ row, tournament, hideMoney }: { row: SessionRow; tournament: boolean; hideMoney: boolean }) {
  if (tournament) {
    const n = row.tournaments ?? 0;
    return <span className="text-muted-foreground">{t('{n} tourn.', { n: count(n) })}</span>;
  }
  if (hideMoney || row.won === null) return <span className={moneyClass(row.won_bb, 1)}>{t('{bb} bb', { bb: signedBb(row.won_bb) })}</span>;
  return <span className={moneyClass(row.won)}>{signedMoneyGrouped(row.won, row.currency ?? undefined)}</span>;
}

function SessionButton({ row, selected, tournament, hideMoney, onSelect }: { row: SessionRow; selected: boolean; tournament: boolean; hideMoney: boolean; onSelect: (row: SessionRow) => void }) {
  const tone = tournament ? 'zero' : hideMoney || row.won === null ? moneyTone(row.won_bb, 1) : moneyTone(row.won);
  const stripe = tournament ? 'border-transparent' : tone === 'pos' ? 'border-money-pos' : tone === 'neg' ? 'border-money-neg' : 'border-border';
  return (
    <button
      type="button"
      data-session-id={row.id}
      aria-current={selected ? 'true' : undefined}
      onClick={() => onSelect(row)}
      className={cn(
        'grid h-row w-full grid-cols-[3rem_1fr_3.5rem_5rem] items-center gap-2 rounded-control border-l-2 pr-2 pl-2 text-left text-cell tabular-nums',
        'hover:bg-overlay-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        stripe,
        selected && 'bg-overlay-selected',
      )}
    >
      {row.is_live ? (
        <span className="inline-flex items-center gap-1 text-highlight">
          <span aria-hidden className="size-1.5 shrink-0 rounded-pill bg-highlight motion-safe:animate-pulse" />
          {clockHHMM(row.start)}
        </span>
      ) : (
        <span className="text-foreground">{clockHHMM(row.start)}</span>
      )}
      <span className="truncate text-muted-foreground">{row.is_live ? t('Live') : duration(row.duration_s)}</span>
      <span className="text-right text-muted-foreground" title={t('{n} hands', { n: grouped(row.hands) })}>{grouped(row.hands)}</span>
      <span className="truncate text-right"><Result row={row} tournament={tournament} hideMoney={hideMoney} /></span>
    </button>
  );
}

function TotalLine({ label, total, tournament, hideMoney }: { label: string; total: PeriodTotal; tournament: boolean; hideMoney: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-2 text-xs tabular-nums">
      <span className="text-muted-foreground">{label}</span>
      {total.sessions === 0 ? (
        <span className="text-subtle-foreground">{t('no sessions')}</span>
      ) : (
        <span className="flex items-baseline gap-2">
          <span className="text-subtle-foreground">
            {tournament
              ? `${count(total.tournaments)} ${plural(total.tournaments, 'tournament')}`
              : `${count(total.sessions)} ${plural(total.sessions, 'session')}`}
          </span>
          {!tournament && (hideMoney || total.won === null
            ? <span className={moneyClass(total.wonBb, 1)}>{t('{bb} bb', { bb: signedBb(total.wonBb) })}</span>
            : <span className={moneyClass(total.won)}>{signedMoneyGrouped(total.won, total.currency ?? undefined)}</span>)}
        </span>
      )}
    </div>
  );
}

export default function SessionRibbon(p: SessionRibbonProps) {
  const dayStart = useDayStartHour();
  const today = localDayKey(new Date(), dayStart);
  const days = useMemo(() => groupByDay(p.rows, dayStart), [p.rows, dayStart]);
  const totals = useMemo(() => periodTotals(p.rows, today, p.tournament, dayStart), [p.rows, today, p.tournament, dayStart]);
  const all = useMemo(() => totalOf(p.rows, p.tournament), [p.rows, p.tournament]);
  const listRef = useRef<HTMLDivElement>(null);

  // The open session stays in view (picked with ‹ ›, opened on arrival, or from another tab)
  useEffect(() => {
    if (p.selectedId === null) return;
    const list = listRef.current;
    const row = list?.querySelector(`[data-session-id="${p.selectedId}"]`);
    if (!list || !row) return;
    // Scroll only the session list. scrollIntoView also scrolls the landing page around an embedded demo.
    const bounds = list.getBoundingClientRect();
    const item = row.getBoundingClientRect();
    if (item.top < bounds.top) list.scrollTop += item.top - bounds.top;
    else if (item.bottom > bounds.bottom) list.scrollTop += item.bottom - bounds.bottom;
  }, [p.selectedId, p.rows]);

  const { rows, selectedId, onSelect } = p;
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const i = rows.findIndex((r) => r.id === selectedId);
    const next = rows[i < 0 ? 0 : i + (e.key === 'ArrowDown' ? 1 : -1)];
    if (!next) return;
    e.preventDefault();
    onSelect(next);
    requestAnimationFrame(() => {
      listRef.current?.querySelector<HTMLButtonElement>(`[data-session-id="${next.id}"]`)?.focus();
    });
  };

  return (
    <aside aria-labelledby="review-sessions-title" className={cn('min-h-0 w-72 shrink-0 flex-col gap-2', p.className)}>
      <div className="flex items-center justify-between gap-2 pl-1">
        <div className="flex min-w-0 items-baseline gap-2">
          <h2 id="review-sessions-title" className="text-base font-medium">{t('Sessions')}</h2>
          {!p.loading && !p.error && <span className="text-sm text-muted-foreground tabular-nums">{grouped(p.rows.length)}</span>}
        </div>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label={t('Refresh sessions')} onClick={p.onRefresh} className="text-muted-foreground">
              <RefreshCw className={cn(p.refreshing && 'animate-spin')} aria-hidden />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t('Refresh')}</TooltipContent>
        </Tooltip>
      </div>
      {p.ignored.length > 0 && (
        <p className="pl-1 text-xs text-subtle-foreground">
          {t('The list counts each session whole, without the {filters} filter; the session on the right follows it.', { filters: p.ignored.join(t(' and ')) })}
        </p>
      )}
      <div className="brand-panel flex min-h-0 flex-1 flex-col">
        <button
          type="button"
          onClick={p.onAll}
          aria-current={p.allOpen ? 'true' : undefined}
          className={cn(
            'mx-1 mt-1 flex h-row items-center justify-between rounded-control px-2 text-left text-cell',
            'hover:bg-overlay-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
            p.allOpen && 'bg-overlay-selected',
          )}
        >
          <span className="font-medium">{t('All sessions')}</span>
          <span className="text-xs text-muted-foreground">{t('summary')}</span>
        </button>
        <div ref={listRef} role="list" aria-label={t('Sessions')} onKeyDown={onKeyDown} className="min-h-0 flex-1 overflow-y-auto px-1 pb-1">
          {p.loading ? (
            <div className="flex flex-col gap-1 p-1" aria-busy>
              {Array.from({ length: 12 }, (_, i) => <Skeleton key={i} className="h-row-dense" />)}
            </div>
          ) : p.error ? (
            <div className="p-3">{p.error}</div>
          ) : p.rows.length === 0 ? (
            <div className="p-3 text-sm text-muted-foreground">{p.empty}</div>
          ) : (
            days.map((day) => (
              <div key={day.key} role="listitem" className="flex flex-col">
                <h3 className="sticky top-0 z-(--z-sticky) bg-card px-2 pt-2 pb-0.5 text-label font-medium text-muted-foreground uppercase">
                  {dayCaption(day.key, { today, numeric: p.numericDate })}
                </h3>
                {day.rows.map((row) => (
                  <SessionButton key={row.id} row={row} selected={row.id === p.selectedId} tournament={p.tournament} hideMoney={!!p.hideMoney} onSelect={p.onSelect} />
                ))}
              </div>
            ))
          )}
        </div>
        {!p.loading && !p.error && p.rows.length > 0 && (
          <div className="flex flex-col gap-1 border-t border-border-subtle px-3 py-2">
            {!p.dateLimited && <TotalLine label={t('This week')} total={totals.week} tournament={p.tournament} hideMoney={!!p.hideMoney} />}
            {!p.dateLimited && <TotalLine label={t('This month')} total={totals.month} tournament={p.tournament} hideMoney={!!p.hideMoney} />}
            <TotalLine label={p.dateLimited ? t('Listed') : t('All listed')} total={all} tournament={p.tournament} hideMoney={!!p.hideMoney} />
          </div>
        )}
      </div>
    </aside>
  );
}
