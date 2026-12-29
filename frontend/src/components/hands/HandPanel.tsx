import { cn } from '@/lib/utils';
import { t } from '@/lib/i18n';
import { useQuery } from '@tanstack/react-query';
import { Copy, Play, X } from 'lucide-react';
import { handDetailQuery } from '@/components/hands/handDetailQuery';
import { formatStakes, isChipStakes } from '@/lib/utils';
import { formatDateTime } from '@/lib/format';
import { plotPlayers, rowPlayer } from '@/lib/hands/hand-plot';
import HandActionsDisplay, { type StreetPots } from '@/components/hands/HandActions';
import { HandPlayersTable, HandResultLine } from '@/components/hands/HandTextParts';
import { RitBadge, CashoutBadge } from '@/components/hands/HandTypeBadge';
import { copyHandHistory } from '@/components/hands/handListActions';
import { Button } from '@/components/ui/button';
import MarkButton from '@/components/marked/MarkButton';
import { Skeleton } from '@/components/ui/skeleton';

/**
 * The hand plot: a compact, docked read-out of one hand: the result first, then the actions per
 * street in words and the players. Built from the same detail data and text-mode pieces as the
 * drawer's Text view and the Hands tab's reader.
 */
export default function HandPanel({
  handId,
  playerId,
  evBb,
  onClose,
  onReplay,
  top,
  pots,
  className,
}: {
  handId: string;
  playerId?: number;
  /** The list row's all-in EV (bb) when known. */
  evBb?: number | null;
  onClose: () => void;
  onReplay: () => void;
  /** A layout's own block between the header and the hand. */
  top?: React.ReactNode;
  /** The list row's street pots (bb), shown beside each street. */
  pots?: StreetPots;
  /** Width override (a host column's width instead of the docked 500 px). */
  className?: string;
}) {
  const { data: hand, isError } = useQuery({ ...handDetailQuery(handId, playerId), staleTime: 30_000 });
  const owner = hand ? rowPlayer(hand.players, playerId) : undefined;

  return (
    <aside aria-label={t('Hand details')} className={cn('flex min-h-0 w-125 shrink-0 flex-col border-l border-border bg-card', className)}>
      <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2">
        <div className="min-w-0 flex-1">
          <div className="truncate font-mono text-xs text-muted-foreground" title={handId}>{handId}</div>
          {hand && (
            <div className="flex items-center gap-2 text-sm text-foreground">
              <span className="font-semibold">{formatStakes(hand.stakes)}</span>
              <span className="truncate text-muted-foreground">{formatDateTime(hand.played_at)}</span>
              {hand.rit_boards > 1 && <RitBadge boards={hand.rit_boards} />}
              {hand.is_cashout && <CashoutBadge />}
            </div>
          )}
        </div>
        <Button type="button" size="sm" onClick={onReplay}>
          <Play className="fill-current" />
          {t('Replay')}
        </Button>
        <MarkButton handId={handId} playerId={playerId} marked={!!hand?.marked} tags={hand?.tags ?? []} disabled={!hand} />
        <Button type="button" variant="outline" size="sm" onClick={() => void copyHandHistory(handId, playerId)}>
          <Copy />
          {t('Copy')}
        </Button>
        <Button type="button" variant="ghost" size="icon-sm" aria-label={t('Close hand details')} onClick={onClose}>
          <X />
        </Button>
      </div>
      {top}
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
        {isError ? (
          <p className="text-sm text-muted-foreground">{t('Could not load the hand.')}</p>
        ) : !hand ? (
          <div className="space-y-2" aria-busy="true">
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-32 w-full" />
          </div>
        ) : (
          <>
            <div className="mb-2">
              <HandResultLine wonBb={owner?.won_bb ?? 0} evBb={evBb} isCashout={!!owner?.is_cashout} bbAmount={hand.bb_amount} stakes={hand.stakes} chips={isChipStakes(hand.stakes)} />
            </div>
            <HandActionsDisplay actions={hand.actions} board={hand.board} extraBoards={hand.extra_boards} owner={owner} pots={pots} />
            <div className="mt-3">
              <HandPlayersTable players={plotPlayers(hand, playerId)} dense />
            </div>
          </>
        )}
      </div>
    </aside>
  );
}
