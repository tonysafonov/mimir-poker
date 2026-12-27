/**
 * The money of one currency, never added to another's. The order is the point: first how many
 * tournaments have a result, then what was played, and only then the money.
 */
import { useMemo } from 'react';
import type { Step } from '@/lib/reports/types';
import {
  currencyTitle,
  moneyFigures,
  resultsLine,
  selectionFigures,
  type MoneyReading,
} from '@/lib/tournaments/focus';
import type { CurrencyBlock, TournamentFocusThresholds, TournamentGroupBy, TournamentRow } from '@/lib/tournaments/types';
import FigureStrip from '@/components/focus/tournament/FigureStrip';
import MoneyBridge from '@/components/focus/tournament/MoneyBridge';
import RoiGroups from '@/components/focus/tournament/RoiGroups';
import { FocusHint } from '@/components/focus/FocusHeader';
import { t } from '@/lib/i18n';

export default function MoneyBlock({ block, rows, reading, depthHands, by, onBy, thresholds, onOpen }: {
  block: CurrencyBlock;
  rows: readonly TournamentRow[];
  reading: MoneyReading;
  /** The hands of the stack table above. */
  depthHands: number;
  by: TournamentGroupBy;
  onBy: (by: TournamentGroupBy) => void;
  thresholds: TournamentFocusThresholds;
  onOpen: (steps: Step[]) => void;
}) {
  const results = resultsLine(block.totals, reading);
  const selection = useMemo(() => selectionFigures(block), [block]);
  const money = useMemo(() => moneyFigures(block.totals, reading, block.currency, thresholds), [block, reading, thresholds]);

  return (
    <section aria-label={t('Money, {currency}', { currency: currencyTitle(block.currency) })} className="flex flex-col gap-block rounded-card border border-border bg-card p-gutter">
      <div className="flex flex-col gap-1">
        <h3 className="text-sm font-medium text-foreground">{currencyTitle(block.currency)}</h3>
        <FocusHint label={t('Results')} lines={[results.text]} className={results.missing ? 'text-foreground' : 'text-muted-foreground'}><span className="text-xs">{results.missing ? t('Results missing') : t('Results')}</span></FocusHint>
      </div>
      <FigureStrip figures={selection} label={t('What was played')} />
      <FigureStrip figures={money} label={t('Money')} />
      <RoiGroups block={block} by={by} onBy={onBy} reading={reading} thresholds={thresholds} onOpen={onOpen} />
      <MoneyBridge block={block} rows={rows} reading={reading} depthHands={depthHands} thresholds={thresholds} onOpen={onOpen} />
    </section>
  );
}
