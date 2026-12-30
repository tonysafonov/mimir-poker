import { t } from '@/lib/i18n';
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { reportGraphQuery } from '@/lib/reports/queries';
import type { ReportQuery } from '@/lib/reports/types';
import GraphGear from '@/components/results/GraphGear';
import ResultsChart, { type ChartBand } from '@/components/results/ResultsChart';
import type { ChartUnit } from '@/lib/results/graph-prefs';
import { graphHands } from '@/components/results/graph-hands';
import { Skeleton } from '@/components/ui/skeleton';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { fixed, handCount, moneyClass, signedBb } from '@/lib/format';
import { useGraphPrefs } from '@/hooks/useGraphPrefs';
import { cashUnit, graphLines, graphUnit } from '@/lib/results/graph-prefs';
import { placeMarks, type GraphMarkInput } from '@/lib/results/graph-marks';

/**
 * Graph upper tab (and the Sessions page graph): the cumulative results chart for the page's chain,
 * a gear with the global graph settings, and a compact summary line. The workspace's checkpoints
 * inside the graphed hands are drawn on it.
 */
export default function GraphTab({ query, footer = true, band, marks, onMark, activeMark, markLabels, height = 320, unit }: {
  query: ReportQuery;
  /** The hands / Won / bb per 100 line under the chart (Hand2Note's Sessions pages have none). */
  footer?: boolean;
  /** A reference win rate drawn on the chart. */
  band?: ChartBand | null;
  /** Hands to mark on the Won line (Review); placed on the graph's points here. */
  marks?: readonly GraphMarkInput[];
  onMark?: (key: string) => void;
  activeMark?: string | null;
  markLabels?: Partial<Record<GraphMarkInput['kind'], string>>;
  height?: number;
  /** Draw in this unit whatever the gear says (Review with money hidden: bb). */
  unit?: ChartUnit;
}) {
  const { data, isPending, isError, error } = useQuery(reportGraphQuery(query));
  const { prefs, set } = useGraphPrefs();
  const { checkpoints } = useWorkspace();
  const tournament = query.session_type === 'tournament';
  const lines = useMemo(() => graphLines(prefs, tournament), [prefs, tournament]);
  const placed = useMemo(() => (marks && data ? placeMarks(data.points, marks) : undefined), [marks, data]);

  const summary = useMemo(() => {
    const points = data?.points ?? [];
    const last = points.length ? points[points.length - 1] : null;
    if (!last) return null;
    const n = graphHands(data);
    if (!n) return null;
    return {
      hands: n,
      won: last.cumulative_bb,
      rate: (last.cumulative_bb / n) * 100,
      evRate: (last.cumulative_ev_bb / n) * 100,
      hasEv: last.cumulative_ev_bb !== last.cumulative_bb,
    };
  }, [data]);

  if (isPending) return <Skeleton className="m-2 w-auto rounded" style={{ height }} aria-busy />;
  if (isError) {
    return (
      <p role="alert" className="p-4 text-sm text-money-neg">
        {t('Failed to load graph')}{error instanceof Error ? `: ${error.message}` : ''}
      </p>
    );
  }
  if (!summary) return <p className="p-4 text-sm text-muted-foreground">{t('No hands match this page.')}</p>;

  const mixed = !tournament && data.currency === null;
  const shownUnit = tournament ? unit ?? graphUnit(prefs, true)
    : cashUnit(unit === 'bb' ? 'bb' : prefs.unit, data.currency);
  return (
    <div className="flex flex-col gap-1 p-2">
      {mixed && <p className="text-xs text-muted-foreground">{t('These hands use different currencies. Totals are shown in bb.')}</p>}
      <div className="flex justify-end">
        <GraphGear prefs={prefs} set={set} tournament={tournament} units={!mixed && !unit} />
      </div>
      <ResultsChart points={data.points} sessions={data.sessions} variance={data.variance} unit={shownUnit} lines={lines} checkpoints={checkpoints} band={band} height={height} marks={placed} onMark={onMark} activeMark={activeMark} markLabels={markLabels} />
      {footer && <div className="flex flex-wrap items-baseline gap-x-4 gap-y-0.5 px-2 text-xs text-muted-foreground">
        <span>{handCount(summary.hands)}</span>
        <span>
          {t('Won')} <span className={moneyClass(summary.won, 1)}>{signedBb(summary.won)}</span> bb
        </span>
        <span>
          <span className={moneyClass(summary.rate)}>{fixed(summary.rate, 2)}</span> bb/100
        </span>
        {summary.hasEv && (
          <span>
            <span className={moneyClass(summary.evRate)}>{fixed(summary.evRate, 2)}</span> EV bb/100
          </span>
        )}
      </div>}
    </div>
  );
}
