/**
 * The Field tab's Names list (docs/specs/FIELD.md §14.1): the names in the filter's hands (the
 * `players` split), with their class as the Field counts it, their newest note, their sample and
 * the split's numbers under our captions (lib/opponents/model.ts). One list, one column set; the
 * stat columns hidden by default are in the column picker. Money reads "-$8.12".
 *
 * Columns: Player, Type, Sample, the split's numbers, Note last (the widest; beside the panel the
 * type and the numbers stay in view). Type: the class's swatch and word (Fish, Reg) or No type
 * (quiet); a class set by hand carries a pin, a rule's or the reg rule's says so in its tooltip.
 * Note: the newest note's date and first line, faint when older than `NOTE_OLD_DAYS`
 * (lib/players/notes.ts).
 */
import { useMemo } from 'react';
import { Pin } from 'lucide-react';
import { createDataGridColumns, DataGrid, type DataGridColumnDef, type GridSorting } from '@/components/ui/data-grid';
import { moneyClass, signedMoneyGrouped } from '@/lib/format';
import { classDot } from '@/lib/players/class-colors';
import { formatReportValue, NO_VALUE } from '@/lib/reports/format-value';
import { compareSplitValues, splitSortValue } from '@/lib/reports/split-grid';
import type { SplitColumn } from '@/lib/reports/types';
import type { SessionType } from '@/lib/players/types';
import { noteCell, noteSortValue } from '@/lib/players/notes';
import {
  COHORT_TYPE_WORDS, SAMPLE_HINT, SAMPLE_WORDS, SPLIT_HIDDEN_COLUMNS, columnWords, markerSourceHint, opponentSample, rowCohort,
  typeColumnHint, signedChipsCell, type OpponentRow,
} from '@/lib/opponents/model';
import { cn } from '@/lib/utils';
import { t } from '@/lib/i18n';
import { markerName } from '@/lib/config/marker-name';

const col = createDataGridColumns<OpponentRow>();
const rowId = (r: OpponentRow) => r.key;
/** Sample sorts by hands and is there before the response's columns are. */
const BY_SAMPLE: GridSorting = [{ id: 'sample', desc: true }];

/**
 * Room for a caption in full: a header that cuts its own name says nothing. The header is 12 px
 * with 8 px padding either side; a Cyrillic letter is wider than a Latin one. With the default
 * widths below the default columns fit a 1280 px window without the panel, English and Russian
 * (FIELD.md §14.1); the Note column, last, is the one that runs off beside the panel.
 */
function widthFor(caption: string, extra = 0): number {
  let text = 0;
  for (const ch of caption) text += ch.charCodeAt(0) > 127 ? 7.2 : 6.4;
  return Math.max(60, Math.min(168, Math.ceil(text + 20 + extra)));
}

/** The sort arrow beside a sorted column's caption (Sample is the default sort). */
const SORT_ICON_W = 16;

function valueText(c: SplitColumn, values: OpponentRow['values']): string {
  const v = values[c.id];
  if (c.format === 'money') return v === null || v === undefined ? NO_VALUE : signedMoneyGrouped(v, c.currency ?? undefined);
  if (c.winnings && c.format === 'chips' && typeof v === 'number') return signedChipsCell(v, formatReportValue(v, 'chips'));
  return formatReportValue(v, c.format, c.sample ? (values[c.sample] ?? null) : null);
}

/** A stat of a name: a sample too small to read is drawn faint, whatever the number says. */
function statCell(c: SplitColumn) {
  return function StatCell({ row }: { row: { original: OpponentRow } }) {
    const { values, hands } = row.original;
    const text = valueText(c, values);
    const faint = text === NO_VALUE || (!c.winnings && opponentSample(hands) === 'few');
    if (faint) return <span className="text-subtle-foreground">{text}</span>;
    // Our money colours, with a zero: a value that prints as 0 ("0", "$0.00") takes none, whatever
    // its sign before rounding. Won from you is the name's money, so it takes none
    const v = values[c.id];
    if (c.winnings && c.id !== 'won_from_user' && typeof v === 'number') {
      return /[1-9]/.test(text) ? <span className={moneyClass(v)}>{text}</span> : <span className="text-money-zero">{text}</span>;
    }
    return text;
  };
}

