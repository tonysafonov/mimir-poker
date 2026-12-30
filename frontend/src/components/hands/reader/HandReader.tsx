import { t } from '@/lib/i18n';
/**
 * The hand being read, always open beside the list (the Hands tab's reader). Its head: the row
 * player's cards, position, stakes and time, then the result first (bb, money, an all-in's EV in
 * words). Text shows the streets in words with their pots, the players and the note; Table shows
 * the replayer in the same place (← / → step it). The Mark button opens the one mark panel (M).
 */
import { useQuery } from '@tanstack/react-query';
import { MoreHorizontal, Play, Text } from 'lucide-react';
import { CardBoxPair } from '@/components/hands/CardDisplay';
import HandActionsDisplay from '@/components/hands/HandActions';
import HandNote from '@/components/hands/HandNote';
import { HandPlayersTable, HandResultLine } from '@/components/hands/HandTextParts';
import { RitBadge } from '@/components/hands/HandTypeBadge';
import { HandMoneyChips } from '@/components/hands/HandMoneyChips';
import { handDetailQuery } from '@/components/hands/handDetailQuery';
import { copyHandHistory } from '@/components/hands/handListActions';
import HandReplayer from '@/components/hands/replayer/HandReplayer';
import MarkButton from '@/components/marked/MarkButton';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import type { HandSummary } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { plotPlayers, rowPlayer } from '@/lib/hands/hand-plot';
import { orderHoleCards, rowPots, stakesShort } from '@/lib/hands/list-format';

export type ReaderMode = 'text' | 'table';

export default function HandReader({ hand: h, playerId, tournament, mode, onMode, markOpen, onMarkOpen, onShowHistory, onAddPlayerNote }: {
  hand: HandSummary;
  /** The row's player (the row's own, else the target's). */
  playerId?: number;
  tournament: boolean;
  mode: ReaderMode;
  onMode: (mode: ReaderMode) => void;
  markOpen: boolean;
  onMarkOpen: (open: boolean) => void;
  onShowHistory: () => void;
  onAddPlayerNote: () => void;
}) {
  const detail = useQuery({ ...handDetailQuery(h.id, playerId), staleTime: 30_000 });
  const hand = detail.data;
  const owner = hand ? rowPlayer(hand.players, playerId) : undefined;
  const cards = h.card1 && h.card2 ? orderHoleCards(h.card1, h.card2) : null;

  return (
    <article aria-label={t('Hand {id}', { id: h.id })} className="flex min-h-0 flex-1 flex-col">
      <header className="flex shrink-0 flex-col gap-1.5 border-b border-border-subtle px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {cards && <CardBoxPair card1={cards[0]} card2={cards[1]} />}
          <span className="text-sm font-medium text-foreground">{h.position}</span>
          <span className="text-sm text-muted-foreground">{stakesShort(h.stakes)}</span>
          <span className="text-sm text-muted-foreground tabular-nums">{formatDateTime(h.played_at)}</span>
          {h.rit_boards > 1 && <RitBadge boards={h.rit_boards} />}
          <HandMoneyChips cashDrop={h.cash_drop} cashout={h.is_cashout} />
          <div className="ml-auto flex items-center gap-2">
            <ToggleGroup
              type="single"
              variant="outline"
              size="sm"
              value={mode}
              onValueChange={(v) => { if (v === 'text' || v === 'table') onMode(v); }}
              aria-label={t('How the hand is shown')}
            >
              <ToggleGroupItem value="text" className="gap-1.5 px-2.5" title={t('The hand in words (T switches)')}>
                <Text aria-hidden />
                {t('Text')}
              </ToggleGroupItem>
              <ToggleGroupItem value="table" className="gap-1.5 px-2.5" title={t('The replayer: ← / → step it (T switches)')}>
                <Play aria-hidden className="fill-current" />
                {t('Table')}
              </ToggleGroupItem>
            </ToggleGroup>
            <MarkButton handId={h.id} playerId={playerId} marked={h.marked} tags={h.tags} open={markOpen} onOpenChange={onMarkOpen} />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon-sm" aria-label={t('More hand actions')}>
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => void copyHandHistory(h.id, playerId)}>{t('Copy Hand History')}</DropdownMenuItem>
                <DropdownMenuItem onSelect={onShowHistory}>{t('Show Hand History')}</DropdownMenuItem>
                <DropdownMenuItem onSelect={onAddPlayerNote}>{t('Add To Player Note')}</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
        <HandResultLine wonBb={h.won_bb} evBb={h.all_in_ev_bb} isCashout={!!owner?.is_cashout} bbAmount={h.bb_amount} stakes={h.stakes} chips={tournament} large />
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-2">
        {detail.isError ? (
          <p className="text-sm text-muted-foreground">{t('Could not load the hand.')}</p>
        ) : !hand ? (
          <div className="flex flex-col gap-2" aria-busy aria-label={t('Loading the hand')}>
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-24 w-full" />
          </div>
        ) : mode === 'table' ? (
          <HandReplayer key={`${h.id}:${playerId ?? ''}`} hand={hand} evBb={owner?.is_hero ? h.all_in_ev_bb : undefined} />
        ) : (
          <div className="flex flex-col gap-4">
            <HandActionsDisplay actions={hand.actions} board={hand.board} extraBoards={hand.extra_boards} owner={owner} pots={rowPots(h)} />
            <HandPlayersTable players={plotPlayers(hand, playerId)} dense />
            <HandNote key={hand.id} handId={hand.id} stored={hand.note} />
          </div>
        )}
      </div>
    </article>
  );
}
