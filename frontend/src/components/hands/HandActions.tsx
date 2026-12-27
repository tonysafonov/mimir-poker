import { t } from '@/lib/i18n';
import type { HandAction, BoardCards, HandPlayerDetail } from '@/lib/api';
import { CardBoxRow } from './CardDisplay';
import { readHand, type ReadLine } from '@/lib/hands/hand-read';
import { tokenAmount, type ActionStreet, type TokenKind } from '@/lib/hands/action-words';
import { cn } from '@/lib/utils';

/**
 * A hand's actions street by street, in words (lib/hands/hand-read.ts): the street, its new board
 * cards and, when the host has them, the pot it starts with (the hands list's street pots); then one
 * line of "position action" items. The row player's actions are drawn stronger. Shared by the Hands
 * tab's reader, the docked hand panel and the drawer's Text view.
 */

const STREET_LABEL: Record<ActionStreet, () => string> = {
  preflop: () => t('Preflop'),
  flop: () => t('Flop'),
  turn: () => t('Turn'),
  river: () => t('River'),
};

/** Street pots in big blinds, as the hands list row has them (absent = not shown). */
export type StreetPots = Partial<Record<'flop' | 'turn' | 'river', number>>;

const KIND_CLASS: Partial<Record<TokenKind, string>> = { allin: 'text-act-allin', back: 'text-subtle-foreground' };

function Item({ line }: { line: ReadLine }) {
  const own = line.token.own;
  return (
    <span className="whitespace-nowrap">
      <span className={cn('text-xs', own ? 'font-semibold text-primary' : 'text-subtle-foreground')}>{line.position}</span>{' '}
      <span className={cn(own ? 'font-semibold text-foreground' : 'text-muted-foreground', KIND_CLASS[line.token.kind])}>{line.token.text}</span>
    </span>
  );
}

function ExtraBoard({ label, board }: { label: string; board: BoardCards }) {
  const cards = [...board.flop, ...board.turn, ...board.river];
  if (cards.length === 0) return null;
  return (
    <div className="flex items-center gap-3 border-t border-border-subtle py-1.5">
      <span className="w-14 shrink-0 text-sm text-muted-foreground">{label}</span>
      <CardBoxRow cards={cards} />
    </div>
  );
}

export default function HandActionsDisplay({
  actions,
  board,
  extraBoards,
  owner,
  pots,
}: {
  actions: HandAction[];
  board: BoardCards;
  extraBoards?: BoardCards[];
  /** The row's player (lists that mix players); the hero by default. */
  owner?: Pick<HandPlayerDetail, 'is_hero' | 'username'>;
  pots?: StreetPots;
}) {
  const streets = readHand({ actions, board }, owner);
  return (
    <div className="flex flex-col">
      {streets.map((s) => {
        const pot = s.street === 'preflop' ? undefined : pots?.[s.street];
        return (
          <section key={s.street} aria-label={STREET_LABEL[s.street]()} className="border-t border-border-subtle py-1.5 first:border-t-0">
            <div className="flex min-h-control-sm items-center gap-3">
              <span className="w-14 shrink-0 text-sm font-medium text-foreground">{STREET_LABEL[s.street]()}</span>
              {s.cards.length > 0 && <CardBoxRow cards={s.cards} />}
              {pot !== undefined && pot > 0 && (
                <span className="ml-auto text-xs text-muted-foreground tabular-nums">{t('pot {bb} bb', { bb: tokenAmount(pot) })}</span>
              )}
            </div>
            {s.lines.length > 0 ? (
              <p className="mt-0.5 text-sm leading-relaxed">
                {s.lines.map((l, i) => (
                  <span key={i}>
                    {i > 0 && <span aria-hidden className="px-1 text-subtle-foreground">·</span>}
                    <Item line={l} />
                  </span>
                ))}
              </p>
            ) : (
              <p className="mt-0.5 text-sm text-subtle-foreground">{t('No action')}</p>
            )}
          </section>
        );
      })}
      {extraBoards?.map((eb, i) => (
        <ExtraBoard key={`board-${i + 2}`} label={t('Board {n}', { n: i + 2 })} board={eb} />
      ))}
    </div>
  );
}
