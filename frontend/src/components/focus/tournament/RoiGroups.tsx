/**
 * A block's ROI by format, buy-in, bounty, speed or table size. Rows stay in the order sent and no
 * column sorts: a list by ROI would read as a verdict on each row. A number's colour says it may be
 * read; the Reading column says why not.
 */
import { useCallback, useMemo } from 'react';
import { createDataGridColumns, DataGrid } from '@/components/ui/data-grid';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import type { Step } from '@/lib/reports/types';
import {
  focusToneClass,
  groupRowViews,
  ROI_GROUPS,
  BOUNTY_ROOMS_NOTE,
  type GroupRowView,
  type MoneyReading,
} from '@/lib/tournaments/focus';
import type { CurrencyBlock, TournamentFocusThresholds, TournamentGroupBy } from '@/lib/tournaments/types';
import { FocusHint } from '@/components/focus/FocusHeader';
import { t } from '@/lib/i18n';

const col = createDataGridColumns<GroupRowView>();
const FIXED_ORDER = { enableSorting: false } as const;

const COLUMNS = col.columns([
  col.accessor('label', {
    ...FIXED_ORDER, id: 'label', header: t('Group'), size: 170,
    cell: (i) => <span title={i.row.original.hint}>{i.getValue()}</span>,
  }),
  col.accessor('tournaments', { ...FIXED_ORDER, id: 'tournaments', header: t('Tournaments'), size: 96, meta: { numeric: true } }),
  col.accessor('noResult', { ...FIXED_ORDER, id: 'no_result', header: t('No result'), size: 76, meta: { numeric: true, title: t('Tournaments without a stated result') } }),
  col.accessor('paid', { ...FIXED_ORDER, id: 'paid', header: t('Paid'), size: 64, meta: { numeric: true, title: t('Paid tournaments with complete costs') } }),
  col.accessor('abi', { ...FIXED_ORDER, id: 'abi', header: 'ABI', size: 84, meta: { numeric: true, title: t('Mean known price') } }),
  col.accessor('net', {
    ...FIXED_ORDER, id: 'net', header: t('Net won'), size: 96, meta: { numeric: true },
    cell: (i) => <span className={focusToneClass(i.row.original.netTone)}>{i.getValue()}</span>,
  }),
  col.accessor('roi', {
    ...FIXED_ORDER, id: 'roi', header: 'ROI', size: 76, meta: { numeric: true, title: t('Net won / invested, over tournaments with complete costs') },
    cell: (i) => <span className={focusToneClass(i.row.original.roiTone)}>{i.getValue()}</span>,
  }),
  col.accessor('reading', {
    ...FIXED_ORDER, id: 'reading', header: t('Reading'), size: 116, meta: { title: t('How far this ROI may be read') },
    cell: (i) => <span title={i.row.original.readingHint}>{i.getValue()}</span>,
  }),
  col.accessor('itm', { ...FIXED_ORDER, id: 'itm', header: 'ITM', size: 140, meta: { numeric: true, title: t('Cashes of the tournaments where a cash can be said') } }),
]);

const rowId = (row: GroupRowView) => row.key;

export default function RoiGroups({ block, by, onBy, reading, thresholds, onOpen }: {
  block: CurrencyBlock;
  by: TournamentGroupBy;
  onBy: (by: TournamentGroupBy) => void;
  reading: MoneyReading;
  thresholds: TournamentFocusThresholds;
  onOpen: (steps: Step[]) => void;
}) {
  const rows = useMemo(() => groupRowViews(block, by, reading, thresholds), [block, by, reading, thresholds]);
  const open = useCallback((row: GroupRowView) => { if (row.filter) onOpen(row.filter); }, [onOpen]);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-3">
        <h4 className="text-xs font-medium text-foreground">{t('ROI by')}</h4>
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          value={by}
          onValueChange={(v) => { if (v) onBy(v as TournamentGroupBy); }}
          aria-label={t('ROI by')}
        >
          {ROI_GROUPS.map((g) => <ToggleGroupItem key={g.by} value={g.by}>{g.label}</ToggleGroupItem>)}
        </ToggleGroup>
      </div>
      <DataGrid
        ariaLabel={t('ROI by group')}
        columns={COLUMNS}
        data={rows}
        getRowId={rowId}
        density="compact"
        rowLines
        selection="none"
        onRowClick={open}
        onRowActivate={open}
        rowClassName={(row) => (row.filter ? undefined : 'cursor-default')}
        columnPicker={false}
        resizable={false}
        virtualize={false}
        className="w-full"
      />
      {by === 'bounty' && <FocusHint label={t('Bounty rooms')} lines={[BOUNTY_ROOMS_NOTE]} />}
    </div>
  );
}
