/**
 * Results tab of the modern layout (docs/specs/MODERN-UI.md "Results"): the answer first (the
 * result in the graph's unit, bb/100 with its range, the cards' part, the sample in words), the
 * curve under it, then "Where it comes from": one breakdown at a time with interval bars. Tournaments read
 * money first (net won, ROI, ITM, the profit curve per tournament) and the hand graph last, in bb.
 * "Where it comes from" adds Rake and Rake bb/100 and a Total line; rakeback and payouts are the Money tab's.
 * Models: lib/results/ (answer, tournament, breakdown, money-columns); blocks: components/results/.
 */
import { OpenStatsLink } from '@/components/stats/OpenStatsLink';
import { useCallback, useMemo, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Navigate, useSearchParams } from 'react-router-dom';
import { useModernFilter } from '../filter/FilterContext';
import { reportGraphQuery } from '@/lib/reports/queries';
import type { ReportQuery, Step } from '@/lib/reports/types';
import ResultsChart, { type ChartBand, type LineToggle } from '@/components/results/ResultsChart';
import ResultsAnswer, { type AnswerFigureView } from '@/components/results/ResultsAnswer';
import WhereILose, { type BreakdownFilter } from '@/components/results/WhereILose';
import GraphGear from '@/components/results/GraphGear';
import TournamentCurveChart from '@/components/home/TournamentCurveChart';
import ForcedAnteComparison from '@/components/focus/tournament/ForcedAnteComparison';
import { useGraphPrefs } from '@/hooks/useGraphPrefs';
import { cashUnit, graphLines, graphUnit, type GraphPrefs } from '@/lib/results/graph-prefs';
import { graphHands } from '@/components/results/graph-hands';
import { useCompare } from '@/components/reports/compare-context';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { cashAnswer, graphTotals, type AnswerUnit } from '@/lib/results/answer';
import { tournamentAnswer } from '@/lib/results/tournament';
import { compareBand, thinBandNote } from '@/lib/results/compare-band';
import { tournamentFocusQuery } from '@/lib/tournaments/api';
import { MONEY_PATH } from '@/lib/money/paths';
import { t } from '@/lib/i18n';

/** Low enough that "Where it comes from" starts on the first screen at 1280 x 800. */
const CHART_HEIGHT = 260;
/** The tournament hand graph, second under the money curve. */
const HAND_CHART_HEIGHT = 220;
/** Lines the legend offers as switches (the gear keeps them all; one setting with Home and Review). */
const LEGEND_LINES: readonly LineToggle[] = ['ev', 'showdown', 'nonshowdown'];
const PREF_OF: Partial<Record<LineToggle, 'ev' | 'showdown' | 'nonShowdown'>> = { ev: 'ev', showdown: 'showdown', nonshowdown: 'nonShowdown' };

function Note({ children }: { children: ReactNode }) {
  return <p className="text-xs text-muted-foreground">{children}</p>;
}

/** The comparison's band, or why it has none; both empty when no comparison applies (the control says why). */
function useCompareBand(): { band: ChartBand | null; note: string | null; source: string | null } {
  const { query, compareQuery } = useModernFilter();
  const source = useCompare()?.source.name ?? null;
  // without a comparison the query is off, and its key is only a placeholder
  const { data, error } = useQuery({ ...reportGraphQuery(compareQuery ?? query), enabled: compareQuery !== null });
  const variance = compareQuery ? data?.variance : undefined;
  const failed = compareQuery && error ? error.message : null;
  return useMemo(() => {
    if (source !== null && failed !== null) return { band: null, note: t("Couldn't load {source}. {error}", { source, error: failed }), source };
    if (source === null || variance === undefined) return { band: null, note: null, source };
    const band = compareBand(source, variance);
    return { band, note: band ? null : thinBandNote(source), source };
  }, [source, variance, failed]);
}

/** The legend's line switches write the same global setting as the gear. */
function useLineToggle(set: (p: Partial<GraphPrefs>) => void, prefs: GraphPrefs) {
  return useCallback((line: LineToggle) => {
    const key = PREF_OF[line];
    if (key) set({ [key]: !prefs[key] });
  }, [set, prefs]);
}

