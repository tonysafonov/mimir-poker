/**
 * Review tab: the session's hands as facts (model: lib/review/brief.ts `factGroups`). Your marks,
 * the biggest wins, losses, calls and folds, a few hands each, a group left out when it has none.
 * Each row: cards, position, result in bb (money small), the pot and the line in words, and an
 * all-in's EV as a plain fact. Nothing here judges the play. A click opens the hand; the read tags
 * show on the hand being read only.
 */
import { Link } from 'react-router-dom';
import { CardBoxPair } from '@/components/hands/CardDisplay';
import ReadTags from '@/components/marked/ReadTags';
import { Skeleton } from '@/components/ui/skeleton';
import type { HandSummary } from '@/lib/api';
import { grouped, signedBb, toneClass, winningsTone } from '@/lib/format';
import { handMoney, handMoneyTone } from '@/lib/hands/list-format';
import { SESSION_LINK } from '@/lib/modern/filter';
import { FACT_MIN_BB, lookKey, type FactGroupId, type FactHand } from '@/lib/review/brief';
import { factLine } from '@/lib/review/hand-line';
import { cn } from '@/lib/utils';
import type { SessionHandsState } from './useSessionHands';
import { t } from '@/lib/i18n';

const GROUP_WORDS: Record<FactGroupId, { title: string; note?: string }> = {
  marks: { title: t('Your marks') },
  wins: { title: t('Biggest wins') },
  losses: { title: t('Biggest losses') },
  calls: { title: t('Biggest calls'), note: t('Your largest single call of the hand') },
  folds: { title: t('Biggest folds'), note: t('The most put in before folding') },
};

function HandRow({ item, reading, money, onRead }: { item: FactHand; reading: boolean; money: boolean; onRead: (hand: HandSummary) => void }) {
  const { hand } = item;
  const amount = hand.won_bb * hand.bb_amount;
  return (
    <li className={cn('flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border-subtle px-3 py-1 last:border-b-0', reading && 'bg-overlay-selected')}>
      <button
        type="button"
        onClick={() => onRead(hand)}
        aria-current={reading ? 'true' : undefined}
        className="flex min-h-row min-w-0 flex-1 basis-72 items-center gap-3 rounded-control text-left hover:bg-overlay-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <CardBoxPair card1={hand.card1} card2={hand.card2} />
        <span className="w-9 shrink-0 text-sm text-muted-foreground">{hand.position}</span>
        <span className="flex w-20 shrink-0 flex-col items-end leading-tight tabular-nums">
          <span className={cn('text-sm', toneClass(winningsTone(hand.won_bb)))}>{t('{bb} bb', { bb: signedBb(hand.won_bb) })}</span>
          {money && <span className={cn('text-2xs', toneClass(handMoneyTone(amount)))}>{handMoney(amount, false, hand.stakes)}</span>}
        </span>
        <span className="min-w-0 text-xs text-muted-foreground">{factLine(hand, item.call)}</span>
      </button>
      {reading && <ReadTags handId={hand.id} playerId={hand.player_id} tags={hand.tags} />}
    </li>
  );
}

export default function SessionHands({ hands, readingKey, onRead, money }: {
  hands: SessionHandsState;
  /** The hand open beside the list (lookKey). */
  readingKey: string | null;
  onRead: (hand: HandSummary) => void;
  /** Show each hand's money under its bb (cash, money not hidden). */
  money: boolean;
}) {
  if (hands.pending) {
    return (
      <div className="flex flex-col gap-2 p-3" aria-busy>
        {Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-control" />)}
      </div>
    );
  }
  if (hands.error) {
    return <p role="alert" className="p-4 text-sm text-money-neg">{t('Failed to load hands: {message}', { message: hands.error.message })}</p>;
  }
  if (hands.groups.length === 0) {
    return (
      <p className="p-4 text-sm text-muted-foreground">
        {t('No marks, and no hand of {n} bb or more.', { n: grouped(FACT_MIN_BB) })}{' '}
        <Link to="/explore/hands" state={SESSION_LINK} className="text-primary hover:underline">{t('All hands of this session')}</Link>
      </p>
    );
  }
  return (
    <div className="flex flex-col pb-1">
      {hands.groups.map((g) => {
        const words = GROUP_WORDS[g.id];
        return (
          <section key={g.id} aria-label={words.title} className="flex flex-col">
            <div className="flex flex-wrap items-baseline gap-x-3 px-3 pt-2 pb-1">
              <h4 className="text-label font-medium text-muted-foreground uppercase">{words.title}</h4>
              {words.note && <span className="text-xs text-subtle-foreground">{words.note}</span>}
            </div>
            <ul className="flex flex-col">
              {g.hands.map((item) => {
                const key = lookKey(item.hand);
                return <HandRow key={key} item={item} reading={key === readingKey} money={money} onRead={onRead} />;
              })}
            </ul>
          </section>
        );
      })}
      <p className="px-3 pt-2 text-xs text-subtle-foreground">{t('Each hand is listed once, in its first group.')}</p>
    </div>
  );
}
