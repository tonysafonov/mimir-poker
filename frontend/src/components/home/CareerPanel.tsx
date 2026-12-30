/**
 * The career (or, on a profile, the results) of one session type: the total first and large, then
 * the curve, then the figures under it. Every number comes from the endpoint the other screens
 * read: cash from `reports/spot` and `reports/graph`, tournaments from `tournaments/focus`. A thin
 * sample keeps its number, says so in words and wears no money colour (cash: `WIN_RATE_MIN_HANDS`,
 * tournaments: `roi_reading`).
 */
import { useMemo, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { LineChart } from 'lucide-react';
import TournamentCurveChart from '@/components/home/TournamentCurveChart';
import ResultsChart from '@/components/results/ResultsChart';
import { useMoneyLedger } from '@/components/money/use-money';
import { Panel, PanelHeader } from '@/components/ui/panel';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { bb100, fixed, formatMediumDate, grouped, moneyClass, moneyGrouped, signedGrouped, signedMoneyGrouped } from '@/lib/format';
import { rakePaidOf } from '@/lib/money/ledger';
import { MONEY_PATH } from '@/lib/money/paths';
import { statOf } from '@/lib/home/card';
import { spacedMilestones } from '@/lib/home/milestones';
import { TOO_FEW_HINT, TOO_FEW_WORD, daysText, winRateReading } from '@/lib/home/sample';
import { moneyIn, tournamentCurves } from '@/lib/home/tournament-curve';
import type { CareerFacts, CareerMilestone } from '@/lib/home/types';
import type { SessionType } from '@/lib/players/types';
import { reportGraphQuery, spotQuery } from '@/lib/reports/queries';
import type { ReportQuery } from '@/lib/reports/types';
import { tournamentFocusQuery } from '@/lib/tournaments/api';
import { roiReadingWords, roiText } from '@/lib/tournaments/focus';
import { cn } from '@/lib/utils';
import { t } from '@/lib/i18n';
import { cashUnit } from '@/lib/results/graph-prefs';

const CHART_LINES = new Set(['ev'] as const);

/** Milestones as the chart's checkpoints: a line and a name at that hand. */
function milestoneMarks(list: readonly CareerMilestone[], hands: number) {
  return spacedMilestones(list, hands).map((m) => ({
    id: m.hands, workspace_id: 0, name: t('{count} hands', { count: grouped(m.hands) }), checkpoint_at: m.at, note: null, created_at: m.at,
  }));
}

/** A small "Too few" beside a number, its reason in a tooltip. */
export function TooFew({ hint = TOO_FEW_HINT, word = TOO_FEW_WORD }: { hint?: string; word?: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0} className="cursor-help whitespace-nowrap text-xs text-subtle-foreground underline decoration-dotted underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring">{word}</span>
      </TooltipTrigger>
      <TooltipContent className="max-w-64">{hint}</TooltipContent>
    </Tooltip>
  );
}

function Figure({ label, value, tone, note }: { label: string; value: string; tone?: string; note?: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col">
      <dt className="truncate text-label text-muted-foreground">{label}</dt>
      <dd className={cn('flex items-baseline gap-1.5 truncate text-sm font-medium text-foreground', tone)}>{value}{note}</dd>
    </div>
  );
}

/** The large total with the figures that read it beside it. */
function Headline({ label, value, tone, note, children }: { label: string; value: string; tone?: string; note?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end gap-x-6 gap-y-1">
      <div className="flex flex-col">
        <span className="text-label text-muted-foreground">{label}</span>
        <span className="flex items-baseline gap-2">
          <span className={cn('text-3xl leading-tight font-semibold text-foreground', tone)}>{value}</span>
          {note}
        </span>
      </div>
      <dl className="flex flex-wrap items-end gap-x-6 gap-y-1 pb-1">{children}</dl>
    </div>
  );
}

interface Props {
  query: ReportQuery;
  facts: CareerFacts;
  hideMoney: boolean;
  height: number;
  /** "Career" on the hero's Home, "Results" on a profile (no milestones there). */
  title: string;
  milestones: boolean;
}

/**
 * Under the career's Won, quiet, a link to the Money tab: the rake and jackpot fee paid and the rakeback
 * entered, only once
 * some is entered (the hero's Home; the money eye hides it). Only the matching currency.
 */
function RakebackLine({ query, currency }: { query: ReportQuery; currency: string }) {
  const { ledger } = useMoneyLedger(query, { window: null, withPayouts: true });
  const b = ledger?.blocks.find((block) => block.currency === currency);
  if (!b || b.rakebackEntries === 0) return null;
  return (
    <Link to={MONEY_PATH} className="w-fit text-xs text-muted-foreground tabular-nums underline-offset-2 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring">
      {t('Rake + jackpot fee {rake} · Rakeback {rakeback}', { rake: moneyGrouped(rakePaidOf(b), b.currency), rakeback: signedMoneyGrouped(b.rakeback, b.currency) })}
    </Link>
  );
}

