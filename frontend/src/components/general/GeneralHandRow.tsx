import type { CSSProperties, ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { formatChips, formatFullDateTime, formatHandChips, plural, toneClass, moneyGrouped, stakesCurrency, winningsTone } from '@/lib/format';
import { handStakes, handWon, streetPot } from '@/lib/hands/list-format';
import TagChip from '@/components/marked/TagChip';
import QuickReplay from '@/components/hands/QuickReplay';
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '@/components/ui/context-menu';
import type { ActionToken, HandRow, StreetCell } from '@/lib/api-general';
import {
  cardParts,
  formatSignedBb,
  HAND_STREETS,
  earlyDots,
  tokenPositionClass,
  splitTokens,
  suitClass,
  tokenText,
} from '@/lib/general-notation';
import type { HandStreet } from '@/lib/general-notation';
import { st, t, tc } from '@/lib/i18n';

const RANK_NAMES: Record<string, string> = {
  A: t('Ace'),
  K: t('King'),
  Q: t('Queen'),
  J: t('Jack'),
  T: t('Ten'),
  '9': t('Nine'),
  '8': t('Eight'),
  '7': t('Seven'),
  '6': t('Six'),
  '5': t('Five'),
  '4': t('Four'),
  '3': t('Three'),
  '2': t('Two'),
};

const SUIT_NAMES: Record<string, string> = { h: t('hearts'), d: t('diamonds'), c: t('clubs'), s: t('spades') };

/** "Ah" → "Ace of hearts". Falls back to the raw text for anything unexpected. */
export function cardName(card: string): string {
  const p = cardParts(card);
  if (!p) return card;
  const rank = RANK_NAMES[p.rank];
  const suit = SUIT_NAMES[p.suit];
  return rank && suit ? t('{rank} of {suit}', { rank, suit }) : card;
}

/** A card as a small tile filled with its suit token (four-colour deck), rank in white. */
export function CardTile({ card }: { card: string }) {
  const p = cardParts(card);
  if (!p) return null;
  const name = cardName(card);
  return (
    <span
      role="img"
      aria-label={name}
      className={cn(
        'inline-flex h-card-tile-h w-card-tile-w shrink-0 items-center justify-center rounded-cell text-card-tile leading-none text-white',
        suitClass(p.suit),
      )}
      title={name}
    >
      <span aria-hidden="true">{p.rank}</span>
    </span>
  );
}

function CardGroup({ cards }: { cards: string[] }) {
  return (
    <span className="inline-flex gap-[2px]">
      {cards.map((c, i) => (
        <CardTile key={`${c}-${i}`} card={c} />
      ))}
    </span>
  );
}

/** Dashed 2px underline in the token's own colour (currentColor), drawn as a background so the dash pattern is fixed. */
const HERO_UNDERLINE: CSSProperties = {
  backgroundImage: 'repeating-linear-gradient(to right, currentColor 0 4px, transparent 4px 6px)',
  backgroundSize: '100% 2px',
  backgroundPosition: '0 100%',
  backgroundRepeat: 'no-repeat',
  paddingBottom: 3,
};

function Token({ a }: { a: ActionToken }) {
  const text = tokenText(a);
  const dots = earlyDots(a.pos_detail);
  const posLabel = a.pos_detail || a.pos;
  return (
    <span
      className={cn('relative whitespace-nowrap', tokenPositionClass(a.pos, a.pos_detail))}
      style={a.hero ? HERO_UNDERLINE : undefined}
      title={`${a.player || posLabel}${posLabel ? ` (${posLabel})` : ''}${a.hero ? ` · ${t('hero')}` : ''}`}
    >
      {text}
      {dots > 0 && (
        // UTG1-4: one dot per seat step, under the token (Hand2Note's early-position markers)
        <span aria-hidden className="absolute inset-x-0 -bottom-0.5 flex justify-center gap-px">
          {Array.from({ length: dots }, (_, i) => <span key={i} className="size-0.5 rounded-pill bg-current" />)}
        </span>
      )}
    </span>
  );
}

/** A street's name after "on the". */
function streetOn(street: string): string {
  switch (street) {
    case 'preflop':
      return tc('on the', 'preflop');
    case 'flop':
      return tc('on the', 'flop');
    case 'turn':
      return tc('on the', 'turn');
    case 'river':
      return tc('on the', 'river');
    default:
      return street;
  }
}

function Actions({
  street,
  expanded,
  onExpand,
}: {
  street: StreetCell;
  expanded: boolean;
  onExpand: () => void;
}) {
  const { shown, hidden } = splitTokens(street.actions, expanded);
  return (
    <span className="inline-flex items-center gap-[6px]">
      {shown.map((a, i) => (
        <Token key={i} a={a} />
      ))}
      {hidden > 0 && (
        <button
          type="button"
          className="cursor-pointer rounded-cell text-muted-foreground underline decoration-dotted underline-offset-4 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary"
          title={t('Show {hidden} more {actions} on the {street} for every hand', { hidden, actions: plural(hidden, 'action'), street: streetOn(street.street) })}
          onClick={(e) => {
            e.stopPropagation();
            onExpand();
          }}
        >
          +{hidden}
        </button>
      )}
    </span>
  );
}

function Td({ children, className, style }: { children?: ReactNode; className?: string; style?: CSSProperties }) {
  return (
    <td className={cn('px-[5px] py-0 align-middle whitespace-nowrap', className)} style={style}>
      {children}
    </td>
  );
}

function Stacked({ children }: { children: ReactNode }) {
  return <span className="flex flex-col gap-[2px]">{children}</span>;
}

/**
 * Won / EV diff. as the Reports hands list draws them (lib/hands/list-format.ts, as in Hand2Note's
 * hand list): money without trailing zeros and "0$" for zero (no "-0$"); a tournament's chips.
 */
function amount(v: number | null, chips: boolean, stakes?: string | null): string {
  if (v === null) return '';
  return chips ? formatHandChips(v) : handWon(v, stakes);
}

interface GeneralHandRowProps {
  row: HandRow;
  expandedStreets: ReadonlySet<HandStreet>;
  onExpandStreet: (street: HandStreet) => void;
  selected: boolean;
  /** Single mouse click: select the row only (a drawer opened by the first click of a double click is closed by the second). */
  onSelect: (handId: string) => void;
  /** Double click or keyboard activation of the hole-cards button: open the replayer. */
  onOpen: (handId: string) => void;
  /** Right-click menu items (ContextMenuItem children). */
  menu?: ReactNode;
  onMenuCloseAutoFocus?: (event: Event) => void;
  /** A tournament target's list: amounts (Won, EV diff., pots) are chips, no money symbol. */
  chips?: boolean;
  /** The popup's player: the quick replay's hero when the row carries no player of its own. */
  playerId?: number;
}

/**
 * One hand in H2N's list notation (H2N-COMPATIBLE-STATS.md 6.7): marked hand tags, hand value,
 * hole cards, preflop actions, then per street the new board cards, the pot at the start
 * of the street (bb) and the actions. Tokens are coloured by the actor's
 * position; the stat owner's are underlined with a dashed line. Streets after
 * the player folded stay blank.
 */
export default function GeneralHandRow({ row, expandedStreets, onExpandStreet, selected, onSelect, onOpen, menu, onMenuCloseAutoFocus, chips = false, playerId }: GeneralHandRowProps) {
  // Hand2Note's hand view (Show Amount Won In Blinds off, its default): Won and EV diff. in
  // money (a tournament target: chips), coloured > 0 positive and anything else negative (0
  // included); bb in the tooltip.
  const won = row.won;
  const ev = row.ev_diff;
  const tr = (
    // Plain table row: the whole row is a mouse target for convenience, while
    // keyboard and screen-reader users get one real button (the hole cards).
    // The +N buttons sit in other cells, so no control is nested in another.
    <tr
      data-hand-id={row.hand_id}
      aria-current={selected ? 'true' : undefined}
      onClick={() => onSelect(row.hand_id)}
      onDoubleClick={() => onOpen(row.hand_id)}
      className={cn(
        'h-row-hand cursor-pointer border-b border-border',
        selected ? 'bg-selection' : 'hover:bg-overlay-hover focus-within:bg-overlay-hover',
      )}
    >
      {/* Marked hand tags lead the row (Hand2Note's first hand-list column): at
          most two chips and "+N". Without tags the cell has no padding, so a list without any
          tag starts with the hand value as before. */}
      <td className={cn('py-0 align-middle whitespace-nowrap', row.tags && row.tags.length > 0 && 'pl-4')}>
        {row.tags && row.tags.length > 0 && (
          <span className="inline-flex items-center gap-1 align-middle">
            {row.tags.slice(0, 2).map((tg) => (
              <TagChip key={tg.id} tag={tg} />
            ))}
            {row.tags.length > 2 && <span className="text-2xs text-muted-foreground">+{row.tags.length - 2}</span>}
          </span>
        )}
      </td>
      <Td className="pl-4 text-muted-foreground">
        <Stacked>
          {row.hand_value.map((v, i) => (
            <span key={i}>{st(v.label)}</span>
          ))}
        </Stacked>
      </Td>
      <Td>
        <button
          type="button"
          className="inline-flex cursor-pointer rounded-control align-middle outline-none focus-visible:ring-2 focus-visible:ring-primary"
          aria-label={`${t('Open hand')}${row.hole_cards.length ? ` ${row.hole_cards.map(cardName).join(', ')}` : ''}${row.played_at ? `, ${formatFullDateTime(row.played_at)}` : ''}`}
          onClick={(e) => {
            e.stopPropagation();
            // detail 0 = Enter / Space; a mouse click only selects (double click opens)
            if (e.detail === 0) onOpen(row.hand_id);
            else onSelect(row.hand_id);
          }}
        >
          {row.hole_cards.length ? <CardGroup cards={row.hole_cards} /> : <span className="text-subtle-foreground">??</span>}
        </button>
      </Td>
      {row.error ? (
        // Spans exactly the street cells: preflop actions + (cards, pot, actions) x 3 streets.
        <td colSpan={1 + 3 * (HAND_STREETS.length - 1)} className="px-[5px] text-sm text-subtle-foreground">
          {st(row.error)}
        </td>
      ) : (
        <>
          <Td className="pr-3">
            {row.streets[0] && (
              <Actions
                street={row.streets[0]}
                expanded={expandedStreets.has('preflop')}
                onExpand={() => onExpandStreet('preflop')}
              />
            )}
          </Td>
          {HAND_STREETS.slice(1).map((name, i) => {
            const sc = row.streets[i + 1];
            if (!sc) {
              return [<Td key={`${name}-c`} className="pl-3" />, <Td key={`${name}-p`} />, <Td key={`${name}-a`} />];
            }
            return [
              <Td key={`${name}-c`} className="pl-3">
                <Stacked>
                  {sc.cards.map((g, k) => (
                    <CardGroup key={k} cards={g} />
                  ))}
                </Stacked>
              </Td>,
              <Td key={`${name}-p`} className="text-foreground">
                <span title={sc.pot != null ? (chips ? formatChips(sc.pot) : moneyGrouped(sc.pot, stakesCurrency(row.stakes))) : undefined}>
                  {sc.pot_bb != null ? streetPot(sc.pot_bb) : ''}
                </span>
              </Td>,
              <Td key={`${name}-a`} className="pr-3">
                <Actions
                  street={sc}
                  expanded={expandedStreets.has(name)}
                  onExpand={() => onExpandStreet(name)}
                />
              </Td>,
            ];
          })}
        </>
      )}
      {/* Hand2Note's quick replay column (after the streets): hover 300 ms opens the mini replayer */}
      <Td className="pl-3">
        <QuickReplay handId={row.hand_id} playerId={row.player_id ?? playerId} />
      </Td>
      <Td className="pl-3 text-muted-foreground">{row.stakes ? handStakes(row.stakes) : ''}</Td>
      <Td className={cn('text-right tabular-nums', won != null && toneClass(winningsTone(won)))}>
        <span title={row.won_bb != null ? `${formatSignedBb(row.won_bb)} bb` : undefined}>{amount(won, chips, row.stakes)}</span>
      </Td>
      <Td className={cn('text-right tabular-nums', ev != null && toneClass(winningsTone(ev)))}>
        <span title={row.ev_diff_bb != null ? `${formatSignedBb(row.ev_diff_bb)} bb` : undefined}>{amount(ev, chips, row.stakes)}</span>
      </Td>
      <Td className="pr-4 text-muted-foreground">{row.played_at ? formatFullDateTime(row.played_at) : ''}</Td>
    </tr>
  );
  if (!menu) return tr;
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{tr}</ContextMenuTrigger>
      <ContextMenuContent onCloseAutoFocus={onMenuCloseAutoFocus}>{menu}</ContextMenuContent>
    </ContextMenu>
  );
}
