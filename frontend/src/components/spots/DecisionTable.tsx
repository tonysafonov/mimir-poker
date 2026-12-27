/**
 * One decision group of the Spots card (lib/spots/decisions.ts): each choice with how often the
 * player takes it as a bar, the field's share marked on the bar and beside it, the hands, and the
 * money of the choice where Next Actions reads it. A bet line's sizes sit under it (LineSizes): what a
 * bet of the size needs against what it got. A row with a step opens one level deeper. Props only.
 */
import { t } from '@/lib/i18n';
import { ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import LineSizes from '@/components/spots/LineSizes';
import {
  NO_VALUE, decisionRowView, toneText, type DecisionGroup, type DecisionRow, type Verb,
} from '@/lib/spots/decisions';
import type { Step } from '@/lib/reports/types';
import { cn } from '@/lib/utils';

const BAR_TONE: Record<Verb, string> = {
  fold: 'bg-act-fold',
  check: 'bg-act-check',
  call: 'bg-act-call',
  bet: 'bg-act-bet',
  raise: 'bg-act-raise',
};

function Bar({ row, share, mark }: { row: DecisionRow; share: number; mark: number | null }) {
  return (
    <div aria-hidden className="relative h-1.5 w-full min-w-16 rounded-cell bg-surface-sunken">
      <div className={cn('h-full rounded-cell', row.verb ? BAR_TONE[row.verb] : 'bg-primary')} style={{ width: `${share}%` }} />
      {mark !== null && <div className="absolute -top-0.5 h-2.5 w-px bg-foreground" style={{ left: `${mark}%` }} />}
    </div>
  );
}

function Sizes({ row, span }: { row: DecisionRow; span: number }) {
  if (!row.sized || row.sizes.length === 0) return null;
  return (
    <TableRow className="border-b-0 hover:bg-transparent">
      <TableCell colSpan={span} className="pt-0 pb-2 pl-6 whitespace-normal">
        <LineSizes name={row.name} sized={row.sized} sizes={row.sizes} />
      </TableCell>
    </TableRow>
  );
}

export default function DecisionTable({ group, priced, onOpen, selected = null }: {
  group: DecisionGroup;
  /** False: the rows carry no money (a node's own lines); the money columns are left out. */
  priced: boolean;
  /** Absent: the rows open nothing (the Spots panel: the columns are the way down). */
  onOpen?: (step: Step) => void;
  /** The choice drawn selected (the Spots panel's row). */
  selected?: Verb | null;
}) {
  const fielded = group.rows.some((r) => r.field !== null);
  const span = 7;
  return (
    <div className="rounded-card border border-border bg-card">
      <Table aria-label={group.title} className="table-fixed">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="w-1/5 whitespace-normal">{group.title}</TableHead>
            <TableHead className="w-1/4" title={t('How often the player took it, of the times he could')}>{t('You')}</TableHead>
            <TableHead className="w-1/10 pl-3 text-right" title={t('Other players in the same spot and games, against anyone. Marked on the bar.')}>{fielded ? t('Field') : ''}</TableHead>
            <TableHead className="w-1/6 text-right" title={t('Decisions taken, of the times it was possible')}>{t('Hands')}</TableHead>
            <TableHead className="w-1/8 text-right whitespace-normal" title={t('Action Profit: what the decision won against folding at that point, bb per decision')}>{priced ? t('Profit, bb per decision') : ''}</TableHead>
            <TableHead className="w-1/10 text-right" title={t('All-in adjusted win rate of the hands that took it')}>{priced ? 'EV bb/100' : ''}</TableHead>
            <TableHead className="w-8" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {group.rows.map((row) => {
            const v = decisionRowView(row);
            const step = row.step;
            const open = step && onOpen ? () => onOpen(step) : undefined;
            return [
              <TableRow
                key={row.key}
                data-state={selected !== null && row.verb === selected ? 'selected' : undefined}
                className={cn(open && 'cursor-pointer')}
                onClick={open}
                title={open ? t('Open this decision: one level down') : undefined}
              >
                <TableCell className="whitespace-normal">
                  <div className="text-cell text-foreground">{row.name}</div>
                  {row.named && row.named !== row.name && <div className="text-label text-muted-foreground">{row.named}</div>}
                </TableCell>
                <TableCell>
                  <div className="flex items-center gap-2">
                    <Bar row={row} share={v.bar} mark={v.fieldMark} />
                    <span className={cn('w-14 shrink-0 text-right text-cell whitespace-nowrap', v.thin ? 'text-subtle-foreground' : 'text-foreground')}>{v.share}</span>
                  </div>
                </TableCell>
                <TableCell className="pl-3 text-right whitespace-nowrap" title={v.field ? `${v.field.hint} ${v.field.band ?? ''}` : undefined}>
                  {v.field
                    ? <span className={v.field.thin ? 'text-subtle-foreground' : 'text-muted-foreground'}>{v.field.text}</span>
                    : fielded && <span className="text-subtle-foreground">{NO_VALUE}</span>}
                </TableCell>
                <TableCell className={cn('text-right', v.thin ? 'text-subtle-foreground' : 'text-muted-foreground')}>{v.sample}</TableCell>
                <TableCell className={cn('text-right', toneText(v.profitTone))}>{priced ? v.profit ?? NO_VALUE : ''}</TableCell>
                <TableCell className={cn('text-right', toneText(v.evTone))}>{priced ? v.ev : ''}</TableCell>
                <TableCell className="text-right">
                  {open && (
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label={t('Open {name}', { name: row.name })}
                      className="text-muted-foreground"
                      onClick={(e) => { e.stopPropagation(); open(); }}
                    >
                      <ChevronRight aria-hidden />
                    </Button>
                  )}
                </TableCell>
              </TableRow>,
              <Sizes key={`${row.key}:sizes`} row={row} span={span} />,
            ];
          })}
        </TableBody>
      </Table>
      {group.empty > 0 && (
        <p className="border-t border-border-subtle px-cell-x py-1 text-label text-muted-foreground">
          {t('Choices nobody took here, left out: {count}.', { count: group.empty })}
        </p>
      )}
    </div>
  );
}
