/**
 * Why bb/100 and money can disagree, for one currency: the path from bb/100 through bb and chips
 * to net won, bb/100 by result, then every tournament with the same steps left to right. A
 * tournament without a result stays listed in either reading, and says so instead of showing a loss.
 */
import { useCallback, useMemo } from 'react';
import { createDataGridColumns, DataGrid } from '@/components/ui/data-grid';
import type { Step } from '@/lib/reports/types';
import {
  BRIDGE_NOTE,
  bridgeDisagreement,
  bridgeFigures,
  bridgeSample,
  focusToneClass,
  resultRowViews,
  tournamentRowViews,
  type MoneyReading,
  type TournamentRowView,
} from '@/lib/tournaments/focus';
import type { CurrencyBlock, TournamentFocusThresholds, TournamentRow } from '@/lib/tournaments/types';
import { cn } from '@/lib/utils';
import FigureStrip from '@/components/focus/tournament/FigureStrip';
import { FocusHint } from '@/components/focus/FocusHeader';
import { t } from '@/lib/i18n';

const LIST_HEIGHT = 320;

const col = createDataGridColumns<TournamentRowView>();
const FIXED_ORDER = { enableSorting: false } as const;

const COLUMNS = col.columns([
  col.accessor('name', {
    ...FIXED_ORDER, id: 'name', header: t('Tournament'), size: 240,
    cell: (i) => <span title={i.getValue()}>{i.getValue()}</span>,
  }),
  col.accessor('date', { ...FIXED_ORDER, id: 'date', header: t('First hand'), size: 96 }),
  col.accessor('price', { ...FIXED_ORDER, id: 'price', header: t('Price'), size: 76, meta: { numeric: true } }),
  col.accessor('hands', { ...FIXED_ORDER, id: 'hands', header: t('Hands'), size: 64, meta: { numeric: true } }),
  col.accessor('bb', {
    ...FIXED_ORDER, id: 'bb', header: 'bb', size: 72, meta: { numeric: true },
    cell: (i) => <span className={focusToneClass(i.row.original.bbTone)}>{i.getValue()}</span>,
  }),
  col.accessor('evBb', { ...FIXED_ORDER, id: 'ev_bb', header: 'EV bb', size: 72, meta: { numeric: true } }),
  col.accessor('chips', { ...FIXED_ORDER, id: 'chips', header: t('Chips'), size: 88, meta: { numeric: true } }),
  col.accessor('place', { ...FIXED_ORDER, id: 'place', header: t('Place'), size: 104, meta: { numeric: true } }),
  col.accessor('reentries', { ...FIXED_ORDER, id: 'reentries', header: t('Re-entries'), size: 80, meta: { numeric: true } }),
  col.accessor('received', { ...FIXED_ORDER, id: 'received', header: t('Received'), size: 88, meta: { numeric: true } }),
  col.accessor('net', {
    ...FIXED_ORDER, id: 'net', header: t('Net won'), size: 112, meta: { numeric: true },
    cell: (i) => <span className={focusToneClass(i.row.original.netTone)} title={i.row.original.source}>{i.getValue()}</span>,
  }),
]);

const rowId = (row: TournamentRowView) => row.id;

export default function MoneyBridge({ block, rows, reading, depthHands, thresholds, onOpen }: {
  block: CurrencyBlock;
  rows: readonly TournamentRow[];
  reading: MoneyReading;
  /** The hands of the stack table above. */
  depthHands: number;
  thresholds: TournamentFocusThresholds;
  onOpen: (steps: Step[]) => void;
}) {
  const figures = useMemo(() => bridgeFigures(block.totals, reading, block.currency, thresholds), [block, reading, thresholds]);
  const byResult = useMemo(() => resultRowViews(block, thresholds), [block, thresholds]);
  const list = useMemo(() => tournamentRowViews(rows, block.currency), [rows, block.currency]);
  const open = useCallback((row: TournamentRowView) => { if (row.filter) onOpen(row.filter); }, [onOpen]);
  const disagreement = bridgeDisagreement(block.totals[reading]);
  const sample = bridgeSample(block.totals[reading], depthHands);

  return (
    <div className="flex flex-col gap-2">
      <h4 className="text-xs font-medium text-foreground">{t('From bb/100 to money')}</h4>
      {sample !== null && <p className="text-xs text-muted-foreground">{sample}</p>}
      <FigureStrip figures={figures} label={t('From bb/100 to money')} />
      <FocusHint label={t('Notes')} lines={disagreement !== null ? [disagreement, BRIDGE_NOTE] : [BRIDGE_NOTE]} />
      {byResult.length > 0 && (
        <ul aria-label={t('bb/100 by result')} className="flex flex-wrap items-start gap-x-6 gap-y-2">
          {byResult.map((r) => {
            const { filter } = r;
            const body = (
              <>
                <span className="text-label text-muted-foreground">{r.label} · {r.tournaments}</span>
                <span className={cn('text-sm font-medium', focusToneClass(r.tone))}>{r.bb100}</span>
                <span className="text-2xs text-muted-foreground">EV {r.ev} · {r.hands}</span>
              </>
            );
            return (
              <li key={r.key} title={r.hint}>
                {filter === null
                  ? <div className="flex flex-col">{body}</div>
                  : (
                    <button
                      type="button"
                      aria-label={t('{label}: narrow the filter to it', { label: r.label })}
                      onClick={() => onOpen(filter)}
                      className="flex flex-col rounded-control text-left outline-none hover:bg-overlay-hover focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {body}
                    </button>
                  )}
              </li>
            );
          })}
        </ul>
      )}
      <DataGrid
        ariaLabel={t('Tournaments, from bb to money')}
        columns={COLUMNS}
        data={list}
        getRowId={rowId}
        density="compact"
        rowLines
        selection="none"
        onRowClick={open}
        onRowActivate={open}
        columnPicker={false}
        stickyFirstColumn
        maxHeight={LIST_HEIGHT}
        className="w-full"
      />
    </div>
  );
}
