import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { t } from '@/lib/i18n';
import { forcedAnteComparison } from '@/lib/tournaments/focus';
import type { DepthBlock } from '@/lib/tournaments/types';

export default function ForcedAnteComparison({ depth }: { depth: DepthBlock }) {
  const comparison = forcedAnteComparison(depth);
  if (!comparison) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-1 rounded-control bg-muted/50 p-2">
      <Table containerClassName="max-w-md" className="tabular-nums" aria-label={t('Win rate')}>
        <TableHeader>
          <TableRow className="text-label">
            <TableHead>{t('Sample')}</TableHead>
            <TableHead className="text-right">{t('Hands')}</TableHead>
            <TableHead className="text-right">{t('bb/100')}</TableHead>
            <TableHead className="text-right">{t('EV bb/100')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {comparison.rows.map((row) => (
            <TableRow key={row.label}>
              <TableCell>{row.label}</TableCell>
              <TableCell className="text-right">{row.hands}</TableCell>
              <TableCell className="text-right">{row.bb100}</TableCell>
              <TableCell className="text-right">{row.ev}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <p className="flex-1 basis-60 px-2 text-xs text-muted-foreground">{comparison.note}</p>
    </div>
  );
}
