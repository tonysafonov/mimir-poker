/** The spot's biggest losses, with the result and the EV side by side: a gap between them is luck. A row opens the hand. */
import { t } from '@/lib/i18n';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CardBoxPair } from '@/components/hands/CardDisplay';
import HandDrawer from '@/components/hands/HandDrawer';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { formatDateTime, signedBb, toneClass, winningsTone } from '@/lib/format';
import { targetOf } from '@/lib/players/target';
import { handsListQuery } from '@/lib/reports/queries';
import type { ReportQuery } from '@/lib/reports/types';
import { cn } from '@/lib/utils';
import { SectionTitle } from './Hint';
import { EXPENSIVE_HANDS } from './model';

/** `hideOnError`: leave the section out instead of saying it failed. */
export default function ExpensiveHands({ query, hideOnError = false }: { query: ReportQuery; hideOnError?: boolean }) {
  const list = useQuery(handsListQuery({ page: 1, per_page: EXPENSIVE_HANDS, sort: 'won_bb', order: 'asc', chain: query.chain, ...targetOf(query) }));
  const hands = (list.data?.hands ?? []).filter((h) => h.won_bb < 0);
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const open = openIndex === null ? undefined : hands[openIndex];
  const step = (by: number) => setOpenIndex((i) => (i === null ? i : (i + by + hands.length) % hands.length));

  if (list.isError && hideOnError) return null;

  return (
    <section aria-label={t('Most expensive hands')} className="flex flex-col gap-1">
      <SectionTitle title={t('Most expensive hands')} hint={t('Biggest losses first. EV above the result: bad luck in an all-in.')} />
      {list.isError && <p role="alert" className="px-1 text-sm text-money-neg">{t("Couldn't load the hands.")}</p>}
      {list.isPending && (
        <div className="flex flex-col gap-1" aria-busy>
          {Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-row-hand w-full" />)}
        </div>
      )}
      {list.data && hands.length === 0 && <p className="px-1 text-sm text-muted-foreground">{t('No losing hands.')}</p>}
      {hands.length > 0 && (
        <div className="brand-panel">
          <Table aria-label={t('Most expensive hands')}>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>{t('Hand')}</TableHead>
                <TableHead>{t('Date')}</TableHead>
                <TableHead className="text-right">{t('Result, bb')}</TableHead>
                <TableHead className="text-right">{t('EV, bb')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {hands.map((hand, i) => (
                <TableRow key={`${hand.id}:${hand.player_id ?? ''}`} className="cursor-pointer" onClick={() => setOpenIndex(i)}>
                  <TableCell>
                    <button
                      type="button"
                      aria-label={t('Open hand {id}', { id: hand.id })}
                      onClick={(e) => { e.stopPropagation(); setOpenIndex(i); }}
                      className="flex rounded-control outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <CardBoxPair card1={hand.card1} card2={hand.card2} />
                    </button>
                  </TableCell>
                  <TableCell className="text-muted-foreground">{formatDateTime(hand.played_at)}</TableCell>
                  <TableCell className={cn('text-right', toneClass(winningsTone(hand.won_bb)))}>{signedBb(hand.won_bb, 1)}</TableCell>
                  <TableCell className={cn('text-right', toneClass(winningsTone(hand.all_in_ev_bb)))}>{signedBb(hand.all_in_ev_bb, 1)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {open && (
        <HandDrawer
          handId={open.id}
          playerId={open.player_id ?? query.player_id}
          onClose={() => setOpenIndex(null)}
          onPrev={() => step(-1)}
          onNext={() => step(1)}
          evBb={open.all_in_ev_bb}
        />
      )}
    </section>
  );
}
