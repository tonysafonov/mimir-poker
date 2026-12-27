/**
 * Money against the field, spot by spot (model: lib/focus/field-money.ts). Most gaps are within noise:
 * such a row is muted, and every row's range waits in its tooltip. A row or its Open button opens the
 * spot.
 */
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import type { FieldMoney, FieldMoneyRow } from '@/lib/focus/field-money';
import { formatHands, moneyClass } from '@/lib/format';
import { useStatAppearanceVersion } from '@/lib/format/use-appearance';
import { cn } from '@/lib/utils';
import { st, t } from '@/lib/i18n';

const CAPTION = 'text-right text-label text-muted-foreground';
const NUMBER = 'text-right text-cell';

function Line({ row, onOpen }: { row: FieldMoneyRow; onOpen: () => void }) {
  const clear = row.gap.clear;
  const text = clear ? 'text-foreground' : 'text-subtle-foreground';
  const money = (value: number) => (clear ? moneyClass(value) : text);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <TableRow onClick={onOpen} className="cursor-pointer border-border-subtle hover:bg-overlay-hover">
          <TableCell className={cn('w-full max-w-0 truncate text-cell', text)}>{st(row.title)}</TableCell>
          <TableCell className={cn(NUMBER, text)}>{formatHands(row.hands)}</TableCell>
          <TableCell className={cn(NUMBER, text)}>{row.you}</TableCell>
          <TableCell className={cn(NUMBER, clear ? 'text-muted-foreground' : text)}>{row.norm}</TableCell>
          <TableCell className={cn(NUMBER, money(row.gap.value))}>{row.gap_text}</TableCell>
          <TableCell className={cn(NUMBER, money(row.cost))}>{row.cost_text}</TableCell>
          <TableCell className="text-right">
            <Button
              variant="outline"
              size="sm"
              onClick={(e) => { e.stopPropagation(); onOpen(); }}
              aria-label={t('Open {title} in Spot Review', { title: st(row.title) })}
            >
              {t('Open')}
            </Button>
          </TableCell>
        </TableRow>
      </TooltipTrigger>
      <TooltipContent side="top" align="start" className="flex max-w-sm flex-col gap-1">
        {row.details.map((line) => <p key={line}>{st(line)}</p>)}
      </TooltipContent>
    </Tooltip>
  );
}

function Group({ title, rows, onOpen }: { title: string; rows: readonly FieldMoneyRow[]; onOpen: (row: FieldMoneyRow) => void }) {
  if (rows.length === 0) return null;
  return (
    <TableBody>
      <TableRow className="border-border hover:bg-transparent">
        <TableHead colSpan={7}><h3 className="text-sm font-medium text-foreground">{st(title)}</h3></TableHead>
      </TableRow>
      {rows.map((row) => <Line key={row.id} row={row} onOpen={() => onOpen(row)} />)}
    </TableBody>
  );
}

export default function FieldMoneyTable({ money, onOpen }: { money: FieldMoney; onOpen: (row: FieldMoneyRow) => void }) {
  useStatAppearanceVersion(); // hands follow the Shorten Amounts setting
  return (
    <div className="rounded-card border border-border bg-card">
      <Table aria-label={st(money.title)}>
        <TableHeader>
          <TableRow className="border-border hover:bg-transparent">
            <TableHead className="text-label text-muted-foreground">{t('Spot')}</TableHead>
            <TableHead className={CAPTION}>{t('Hands')}</TableHead>
            <TableHead className={CAPTION}>{t('You EV')}</TableHead>
            <TableHead className={CAPTION}>{st(money.column)} EV</TableHead>
            <TableHead className={CAPTION}>{t('Gap')}</TableHead>
            <TableHead className={CAPTION}>{t('Cost / gain')}</TableHead>
            <TableHead />
          </TableRow>
        </TableHeader>
        <Group title={money.behind_title} rows={money.behind} onOpen={onOpen} />
        <Group title={money.ahead_title} rows={money.ahead} onOpen={onOpen} />
      </Table>
    </div>
  );
}