function Loading({ height }: { height: number }) {
  return (
    <div className="flex flex-col gap-3" aria-busy>
      <div className="flex gap-10">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-12 w-28" />)}</div>
      <Skeleton className="w-full rounded" style={{ height }} />
    </div>
  );
}

function GraphError({ error }: { error: Error }) {
  return <p role="alert" className="text-sm text-money-neg">{t('Failed to load the graph: {message}', { message: error.message })}</p>;
}

const NoHands = () => <p className="py-gutter text-center text-sm text-muted-foreground">{t('No hands match this filter.')}</p>;

/** Cash: the answer in the graph's unit, the curve, the comparison band (bb) or why not (money). */
function CashResult({ query, unit: preference }: { query: ReportQuery; unit: AnswerUnit }) {
  const { checkpoints } = useWorkspace();
  const { band, note, source } = useCompareBand();
  const { data, isPending, isError, error } = useQuery(reportGraphQuery(query));
  const { prefs, set } = useGraphPrefs();
  const unit = cashUnit(preference, data?.currency);
  const lines = useMemo(() => graphLines(prefs, false), [prefs]);
  const toggle = useLineToggle(set, prefs);
  const totals = useMemo(() => (data ? graphTotals(data.points, graphHands(data)) : null), [data]);
  const answer = useMemo(() => (totals ? cashAnswer(totals, data?.variance ?? null, unit) : null), [totals, data, unit]);

  if (isPending) return <Loading height={CHART_HEIGHT} />;
  if (isError) return <GraphError error={error} />;
  if (!answer) return <NoHands />;

  const figures: AnswerFigureView[] = [
    { key: 'result', ...answer.result },
    { key: 'rate', ...answer.rate },
    ...(answer.cards ? [{ key: 'cards', ...answer.cards }] : []),
  ];
  const moneyBand = band !== null && unit !== 'bb';
  return (
    <div className="flex flex-col gap-2">
      <ResultsAnswer figures={figures} sample={answer.sample} aside={<div className="flex items-center gap-2"><OpenStatsLink id="reports.bb100" /><GraphGear prefs={prefs} set={set} tournament={false} units={data.currency !== null} /></div>} />
      {data.currency === null && <Note>{t('These hands use different currencies. Totals are shown in bb.')}</Note>}
      {(note || moneyBand) && (
        <div className="flex flex-wrap items-center gap-2">
          {note && <Note>{note}</Note>}
          {moneyBand && (
            <>
              <Note>{t('{source}: its band is a win rate. In money the stakes mix in, so it has no amount.', { source: source ?? '' })}</Note>
              <Button variant="outline" size="xs" onClick={() => set({ unit: 'bb' })}>{t('Show in bb')}</Button>
            </>
          )}
        </div>
      )}
      <ResultsChart
        points={data.points}
        sessions={data.sessions}
        variance={data.variance}
        unit={unit}
        lines={lines}
        checkpoints={checkpoints}
        band={unit === 'bb' ? band : null}
        height={CHART_HEIGHT}
        plainMoney
        lineOptions={LEGEND_LINES}
        onToggleLine={toggle}
      />
    </div>
  );
}

/** Tournaments: the money (net won, ROI, ITM, the curve per tournament); the hand graph comes after "Where it comes from". */
function TournamentMoney({ query }: { query: ReportQuery }) {
  const focus = useQuery(tournamentFocusQuery(query));
  const source = useCompare()?.source.name ?? null;
  const answer = useMemo(() => (focus.data ? tournamentAnswer(focus.data) : null), [focus.data]);
  let money: ReactNode = null;
  if (focus.isError) money = <Note>{t('Could not load the tournament numbers')} {focus.error.message}</Note>;
  else if (!answer) money = <Loading height={CHART_HEIGHT} />;
  else if (answer.handsOnly) money = <Note>{answer.handsOnly}</Note>;
  else if (answer.block) {
    money = (
      <div className="flex flex-col gap-2">
        <ResultsAnswer figures={answer.figures} sample={answer.sample} aside={<OpenStatsLink id="reports.roi" />} />
        {answer.results && <Note>{answer.results}</Note>}
        {source && <Note>{t('{source}: compared on the hand graph below, not on the tournament money.', { source })}</Note>}
        {answer.curve ? <TournamentCurveChart curve={answer.curve} height={CHART_HEIGHT} hideMoney={false} />
          : <p className="flex items-center justify-center text-sm text-muted-foreground" style={{ height: CHART_HEIGHT }}>{t('No tournament result yet: import the tournament summaries to draw this curve.')}</p>}
        {answer.curveNote && <Note>{answer.curveNote}</Note>}
      </div>
    );
  }
  return money;
}

