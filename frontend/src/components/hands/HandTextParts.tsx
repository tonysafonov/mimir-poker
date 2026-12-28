import { t } from '@/lib/i18n';
import type { HandPlayerDetail } from '@/lib/api';
import { CardPair } from '@/components/hands/CardDisplay';
import PlayerTypeBadge from '@/components/PlayerTypeBadge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { cn } from '@/lib/utils';
import { fixed, toneClass } from '@/lib/format';
import { allInWords, plotResult } from '@/lib/hands/hand-plot';
import { handMoney } from '@/lib/hands/list-format';

/** Players of a hand, position first: position, name, stack (bb), hole cards when known. Shared by the drawer's Text view and the hand panel. */
export function HandPlayersTable({ players, dense = false }: { players: HandPlayerDetail[]; dense?: boolean }) {
  return (
    <Table>
      <TableHeader>
        <TableRow className="text-sm">
          <TableHead className="h-auto w-15 px-2 py-1.5">{t('Pos')}</TableHead>
          <TableHead className="h-auto px-2 py-1.5">{t('Player')}</TableHead>
          <TableHead className="h-auto px-2 py-1.5 text-right">{t('Stack')}</TableHead>
          <TableHead className="h-auto px-2 py-1.5">{t('Cards')}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {players.map((p) => (
          <TableRow key={p.seat} className={cn('text-sm', p.is_hero && 'bg-selection')}>
            <TableCell className={cn('px-2', dense ? 'py-1' : 'py-1.5')}>
              <span className="rounded-control bg-overlay-hover px-2 py-0.5 text-xs font-semibold text-foreground">
                {p.position}
              </span>
            </TableCell>
            <TableCell className={cn('px-2', dense ? 'py-1' : 'py-1.5', p.is_hero ? 'font-semibold text-primary' : 'text-muted-foreground')}>
              <span className="flex items-center gap-1.5">
                <span className="truncate">{p.username}</span>
                {!p.is_hero && p.player_type && p.player_type !== 'UNK' && <PlayerTypeBadge type={p.player_type} />}
              </span>
            </TableCell>
            <TableCell className={cn('px-2 text-right', dense ? 'py-1' : 'py-1.5')}>{fixed(p.stack_bb, 1)}</TableCell>
            <TableCell className={cn('px-2', dense ? 'py-1' : 'py-1.5')}>
              <CardPair card1={p.card1} card2={p.card2} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

/**
 * "Won 12.5 bb" with the money beside it ("+$0.25", tournament chips) when the host knows the big
 * blind, then the all-in EV and what the cards did when it differs (plain text colour: luck is not
 * the play's result). `large`: the reader's headline size.
 */
export function HandResultLine({ wonBb, evBb, isCashout, bbAmount, stakes, chips = false, large = false }: {
  wonBb: number;
  evBb?: number | null;
  isCashout?: boolean;
  /** The hand's big blind in money (or chips): adds the result in money. */
  bbAmount?: number;
  stakes?: string;
  chips?: boolean;
  large?: boolean;
}) {
  const r = plotResult(wonBb, evBb);
  const money = bbAmount !== undefined && bbAmount > 0 ? wonBb * bbAmount : null;
  const cards = allInWords(wonBb, evBb);
  return (
    <div className={cn('flex flex-wrap items-baseline gap-x-3 gap-y-0.5', large ? 'text-base' : 'text-sm')}>
      <span className={cn('font-semibold', toneClass(r.tone))}>
        {r.label}
        {isCashout && <span className="ml-1 font-normal text-muted-foreground">{t('(EV cashout)')}</span>}
      </span>
      {money !== null && r.tone !== 'zero' && (
        <span className="text-sm text-muted-foreground tabular-nums">{handMoney(money, chips, stakes)}</span>
      )}
      {r.ev && (
        <span className="text-sm text-muted-foreground">
          {r.ev}
          {cards && <>{' · '}{cards}</>}
        </span>
      )}
    </div>
  );
}
