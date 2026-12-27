/**
 * Cash Focus answers one question, how the player plays against the field: the money against the
 * field on one line, the spots where it is won and lost (components/focus/FieldMoneyTable.tsx, model
 * lib/focus/field-money.ts), then the checklist of standard spots (components/focus/FocusChecklist.tsx,
 * model lib/focus/checklist.ts). Everything comes from the `start` spot tree over the filter's plain
 * steps. Without a norm the line is the win rate alone and the money table is left out.
 *
 * Requests, one `queryKeys.focus` part each: `start`, and `compare-start` for a comparison over
 * other hands.
 */
import { useMemo } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { FolderUp } from 'lucide-react';
import EmptyState from '@/components/EmptyState';
import FieldMoneyTable from '@/components/focus/FieldMoneyTable';
import FocusChecklist from '@/components/focus/FocusChecklist';
import { useCompare } from '@/components/reports/compare-context';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useImport } from '@/contexts/ImportContext';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { spotTreeOptions } from '@/lib/focus/api';
import { checklistCompareNote, focusChecklist } from '@/lib/focus/checklist';
import { fieldMoney, fieldMoneyLine } from '@/lib/focus/field-money';
import { FOCUS_MIN_DECISIONS, SPOTS_PATH, answerOf, focusBlockers, focusNotes, focusStartRequest, focusTreeRequest, openSteps, type FocusReturn } from '@/lib/focus/rank';
import type { SpotTreeResponse } from '@/lib/focus/types';
import { grouped, handCount, moneyClass, toneClass } from '@/lib/format';
import { NO_HERO_MESSAGE, noHeroYet } from '@/lib/import-ui';
import { plainChain } from '@/lib/modern/compare';
import type { Step } from '@/lib/reports/types';
import { hasTarget } from '@/lib/players/target';
import { SPOT_REVIEW_PATH } from '@/lib/screens';
import { SPOT_EARLY_HANDS, type SpotFigureTone } from '@/lib/spots/row';
import { cn } from '@/lib/utils';
import { useFilterNavigate, useModernFilter } from '../../filter/FilterContext';
import { FocusHint, FocusTitle } from '@/components/focus/FocusHeader';
import { st, t } from '@/lib/i18n';

function figureClass(tone: SpotFigureTone): string {
  if (tone === 'plain') return 'text-foreground';
  return tone === 'subtle' ? 'text-subtle-foreground' : toneClass(tone);
}

function FirstRun({ hands, onImport }: { hands: number; onImport: () => void }) {
  return (
    <div className="flex items-center gap-3 text-sm text-muted-foreground">
      <span>{t('{hands}. Gaps start at {count} chances.', { hands: handCount(hands, grouped), count: grouped(FOCUS_MIN_DECISIONS) })}</span>
      <Button variant="outline" size="sm" onClick={onImport}>
        <FolderUp className="size-3.5" aria-hidden />
        {t('Import Hands')}
      </Button>
    </div>
  );
}

/** In place of the screen when the filter points at one decision: the trees read other hands. */
function NotWholeHands({ blockers, onClear, onSpots }: { blockers: readonly string[]; onClear: () => void; onSpots: () => void }) {
  return (
    <div className="flex max-w-2xl flex-col items-start gap-2 brand-panel p-gutter">
      <p className="text-base text-foreground">{t('Focus reads whole hands')}</p>
      <p className="text-sm text-muted-foreground">{t('In the filter: {steps}', { steps: blockers.join(', ') })}</p>
      <div className="mt-1 flex flex-wrap gap-2">
        <Button size="sm" onClick={onClear}>{t('Show all hands')}</Button>
        <Button variant="outline" size="sm" onClick={onSpots}>{t('Open Spots')}</Button>
      </div>
    </div>
  );
}

/** The one line under the title; what explains it waits in its tooltip. */
function AnswerLine({ tree, notes }: { tree: SpotTreeResponse; notes: readonly string[] }) {
  const answer = answerOf(tree);
  const money = fieldMoneyLine(tree);
  const lines = [
    ...(money?.details ?? []),
    answer.headline,
    answer.detail,
    t('bb/100: {value}', { value: answer.bb100.text }),
    ...(answer.luck ? [answer.luck] : []),
    ...notes,
  ];
  if (money) {
    return (
      <FocusHint lines={lines} className="text-sm text-muted-foreground">
        <span>{t('You')}</span>
        <span className={cn('font-medium', figureClass(answer.ev.tone))}>{money.you}</span>
        <span aria-hidden>·</span>
        <span>{st(money.name)}</span>
        <span className="font-medium text-foreground">{money.norm}</span>
        <span aria-hidden>·</span>
        <span className="sr-only">{t('Gap')}</span>
        <span className={cn('font-medium', money.gap.clear ? moneyClass(money.gap.value) : 'text-foreground')}>{money.gap_text}</span>
        <span aria-hidden>·</span>
        <span>{answer.hands}</span>
      </FocusHint>
    );
  }
  return (
    <FocusHint lines={lines} className="text-sm text-muted-foreground">
      <span>EV bb/100</span>
      <span className={cn('font-medium', figureClass(answer.ev.tone))}>{answer.ev.text}</span>
      {answer.ev.band !== null && <span>{answer.ev.band}</span>}
      <span aria-hidden>·</span>
      <span>{answer.hands}</span>
    </FocusHint>
  );
}

