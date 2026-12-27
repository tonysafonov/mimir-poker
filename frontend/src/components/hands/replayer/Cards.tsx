import { cn } from '@/lib/utils';
import { SUIT_BG, SUIT_BG_FALLBACK, SUIT_SYMBOL } from '@/lib/suits';
import { BOARD, HOLE } from './seatLayout';

/** Tile sizes come from the stage geometry; type sizes are paired with them. */
const SIZES = {
  board: { ...BOARD.single, rank: 'text-2xl', suit: 'text-sm', radius: 'rounded-control', align: 'justify-center' },
  boardMulti: { ...BOARD.multi, rank: 'text-lg', suit: 'text-2xs', radius: 'rounded-control', align: 'justify-center' },
  // Hole cards are tucked behind the seat plaque: rank and suit sit in the visible top part
  hero: { ...HOLE.hero, rank: 'text-lg', suit: 'text-xs', radius: 'rounded-control', align: 'justify-start pt-0.5' },
  villain: { ...HOLE.villain, rank: 'text-base', suit: 'text-2xs', radius: 'rounded-control', align: 'justify-start pt-0.5' },
  /** Log rows: rank on the suit colour only, like the hand lists. */
  mini: { w: 16, h: 20, rank: 'text-2xs', suit: 'hidden', radius: 'rounded-cell', align: 'justify-center' },
} as const;

export type CardSize = keyof typeof SIZES;

/** Face-up card on a four-colour suit tile. */
export function PlayingCard({ card, size, className }: { card: string; size: CardSize; className?: string }) {
  if (!card || card.length < 2) return null;
  const s = SIZES[size];
  const rank = card.slice(0, -1).toUpperCase();
  const suit = card.slice(-1).toLowerCase();
  return (
    <span
      aria-hidden
      className={cn(
        'inline-flex shrink-0 flex-col items-center font-bold leading-none text-foreground shadow-md',
        s.align,
        s.radius,
        SUIT_BG[suit] ?? SUIT_BG_FALLBACK,
        className,
      )}
      style={{ width: s.w, height: s.h }}
    >
      <span className={cn(s.rank, 'leading-none')}>{rank === '10' ? 'T' : rank}</span>
      <span className={cn(s.suit, 'leading-none font-normal')}>{SUIT_SYMBOL[suit] ?? ''}</span>
    </span>
  );
}

/** Face-down hole card. */
export function CardBack({ size }: { size: 'hero' | 'villain' }) {
  const s = SIZES[size];
  return <span aria-hidden className={cn('card-back inline-block shrink-0 shadow-md', s.radius)} style={{ width: s.w, height: s.h }} />;
}
