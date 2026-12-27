/**
 * Focus for tournament hands (contract: lib/tournaments/types.ts section 2; text and rules:
 * lib/tournaments/focus.ts). The checklist comes first (TournamentChecklist), then stack depth,
 * because bb/100 by stack and position is the reading that holds up on a small sample; money
 * follows, one block per currency, under the rules in the contract. The screen's notes wait in
 * tooltips. Reads the global filter and narrows it on a click; rendered by FocusScreen when the
 * session type is tournament.
 */
import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import EmptyState from '@/components/EmptyState';
import { useCompare } from '@/components/reports/compare-context';
import { Skeleton } from '@/components/ui/skeleton';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { tournamentFocusQuery } from '@/lib/tournaments/api';
import {
  DEFAULT_READING,
  HAND_WINNINGS_NOTE,
  MONEY_READINGS,
  NO_REFERENCE_NOTE,
  tournamentCompareNote,
  wholeTournamentNote,
  type MoneyReading,
} from '@/lib/tournaments/focus';
import type { TournamentGroupBy } from '@/lib/tournaments/types';
import { cn } from '@/lib/utils';
import { useModernFilter } from '../../filter/FilterContext';
import { FocusHint, FocusTitle } from '@/components/focus/FocusHeader';
import DepthSection from '@/components/focus/tournament/DepthSection';
import MoneyBlock from '@/components/focus/tournament/MoneyBlock';
import TournamentChecklist from './TournamentChecklist';
import { t } from '@/lib/i18n';

export default function TournamentFocus() {
  const { query, pushMany, clearEverything } = useModernFilter();
  const compareNote = tournamentCompareNote(useCompare());
  const focus = useQuery({ ...tournamentFocusQuery(query), placeholderData: keepPreviousData });
  const [reading, setReading] = useState<MoneyReading>(DEFAULT_READING);
  const [by, setBy] = useState<TournamentGroupBy>('format');

  if (focus.isPending) {
    return (
      <div className="flex flex-col gap-block" aria-busy>
        <FocusTitle />
        <Skeleton className="h-64 w-full rounded-card" />
        <Skeleton className="h-48 w-full rounded-card" />
      </div>
    );
  }
  if (focus.isError) {
    return (
      <p role="alert" className="text-sm text-money-neg">
        {t('Couldn\'t load the tournament numbers')}{focus.error instanceof Error ? `: ${focus.error.message}` : ''}
      </p>
    );
  }

  const data = focus.data;
  if (data.depth.hands === 0) {
    return query.chain.length === 0
      ? <EmptyState variant="no-data" message={t('No tournament hands yet')} />
      : <EmptyState variant="no-match" message={t('No tournament hands match this filter.')} onClearFilters={clearEverything} />;
  }
  const whole = wholeTournamentNote(query.chain);

  return (
    <div className={cn('flex h-full min-h-0 flex-col gap-block overflow-y-auto', focus.isPlaceholderData && 'opacity-60')}>
      <div className="flex items-center gap-2">
        <FocusTitle />
        <FocusHint label={t('Notes')} lines={[...(compareNote !== null ? [compareNote] : []), NO_REFERENCE_NOTE]} />
      </div>
      <TournamentChecklist />
      <DepthSection depth={data.depth} thresholds={data.thresholds} onOpen={pushMany} />
      {data.scope === 'hand_winnings'
        ? <FocusHint lines={[HAND_WINNINGS_NOTE]} className="self-start text-sm text-muted-foreground">{t('Money needs whole tournaments')}</FocusHint>
        : (
          <>
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="text-sm font-medium text-foreground">{t('Money')}</h2>
              <ToggleGroup
                type="single"
                variant="outline"
                size="sm"
                value={reading}
                onValueChange={(v) => { if (v) setReading(v as MoneyReading); }}
                aria-label={t('Which tournaments the money counts')}
              >
                {MONEY_READINGS.map((r) => <ToggleGroupItem key={r.value} value={r.value} title={r.hint}>{r.label}</ToggleGroupItem>)}
              </ToggleGroup>
              {whole !== null && <FocusHint label={t('Whole tournaments')} lines={[whole]} />}
            </div>
            {data.blocks.map((block) => (
              <MoneyBlock
                key={block.currency ?? 'not_stated'}
                block={block}
                rows={data.rows}
                reading={reading}
                depthHands={data.depth.hands}
                by={by}
                onBy={setBy}
                thresholds={data.thresholds}
                onOpen={pushMany}
              />
            ))}
          </>
        )}
    </div>
  );
}
