/**
 * Review tab, right side (docs/specs/MODERN-UI.md › Review). The open session: the header (four
 * numbers and the session's facts), the graph with the listed hands on it, the hands as facts, who
 * was at the tables (FIELD.md §5.3), then how the session differed from the usual game. Wide: the
 * story (graph, hands) left, the figures (header, who was at the tables, usual game) right, where a
 * hand being read takes their place; narrow: one column. With "All sessions", the scope's summary
 * instead.
 */
import { lazy, Suspense, useCallback, useMemo, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Crosshair, Info, ListOrdered } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { StatNumber } from '@/components/reports/tabs/StatsTab';
import HideMoneyButton from '@/components/HideMoneyButton';
import SessionHands from '@/components/review/SessionHands';
import SessionHeadline, { FactsLine } from '@/components/review/SessionHeadline';
import SessionTournaments from '@/components/review/SessionTournaments';
import TableMates from '@/components/review/TableMates';
import UsualStats from '@/components/review/UsualStats';
import type { SessionHandsState } from '@/components/review/useSessionHands';
import type { HandSummary } from '@/lib/api';
import type { GeneralFilterParams } from '@/lib/api-general';
import { count, duration, grouped, moneyClass, signedBb, signedMoneyGrouped } from '@/lib/format';
import { SESSION_LINK } from '@/lib/modern/filter';
import { recipeSpotQuery, reportGraphQuery, spotQuery } from '@/lib/reports/queries';
import { sessionHeader, tournamentFacts } from '@/lib/review/figures';
import type { ReportQuery, SpotStat, Step } from '@/lib/reports/types';
import type { GraphMarkInput } from '@/lib/results/graph-marks';
import { SESSION_FEW_HANDS, lookKey, scopeBrief } from '@/lib/review/brief';
import type { SessionStep } from '@/lib/review/scope';
import { clockHHMM, liveClock, sessionCaption } from '@/lib/sessions/format';
import { DURATION_HINT } from '@/lib/sessions/time-hints';
import type { SessionRow } from '@/lib/sessions/types';
import { cn } from '@/lib/utils';
import { t } from '@/lib/i18n';

// The charting stack is the largest vendor chunk: the summary renders without waiting for it
const GraphTab = lazy(() => import('@/components/reports/tabs/GraphTab'));

function Section({ title, meta, children, className }: { title: string; meta?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section aria-label={title} className={cn('flex flex-col gap-2', className)}>
      <div className="flex flex-wrap items-baseline gap-x-3 pl-1">
        <h3 className="text-label font-medium text-muted-foreground uppercase">{title}</h3>
        {meta && <span className="text-xs text-subtle-foreground">{meta}</span>}
      </div>
      <div className="brand-panel">{children}</div>
    </section>
  );
}

export function LiveBadge() {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-pill border border-highlight px-2 py-0.5 text-2xs font-semibold text-highlight uppercase">
      <span aria-hidden className="size-1.5 rounded-pill bg-highlight motion-safe:animate-pulse" />
      {t('Live')}
    </span>
  );
}

