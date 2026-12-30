/**
 * The stat detail of the Stats tab: a side panel inside the tab (never a modal or a page chain)
 * with the shared StatPopup (its readable form: summary with units, wide 13x13, hands with headers)
 * and its "Without all-ins" second number on. The header names the stat as the grid does
 * (`gridName`), with what it counts under it. Picking a hand-value category, board, bet size, heat map class or Next
 * Actions row is reported with `onPick`; the tab shows those hands next to the panel, so the
 * range / list the pick came from stays visible and can be changed (shift-click, drag, another
 * row). "Explore this spot" puts the stat's spot into the global filter and opens Spots; the gear
 * menu has "Export As Json…".
 */
import { useQuery } from '@tanstack/react-query';
import { BookOpen, Compass, X } from 'lucide-react';
import StatPopup, { StatInfo } from '@/components/general/StatPopup';
import StatPageGear from '@/components/statistics/StatPageGear';
import { ReferenceBlock } from '@/components/statistics/ReferenceGauge';
import type { ReferenceVerdict } from '@/lib/statistics/reference-values';
import { Button } from '@/components/ui/button';
import { cellDetailQueryKey, getCellDetail } from '@/lib/api-general';
import type { GeneralFilterParams } from '@/lib/api-general';
import type { GeneralCellMeta } from '@/lib/h2n-layout';
import { HEAVY_QUERY } from '@/lib/query-policy';
import { labelDetailChain } from '@/lib/statistics/detail';
import { cellDefinitionLines, gridName } from '@/lib/statistics/definitions';
import type { Step } from '@/lib/reports/types';
import { pickChain, withCells, type StatPick } from '@/lib/modern/explore';
import { t } from '@/lib/i18n';
import StudyLink from '../training/StudyLink';

interface StatDetailPanelProps {
  cellId: string;
  meta: GeneralCellMeta;
  params: GeneralFilterParams;
  /** The current pick (highlighted in the popup), or null. */
  pick: StatPick | null;
  onPick: (pick: StatPick | null) => void;
  onClose: () => void;
  onAudit?: () => void;
  /** Put the spot (a stat chain, scope included) into the global filter and open Spots. */
  onExplore: (chain: Step[]) => void;
  /** "Export As Json…" of the header menu: the stat detail with the matrix's player and scope. */
  onExport: () => void;
  /** The stat against personal ranges, when they are on and the stat has one. */
  reference?: ReferenceVerdict | null;
  /** The number as the matrix writes it, labelled on the reference scale. */
  referenceShown?: string;
}

export default function StatDetailPanel({ cellId, meta, params, pick, onPick, onClose, onAudit, onExplore, onExport, reference, referenceShown = '' }: StatDetailPanelProps) {
  // Shares the cache entry StatPopup fetches: the stat's Reports chain for "Explore this spot"
  const detail = useQuery({
    queryKey: cellDetailQueryKey(cellId, params),
    queryFn: ({ signal }) => getCellDetail(cellId, params, signal),
    staleTime: Infinity,
    ...HEAVY_QUERY,
  });
  const statChain = detail.data?.chain ? labelDetailChain(detail.data.chain, meta) : null;
  const name = gridName(meta);
  const about = cellDefinitionLines(cellId);

  return (
    <aside
      aria-label={t('{title}: stat detail panel', { title: name })}
      className="flex h-full min-h-0 w-129 max-w-[55%] shrink-0 flex-col border-l border-border-subtle bg-surface-raised"
      onKeyDown={(e) => {
        // Escape closes the panel (keys from portalled menus inside it aren't in its DOM subtree)
        if (e.key !== 'Escape' || e.defaultPrevented || !e.currentTarget.contains(e.target as Node)) return;
        e.preventDefault();
        onClose();
      }}
    >
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-border-subtle px-2">
        {/* One name: the grid's row and column; Hand2Note's longer popup name is in the (i) */}
        <h2 className="flex min-w-0 items-center gap-1.5 px-2 text-sm font-medium text-foreground">
          <span className="truncate" title={name}>{name}</span>
          <StatInfo cellId={cellId} meta={meta} params={params} />
        </h2>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          {/* A class / Next Actions pick has its own, narrower "Explore this spot" over its hands */}
          {detail.isError || (pick && pickChain(pick)) ? null : (
            <Button
              variant="outline"
              size="sm"
              disabled={!statChain}
              onClick={() => statChain && onExplore(statChain)}
              title={t("Set the filter to this stat's spot and open Spots")}
            >
              <Compass aria-hidden />
              {t('Explore this spot')}
            </Button>
          )}
          {!pick && <StudyLink cellId={cellId} />}
          <StatPageGear onExport={onExport} />
          <Button
            variant="ghost"
            size="icon"
            className="size-8 text-muted-foreground hover:text-foreground"
            onClick={onClose}
            aria-label={t('Close stat detail')}
          >
            <X />
          </Button>
        </div>
      </div>

      {about.length > 0 && (
        <div className="shrink-0 space-y-1 px-4 pt-3 text-xs text-muted-foreground">
          {onAudit && (
            <Button variant="link" size="sm" className="float-right ml-2 px-0 text-xs" onClick={onAudit}
              title={t('See formulas and the hands behind each stat')}>
              <BookOpen aria-hidden />{t('Open Stats')}
            </Button>
          )}
          {about.map((line, i) => <p key={i} className={i === 0 ? 'text-foreground' : undefined}>{line}</p>)}
        </div>
      )}

      {reference && <ReferenceBlock verdict={reference} shown={referenceShown} />}

      <StatPopup
        embedded
        hideTitle
        readable
        noAllin
        cellId={cellId}
        meta={meta}
        params={params}
        selection={pick?.kind === 'cell' ? pick.selection : null}
        onSelect={(selection) => onPick(selection ? { kind: 'cell', selection } : null)}
        rangeCells={pick?.kind === 'range' ? pick.cells : []}
        onSelectRange={(cells, cellChain) => {
          onPick(cells.length > 0 ? { kind: 'range', cells, chain: withCells(labelDetailChain(cellChain, meta), cells) } : null);
        }}
      />
    </aside>
  );
}
