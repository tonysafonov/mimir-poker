/**
 * The checklist as a table (model: lib/focus/checklist.ts): the same rows in the same order on every
 * visit, so a change stands out. A row or its Open button opens the spot; its tooltip says what the
 * stat counts.
 */
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import type { ChecklistGroup, ChecklistRow } from '@/lib/focus/checklist';
import { formatHands, pct, signed } from '@/lib/format';
import { useStatAppearanceVersion } from '@/lib/format/use-appearance';
import { cn } from '@/lib/utils';
import { st, t } from '@/lib/i18n';

const NO_VALUE = '--';
const CAPTION = 'text-right text-label text-muted-foreground';
const NUMBER = 'text-right text-cell';

const percent = (value: number | null) => (value === null ? NO_VALUE : pct(value, 1));

function Line({ row, compared, onOpen }: { row: ChecklistRow; compared: boolean; onOpen: () => void }) {
  const text = row.thin ? 'text-subtle-foreground' : 'text-foreground';
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <TableRow
          onClick={onOpen}
          className={cn('cursor-pointer border-border-subtle', row.apart ? 'bg-overlay-selected hover:bg-overlay-selected' : 'hover:bg-overlay-hover')}
        >
          <TableCell className={cn('w-full max-w-0 truncate text-cell', text)}>{st(row.label)}</TableCell>
          <TableCell className={cn(NUMBER, text)}>{formatHands(row.chances)}</TableCell>
          <TableCell className={cn(NUMBER, text)}>{percent(row.you)}</TableCell>
          <TableCell className={cn(NUMBER, row.thin ? text : 'text-muted-foreground')}>{percent(row.field)}</TableCell>
          <TableCell className={cn(NUMBER, row.apart ? 'font-medium text-highlight' : text)}>{row.gap === null ? NO_VALUE : signed(row.gap, 1)}</TableCell>
          {compared && <TableCell className={cn(NUMBER, row.thin ? text : 'text-muted-foreground')}>{percent(row.compare)}</TableCell>}
          <TableCell className="text-right">
            <Button
              variant="outline"
              size="sm"
              onClick={(e) => { e.stopPropagation(); onOpen(); }}
              aria-label={t('Open {title} in Spot Review', { title: st(row.label) })}
            >
              {t('Open')}
            </Button>
          </TableCell>
        </TableRow>
      </TooltipTrigger>
      <TooltipContent side="top" align="start" className="max-w-sm">{st(row.hint)}</TooltipContent>
    </Tooltip>
  );
}

export default function FocusChecklist({ groups, compareName = null, onOpen }: {
  groups: readonly ChecklistGroup[];
  /** The comparison's name, as a column; null = no such column. */
  compareName?: string | null;
  onOpen: (row: ChecklistRow) => void;
}) {
  useStatAppearanceVersion(); // chances follow the Shorten Amounts setting
  const compared = compareName !== null;
  return (
    <div className="rounded-card border border-border bg-card">
      <Table aria-label={t('How you play vs the field')}>
        <TableHeader>
          <TableRow className="border-border hover:bg-transparent">
            <TableHead className="text-label text-muted-foreground">{t('Spot')}</TableHead>
            <TableHead className={CAPTION}>{t('Chances')}</TableHead>
            <TableHead className={CAPTION}>{t('You')}</TableHead>
            <TableHead className={CAPTION}>{t('Field')}</TableHead>
            <TableHead className={CAPTION}>{t('Gap')}</TableHead>
            {compared && <TableHead className={CAPTION}>{compareName}</TableHead>}
            <TableHead />
          </TableRow>
        </TableHeader>
        {groups.map((group) => (
          <TableBody key={group.label}>
            <TableRow className="border-border hover:bg-transparent">
              <TableHead colSpan={compared ? 7 : 6}><h2 className="text-sm font-medium text-foreground">{st(group.label)}</h2></TableHead>
            </TableRow>
            {group.rows.map((row) => <Line key={row.key} row={row} compared={compared} onOpen={() => onOpen(row)} />)}
          </TableBody>
        ))}
      </Table>
    </div>
  );
}