/** The tournament hand graph in bb: a chip is worth a different amount in every tournament. */
function TournamentHandCurve({ query }: { query: ReportQuery }) {
  const { checkpoints } = useWorkspace();
  const focus = useQuery(tournamentFocusQuery(query));
  const { band, note } = useCompareBand();
  const { data, isPending, isError, error } = useQuery(reportGraphQuery(query));
  const { prefs, set } = useGraphPrefs();
  const lines = useMemo(() => graphLines(prefs, true), [prefs]);
  const toggle = useLineToggle(set, prefs);
  const totals = useMemo(() => (data ? graphTotals(data.points, graphHands(data)) : null), [data]);
  const answer = useMemo(() => (totals ? cashAnswer(totals, data?.variance ?? null, 'bb') : null), [totals, data]);
  if (isPending) return <Loading height={HAND_CHART_HEIGHT} />;
  if (isError) return <GraphError error={error} />;
  if (!answer) return <NoHands />;
  const figures: AnswerFigureView[] = [
    { key: 'rate', ...answer.rate },
    { key: 'result', ...answer.result, caption: t('bb won') },
    ...(answer.cards ? [{ key: 'cards', ...answer.cards }] : []),
  ];
  return (
    <section aria-label={t('By hands, in bb')} className="flex flex-col gap-2 border-t border-border-subtle pt-3">
      <h2 className="text-sm font-medium text-foreground">{t('By hands, in bb')}</h2>
      {focus.data && <ForcedAnteComparison depth={focus.data.depth} />}
      <ResultsAnswer figures={figures} sample={answer.sample} aside={<GraphGear prefs={prefs} set={set} tournament units={false} />} />
      <Note>{t('A chip is worth a different amount in every tournament, so the hands are counted in big blinds.')}</Note>
      {note && <Note>{note}</Note>}
      <ResultsChart
        points={data.points}
        sessions={data.sessions}
        variance={data.variance}
        unit="bb"
        lines={lines}
        checkpoints={checkpoints}
        band={band}
        height={HAND_CHART_HEIGHT}
        plainMoney
        lineOptions={LEGEND_LINES}
        onToggleLine={toggle}
      />
    </section>
  );
}

/** Links to the former Months view (`?view=months`) lead to the Money tab, where the payouts are. */
export default function ResultsScreen() {
  const [params] = useSearchParams();
  if (params.get('view') === 'months') return <Navigate to={MONEY_PATH} replace />;
  return <ResultsBody />;
}

function ResultsBody() {
  const { query, filter, pushMany, cleanPills } = useModernFilter();
  const { prefs } = useGraphPrefs();
  const tournament = query.session_type === 'tournament';
  // the cash graph's unit (gear): money or bb; the answer and the breakdown speak it too
  const unit: AnswerUnit = graphUnit(prefs, false) === 'bb' ? 'bb' : 'usd';
  const clean = useMemo(() => cleanPills.map((p) => p.step), [cleanPills]);
  const narrow = useCallback((steps: readonly Step[]) => pushMany(steps), [pushMany]);
  const breakdownFilter = useMemo<BreakdownFilter>(() => ({ steps: filter.steps, clean, narrow }), [filter.steps, clean, narrow]);

  return (
    <div className="flex h-full min-h-0 flex-col gap-5 overflow-y-auto">
      <section aria-label={t('Result')}>
        {tournament ? <TournamentMoney query={query} /> : <CashResult query={query} unit={unit} />}
      </section>
      <section aria-label={t('Where it comes from')}>
        <WhereILose query={query} unit={unit} filter={breakdownFilter} />
      </section>
      {/* tournaments: the hand graph second, in bb (a chip is worth a different amount in every tournament) */}
      {tournament && <TournamentHandCurve query={query} />}
    </div>
  );
}
