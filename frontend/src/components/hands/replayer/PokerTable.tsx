import { t } from '@/lib/i18n';
import { useEffect, useMemo, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import type { SeatFacts } from '@/lib/opponents/types';
import { seatStripShown, stageWithStrips } from '@/lib/players/seat-facts';
import type { PlayerSnapshot, Snapshot } from './useReplayerState';
import { BOARD, MAX_SCALE, STAGE, FELT, boardGeometry, seatGeometry, stageScale, type Rect } from './seatLayout';
import PlayerSeat, { SeatStrip } from './PlayerSeat';
import { CardBack, PlayingCard } from './Cards';
import { amountText, cardsText, type AmountFormat } from './replayText';

const rectStyle = (r: Rect) => ({ left: r.x, top: r.y, width: r.w, height: r.h });

/** Chip colour in front of a player: the action that put the money there (blinds have none). */
const CHIP_BG: Record<string, string> = {
  call: 'bg-act-call',
  bet: 'bg-act-bet',
  raise: 'bg-act-raise',
};

function chipClass(p: PlayerSnapshot): string {
  if (p.lastAction?.allIn) return 'bg-act-allin';
  return (p.lastAction && CHIP_BG[p.lastAction.verb]) || 'bg-muted-foreground';
}

/** Amount on the felt in front of a seat: a bet, or what the player collects at the result. */
function FeltAmount({ x, y, text, chip, tone }: { x: number; y: number; text: string; chip: string; tone?: 'win' }) {
  return (
    <div
      aria-hidden
      className="absolute z-30 flex -translate-x-1/2 -translate-y-1/2 items-center gap-1.5 whitespace-nowrap rounded-pill border border-border bg-background/75 py-0.5 pr-2 pl-1 text-xs font-semibold shadow-sm motion-safe:animate-in motion-safe:fade-in motion-safe:zoom-in-95 motion-safe:duration-150"
      style={{ left: x, top: y }}
    >
      <span className={cn('size-2.5 rounded-full shadow-sm', chip)} />
      <span className={tone === 'win' ? 'text-money-pos' : 'text-foreground'}>{text}</span>
    </div>
  );
}

/** The hand's seat facts as the table draws them (FIELD.md §15.1; HandReplayer reads them once per hand). */
export interface TableSeatFacts {
  byId: ReadonlyMap<number, SeatFacts>;
  /** A tournament hand: no numbers line under the seats (the numbers are cash). */
  tournament: boolean;
  handId: string;
  workspaceId: number;
}

/** A seat's facts: never the hero's, never without a player id. */
function factsOf(p: PlayerSnapshot, seatFacts: TableSeatFacts | null | undefined): SeatFacts | null {
  if (!seatFacts || p.isHero || p.player_id === null) return null;
  return seatFacts.byId.get(p.player_id) ?? null;
}

/**
 * The felt: a fixed STAGE-sized scene scaled to the container width (height follows), so seats, cards,
 * bets and the board keep their places at any width. Hero sits at the bottom. With seat facts, a seat
 * gets a strip under its plaque (marker, numbers, note) and its bet moves off the strip where they
 * would touch (lib/players/seat-facts.ts `stageWithStrips`).
 */
export default function PokerTable({ snapshot, format, seatFacts }: {
  snapshot: Snapshot;
  format: AmountFormat;
  seatFacts?: TableSeatFacts | null;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) setWidth(entry.contentRect.width);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const scale = stageScale(width);
  const isResult = snapshot.street === 'result';
  const playerCount = snapshot.players.length;
  const seats = useMemo(() => seatGeometry(playerCount), [playerCount]);
  const rows = snapshot.board2Cards && Object.keys(snapshot.board2Cards).length > 0 ? 2 : 1;
  const { board, pot } = boardGeometry(rows);
  const seatFactsList = snapshot.players.map((p) => factsOf(p, seatFacts));
  const tournament = seatFacts?.tournament ?? false;
  // Strips and moved bets depend only on who has facts and the board rows, not on the step (a
  // cheap pass over at most 10 seats; the React Compiler memoizes it)
  const stage = stageWithStrips(seats, (i) => seatStripShown(seatFactsList[i], tournament), [board, pot]);

  // Pot in the middle = what earlier streets collected; bets still in front of players are added for the total
  const onFelt = snapshot.players.reduce((sum, p) => sum + p.currentBet, 0);
  const collected = snapshot.pot - onFelt;
  const potParts: { label: string; value: string }[] = [];
  if (collected > 0.005) potParts.push({ label: t('Pot'), value: amountText(collected, format) });
  if (onFelt > 0.005 && !isResult) potParts.push({ label: t('Total'), value: amountText(snapshot.pot, format) });

  const cardSize = rows > 1 ? 'boardMulti' : 'board';

  return (
    <div
      ref={containerRef}
      className="relative mx-auto w-full"
      style={{ aspectRatio: `${STAGE.w} / ${STAGE.h}`, maxWidth: STAGE.w * MAX_SCALE }}
    >
      {width > 0 && (
        <div
          className="absolute top-0 left-0 origin-top-left"
          style={{ width: STAGE.w, height: STAGE.h, transform: `scale(${scale})` }}
        >
          {/* Felt, with a faint betting line inside the rim */}
          <div aria-hidden className="replayer-felt absolute rounded-[50%]" style={rectStyle(FELT)}>
            <div className="absolute inset-5 rounded-[50%] border border-border-subtle" />
          </div>

          {/* Pot above the board */}
          {potParts.length > 0 && (
            <div className="absolute z-10 flex items-center justify-center" style={rectStyle(pot)}>
              <span className="whitespace-nowrap rounded-pill bg-background/60 px-2.5 py-0.5 text-xs text-muted-foreground">
                {potParts.map(({ label, value }, i) => (
                  <span key={label}>
                    {i > 0 && <span className="px-1.5 text-subtle-foreground">·</span>}
                    {label} <span className="font-semibold text-foreground">{value}</span>
                  </span>
                ))}
              </span>
            </div>
          )}

          {/* Board (run it twice: a second row with only the cards that differ) */}
          {snapshot.board.length > 0 && (
            <div
              role="img"
              aria-label={`${t('Board {cards}', { cards: cardsText(snapshot.board) })}${rows > 1 ? `, ${t('second board {cards}', { cards: cardsText(snapshot.board.map((c, i) => snapshot.board2Cards?.[i] ?? c)) })}` : ''}`}
              className="absolute z-10 flex flex-col gap-1"
              style={rectStyle(board)}
            >
              <div className="flex gap-1">
                {snapshot.board.map((card, i) => (
                  <PlayingCard
                    key={`b1-${i}-${card}`}
                    card={card}
                    size={cardSize}
                    className="motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-left-3 motion-safe:duration-200"
                  />
                ))}
              </div>
              {rows > 1 && (
                <div className="flex gap-1">
                  {snapshot.board.map((_, i) => {
                    const b2 = snapshot.board2Cards?.[i];
                    return b2 ? (
                      <PlayingCard
                        key={`b2-${i}-${b2}`}
                        card={b2}
                        size={cardSize}
                        className="motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-left-3 motion-safe:duration-200"
                      />
                    ) : (
                      <span key={`b2-${i}`} style={{ width: BOARD.multi.w }} />
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Seats: cards tucked behind the plaque, the plaque, then the bet on the felt */}
          {snapshot.players.map((player, i) => {
            const g = seats[i];
            if (!g) return null;
            const size = i === 0 ? 'hero' : 'villain';
            const known = !!(player.card1 && player.card2);
            const showCards = !player.isFolded && (known || !isResult);
            const betAmount = player.currentBet > 0.005 && !isResult ? player.currentBet : 0;
            const facts = seatFactsList[i];
            const strip = stage[i]?.strip ?? null;
            const bet = stage[i]?.bet ?? g.bet;
            return (
              <div key={player.username}>
                {showCards && (
                  <div aria-hidden className="absolute z-10 flex justify-center gap-0.5" style={rectStyle(g.cards)}>
                    {known ? (
                      <>
                        <PlayingCard card={player.card1!} size={size} />
                        <PlayingCard card={player.card2!} size={size} />
                      </>
                    ) : (
                      <>
                        <CardBack size={size} />
                        <CardBack size={size} />
                      </>
                    )}
                  </div>
                )}
                <div className="absolute z-20" style={rectStyle(g.box)}>
                  <PlayerSeat
                    player={player}
                    isActor={snapshot.activePlayerIdx === i}
                    isResult={isResult}
                    cardsShown={showCards && known}
                    format={format}
                    seat={facts && seatFacts ? { facts, tournament: seatFacts.tournament, handId: seatFacts.handId, workspaceId: seatFacts.workspaceId } : null}
                  />
                </div>
                {facts && strip && seatFacts && (
                  <div className="absolute z-20" style={rectStyle(strip)}>
                    <SeatStrip facts={facts} tournament={seatFacts.tournament} />
                  </div>
                )}
                {betAmount > 0 && (
                  <FeltAmount x={bet.x} y={bet.y} text={amountText(betAmount, format)} chip={chipClass(player)} />
                )}
                {isResult && player.collectedBb > 0.005 && (
                  <FeltAmount x={bet.x} y={bet.y} text={`+${amountText(player.collectedBb, format)}`} chip="bg-money-pos" tone="win" />
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
