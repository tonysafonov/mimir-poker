/**
 * Home's "after a session" blocks (docs/specs/MODERN-UI.md "Home"): the last session, with a link
 * that opens it on Review, and the last 30 days beside the career. One source per number: the
 * session row is Review's (GET /api/sessions), its curve the results graph over the session step,
 * the 30 days `reports/spot` (cash) or `tournaments/focus` (tournaments) with a date step, the
 * career the same requests without it. Tournament amounts are chips, so a tournament session reads
 * in bb. Model: lib/home/recent.ts.
 */
import { useMemo, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, CalendarRange, History } from 'lucide-react';
import { Line, LineChart, ReferenceLine, ResponsiveContainer, YAxis } from 'recharts';
import { Button } from '@/components/ui/button';
import { Panel, PanelHeader } from '@/components/ui/panel';
import { Skeleton } from '@/components/ui/skeleton';
import { chartColors } from '@/lib/chart-theme';
import { bb100, duration, formatSessionDate, grouped, moneyClass, signedGrouped, signedMoneyGrouped, toneClass, winningsTone } from '@/lib/format';
import { statOf } from '@/lib/home/card';
import { RECENT_DAYS, recentQuery, sessionQuery } from '@/lib/home/recent';
import { TOO_FEW_HINT, TOO_FEW_WORD, handsText, tournamentsText, winRateReading } from '@/lib/home/sample';
import type { SessionType } from '@/lib/players/types';
import { reportGraphQuery, spotQuery } from '@/lib/reports/queries';
import type { ReportQuery } from '@/lib/reports/types';
import type { SessionRow } from '@/lib/sessions/types';
import { tournamentFocusQuery } from '@/lib/tournaments/api';
import { roiReadingWords, roiText } from '@/lib/tournaments/focus';
import type { TournamentFocusResponse } from '@/lib/tournaments/types';
import { cn } from '@/lib/utils';
import { TooFew } from './CareerPanel';
import { t } from '@/lib/i18n';

const SPARK_HEIGHT = 56;

/** The session's running result, no axes: its shape, not its scale. */
function SessionCurve({ query, hideMoney }: { query: ReportQuery; hideMoney: boolean }) {
  const graph = useQuery(reportGraphQuery(query));
  const key = hideMoney || graph.data?.currency === null || query.session_type === 'tournament' ? 'cumulative_bb' : 'cumulative_usd';
  if (!graph.data) return <Skeleton className="w-full" style={{ height: SPARK_HEIGHT }} />;
  const data = [{ [key]: 0 }, ...graph.data.points];
  return (
    <div aria-hidden style={{ height: SPARK_HEIGHT }}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 4, right: 2, bottom: 4, left: 2 }}>
          <YAxis hide domain={['dataMin', 'dataMax']} />
          <ReferenceLine y={0} stroke={chartColors.zeroLine} strokeDasharray="3 3" />
          <Line type="monotone" dataKey={key} stroke={chartColors.main} strokeWidth={1.5} dot={false} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

export function LastSessionPanel({ row, loading, type, query, hideMoney, onReview }: {
  /** The newest session of the type; null when there is none. */
  row: SessionRow | null;
  loading: boolean;
  type: SessionType;
  /** The career query of the type: the session's curve narrows it to the session. */
  query: ReportQuery;
  hideMoney: boolean;
  onReview: (row: SessionRow) => void;
}) {
  const curveQuery = useMemo(() => (row ? sessionQuery(query, row) : null), [query, row]);
  const tournament = type === 'tournament';
  const money = !hideMoney && !tournament && row?.won != null;
  return (
    <Panel aria-label={t('Last session')}>
      <PanelHeader
        icon={<History />}
        title={t('Last session')}
        meta={row ? [formatSessionDate(row.start), duration(row.duration_s), row.is_live ? t('live') : null].filter(Boolean).join(' · ') : undefined}
        actions={row && (
          <Button variant="link" size="sm" className="h-auto px-0 text-highlight" onClick={() => onReview(row)}>
            {t('Review this session')} <ArrowRight aria-hidden />
          </Button>
        )}
      />
      {loading ? <Skeleton className="h-24 w-full" />
        : !row ? <p className="text-sm text-muted-foreground">{t('No session yet.')}</p>
          : (
            <div className="grid items-end gap-x-6 gap-y-2 @lg:grid-cols-[auto_minmax(0,1fr)]">
              <div className="flex flex-col gap-0.5">
                <span className={cn('flex h-row items-center type-result', toneClass(winningsTone(money ? row.won : row.won_bb)))}>
                  {money && row.won !== null ? signedMoneyGrouped(row.won, row.currency ?? undefined) : `${signedGrouped(row.won_bb, 1)} bb`}
                </span>
                <span className="text-xs text-muted-foreground">
                  {[
                    money ? `${signedGrouped(row.won_bb, 1)} bb` : null,
                    t('EV {ev} bb', { ev: signedGrouped(row.won_ev_bb, 1) }),
                    handsText(row.hands),
                    tournament && row.tournaments !== null ? tournamentsText(row.tournaments) : null,
                  ].filter(Boolean).join(' · ')}
                </span>
              </div>
              {curveQuery && <SessionCurve query={curveQuery} hideMoney={hideMoney} />}
            </div>
          )}
    </Panel>
  );
}

