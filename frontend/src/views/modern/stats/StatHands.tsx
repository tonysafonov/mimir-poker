/**
 * Hands of a pick in the stat detail (a category / board / bet size, heat map classes, a Next
 * Actions row). They take the matrix's place while the stat detail panel stays open next to them, so the
 * pick can be changed there; Back returns to the matrix. (No Escape here: the hand list uses it
 * to close its docked hand panel.)
 */
import { hasTarget, targetOf } from '@/lib/players/target';
import { ArrowLeft, ChevronRight, Compass } from 'lucide-react';
import GeneralHandList from '@/components/general/GeneralHandList';
import HandExplorer from '@/components/hands/HandExplorer';
import { COMPACT_HIDDEN_COLUMNS } from '@/lib/hands/hand-columns';
import { Button } from '@/components/ui/button';
import type { GeneralFilterParams } from '@/lib/api-general';
import type { Step } from '@/lib/reports/types';
import { handsFilterOf } from '@/lib/statistics/detail';
import { pickChain, pickLabel, type StatPick } from '@/lib/modern/explore';
import { st, t } from '@/lib/i18n';

interface StatHandsProps {
  cellId: string;
  statTitle: string;
  params: GeneralFilterParams;
  pick: StatPick;
  onBack: () => void;
  onExplore: (chain: Step[]) => void;
}

export default function StatHands({ cellId, statTitle, params, pick, onBack, onExplore }: StatHandsProps) {
  const label = pickLabel(pick);
  const chain = pickChain(pick);

  return (
    <section
      aria-label={t('Hands: {stat}, {label}', { stat: statTitle, label: st(label) })}
      className="flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <div className="flex h-11 shrink-0 items-center gap-1 border-b border-border-subtle px-2">
        <Button variant="ghost" size="sm" className="shrink-0 text-muted-foreground hover:text-foreground" onClick={onBack}>
          <ArrowLeft aria-hidden />
          {t('Matrix')}
        </Button>
        <span className="min-w-0 truncate text-sm text-muted-foreground">{statTitle}</span>
        <ChevronRight aria-hidden className="size-4 shrink-0 text-subtle-foreground" />
        <span className="inline-flex h-6 min-w-0 items-center rounded-pill bg-muted px-2 text-xs text-foreground">
          <span className="truncate">{st(label)}</span>
        </span>
        {chain && (
          <Button
            variant="outline"
            size="sm"
            className="ml-auto shrink-0"
            onClick={() => onExplore(chain)}
            title={t('Set the filter to this spot and open Spots')}
          >
            <Compass aria-hidden />
            {t('Explore this spot')}
          </Button>
        )}
      </div>

      {pick.kind === 'cell' ? (
        <div className="flex min-h-0 flex-1 flex-col pt-1">
          <GeneralHandList
            cellId={cellId}
            params={params}
            filter={handsFilterOf(pick.selection)}
            header="card"
          />
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto px-3 pt-2 pb-3">
          <HandExplorer
            chain={pick.chain}
            hideFilters
            fixedParams={hasTarget(params) || params.session_type === 'tournament' ? targetOf(params) : undefined}
            defaultHiddenColumns={COMPACT_HIDDEN_COLUMNS}
            gridMaxHeight="calc(var(--app-h) - 18rem)"
            emptyMessage={t('No hands in this spot')}
          />
        </div>
      )}
    </section>
  );
}
