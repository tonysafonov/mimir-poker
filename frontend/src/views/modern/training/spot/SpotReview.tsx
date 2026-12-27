/**
 * One spot: its money against folding and the field's, frequencies next to the field's, the call price, hand groups
 * and the most expensive hands. Reads the spot's row from the tree where the filter's steps allow it
 * (spotAnchor); a spot further into the hand has no such row, so it shows what the report itself gives.
 *
 * A stat from the Focus checklist (a `row` step, spotRowKey) cuts across the tree's rows: its chances,
 * rate, field and EV come from the tree's overlap, and it has no money against folding, bars or call
 * price. The report behind the hand sections counts the hands where he took the action, not every
 * chance. Under a stat a hand section that fails is left out, since the figures still stand.
 */
import { t } from '@/lib/i18n';
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import EmptyState from '@/components/EmptyState';
import { Skeleton } from '@/components/ui/skeleton';
import { spotTreeOptions } from '@/lib/focus/api';
import { focusTreeRequest } from '@/lib/focus/rank';
import { grouped, handCount } from '@/lib/format';
import { targetOf } from '@/lib/players/target';
import { HAND_GROUP_LINES_READ } from '@/lib/reports/hand-groups';
import { handsListQuery, spotQuery } from '@/lib/reports/queries';
import { SPOT_SAMPLE_WORDS, spotSampleState } from '@/lib/spots/row';
import { useModernFilter } from '../../filter/FilterContext';
import CallPrice from './CallPrice';
import ExpensiveHands from './ExpensiveHands';
import Figures, { RowFigureStrip } from './Figures';
import FrequencyBars from './FrequencyBars';
import Hint from './Hint';
import { anchorNode, frequencyBars, openPrice, overlapOf, plainFigures, reviewFigures, rowFigures, spotAnchor, spotName, spotRowKey } from './model';
import SpotHandGroups from './SpotHandGroups';
import WorkButton from './WorkButton';

export default function SpotReview() {
  const { filter, query, sessionType, push, clear } = useModernFilter();
  const anchor = spotAnchor(filter.steps);
  const rowKey = spotRowKey(filter.steps);
  const readsTree = anchor !== null || rowKey !== null;
  const view = anchor?.view ?? 'start';

  const spot = useQuery(spotQuery(query));
  const tree = useQuery({
    ...spotTreeOptions('spot-review', focusTreeRequest(query, view, { dims: view === 'pot' ? ['pair'] : ['pos'], norm: anchor !== null && sessionType === 'cash' })),
    enabled: readsTree,
  });
  // The latest hands read the typical open: an order by loss would lean to the big ones
  const latest = useQuery({
    ...handsListQuery({ page: 1, per_page: HAND_GROUP_LINES_READ, sort: 'played_at', order: 'desc', chain: query.chain, ...targetOf(query) }),
    enabled: anchor?.key === 'open_raise' && sessionType === 'cash',
  });

  const node = tree.data && anchor ? anchorNode(tree.data, anchor) : null;
  const row = tree.data && rowKey !== null ? overlapOf(tree.data, rowKey) : null;
  const figures = useMemo(() => {
    if (tree.data && node) return reviewFigures(tree.data, node);
    const ev = spot.data?.stats.find((s) => s.id === 'ev_bb100');
    return plainFigures(ev?.value ?? null, spot.data?.hands ?? 0);
  }, [tree.data, node, spot.data]);
  const stat = useMemo(() => (tree.data && row ? rowFigures(tree.data, row) : null), [tree.data, row]);
  const bars = useMemo(() => (tree.data && node ? frequencyBars(tree.data, node) : []), [tree.data, node]);
  const price = useMemo(
    () => (tree.data && node && latest.data ? openPrice(tree.data, node, filter.steps, latest.data.hands) : null),
    [tree.data, node, filter.steps, latest.data],
  );

  if (spot.isPending || (readsTree && tree.isPending)) {
    return (
      <div className="flex max-w-6xl flex-col gap-block" aria-busy>
        <Skeleton className="h-8 w-80" />
        <Skeleton className="h-24 w-full rounded-card" />
        <Skeleton className="h-40 w-full rounded-card" />
      </div>
    );
  }

  if (spot.isError && !row) return <p role="alert" className="text-sm text-money-neg">{t("Couldn't load this spot.")}</p>;

  // Chances without a single case still have a rate and a field to show
  const hands = node?.hands ?? spot.data?.hands ?? 0;
  if (hands === 0 && !row) return <EmptyState variant="no-match" onClearFilters={clear} />;
  const sample = SPOT_SAMPLE_WORDS[spotSampleState(row?.opps ?? hands)];

  return (
    <div className="flex max-w-6xl flex-col gap-block">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-1 px-1">
        <h1 className="min-w-0 truncate text-lg font-medium text-foreground">{spotName(filter)}</h1>
        <Link to="/explore/hands" className="text-sm text-muted-foreground hover:text-foreground">{handCount(hands, grouped)}</Link>
        <Hint hint={sample.hint} className="text-xs text-muted-foreground">{sample.label}</Hint>
        <div className="ml-auto"><WorkButton /></div>
      </header>

      {stat ? <RowFigureStrip figures={stat} /> : <Figures figures={figures} />}
      {tree.isError && <p role="alert" className="px-1 text-xs text-money-neg">{t("Couldn't load the frequencies.")}</p>}

      {(bars.length > 0 || price) && (
        <div className="flex flex-wrap gap-3">
          {bars.length > 0 && <FrequencyBars bars={bars} />}
          {price && <CallPrice price={price} />}
        </div>
      )}

      {hands > 0 && (
        <>
          <SpotHandGroups query={query} steps={filter.steps} spotKind={spot.data?.kind} baseline={figures.baseline} hideOnError={rowKey !== null} onOpenGroup={push} />
          <ExpensiveHands query={query} hideOnError={rowKey !== null} />
        </>
      )}
    </div>
  );
}
