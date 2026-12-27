/**
 * The spot's preflop hand groups in one small table, from the Preflop Hand Categories rows: hands,
 * how often he called and raised (when the spot ends on what he faced), and EV, red under folding.
 * A row narrows the filter. HandGroupReport on the Spots tab has the full view.
 */
import { t } from '@/lib/i18n';
import { useMemo } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { formatHands, grouped, pct } from '@/lib/format';
import { formatReportValue } from '@/lib/reports/format-value';
import { HAND_GROUP_MIN_HANDS, decisionSteps, handGroups, narrowedGroupStep, type HandGroup } from '@/lib/reports/hand-groups';
import { splitQuery } from '@/lib/reports/queries';
import { stepLabel } from '@/lib/reports/steps';
import type { ReportQuery, SpotKind, Step } from '@/lib/reports/types';
import { cn } from '@/lib/utils';
import Hint, { SectionTitle } from './Hint';
import { handsByKey, worseThanFolding } from './model';

export default function SpotHandGroups({ query, steps, spotKind, baseline, hideOnError = false, onOpenGroup }: {
  query: ReportQuery;
  /** The filter's steps. */
  steps: readonly Step[];
  spotKind: SpotKind | undefined;
  /** Fold all, bb/100; null = none. */
  baseline: number | null;
  /** Leave the section out instead of saying it failed. */
  hideOnError?: boolean;
  onOpenGroup: (step: Step) => void;
}) {
  const split = useQuery(splitQuery('preflop_category', query));
  const decisions = decisionSteps(query.chain, spotKind);
  const picked = useQueries({
    queries: decisions.map((step) => splitQuery('preflop_category', { ...query, chain: [...query.chain, step] })),
  });
  const groups = useMemo(() => handGroups(split.data?.rows ?? [], spotKind), [split.data, spotKind]);
  const listed = [...groups.above, ...groups.below, ...groups.unrated];
  const shares = picked.map((p) => handsByKey(p.data?.rows));

  const share = (counts: Map<string, number>, group: HandGroup, loaded: boolean) => (loaded ? pct(((counts.get(group.key) ?? 0) / group.hands) * 100, 0) : '--');

  if (split.isError && hideOnError) return null;

  return (
    <section aria-label={t('Hand groups')} className="flex flex-col gap-1">
      <SectionTitle title={t('Hand groups')} hint={t('Known hole cards. Red: worse than folding. A row narrows the filter.')} />
      {split.isError && <p role="alert" className="px-1 text-sm text-money-neg">{t("Couldn't load the hand groups.")}</p>}
      {split.isPending && (
        <div className="flex flex-col gap-1" aria-busy>
          {Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-row-report w-full" />)}
        </div>
      )}
      {split.data && split.data.rows.length === 0 && <p className="px-1 text-sm text-muted-foreground">{t('No known hole cards.')}</p>}
      {listed.length > 0 && (
        <div className="brand-panel">
          <Table aria-label={t('Hand groups')}>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>{t('Group')}</TableHead>
                <TableHead className="text-right">{t('Hands')}</TableHead>
                {decisions.map((step) => <TableHead key={stepLabel(step)} className="text-right">{stepLabel(step)}</TableHead>)}
                <TableHead className="text-right">EV bb/100</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {listed.map((group) => (
                <TableRow key={group.key} className="cursor-pointer" onClick={() => onOpenGroup(narrowedGroupStep(steps, group.step))}>
                  <TableCell className="whitespace-normal">
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); onOpenGroup(narrowedGroupStep(steps, group.step)); }}
                      className="flex items-baseline gap-2 rounded-control text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span className="text-cell text-foreground">{group.name}</span>
                      {group.caption !== group.name && <span className="text-label text-muted-foreground">{group.caption}</span>}
                    </button>
                  </TableCell>
                  <TableCell className="text-right">{formatHands(group.hands)}</TableCell>
                  {decisions.map((step, i) => (
                    <TableCell key={stepLabel(step)} className="text-right text-muted-foreground">{share(shares[i], group, picked[i].data !== undefined)}</TableCell>
                  ))}
                  <TableCell className={cn('text-right', worseThanFolding(group, groups, baseline) ? 'text-money-neg' : 'text-foreground')}>
                    {formatReportValue(group.ev_bb100, 'bb100', group.hands)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {groups.hidden.groups > 0 && (
        <p className="px-1 text-xs text-muted-foreground">
          <Hint hint={t('Under {n} hands.', { n: grouped(HAND_GROUP_MIN_HANDS) })}>{t('{n} small left out', { n: grouped(groups.hidden.groups) })}</Hint>
        </p>
      )}
    </section>
  );
}