export default function CashFocus() {
  const { filter, query, openSpot, clear, clearEverything } = useModernFilter();
  const navigate = useFilterNavigate();
  const { openImport } = useImport();
  const { activeWorkspace } = useWorkspace();
  const compare = useCompare();

  const blockers = focusBlockers(query.chain);
  const reads = blockers.length === 0;
  const baseline = compare?.target ? compare.baseline : null;
  const compared = baseline !== null && reads;

  const start = useQuery({ ...spotTreeOptions('start', focusStartRequest(query)), placeholderData: keepPreviousData, enabled: reads });
  const other = useQuery({ ...spotTreeOptions('compare-start', focusTreeRequest(baseline ?? query, 'start', { field: false })), enabled: compared });

  const tree = start.data;
  const groups = useMemo(() => (tree ? focusChecklist(tree, compared ? other.data : undefined) : []), [tree, compared, other.data]);
  const money = useMemo(() => (tree ? fieldMoney(tree) : null), [tree]);

  if (!reads) return <NotWholeHands blockers={blockers} onClear={clear} onSpots={() => navigate(SPOTS_PATH)} />;
  if (start.isPending) {
    return (
      <div className="flex flex-col gap-block" aria-busy>
        <FocusTitle />
        <Skeleton className="h-64 w-full max-w-4xl rounded-card" />
      </div>
    );
  }
  if (!tree) {
    return (
      <div role="alert" className="flex flex-col items-start gap-2">
        <p className="text-sm text-money-neg">{t('Focus could not load')}{start.error instanceof Error ? `: ${start.error.message}` : ''}</p>
        <Button variant="outline" size="sm" onClick={() => void start.refetch()}>{t('Try again')}</Button>
      </div>
    );
  }
  if (tree.total_hands === 0) {
    const unfiltered = plainChain(query.chain).length === 0 && !hasTarget(query);
    if (unfiltered && noHeroYet(activeWorkspace)) return <EmptyState variant="no-match" message={NO_HERO_MESSAGE} />;
    if (unfiltered) return <EmptyState variant="no-data" />;
    return (
      <>
        {tree.unstored_hands > 0 && <p className="px-1 text-xs text-muted-foreground">{t('{hands} not sorted into spots until the rebuild ends.', { hands: handCount(tree.unstored_hands, grouped) })}</p>}
        <EmptyState variant="no-match" onClearFilters={clearEverything} />
      </>
    );
  }

  const open = (row: { steps: readonly Step[] }) => {
    const back: FocusReturn = { focus_steps: filter.steps };
    openSpot({ steps: openSteps(filter, row.steps) });
    navigate(SPOT_REVIEW_PATH, { state: back });
  };

  const compareNote = checklistCompareNote(compare);
  const notes = [...focusNotes(tree), ...(compareNote ? [compareNote] : [])];

  return (
    <div className="flex max-w-4xl flex-col gap-block" aria-busy={start.isPlaceholderData}>
      <div className="flex flex-col items-start gap-1">
        <FocusTitle />
        <AnswerLine tree={tree} notes={notes} />
      </div>

      {other.error && compare && <p role="alert" className="text-xs text-money-neg">{t('Couldn\'t load {name}.', { name: compare.source.name })} {other.error.message}</p>}

      {money && (
        <section aria-label={st(money.title)} className="flex flex-col gap-2">
          <h2 className="text-sm font-medium text-foreground">{st(money.title)}</h2>
          <FieldMoneyTable money={money} onOpen={open} />
        </section>
      )}

      {groups.length > 0 && (
        <section aria-label={t('Frequencies vs the field')} className="flex flex-col gap-2">
          <h2 className="text-sm font-medium text-foreground">{t('Frequencies vs the field')}</h2>
          <FocusChecklist groups={groups} compareName={compared ? compare?.source.name ?? null : null} onOpen={open} />
        </section>
      )}

      {tree.total_hands < SPOT_EARLY_HANDS && <FirstRun hands={tree.total_hands} onImport={() => openImport()} />}

      <div><Button variant="ghost" size="sm" onClick={() => navigate(SPOTS_PATH)}>{t('All spots')}</Button></div>
    </div>
  );
}
