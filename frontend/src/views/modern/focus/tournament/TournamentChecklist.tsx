/**
 * The checklist on tournament Focus (block: components/focus/FocusChecklist.tsx), cut by a stack
 * switch: the switch adds a `stack` step to the tree's request, and goes along to Spot Review so the
 * numbers there are the row's. A stack step in the filter decides the depth itself, so the switch
 * steps aside. Rows with no field read "--". No compare column: tournament Focus reads no comparison.
 */
import { useMemo, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useLocation } from 'react-router-dom';
import { FocusHint } from '@/components/focus/FocusHeader';
import FocusChecklist from '@/components/focus/FocusChecklist';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { spotTreeOptions } from '@/lib/focus/api';
import { FOCUS_STACKS, focusChecklist, stackSteps, type ChecklistRow, type FocusStack } from '@/lib/focus/checklist';
import { focusBlockers, focusNotes, focusTreeRequest, openSteps, type FocusReturn } from '@/lib/focus/rank';
import { SPOT_REVIEW_PATH } from '@/lib/screens';
import { cn } from '@/lib/utils';
import { useFilterNavigate, useModernFilter } from '../../filter/FilterContext';
import { st, t } from '@/lib/i18n';

export default function TournamentChecklist() {
  const { filter, query, openSpot } = useModernFilter();
  const navigate = useFilterNavigate();
  const opened = useLocation().state as FocusReturn | null;
  const [picked, setPicked] = useState<FocusStack>(opened?.focus_stack ?? 'all');

  const ownStack = filter.steps.some((s) => s.k === 'stack');
  const stack = ownStack ? 'all' : picked;
  const steps = stackSteps(stack);
  const blockers = focusBlockers(query.chain);
  const reads = blockers.length === 0;

  // The checklist reads only the overlaps, so the tree needs no level
  const request = focusTreeRequest({ ...query, chain: [...query.chain, ...steps] }, 'start', { dims: [] });
  const tree = useQuery({ ...spotTreeOptions('checklist', request), placeholderData: keepPreviousData, enabled: reads });
  const groups = useMemo(() => (tree.data ? focusChecklist(tree.data) : []), [tree.data]);

  if (!reads) return <p className="text-sm text-muted-foreground">{t('Checklist needs whole hands. In the filter: {steps}', { steps: blockers.join(', ') })}</p>;

  const open = (row: ChecklistRow) => {
    const back: FocusReturn = { focus_steps: filter.steps, focus_stack: stack };
    openSpot({ steps: openSteps(filter, [...steps, ...row.steps]) });
    navigate(SPOT_REVIEW_PATH, { state: back });
  };

  const notes = tree.data ? focusNotes(tree.data) : [];

  return (
    <section aria-label={t('Checklist')} className="flex max-w-4xl shrink-0 flex-col gap-2" aria-busy={tree.isPlaceholderData}>
      {(!ownStack || notes.length > 0) && (
        <div className="flex items-center gap-2">
          {!ownStack && (
            <>
              <ToggleGroup
                type="single"
                variant="outline"
                size="sm"
                value={stack}
                onValueChange={(v) => { if (v) setPicked(v as FocusStack); }}
                aria-label={t('Stack in big blinds')}
              >
                {FOCUS_STACKS.map((s) => <ToggleGroupItem key={s.value} value={s.value}>{st(s.label)}</ToggleGroupItem>)}
              </ToggleGroup>
              <span className="text-xs text-muted-foreground">bb</span>
            </>
          )}
          {notes.length > 0 && <FocusHint label={t('Checklist notes')} lines={notes} />}
        </div>
      )}
      {tree.isPending && <Skeleton className="h-64 w-full rounded-card" />}
      {tree.isError && !tree.data && (
        <div role="alert" className="flex flex-col items-start gap-2">
          <p className="text-sm text-money-neg">{t('Checklist could not load')}{tree.error instanceof Error ? `: ${tree.error.message}` : ''}</p>
          <Button variant="outline" size="sm" onClick={() => void tree.refetch()}>{t('Try again')}</Button>
        </div>
      )}
      {tree.data && groups.length === 0 && <p className="text-sm text-muted-foreground">{t('No hands')}</p>}
      {groups.length > 0 && (
        <div className={cn(tree.isPlaceholderData && 'opacity-60')}>
          <FocusChecklist groups={groups} onOpen={open} />
        </div>
      )}
    </section>
  );
}
