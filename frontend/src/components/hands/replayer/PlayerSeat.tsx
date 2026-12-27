import { t } from '@/lib/i18n';
import { StickyNote } from 'lucide-react';
import { cn } from '@/lib/utils';
import { positionClass } from '@/lib/general-notation';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import type { SeatFacts } from '@/lib/opponents/types';
import { markerDotClass, seatFactsSpeech, seatNoteHint, seatStatsLine } from '@/lib/players/seat-facts';
import type { PlayerSnapshot } from './useReplayerState';
import { amountText, cardsText, seatActionText, unitText, type AmountFormat } from './replayText';
import SeatPopover from './SeatPopover';
import { markerName } from '@/lib/config/marker-name';

/** Action label colour on the seat, the same action palette as every hand list. */
export const ACTION_TEXT: Record<string, string> = {
  fold: 'text-act-fold',
  check: 'text-act-check',
  call: 'text-act-call',
  bet: 'text-act-bet',
  raise: 'text-act-raise',
};

/** Who sits here, as one sentence for screen readers. */
function seatLabel(p: PlayerSnapshot, f: AmountFormat, isResult: boolean, cardsShown: boolean): string {
  const unit = unitText(f);
  const parts = [`${p.position}${p.isHero ? `, ${t('Hero')}` : `, ${p.username}`}`];
  parts.push(t('stack {amount}', { amount: `${amountText(p.stack, f)}${unit ? ` ${unit}` : ''}` }));
  if (cardsShown && p.card1 && p.card2) parts.push(t('holds {cards}', { cards: cardsText([p.card1, p.card2]) }));
  if (p.isFolded) parts.push(t('folded'));
  else if (p.lastAction) parts.push(seatActionText(p.lastAction, f));
  if (p.isAllIn && !p.isFolded) parts.push(t('all-in'));
  if (isResult && p.handName) parts.push(t(p.handName));
  if (isResult && p.collectedBb > 0) parts.push(t('collects {amount}', { amount: amountText(p.collectedBb, f) }));
  return parts.join(', ');
}

/** What a seat knows about its player beyond the hand (FIELD.md §15.1): his seat facts, "as of now". */
export interface SeatFactsContext {
  facts: SeatFacts;
  /** A tournament hand: the numbers line is hidden (the numbers are cash), the marker and note stay. */
  tournament: boolean;
  handId: string;
  workspaceId: number;
}

/**
 * The strip under a seat plaque (lib/players/seat-facts.ts `seatStripRect`): the marker dot, on cash
 * hands "24 / 18 · 312" (VPIP / PFR · cash hands; faint under SEAT_THIN_HANDS, the intervals in its
 * tooltip), and a note icon whose tooltip is the newest note with its date. Empty when the player
 * has none of these. Hover only: the plaque above it opens the seat's popover.
 */
export function SeatStrip({ facts, tournament }: { facts: SeatFacts; tournament: boolean }) {
  const dot = markerDotClass(facts.marker);
  const line = seatStatsLine(facts.stats, tournament);
  const note = seatNoteHint(facts.notes);
  if (!dot && !line && !note) return null;
  return (
    <div aria-hidden className="flex h-full w-full items-center justify-center gap-1 text-2xs leading-none">
      {dot && <span className={cn('size-2 shrink-0 rounded-pill', dot)} title={facts.marker ? markerName(facts.marker) : undefined} />}
      {line && (
        <Tooltip>
          <TooltipTrigger asChild>
            <span className={cn('whitespace-nowrap rounded-pill bg-background/60 px-1 py-px', line.thin ? 'text-subtle-foreground' : 'text-muted-foreground')}>
              {line.text}
            </span>
          </TooltipTrigger>
          <TooltipContent side="bottom" className="max-w-80 whitespace-pre-line">{line.hint}</TooltipContent>
        </Tooltip>
      )}
      {note && (
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="inline-flex shrink-0 text-muted-foreground">
              <StickyNote className="size-2.5" />
            </span>
          </TooltipTrigger>
          <TooltipContent side="bottom" className="max-w-80 whitespace-pre-line">{note}</TooltipContent>
        </Tooltip>
      )}
    </div>
  );
}