/** The class: swatch and word, a pin when set by hand, where it came from in the tooltip; No type quiet. */
function TypeCell({ row }: { row: OpponentRow }) {
  const cohort = rowCohort(row);
  const { marker, markerSource } = row;
  if (cohort === 'untyped' || !marker) {
    return <span className={cn(cohort === 'untyped' && 'text-subtle-foreground')}>{COHORT_TYPE_WORDS[cohort]}</span>;
  }
  return (
    <span className="flex min-w-0 items-center gap-1.5" title={markerSourceHint(marker, markerSource)}>
      <span aria-hidden className={cn('size-2.5 shrink-0 rounded-pill', classDot(marker))} />
      <span className="truncate">{markerName(marker)}</span>
      {markerSource === 'manual' && <Pin className="size-3 shrink-0 text-muted-foreground" aria-label={t('Set by hand')} />}
    </span>
  );
}

function NoteCellView({ row }: { row: OpponentRow }) {
  const cell = noteCell(row.note);
  if (!cell) return null;
  return (
    <span className={cn('block min-w-0 truncate', cell.old ? 'text-subtle-foreground' : 'text-foreground')} title={cell.hint}>
      {cell.date && <span className="text-muted-foreground tabular-nums">{cell.date} · </span>}
      {cell.line}
    </span>
  );
}

/** `minHands`: the reg rule's minimum for the Type column's tooltip (§3.2); null while unknown. */
function buildColumns(stats: readonly SplitColumn[], minHands: number | null, session: SessionType): DataGridColumnDef<OpponentRow>[] {
  return col.columns([
    col.accessor('name', {
      id: 'username',
      header: t('Player'),
      size: 112,
      meta: { hideable: false },
      cell: ({ row }) => <span className="truncate" title={row.original.name}>{row.original.name}</span>,
    }),
    col.accessor((r) => rowCohort(r), {
      id: 'type',
      header: t('Type'),
      size: 88,
      meta: { title: typeColumnHint(minHands) },
      cell: ({ row }) => <TypeCell row={row.original} />,
    }),
    col.accessor('hands', {
      id: 'sample',
      header: t('Sample'),
      size: widthFor(t('Sample'), SORT_ICON_W),
      meta: { title: SAMPLE_HINT, sortDescFirst: true },
      cell: ({ row }) => {
        const s = opponentSample(row.original.hands);
        return <span className={cn(s === 'few' && 'text-subtle-foreground')}>{SAMPLE_WORDS[s]}</span>;
      },
    }),
    ...stats.map((c) => {
      const words = columnWords(c, session);
      return col.accessor((r) => r.values[c.id] ?? null, {
        id: c.id,
        header: words.caption,
        size: widthFor(words.caption),
        // Winnings are coloured in the cell (our rule, with a zero), never by the grid's sign rule
        meta: { numeric: true, title: words.hint },
        sortFn: (a, b) => compareSplitValues(splitSortValue(a.original.values, c), splitSortValue(b.original.values, c)),
        cell: statCell(c),
      });
    }),
    // Last: the widest column, so beside the panel the type, sample and numbers stay in view
    col.accessor((r) => noteSortValue(r.note), {
      id: 'note',
      header: t('Note'),
      size: 96,
      meta: { title: t('The newest note: its date and first line. Faint when it is old.'), sortDescFirst: true },
      cell: ({ row }) => <NoteCellView row={row.original} />,
    }),
  ] as DataGridColumnDef<OpponentRow>[]);
}

export function OpponentList({ rows, columns, sessionType, minHands, loading, error, empty, selected, onPick }: {
  rows: OpponentRow[];
  columns: readonly SplitColumn[];
  sessionType: SessionType;
  /** The reg rule's `min_hands` (FieldResponse.type_rule); null while unknown. */
  minHands: number | null;
  loading: boolean;
  error: string | null;
  empty: string;
  selected: readonly string[];
  onPick: (row: OpponentRow) => void;
}) {
  const defs = useMemo(() => buildColumns(columns, minHands, sessionType), [columns, minHands, sessionType]);
  return (
    <DataGrid
      ariaLabel={t('Opponents')}
      columns={defs}
      data={rows}
      getRowId={rowId}
      density="compact"
      fixedRowHeight
      defaultSorting={BY_SAMPLE}
      defaultHiddenColumns={SPLIT_HIDDEN_COLUMNS}
      selection="single"
      selectedRowIds={selected}
      onSelectionChange={(ids) => { const r = rows.find((x) => x.key === ids[0]); if (r) onPick(r); }}
      onRowActivate={onPick}
      persistKey={`field.names.${sessionType}`}
      loading={loading}
      error={error ? <span className="text-sm text-muted-foreground">{error}</span> : undefined}
      empty={empty}
      className="min-h-0 flex-1"
    />
  );
}
