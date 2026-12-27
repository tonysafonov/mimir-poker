import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Info } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cellNextActionsQueryKey, getCellNextActions } from '@/lib/api-general';
import type { GeneralFilterParams, NextActionRow } from '@/lib/api-general';
import { HEADER_CELL, POPUP_TABLE_HEADER, formatRatio, wrapSlashes } from '@/lib/general-notation';
import { HEAVY_QUERY } from '@/lib/query-policy';
import { cn } from '@/lib/utils';
import { ApPerCase, NextGroup } from './BoardsTab';
import { SampleMark } from './SampleMark';
import { st, t } from '@/lib/i18n';

// Next Action | Value | Action Profit | arrow | Hero Next Fold/Call/Raise | Hero Next Bet/Check.
// Fits the stat detail's ~480px pane (the headers wrap); a wider pane gives the room to the action name.
const COLUMNS = 'minmax(0, 1fr) 40px 64px 14px 104px 76px';

function InfoTip({ text }: { text: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          tabIndex={0}
          aria-label={text}
          className="inline-flex shrink-0 cursor-help rounded-pill text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary"
          onClick={(e) => e.stopPropagation()}
        >
          <Info className="size-3" />
        </span>
      </TooltipTrigger>
      <TooltipContent side="top">{text}</TooltipContent>
    </Tooltip>
  );
}

interface NextActionsTabProps {
  cellId: string;
  params: GeneralFilterParams;
  /** The selected row (`NextActionRow.id`), or null. */
  selectedId: number | null;
  onSelectRow: (row: NextActionRow) => void;
}

/**
 * Next Actions tab of the stat popup, as Hand2Note 4.1.261 shows it: one row per
 * first relevant action after the stat's measured action ("Preflop: All Villains Fold",
 * "Flop: Villain Call" (i) "Includes multiple calls", "Flop: Villain Raise", ...), its Value
 * (taken where possible), the Action Profit, bb/hand of those cases and the hero's next
 * Fold/Call/Raise and Bet/Check after it. A row opens its hands. Nothing follows a fold stat's
 * case: the header alone (Hand2Note draws the empty grid).
 */
export default function NextActionsTab({ cellId, params, selectedId, onSelectRow }: NextActionsTabProps) {
  const { data, isPending, isError, error } = useQuery({
    queryKey: cellNextActionsQueryKey(cellId, params),
    queryFn: ({ signal }) => getCellNextActions(cellId, params, signal),
    staleTime: Infinity, // like the detail: the data only changes on import / rebuild (invalidated there)
    ...HEAVY_QUERY,
  });

  return (
    <div role="group" aria-label={t('Next actions')} className="pb-2">
      <div
        className={cn('grid items-center gap-x-1 px-4 py-1 text-sm', POPUP_TABLE_HEADER)}
        style={{ gridTemplateColumns: COLUMNS, minHeight: 41 }}
      >
        <span className={HEADER_CELL}>{t('Next Action')}</span>
        <span className={HEADER_CELL}>{t('Value')}</span>
        <span className="flex min-w-0 items-center gap-1">
          <span className={HEADER_CELL}>Action Profit, bb/hand</span>
          <InfoTip text={t('Average action profit of the next villain action.')} />
        </span>
        <span aria-hidden />
        <span className={HEADER_CELL}>{wrapSlashes(t('Hero Next Fold/Call/Raise'))}</span>
        <span className={HEADER_CELL}>{wrapSlashes(t('Hero Next Bet/Check'))}</span>
      </div>
      {isPending ? (
        <p className="px-4 py-2 text-sm text-muted-foreground">{t('Loading…')}</p>
      ) : isError ? (
        <p className="px-4 py-2 text-sm text-muted-foreground">{(error as Error)?.message ?? t('Could not load the next actions.')}</p>
      ) : (
        <div className="pt-2">
          {data.rows.map((row) => {
            const value = formatRatio(row.value);
            const selected = selectedId === row.id;
            const { next } = row;
            return (
              <div
                key={row.id}
                onClick={() => onSelectRow(row)}
                className={cn(
                  'grid h-row-dense w-full cursor-pointer items-center gap-x-1 px-4 text-sm leading-4.5 text-foreground',
                  selected ? 'bg-selection' : 'hover:bg-overlay-hover',
                )}
                style={{ gridTemplateColumns: COLUMNS }}
              >
                <span className="flex min-w-0 items-center gap-1">
                  <button
                    type="button"
                    aria-pressed={selected}
                    aria-label={t('{label}: {freq}{pct}, {cases} of {opps}', { label: st(row.label), freq: value.text, pct: value.text === '--' ? '' : '%', cases: row.value.cases, opps: row.value.opps })}
                    title={st(row.label)}
                    className="min-w-0 cursor-pointer truncate rounded-cell text-left outline-none focus-visible:ring-2 focus-visible:ring-primary"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectRow(row);
                    }}
                  >
                    {st(row.label)}
                  </button>
                  {row.action === 'call' && <InfoTip text={t('Includes multiple calls')} />}
                </span>
                <span aria-hidden className="flex items-end gap-1">
                  <span className={value.opacity < 1 ? 'text-subtle-foreground' : undefined}>{value.text}</span>
                  <SampleMark text={value.sampleText} />
                </span>
                <span className="text-right">
                  <ApPerCase value={row.ap.value} cases={row.ap.sample} />
                </span>
                <ArrowRight aria-hidden className="size-3.5 text-subtle-foreground" />
                <span><NextGroup items={[next.fold, next.call, next.raise]} /></span>
                <span><NextGroup items={[next.bet, next.check]} /></span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
