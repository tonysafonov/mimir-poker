import { ArrowRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { NextActions, Ratio, SplitRow, StrengthBucket } from '@/lib/api-general';
import { HEADER_CELL, POPUP_TABLE_HEADER, formatRatio, wrapSlashes } from '@/lib/general-notation';
import { formatBlinds, shouldDim, shouldShowSample, winningsTone } from '@/lib/format';
import StrengthBar from './StrengthBar';
import { SampleMark } from './SampleMark';
import { st, t } from '@/lib/i18n';

/** Selected row (and optionally a hand-value segment inside its mini bar). */
export interface SplitSelection {
  rowKey: string;
  bucket?: string;
}

interface SplitTableProps {
  rows: SplitRow[];
  /** First column header: "Board" or "Bet Size". */
  headerLabel: string;
  /** Preflop bet sizes have no hand values, so no Range column. */
  showRange: boolean;
  selection: SplitSelection | null;
  onSelectRow: (row: SplitRow) => void;
  onSelectSegment: (row: SplitRow, bucket: StrengthBucket) => void;
  emptyText: string;
}

/**
 * One next-action value as Hand2Note's split value: the value with its small
 * sample (0 < n < 15); a small-sample value (n < 10) is drawn in the subtle text level.
 */
function NextValue({ r }: { r: Ratio }) {
  const d = formatRatio(r);
  return (
    <span className="inline-flex items-end gap-1">
      <span className={d.opacity < 1 ? 'text-subtle-foreground' : undefined}>{d.text}</span>
      <SampleMark text={d.sampleText} />
    </span>
  );
}

export function NextGroup({ items }: { items: Ratio[] }) {
  return (
    <span className="inline-flex items-end whitespace-nowrap">
      {items.map((r, i) => (
        <span key={i} className="inline-flex items-end">
          <NextValue r={r} />
          {i < items.length - 1 && <span className="text-subtle-foreground">/</span>}
        </span>
      ))}
    </span>
  );
}

/** Both next-action groups are always drawn (a value without opportunities shows "--"), as Hand2Note 4.1 does. */
function nextCells(next: NextActions) {
  return {
    fcr: <NextGroup items={[next.fold, next.call, next.raise]} />,
    bx: <NextGroup items={[next.bet, next.check]} />,
  };
}

const AP_TITLE = 'Action Profit, bb/hand';

/**
 * An Action Profit per case as Hand2Note shows its Action Profit stat (value plus sample)
 * (Boards / Bet Sizes "Ac", Next Actions): Blinds units (2 decimals, no trailing zeros), the
 * cases as its sample (shown under the small-sample threshold, dimmed under the dim one), green
 * above zero, red otherwise. Nothing without cases.
 */
export function ApPerCase({ value, cases }: { value: number | null; cases: number }) {
  if (!cases || value === null) return <span />;
  const pos = winningsTone(value) === 'pos';
  return (
    <span title={AP_TITLE} className={cn('inline-flex items-end gap-1', shouldDim(cases) && 'opacity-50')}>
      <span className={pos ? 'text-money-pos' : 'text-money-neg'}>{formatBlinds(value)}</span>
      <SampleMark text={shouldShowSample(cases) ? String(cases) : null} />
    </span>
  );
}

/** The row's Action Profit, bb/hand (its cases' summed profit / cases). */
function ApValue({ row }: { row: SplitRow }) {
  return <ApPerCase value={row.cases ? row.ap_bb / row.cases : null} cases={row.cases} />;
}

/**
 * The Boards / Bet Sizes table (H2N-COMPATIBLE-STATS.md 6.5, 6.6): the stat's frequency
 * on that slice, its Action Profit, bb/hand (Hand2Note 4.1 always draws this column), a mini
 * strength bar of its hands, and hero's next decision as "Fold/Call/Raise" and "Bet/Check".
 * Rows without cases are dimmed but stay selectable (Hand2Note dims them without disabling).
 */
export function SplitTable({
  rows,
  headerLabel,
  showRange,
  selection,
  onSelectRow,
  onSelectSegment,
  emptyText,
}: SplitTableProps) {
  // Next-action triples with small samples ("43 14/43 14/22 7") need ~110px; headers wrap
  const columns = showRange
    ? '80px 52px 52px minmax(64px, 1fr) 16px 112px 64px'
    : '96px 64px 64px 16px 124px 72px';

  if (rows.length === 0) {
    return <p className="px-4 py-block text-sm text-muted-foreground">{emptyText}</p>;
  }

  return (
    // Plain rows rather than a listbox: each row has its own select button and
    // (with a Range column) separate segment buttons, and options must not
    // contain interactive children.
    <div role="group" aria-label={headerLabel} className="pb-2">
      <div
        className={cn('grid items-center gap-x-1 px-4 py-1 text-sm', POPUP_TABLE_HEADER)}
        style={{ gridTemplateColumns: columns, minHeight: 41 }}
      >
        <span className={HEADER_CELL}>{headerLabel}</span>
        <span className={HEADER_CELL}>{wrapSlashes(t('Frequency, %'))}</span>
        <span className={HEADER_CELL}>{AP_TITLE}</span>
        {showRange && <span className={HEADER_CELL}>{t('Range')}</span>}
        <span aria-hidden />
        <span className={HEADER_CELL}>{wrapSlashes(t('Fold/Call/Raise Next'))}</span>
        <span className={HEADER_CELL}>{wrapSlashes(t('Bet/Check Next'))}</span>
      </div>
      <div className="pt-2">
        {rows.map((row) => {
          const freq = formatRatio(row);
          const dimmed = row.cases === 0;
          const selected = selection?.rowKey === row.key;
          const { fcr, bx } = nextCells(row.next);
          return (
            <div
              key={row.key}
              // Mouse convenience: the whole row selects. Keyboard / AT use the label button.
              onClick={() => onSelectRow(row)}
              className={cn(
                'grid h-row-dense w-full cursor-pointer items-center gap-x-1 px-4 text-sm leading-4.5 text-foreground',
                dimmed && 'opacity-30',
                selected ? 'bg-selection' : 'hover:bg-overlay-hover',
              )}
              style={{ gridTemplateColumns: columns }}
            >
              <button
                type="button"
                aria-pressed={selected}
                aria-label={t('{label}: {freq}{pct}, {cases} of {opps}', { label: st(row.label), freq: freq.text, pct: freq.text === '--' ? '' : '%', cases: row.cases, opps: row.opps })}
                title={st(row.label)}
                className="min-w-0 cursor-pointer truncate rounded-cell text-left outline-none focus-visible:ring-2 focus-visible:ring-primary"
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectRow(row);
                }}
              >
                {st(row.label)}
              </button>
              <span aria-hidden className="flex items-end gap-1">
                <span className={freq.opacity < 1 ? 'text-subtle-foreground' : undefined}>{freq.text}</span>
                <SampleMark text={freq.sampleText} />
              </span>
              <ApValue row={row} />
              {showRange && (
                <span className="flex min-w-0 items-center pr-1">
                  {row.strength && row.strength.total > 0 && (
                    <StrengthBar
                      strength={row.strength}
                      width="100%"
                      height={14}
                      compact
                      selectedKey={selected ? (selection?.bucket ?? null) : null}
                      onSelect={(b) => onSelectSegment(row, b)}
                    />
                  )}
                </span>
              )}
              <ArrowRight aria-hidden className="size-3.5 text-subtle-foreground" />
              <span>{fcr}</span>
              <span>{bx}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

interface BoardsTabProps {
  rows: SplitRow[];
  selection: SplitSelection | null;
  onSelectRow: (row: SplitRow) => void;
  onSelectSegment: (row: SplitRow, bucket: StrengthBucket) => void;
}

/** Boards tab: the stat split by board texture of the stat street (rows can overlap). */
export default function BoardsTab(props: BoardsTabProps) {
  return <SplitTable {...props} headerLabel={t('Board')} showRange emptyText={t('No boards for this stat.')} />;
}
