/**
 * "Your bet" in the Spots panel (docs/specs/MODERN-UI.md "Spots" › "Panel"): per bet or raise of
 * yours on the row's street, how often everyone folded against the field, then a table of its sizes:
 * share of the bets, the folds it got, the field's folds to bets of the size, and the bluff
 * break-even where the folds don't clearly clear it. Buckets under 5% of the bets are one "Other
 * sizes" row. Read over every hand through the bet, whatever came after it. Rows from
 * lib/spots/panel.ts (`mergeSmallSizes`, `betSizeRow`). Props only.
 */
import { LineLetters } from '@/components/spots/LineCell';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { t } from '@/lib/i18n';
import { REQUIRED_CAPTION, SIZE_CAPTIONS, SIZE_UNIT_CAPTIONS } from '@/lib/focus/lines';
import type { SpotLine } from '@/lib/focus/types';
import { FIELD_HINT } from '@/lib/spots/column-row';
import { betLineCaption, betSizeRow, mergeSmallSizes } from '@/lib/spots/panel';
import { cn } from '@/lib/utils';

function BetLine({ line }: { line: SpotLine }) {
  const rows = mergeSmallSizes(line.sizes).map(betSizeRow);
  const captions = SIZE_CAPTIONS.bet;
  const breakEven = rows.some((r) => r.breakEven !== null);
  return (
    <section aria-label={t('Your bet {line}', { line: line.label })} className="flex flex-col gap-1">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 px-1">
        <h3 className="text-label font-medium tracking-wide text-muted-foreground uppercase">{t('Your bet')}</h3>
        <LineLetters lineKey={line.key} className="text-sm" />
        <span className={cn('text-sm', line.opps < 20 ? 'text-subtle-foreground' : 'text-foreground')} title={line.field ? FIELD_HINT : undefined}>
          {betLineCaption(line)}
        </span>
      </div>
      {rows.length > 0 ? (
        <Table aria-label={t('{line} by bet size', { line: line.label })}>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>{t('Size')}</TableHead>
              <TableHead className="text-right" title={t('Of the bets read, by size')}>{t('Share')}</TableHead>
              <TableHead className="text-right" title={captions.hint}>{captions.fold}</TableHead>
              <TableHead className="text-right" title={FIELD_HINT}>{t('Field')}</TableHead>
              <TableHead className="text-right" title={REQUIRED_CAPTION.hint}>{breakEven ? t('Bluff break-even') : ''}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.flatMap((r, i) => {
              // a preflop raise's two units each get a caption row, so neither reads as a split of the other
              const caption = r.unit !== null && r.unit !== rows[i - 1]?.unit ? SIZE_UNIT_CAPTIONS[r.unit] : null;
              return [
                ...(caption ? [
                  <TableRow key={`${r.bucket}:unit`} className="hover:bg-transparent">
                    <TableCell colSpan={5} className="text-label text-subtle-foreground">{caption}</TableCell>
                  </TableRow>,
                ] : []),
                <TableRow key={r.bucket}>
                  <TableCell className="text-foreground">{r.label}</TableCell>
                  <TableCell className="text-right text-muted-foreground" title={t('{count} bets', { count: r.count })}>{r.share}</TableCell>
                  <TableCell className={cn('text-right', r.foldThin ? 'text-subtle-foreground' : 'text-foreground')} title={r.foldTitle ?? undefined}>{r.fold}</TableCell>
                  <TableCell className="text-right text-muted-foreground">{r.field}</TableCell>
                  <TableCell className="text-right text-muted-foreground">
                    {r.breakEven && <>{r.breakEven} <span className="text-subtle-foreground">{r.reading}</span></>}
                  </TableCell>
                </TableRow>,
              ];
            })}
          </TableBody>
        </Table>
      ) : line.opps > 0 && (
        <p className="px-1 text-label text-muted-foreground">{t('No size row: none of these bets fits a size bucket.')}</p>
      )}
    </section>
  );
}

export default function BetSizes({ lines, loading, error, capped }: {
  /** The bet lines of the row (POST /api/reports/spot-lines on its node). */
  lines: readonly SpotLine[];
  loading: boolean;
  error: string | null;
  /** The sizes read the most recent hands only. */
  capped: boolean;
}) {
  if (loading) {
    return (
      <div className="flex flex-col gap-1" aria-busy>
        {Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-row w-full" />)}
      </div>
    );
  }
  if (error) return <p role="alert" className="px-1 text-sm text-muted-foreground">{error}</p>;
  const bets = lines.filter((l) => l.sized === 'bet');
  if (bets.length === 0) return <p className="px-1 text-sm text-muted-foreground">{t('No bet of yours to read here.')}</p>;
  return (
    <div className="flex flex-col gap-3">
      {bets.map((line) => <BetLine key={line.key} line={line} />)}
      {capped && <p className="px-1 text-xs text-muted-foreground">{t('The bet sizes read the most recent hands only.')}</p>}
    </div>
  );
}