function IconAction({ label, icon, onClick, disabled }: { label: string; icon: ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span>
          <Button variant="ghost" size="icon-sm" aria-label={label} onClick={onClick} disabled={disabled} className="text-muted-foreground">
            {icon}
          </Button>
        </span>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

export interface UsualParams {
  session: GeneralFilterParams;
  usual: GeneralFilterParams;
  /** Labels of the filter's steps the General grid can't apply. */
  ignored: string[];
}

const MARK_LABELS = { read: t('Hands listed below') };

// ── The open session ─────────────────────────────────────────────────────────────────────────

export function SessionPanel({ step, row, notListed, dateLabel, onAllDates, onAll, query, stats, narrowing, numericDate, newer, older, onPick, tournament, hands, readingKey, onRead, hideMoney, onToggleMoney, wide, reader }: {
  step: SessionStep;
  /** Its list row; null when the list does not show it (another date range, still loading). */
  row: SessionRow | null;
  /** The loaded list does not have it: the date filter (or another player) leaves it out, so the
   *  numbers below count none or only part of its hands. */
  notListed: boolean;
  /** The date filter's label, when one is set. */
  dateLabel: string | null;
  onAllDates: () => void;
  /** "All sessions": the scope's summary. */
  onAll: () => void;
  /** The filter: the session and whatever else narrows it. */
  query: ReportQuery;
  /** The General requests of the session and of the usual game. */
  stats: UsualParams;
  /** What narrows the session below its whole (lib/review/scope.ts sessionNarrowing); empty = the whole session. */
  narrowing: string[];
  numericDate: boolean;
  newer: SessionRow | null;
  older: SessionRow | null;
  onPick: (row: SessionRow) => void;
  /** A tournament session: its tournaments, never a sum of their chips. */
  tournament: boolean;
  hands: SessionHandsState;
  /** The hand open beside the panel (brief.ts lookKey). */
  readingKey: string | null;
  onRead: (hand: HandSummary) => void;
  /** The Home eye: amounts in bb only. */
  hideMoney: boolean;
  onToggleMoney: () => void;
  /** Wide enough for two columns (lib/review/layout.ts): the story left, the figures right. */
  wide: boolean;
  /** Two columns: the hand being read, shown in the figures' place. */
  reader: ReactNode | null;
}) {
  const spot = useQuery(recipeSpotQuery(query, 'session'));
  // The win rate's range: the session graph's (the same request as the graph below), when it counts the whole session
  const graph = useQuery({ ...reportGraphQuery(query), enabled: !tournament && narrowing.length === 0 });
  const variance = narrowing.length === 0 ? graph.data?.variance ?? null : null;
  const range: [number, number] | null = variance && variance.n >= 2 ? [variance.ci_lower_bb100, variance.ci_upper_bb100] : null;
  const recipe = narrowing.length === 0 ? spot.data?.stats ?? null : null;
  const header = (r: SessionRow) => sessionHeader({ row: r, recipe, range, hideMoney });
  const currentYear = new Date().getFullYear();
  const live = row?.is_live ?? false;
  const caption = row ? sessionCaption(row.start, { numeric: numericDate, currentYear }) : (step.label ?? sessionCaption(step.start, { numeric: numericDate, currentYear }));
  const span = live && row ? liveClock(row.start) : `${clockHHMM(step.start)} – ${clockHHMM(row?.end ?? step.end)}`;
  const what = narrowing.join(' · ');
  const shownHands = spot.data?.hands;
  const empty = narrowing.length > 0 && shownHands === 0;
  const filteredMeta = narrowing.length > 0 ? t('filtered: {what}', { what }) : undefined;

  // The graph marks the hands listed below, and only those
  const marks = useMemo<GraphMarkInput[]>(() => hands.order.map((x) => ({
    key: lookKey(x.hand),
    played_at: x.hand.played_at,
    won_bb: x.hand.won_bb,
    kind: 'read',
    label: `${x.hand.card1 ?? ''}${x.hand.card2 ?? ''} ${x.hand.position} ${signedBb(x.hand.won_bb)} bb`.trim(),
  })), [hands.order]);
  const onMark = useCallback((key: string) => {
    const hit = hands.order.find((x) => lookKey(x.hand) === key);
    if (hit) onRead(hit.hand);
  }, [hands.order, onRead]);

  const notes = (
    <>
      {narrowing.length > 0 && row && shownHands !== undefined && shownHands > 0 && (
        <p className="text-xs text-muted-foreground">
          {t('Below: {shown} of its {total} hands ({what}).', { shown: grouped(shownHands), total: grouped(row.hands), what })}
        </p>
      )}
      {row && !tournament && narrowing.length === 0 && row.hands < SESSION_FEW_HANDS && (
        <p className="text-xs text-subtle-foreground">{t('{n} hands: too few for a result to say much about the play.', { n: grouped(row.hands) })}</p>
      )}
    </>
  );

  const top = (
    <>
      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <div className="flex min-w-0 items-center gap-1">
            <h2 className="mr-1 truncate text-lg font-medium">{caption}</h2>
            {live && <LiveBadge />}
          </div>
          <p className="flex flex-wrap items-baseline gap-x-3 text-sm text-muted-foreground tabular-nums">
            <span>{span}</span>
            {row && tournament && row.tournaments !== null && <span>{t('{n} tourn.', { n: count(row.tournaments) })}</span>}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <HideMoneyButton hidden={hideMoney} onToggle={onToggleMoney} />
          <IconAction label={t('Older session')} icon={<ChevronLeft aria-hidden />} onClick={() => older && onPick(older)} disabled={!older} />
          <IconAction label={t('Newer session')} icon={<ChevronRight aria-hidden />} onClick={() => newer && onPick(newer)} disabled={!newer} />
          <Button variant="outline" size="sm" asChild>
            <Link to="/explore/spots" state={SESSION_LINK}><Crosshair aria-hidden />{t('Spots of this session')}</Link>
          </Button>
          <Button variant="outline" size="sm" asChild>
            <Link to="/explore/hands" state={SESSION_LINK}><ListOrdered aria-hidden />{t('All hands of this session')}</Link>
          </Button>
        </div>
      </header>
      {notListed && (
        <Alert>
          <Info aria-hidden />
          <AlertTitle>{t('This session is not in the list')}</AlertTitle>
          <AlertDescription>
            <p>
              {dateLabel
                ? t('It is outside the date filter ({period}), so the numbers below count only its hands in that range.', { period: dateLabel })
                : t('The reported player has no session starting at this time, so the numbers below may be empty.')}
            </p>
            <div className="flex flex-wrap gap-1">
              {dateLabel && <Button variant="outline" size="sm" onClick={onAllDates}>{t('Show all dates')}</Button>}
              <Button variant="outline" size="sm" onClick={onAll}>{t('All sessions')}</Button>
            </div>
          </AlertDescription>
        </Alert>
      )}
    </>
  );

  const figures = tournament ? (
    <div className="brand-panel flex flex-col gap-2 p-gutter">
      <SessionTournaments query={query} hideMoney={hideMoney} />
      {row && <FactsLine facts={tournamentFacts(row, recipe)} />}
      {notes}
    </div>
  ) : row ? (
    <div className="brand-panel p-gutter">
      <SessionHeadline header={header(row)} whole={narrowing.length > 0}>{notes}</SessionHeadline>
    </div>
  ) : null;

  // Who was at the tables (FIELD.md §5.3): under the figures, nothing at all when it can't say
  const mates = (
    <TableMates
      session={stats.session}
      usual={stats.usual}
      tournament={tournament}
      frame={(body) => (
        <Section title={t('Who was at the tables')} meta={filteredMeta}>
          <div className="p-gutter">{body}</div>
        </Section>
      )}
    />
  );

  // What follows the figures: the session's story (graph, hands) and its stats, or why there is none
  const ready = !spot.isPending && !spot.isError && !empty;
  const notReady = spot.isPending ? (
    <Skeleton className="h-60 rounded-card" aria-busy />
  ) : spot.isError ? (
    <p role="alert" className="px-1 text-sm text-money-neg">{t('Failed to load stats: {message}', { message: spot.error.message })}</p>
  ) : empty ? (
    <div className="brand-panel flex flex-col gap-1 p-gutter text-sm">
      <p>{t("None of this session's {total} hands match the filter ({what}).", { total: grouped(row?.hands ?? 0), what })}</p>
      <p className="text-muted-foreground">{t('The result is the whole session. Its graph, hands and stats follow the filter, so there is nothing to show under it.')}</p>
    </div>
  ) : null;
  const story = ready ? (
    <>
      {!tournament && (
        <Section title={t('Graph')} meta={filteredMeta}>
          <Suspense fallback={<Skeleton className="m-2 h-60 w-auto rounded-control" aria-busy />}>
            <GraphTab query={query} footer={false} height={240} marks={marks} onMark={onMark} activeMark={readingKey} markLabels={MARK_LABELS} unit={hideMoney ? 'bb' : undefined} />
          </Suspense>
        </Section>
      )}
      <Section title={t('Hands')} meta={filteredMeta}>
        <SessionHands hands={hands} readingKey={readingKey} onRead={onRead} money={!tournament && !hideMoney && spot.data?.currency !== null} />
      </Section>
    </>
  ) : notReady;
  const usual = ready ? (
    <Section title={t('Against your usual game')} meta={filteredMeta}>
      <div className="p-gutter">
        <UsualStats session={stats.session} usual={stats.usual} ignored={stats.ignored} />
      </div>
    </Section>
  ) : null;

  if (!wide) {
    return (
      <div className="flex flex-col gap-block">
        {top}
        {figures}
        {mates}
        {story}
        {usual}
      </div>
    );
  }
  // Two columns: the story on the left stays while a hand is read on the right, in the figures' place
  return (
    <div className="flex h-full min-h-0 flex-col gap-block">
      <div className="flex flex-col gap-block pr-1">{top}</div>
      <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_28rem] gap-4">
        <div className="flex min-h-0 flex-col gap-block overflow-y-auto pr-1 pb-2">{story}</div>
        {reader ?? (
          <div className="flex min-h-0 flex-col gap-block overflow-y-auto pr-1 pb-2">
            {figures}
            {mates}
            {usual}
          </div>
        )}
      </div>
    </div>
  );
}

// ── All sessions: the scope ──────────────────────────────────────────────────────────────────

/** Stats the scope's figures above already show (the listed sessions' result): each number once. */
const BRIEF_STAT_IDS: ReadonlySet<string> = new Set(['won']);

function ScopeStats({ query, onNarrow, omit, hideMoney }: { query: ReportQuery; onNarrow: (step: Step) => void; omit?: ReadonlySet<string>; hideMoney: boolean }) {
  const { data, isPending, isError, error } = useQuery(spotQuery(query));
  if (isPending) {
    return (
      <div className="grid grid-cols-[repeat(auto-fill,minmax(8rem,1fr))] gap-3 p-4" aria-busy>
        {Array.from({ length: 10 }, (_, i) => <Skeleton key={i} className="h-control" />)}
      </div>
    );
  }
  if (isError) {
    return (
      <p role="alert" className="p-4 text-sm text-money-neg">
        {error instanceof Error ? t('Failed to load stats: {message}', { message: error.message }) : t('Failed to load stats')}
      </p>
    );
  }
  if (data.hands === 0 || data.stats.length === 0) {
    return <p className="p-4 text-sm text-muted-foreground">{t('No hands match the filter.')}</p>;
  }
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(9rem,1fr))] gap-1 p-2">
      {data.stats.filter((s) => !omit?.has(s.id) && !((hideMoney || data.currency === null) && s.format === 'money')).map((s) => <ScopeStat key={s.id} stat={s} onNarrow={onNarrow} />)}
    </div>
  );
}

