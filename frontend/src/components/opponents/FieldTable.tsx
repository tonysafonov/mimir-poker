/**
 * Field tab, "How the field plays" (FIELD.md §4.2): one row per stat (lib/opponents/field.ts
 * `FIELD_ROWS`), the columns `fieldColumns` picks (All opponents, the cohort, Against others,
 * Against you, the second field, the reference file, the target). A field number is drawn as value +
 * 95% interval, its sample in the tooltip and as a small count under the thin threshold, faint on a
 * small sample, never coloured; the All column keeps its interval in the tooltip (over a million
 * seats it is a tenth of a point). The target's own column follows the Stats tab's Stat Appearance.
 * Props only.
 */
import { Fragment } from 'react';
import { PINNED_CELL, WIDE_TABLE_PROPS } from '@/components/opponents/table-pin';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { grouped } from '@/lib/format';
import { useStatAppearanceVersion } from '@/lib/format/use-appearance';
import {
  FIELD_SECTION_WORDS, bandWords, type FieldColumn, type FieldColumnHead, type FieldFigure, type FieldRow,
} from '@/lib/opponents/field';
import { cellDefinitionLines } from '@/lib/statistics/definitions';
import { cn } from '@/lib/utils';
import { t } from '@/lib/i18n';

function chancesText(f: FieldFigure): string {
  const parts: string[] = [];
  if (f.sample !== null) parts.push(f.sample === 0 ? t('No chances in these hands.') : t('{n} chances', { n: grouped(f.sample) }));
  if (f.band) parts.push(t('95% interval: {band}', { band: bandWords(f.band) }));
  return parts.join(' · ');
}

/** How a column draws its numbers: the All column keeps the interval in the tooltip, the target's own has none. */
type Look = 'tooltip-band' | 'inline-band' | 'stats';

const LOOK: Readonly<Record<FieldColumn, Look>> = {
  all: 'tooltip-band',
  cohort: 'inline-band',
  others: 'inline-band',
  vs_me: 'inline-band',
  b: 'inline-band',
  reference: 'inline-band',
  you: 'stats',
};

function Figure({ figure, look, strong }: { figure: FieldFigure | null | undefined; look: Look; strong: boolean }) {
  if (figure === undefined) return <span className="text-subtle-foreground">…</span>;
  if (figure === null) return <span className="text-subtle-foreground" title={t('Counted for action stats only.')}>--</span>;
  const quiet = figure.level === 'none' || figure.level === 'faint';
  const small = (figure.level === 'thin' || figure.level === 'faint') && figure.sample !== null && figure.sample > 0;
  const band = look === 'inline-band' && figure.band !== null && figure.value !== null ? figure.band : null;
  return (
    <span title={chancesText(figure) || undefined} className="whitespace-nowrap tabular-nums">
      <span className={quiet ? 'text-subtle-foreground' : strong ? 'text-foreground' : 'text-muted-foreground'}>{figure.text}</span>
      {band && <span className="ml-1 text-2xs text-subtle-foreground">[{bandWords(band)}]</span>}
      {small && <span className="ml-0.5 text-2xs text-sample">{grouped(figure.sample ?? 0)}</span>}
    </span>
  );
}

/** A neutral caret on the second field's number where the two fields differ (§12): worth a look, not a verdict. */
function DiffMark({ diff, aName, bName }: { diff: 'up' | 'down'; aName: string; bName: string }) {
  const words = diff === 'up'
    ? t('Worth a look: {a} is above {b}, the intervals apart.', { a: aName, b: bName })
    : t('Worth a look: {a} is below {b}, the intervals apart.', { a: aName, b: bName });
  return (
    <span className="ml-1 text-2xs text-muted-foreground" title={words} aria-label={words}>
      {diff === 'up' ? '▴' : '▾'}
    </span>
  );
}

export interface FieldTableProps {
  rows: FieldRow[];
  columns: FieldColumn[];
  /** The columns' captions (`fieldColumnHeads`), in the same order. */
  heads: FieldColumnHead[];
  /** The A side's name for the difference mark's words ("All opponents", the cohort, the A value). */
  aName?: string;
}

export function FieldTable({ rows, columns, heads, aName = '' }: FieldTableProps) {
  useStatAppearanceVersion(); // the target's numbers follow Stat Appearance, as on the Stats tab
  const headOf = (c: FieldColumn) => heads.find((h) => h.column === c);
  const bName = headOf('b')?.label ?? '';
  const notes = heads.filter((h) => h.note);
  return (
    <div className="flex min-w-0 flex-col">
      <Table className="text-cell" {...WIDE_TABLE_PROPS}>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className={cn(PINNED_CELL, 'h-row-header px-cell-x text-label text-muted-foreground')}><span className="sr-only">{t('Stat')}</span></TableHead>
            {columns.map((c) => {
              const head = headOf(c);
              return (
                <TableHead key={c} className={cn('h-auto px-cell-x py-1 text-right align-bottom text-label', c === 'all' ? 'text-foreground' : 'text-muted-foreground')}>
                  <Tooltip>
                    <TooltipTrigger className="inline-flex flex-col items-end rounded-control text-label outline-none focus-visible:ring-2 focus-visible:ring-ring">
                      <span className="max-w-32 truncate">{head?.label ?? c}{head?.note && <span aria-hidden className="text-subtle-foreground">*</span>}</span>
                      {head?.sub && <span className="max-w-28 text-right text-2xs leading-tight font-normal whitespace-normal text-subtle-foreground">{head.sub}</span>}
                    </TooltipTrigger>
                    <TooltipContent className="max-w-xs">
                      {head?.hint}
                      {head?.note && <span className="mt-1 block">{head.note}</span>}
                    </TooltipContent>
                  </Tooltip>
                </TableHead>
              );
            })}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r, i) => {
            const head = i === 0 || rows[i - 1].section !== r.section;
            const hint = cellDefinitionLines(r.id).join(' ');
            return (
              <Fragment key={r.id}>
                {head && (
                  <TableRow className="border-b-0 hover:bg-transparent">
                    <TableCell colSpan={columns.length + 1} className="px-cell-x pt-3 pb-1 text-label font-medium text-muted-foreground uppercase">
                      {FIELD_SECTION_WORDS[r.section]}
                    </TableCell>
                  </TableRow>
                )}
                <TableRow className="border-border-subtle">
                  <TableCell className={cn(PINNED_CELL, 'px-cell-x py-1 whitespace-nowrap text-muted-foreground')} title={hint || undefined}>{r.label}</TableCell>
                  {columns.map((c) => (
                    <TableCell key={c} className="px-cell-x py-1 text-right">
                      <Figure figure={r.figures[c]} look={LOOK[c]} strong={c === 'all' || c === 'you'} />
                      {c === 'b' && r.diff && <DiffMark diff={r.diff} aName={aName} bName={bName} />}
                    </TableCell>
                  ))}
                </TableRow>
              </Fragment>
            );
          })}
        </TableBody>
      </Table>
      {notes.map((h) => (
        <p key={h.column} className="px-cell-x pt-1 text-xs text-subtle-foreground">
          <span aria-hidden>* </span>{h.label}: {h.note}
        </p>
      ))}
    </div>
  );
}