/**
 * Seat plaque: position and name (or this street's action / the showdown hand) on top, stack below.
 * Folded seats drop to the sunken surface and the subtle text level (not opacity). A seat with facts
 * (`seat`, never the hero's) is a button that opens its SeatPopover.
 */
export default function PlayerSeat({
  player,
  isActor,
  isResult,
  cardsShown,
  format,
  seat,
}: {
  player: PlayerSnapshot;
  /** The player who made this step's action. */
  isActor: boolean;
  isResult: boolean;
  cardsShown: boolean;
  format: AmountFormat;
  /** The player's seat facts; absent for the hero, on a shared hand, while they load or after an error. */
  seat?: SeatFactsContext | null;
}) {
  const folded = player.isFolded;
  const winner = isResult && player.collectedBb > 0;
  const allIn = player.isAllIn && !folded && !isResult && player.stack < 0.005;
  const unit = unitText(format);

  // Top-right slot: the showdown hand, this street's action, "Folded", or the name
  let topText: string;
  let topClass: string;
  if (isResult && player.handName) {
    topText = t(player.handName);
    topClass = winner ? 'font-semibold text-foreground' : 'text-muted-foreground';
  } else if (folded) {
    topText = t('Folded');
    topClass = 'text-act-fold';
  } else if (player.lastAction && !isResult) {
    topText = seatActionText(player.lastAction, format);
    topClass = cn('font-semibold', player.lastAction.allIn ? 'text-act-allin' : ACTION_TEXT[player.lastAction.verb]);
  } else {
    topText = player.isHero ? t('Hero') : player.username;
    topClass = player.isHero ? 'font-semibold text-primary' : 'text-muted-foreground';
  }

  const facts = seat && !player.isHero ? seat : null;
  const label = seatLabel(player, format, isResult, cardsShown);
  const factsWords = facts ? seatFactsSpeech(facts.facts, facts.tournament) : '';
  const plaqueClass = cn(
    'flex h-full w-full flex-col justify-center gap-0.5 rounded-card border px-2.5 shadow-md transition-shadow duration-150',
    folded ? 'border-border-subtle bg-surface-sunken' : 'bg-surface-raised',
    !folded && (player.isHero ? 'border-primary/50' : 'border-border'),
    winner && 'ring-2 ring-money-pos',
    isActor && !winner && 'ring-2 ring-foreground/60',
  );
  const content = (
    <>
      <div aria-hidden className="flex items-center gap-1.5 text-label">
        <span className={cn('font-semibold', folded ? 'text-subtle-foreground' : positionClass(player.position))}>
          {player.position}
        </span>
        {player.position === 'BTN' && (
          <span className="inline-flex size-3.5 shrink-0 items-center justify-center rounded-full bg-foreground text-2xs font-bold leading-none text-background">
            D
          </span>
        )}
        <span className={cn('min-w-0 flex-1 truncate text-right', topClass)} title={player.username}>
          {topText}
        </span>
      </div>
      <div aria-hidden className="flex items-baseline gap-1">
        {allIn ? (
          <span className="text-sm font-semibold text-act-allin">{t('All-in')}</span>
        ) : (
          <>
            <span className={cn('text-sm font-semibold', folded ? 'text-subtle-foreground' : 'text-foreground')}>
              {amountText(player.stack, format)}
            </span>
            {unit && <span className="text-2xs text-subtle-foreground">{unit}</span>}
          </>
        )}
      </div>
    </>
  );

  if (!facts) {
    return (
      <div role="group" aria-label={label} className={plaqueClass}>
        {content}
      </div>
    );
  }
  return (
    <SeatPopover facts={facts.facts} tournament={facts.tournament} handId={facts.handId} workspaceId={facts.workspaceId}>
      <button
        type="button"
        aria-label={factsWords ? `${label}; ${factsWords}` : label}
        className={cn(plaqueClass, 'cursor-pointer text-left outline-none hover:border-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring')}
      >
        {content}
      </button>
    </SeatPopover>
  );
}