function ScopeStat({ stat, onNarrow }: { stat: SpotStat; onNarrow: (step: Step) => void }) {
  const body = (
    <>
      <span className="text-label text-muted-foreground">{stat.caption}</span>
      <span className="truncate text-lg text-foreground"><StatNumber stat={stat} /></span>
    </>
  );
  const filter = stat.filter;
  if (!filter) return <div className="flex min-w-0 flex-col px-2 py-1.5" title={stat.title}>{body}</div>;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          onClick={() => onNarrow(filter)}
          className="flex min-w-0 flex-col rounded-control px-2 py-1.5 text-left hover:bg-overlay-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          {body}
        </button>
      </TooltipTrigger>
      <TooltipContent>{t('Narrow the filter to {stat}', { stat: stat.caption })}</TooltipContent>
    </Tooltip>
  );
}

function Kpi({ label, value, className, hint }: { label: string; value: ReactNode; className?: string; hint?: string }) {
  return (
    <div className="flex min-w-0 flex-col" title={hint}>
      <span className={cn('truncate text-xl font-semibold tabular-nums', className ?? 'text-foreground')}>{value}</span>
      <span className="truncate text-label text-muted-foreground">{label}</span>
    </div>
  );
}

export function ScopePanel({ title, rows, list, query, onNarrow, tournament, narrowing, hideMoney }: {
  title: string;
  /** The listed sessions (for the time played figures); empty while loading. */
  rows: SessionRow[];
  /** The sessions list request: the time figures wait for it and hide when it failed. */
  list: 'pending' | 'error' | 'success';
  query: ReportQuery;
  onNarrow: (step: Step) => void;
  /** Tournaments: the list's amounts are chips of different tournaments, never summed here. */
  tournament: boolean;
  /** What the list ignores and the stats apply: then the sessions' money would answer another question. */
  narrowing: string[];
  /** The Home eye: amounts in bb only. */
  hideMoney: boolean;
}) {
  const played = rows.reduce((acc, r) => acc + r.duration_s, 0);
  const longest = rows.reduce((acc, r) => Math.max(acc, r.duration_s), 0);
  const live = rows.find((r) => r.is_live);
  // The listed sessions' money only when it counts the same hands as the stats below
  const brief = !tournament && narrowing.length === 0 && rows.length > 0 ? scopeBrief(rows) : null;

  return (
    <div className="flex flex-col gap-block">
      <header className="flex flex-col gap-1">
        <div className="flex items-center gap-2">
          <h2 className="text-lg font-medium">{title}</h2>
          {live && <LiveBadge />}
        </div>
        {rows.length > 0 && <p className="text-sm text-muted-foreground">{t('Every listed session together. Pick one on the left to review it.')}</p>}
      </header>
      {list !== 'error' && (
        <div className="brand-panel flex flex-wrap gap-x-10 gap-y-3 p-gutter">
          {list === 'pending' ? (
            <Skeleton className="h-control w-96" aria-busy />
          ) : (
            <>
              {brief && (hideMoney || brief.result === null || brief.ev === null ? (
                <>
                  <Kpi label={t('Result')} value={t('{bb} bb', { bb: signedBb(brief.resultBb) })} className={moneyClass(brief.resultBb, 1)} />
                  <Kpi label={t('All-in EV result')} value={t('{bb} bb', { bb: signedBb(brief.evBb) })} className={moneyClass(brief.evBb, 1)} />
                </>
              ) : (
                <>
                  <Kpi label={t('Result · {bb} bb', { bb: signedBb(brief.resultBb) })} value={signedMoneyGrouped(brief.result, brief.currency ?? undefined)} className={moneyClass(brief.result)} />
                  <Kpi label={t('All-in EV result · {bb} bb', { bb: signedBb(brief.evBb) })} value={signedMoneyGrouped(brief.ev, brief.currency ?? undefined)} className={moneyClass(brief.ev)} />
                </>
              ))}
              <Kpi label={t('Sessions')} value={grouped(rows.length)} />
              <Kpi label={t('Time played')} value={duration(played)} hint={DURATION_HINT} />
              <Kpi label={t('Avg. session')} value={rows.length ? duration(played / rows.length) : '–'} hint={DURATION_HINT} />
              <Kpi label={t('Longest')} value={rows.length ? duration(longest) : '–'} hint={DURATION_HINT} />
            </>
          )}
        </div>
      )}
      {narrowing.length > 0 && (
        <p className="px-1 text-xs text-muted-foreground">
          {t('The stats below follow the filter ({what}); the list counts every session whole.', { what: narrowing.join(' · ') })}
        </p>
      )}
      <Section title={t('Summary')}>
        <ScopeStats query={query} onNarrow={onNarrow} omit={brief ? BRIEF_STAT_IDS : undefined} hideMoney={hideMoney} />
      </Section>
      <Section title={t('Graph')}>
        <Suspense fallback={<Skeleton className="m-2 h-80 w-auto rounded-control" aria-busy />}>
          <GraphTab query={query} unit={hideMoney ? 'bb' : undefined} />
        </Suspense>
      </Section>
    </div>
  );
}
