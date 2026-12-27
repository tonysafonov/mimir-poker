/** No spot in the filter: the top spots of the filter's hands, as Focus ranks them. Picking one opens it here. */
import { t } from '@/lib/i18n';
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import EmptyState from '@/components/EmptyState';
import { ListCard, ListSkeleton } from '@/components/focus/SpotList';
import { SpotRow, SpotRowHeader } from '@/components/spots/SpotRow';
import { Button } from '@/components/ui/button';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { spotTreeOptions } from '@/lib/focus/api';
import { focusStartRequest, focusTreeRequest, openSteps, rankFocus } from '@/lib/focus/rank';
import { NO_HERO_MESSAGE, noHeroYet } from '@/lib/import-ui';
import { hasTarget } from '@/lib/players/target';
import { spotRowColumns, spotRowFromNode } from '@/lib/spots/row';
import type { Step } from '@/lib/reports/types';
import { useModernFilter } from '../../filter/FilterContext';
import { SPOT_PICK_SIZE } from './model';

export interface PickedSpot {
  name: string;
  steps: Step[];
}

/** `onPick`: use the spot here instead of opening it in the filter (Practice). */
export default function SpotPicker({ actionLabel = t('Review'), onPick }: { actionLabel?: string; onPick?: (spot: PickedSpot) => void }) {
  const { filter, query, openSpot, clearEverything } = useModernFilter();
  const { activeWorkspace } = useWorkspace();
  const start = useQuery(spotTreeOptions('start', focusStartRequest(query)));
  const pot = useQuery(spotTreeOptions('pot', focusTreeRequest(query, 'pot')));
  const spots = useMemo(() => {
    const plan = rankFocus([start.data, pot.data]);
    return [...plan.work, ...plan.rest].slice(0, SPOT_PICK_SIZE);
  }, [start.data, pot.data]);

  if (start.isPending || pot.isPending) return <ListSkeleton rows={SPOT_PICK_SIZE} />;
  if (!start.data) {
    return <p role="alert" className="text-sm text-money-neg">{t("Couldn't load the spots.")}</p>;
  }
  if (start.data.total_hands === 0) {
    const unfiltered = query.chain.length === 0 && !hasTarget(query);
    if (unfiltered && noHeroYet(activeWorkspace)) return <EmptyState variant="no-match" message={NO_HERO_MESSAGE} />;
    return unfiltered ? <EmptyState variant="no-data" /> : <EmptyState variant="no-match" onClearFilters={clearEverything} />;
  }

  const rows = spots.map((s) => spotRowFromNode(s.node, { vs_fold: s.vs_fold }));
  const columns = spotRowColumns(rows, true);
  return (
    <section aria-label={t('Pick a spot')} className="flex max-w-6xl flex-col gap-1">
      <h1 className="px-1 text-sm font-medium text-foreground">{t('Pick a spot')}</h1>
      {spots.length === 0 ? <p className="px-1 text-sm text-muted-foreground">{t('No spot with enough hands yet.')}</p> : (
        <ListCard>
          <SpotRowHeader columns={columns} />
          <ul>
            {spots.map((spot, i) => (
              <li key={`${spot.view}:${spot.node.id}`}>
                <SpotRow
                  row={rows[i]}
                  columns={columns}
                  action={<Button variant="outline" size="sm" onClick={() => (onPick ? onPick({ name: rows[i].name, steps: [...spot.steps] }) : openSpot({ steps: openSteps(filter, spot.steps) }))}>{actionLabel}</Button>}
                />
              </li>
            ))}
          </ul>
        </ListCard>
      )}
    </section>
  );
}
