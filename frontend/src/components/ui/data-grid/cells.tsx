import type { CellContext, RowData } from '@tanstack/react-table';
import { StatValue, type StatValueFormat, type StatValueRules } from '@/components/ui/stat-value';
import type { DataGridFeatures } from './features';

/**
 * Cell renderer for stat columns: the value with the one sample-size rule (trailing sample count)
 * via <StatValue>. `sample` reads the opportunities behind the value.
 *
 * Grid cells don't dim small samples unless `rules.dimSmallSample` asks for it: as in Hand2Note,
 * Reports never dim (the player picker included); the Statistics screen and the stat popups do.
 *
 *   col.accessor('vpip', { header: 'VPIP', meta: { numeric: true }, cell: statCell((r) => r.hands) })
 */
export function statCell<T extends RowData>(
  sample: (row: T) => number | null | undefined,
  format: StatValueFormat = 'pct',
  rules: Pick<StatValueRules, 'dimSmallSample' | 'showSmallSample'> = {},
) {
  const dimSmallSample = rules.dimSmallSample ?? false;
  const showSmallSample = rules.showSmallSample;
  return function StatCell(info: CellContext<DataGridFeatures, T, unknown>) {
    const v = info.getValue();
    return (
      <StatValue
        value={typeof v === 'number' ? v : null}
        sample={sample(info.row.original)}
        format={format}
        dimSmallSample={dimSmallSample}
        showSmallSample={showSmallSample}
      />
    );
  };
}