function CashCareer({ query, facts, hideMoney, height, milestones }: Omit<Props, 'title'>) {
  const graph = useQuery(reportGraphQuery(query));
  const spot = useQuery(spotQuery(query));
  const marks = useMemo(() => (milestones ? milestoneMarks(facts.milestones, facts.hands) : []), [milestones, facts.milestones, facts.hands]);
  const won = statOf(spot.data, 'won');
  const rake = statOf(spot.data, 'rake');
  const rate = statOf(spot.data, 'bb100');
  const ev = statOf(spot.data, 'ev_bb100');
  const points = graph.data?.points;
  const last = points?.at(-1);
  const wonBb = last?.cumulative_bb ?? null;
  // A thin sample keeps its numbers and says so; only a readable one wears a money colour
  const readable = winRateReading(facts.hands) === 'enough';
  const thin = readable ? undefined : <TooFew />;
  const mixed = graph.data?.currency === null || spot.data?.currency === null;
  const currency = spot.data?.currency ?? graph.data?.currency ?? 'USD';
  const total = hideMoney || mixed
    ? { label: t('Won'), value: wonBb === null ? '--' : `${signedGrouped(wonBb, 1)} bb`, tone: wonBb !== null && readable ? moneyClass(wonBb, 1) : undefined }
    : { label: t('Won'), value: won === null ? '--' : signedMoneyGrouped(won, currency), tone: won !== null && readable ? moneyClass(won) : undefined };
  return (
    <>
      <Headline label={total.label} value={total.value} tone={total.tone}>
        <Figure label="bb/100" value={rate === null ? '--' : bb100(rate)} tone={rate !== null && readable ? moneyClass(rate) : undefined} note={thin} />
        <Figure label="EV bb/100" value={ev === null ? '--' : bb100(ev)} />
      </Headline>
      {mixed && <p className="text-xs text-muted-foreground">{t('These hands use different currencies. Totals are shown in bb.')}</p>}
      {milestones && !hideMoney && !mixed && <RakebackLine query={query} currency={currency} />}
      {graph.data ? (
        <ResultsChart
          points={graph.data.points}
          sessions={[]}
          variance={null}
          unit={hideMoney || mixed ? 'bb' : cashUnit('usd', currency)}
          lines={CHART_LINES}
          checkpoints={marks}
          checkpointLabel={t('Milestones')}
          height={height}
          plainMoney
        />
      ) : <Skeleton className="w-full" style={{ height }} />}
      <dl className="flex flex-wrap gap-x-8 gap-y-2 border-t border-border-subtle pt-2">
        <Figure label={t('Hands')} value={grouped(facts.hands)} />
        {mixed && !hideMoney && last && <Figure label={t('Rake paid')} value={t('{bb} bb', { bb: fixed(last.cumulative_rake_bb + last.cumulative_jackpot_bb, 1) })} />}
        {!hideMoney && !mixed && <Figure label={t('Rake paid')} value={rake === null ? '--' : moneyGrouped(rake, currency)} />}
      </dl>
    </>
  );
}

function TournamentCareer({ query, facts, hideMoney, height }: Omit<Props, 'title' | 'milestones'>) {
  const focus = useQuery(tournamentFocusQuery(query));
  const curves = useMemo(() => tournamentCurves(focus.data?.rows ?? []), [focus.data]);
  const main = curves[0];
  const block = focus.data?.blocks.find((b) => b.currency === main?.currency);
  const known = block?.totals.known;
  // As on Focus: a thin sample keeps its number, says so, and wears no money colour
  const verdict = block?.totals.roi_reading === 'enough';
  const reading = block && focus.data ? roiReadingWords(block.totals, focus.data.thresholds) : null;
  const others = curves.length - 1;
  const note = reading && !verdict ? <TooFew word={reading.word} hint={reading.hint} /> : undefined;
  const roi = known ? roiText(known.roi) : '--';
  const net = known?.net_won ?? null;
  const missing = block?.totals.all.no_result ?? 0;
  const notes = [
    missing > 0 ? t('{count} with no result left out', { count: missing }) : null,
    known && known.cost_sample < known.tournaments
      ? t('Costs known for {count} of {total}', { count: grouped(known.cost_sample), total: grouped(known.tournaments) }) : null,
    others > 0 ? (others === 1 ? t('{count} other currency not shown', { count: others }) : t('{count} other currencies not shown', { count: others })) : null,
  ].filter(Boolean);
  const total = hideMoney
    ? { label: 'ROI', value: roi, tone: known && known.roi !== null && verdict ? moneyClass(known.roi, 1) : undefined }
    : { label: t('Net won'), value: net === null ? '--' : moneyIn(net, main?.currency ?? null), tone: net !== null && verdict ? moneyClass(net) : undefined };
  return (
    <>
      <Headline label={total.label} value={total.value} tone={total.tone} note={hideMoney ? note : undefined}>
        {!hideMoney && <Figure label="ROI" value={roi} note={note} />}
        <Figure label="ITM" value={known ? t('{hits} of {sample}', { hits: grouped(known.itm.hits), sample: grouped(known.itm.sample) }) : '--'} />
      </Headline>
      {!focus.data ? <Skeleton className="w-full" style={{ height }} />
        : main && main.points.length > 0 ? <TournamentCurveChart curve={main} height={height} hideMoney={hideMoney} />
          : <p className="flex items-center justify-center text-sm text-muted-foreground" style={{ height }}>{known && known.tournaments > 0 ? t('Incomplete costs') : t('No tournament result yet: import the tournament summaries to draw this curve.')}</p>}
      {notes.length > 0 && <p className="text-xs text-muted-foreground">{notes.join(' · ')}</p>}
      <dl className="flex flex-wrap gap-x-8 gap-y-2 border-t border-border-subtle pt-2">
        <Figure label={t('Tournaments')} value={grouped(focus.data?.rows.length ?? 0)} />
        <Figure label={t('Hands')} value={grouped(facts.hands)} />
      </dl>
    </>
  );
}

export default function CareerPanel({ type, title, ...props }: Props & { type: SessionType }) {
  const { facts } = props;
  return (
    <Panel aria-label={title}>
      <PanelHeader
        icon={<LineChart />}
        title={title}
        level={2}
        meta={t('since {date} · {days} played', { date: formatMediumDate(facts.first_hand_at), days: daysText(facts.days) })}
      />
      {type === 'tournament' ? <TournamentCareer {...props} /> : <CashCareer {...props} />}
    </Panel>
  );
}