function Cell({ children, className }: { children: ReactNode; className?: string }) {
  return <dd className={cn('flex items-baseline gap-1.5 text-sm font-medium text-foreground', className)}>{children}</dd>;
}

function CashRecent({ query, recent, careerHands }: { query: ReportQuery; recent: ReportQuery; careerHands: number }) {
  const career = useQuery(spotQuery(query));
  const last = useQuery(spotQuery(recent));
  const rows = [
    { label: t('{count} days', { count: RECENT_DAYS }), spot: last.data, hands: last.data?.hands ?? null },
    { label: t('Career'), spot: career.data, hands: careerHands },
  ];
  return (
    <dl className="grid grid-cols-[auto_1fr_1fr_1fr] items-baseline gap-x-6 gap-y-1.5">
      <span />
      <dt className="type-caption text-muted-foreground">{'bb/100'}</dt>
      <dt className="type-caption text-muted-foreground">EV bb/100</dt>
      <dt className="type-caption text-muted-foreground">{t('Hands')}</dt>
      {rows.map((r) => {
        const rate = statOf(r.spot, 'bb100');
        const ev = statOf(r.spot, 'ev_bb100');
        const readable = r.hands !== null && winRateReading(r.hands) === 'enough';
        const loading = !r.spot;
        return (
          <div key={r.label} className="contents">
            <dt className="text-sm text-muted-foreground">{r.label}</dt>
            <Cell className={rate !== null && readable ? moneyClass(rate) : undefined}>
              {loading ? <Skeleton className="h-4 w-12" /> : rate === null ? '--' : bb100(rate)}
              {!loading && r.hands !== null && r.hands > 0 && !readable && <TooFew hint={TOO_FEW_HINT} word={TOO_FEW_WORD} />}
            </Cell>
            <Cell>{loading ? <Skeleton className="h-4 w-12" /> : ev === null ? '--' : bb100(ev)}</Cell>
            <Cell>{r.hands === null ? <Skeleton className="h-4 w-12" /> : grouped(r.hands)}</Cell>
          </div>
        );
      })}
    </dl>
  );
}

/** The main currency's block of a focus answer: the one with the most tournaments. */
function mainBlock(data: TournamentFocusResponse | undefined) {
  if (!data) return undefined;
  return [...data.blocks].sort((a, b) => b.totals.all.tournaments - a.totals.all.tournaments)[0];
}

function TournamentRecent({ query, recent }: { query: ReportQuery; recent: ReportQuery }) {
  const career = useQuery(tournamentFocusQuery(query));
  const last = useQuery(tournamentFocusQuery(recent));
  const rows = [
    { label: t('{count} days', { count: RECENT_DAYS }), data: last.data },
    { label: t('Career'), data: career.data },
  ];
  return (
    <dl className="grid grid-cols-[auto_1fr_1fr_1fr] items-baseline gap-x-6 gap-y-1.5">
      <span />
      <dt className="type-caption text-muted-foreground">ROI</dt>
      <dt className="type-caption text-muted-foreground">ITM</dt>
      <dt className="type-caption text-muted-foreground">{t('Tournaments')}</dt>
      {rows.map((r) => {
        const block = mainBlock(r.data);
        const known = block?.totals.known;
        const verdict = block?.totals.roi_reading === 'enough';
        const words = block && r.data ? roiReadingWords(block.totals, r.data.thresholds) : null;
        return (
          <div key={r.label} className="contents">
            <dt className="text-sm text-muted-foreground">{r.label}</dt>
            <Cell className={known && known.roi !== null && verdict ? moneyClass(known.roi, 1) : undefined}>
              {!r.data ? <Skeleton className="h-4 w-12" /> : known ? roiText(known.roi) : '--'}
              {words && !verdict && <TooFew word={words.word} hint={words.hint} />}
            </Cell>
            <Cell>{!r.data ? <Skeleton className="h-4 w-12" /> : known ? t('{hits} of {sample}', { hits: grouped(known.itm.hits), sample: grouped(known.itm.sample) }) : '--'}</Cell>
            <Cell>{!r.data ? <Skeleton className="h-4 w-12" /> : grouped(r.data.rows.length)}</Cell>
          </div>
        );
      })}
    </dl>
  );
}

export function RecentPanel({ type, query, careerHands, now }: {
  type: SessionType;
  /** The career query of the type. */
  query: ReportQuery;
  careerHands: number;
  /** The moment the window ends (fixed for the visit, so the request key stays put). */
  now: Date;
}) {
  const recent = useMemo(() => recentQuery(query, now), [query, now]);
  if (!recent) return null;
  return (
    <Panel aria-label={t('Last {count} days and the career', { count: RECENT_DAYS })}>
      <PanelHeader icon={<CalendarRange />} title={t('Last {count} days', { count: RECENT_DAYS })} meta={t('beside the career')} />
      {type === 'tournament' ? <TournamentRecent query={query} recent={recent} /> : <CashRecent query={query} recent={recent} careerHands={careerHands} />}
    </Panel>
  );
}
