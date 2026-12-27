/**
 * Decide first: the player's real hands of the spot, one at a time, result hidden until he answers.
 * Answers live in this component's state only, and nothing compares them with what was played.
 */
import { t } from '@/lib/i18n';
import { useMemo, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { PlayingCard } from '@/components/hands/replayer/Cards';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { getHandDetail, getHands, type HandListParams } from '@/lib/api';
import { bb, moneyClass, pct, signedBb } from '@/lib/format';
import { HEAVY_QUERY } from '@/lib/query-policy';
import type { ReportQuery } from '@/lib/reports/types';
import type { SavedSpot } from '@/lib/spots/types';
import {
  practiceParams, practiceQuery, practiceRound,
  type CallPrice, type FrontAction, type PracticeAnswer, type PracticeHand,
} from '@/lib/training/practice';
import { useModernFilter } from '../../filter/FilterContext';

const bbText = (v: number) => `${bb(v, 1)} bb`;

const VERB_TONE: Record<FrontAction['verb'], string> = {
  fold: 'text-act-fold',
  check: 'text-act-check',
  call: 'text-act-call',
  bet: 'text-act-bet',
  raise: 'text-act-raise',
  straddle: 'text-act-bet',
};

const VERB_WORD: Record<FrontAction['verb'], string> = {
  fold: t('Fold'), check: t('Check'), call: t('Call'), bet: t('Bet'), raise: t('Raise'), straddle: t('Straddle'),
};

/** "Raise 7.5 bb all-in": a raise's amount is its "to" amount. */
function actionText(a: Pick<FrontAction, 'verb' | 'amount_bb' | 'all_in'>): string {
  const amount = a.verb === 'fold' || a.verb === 'check' || a.amount_bb === null ? '' : ` ${bbText(a.amount_bb)}`;
  return `${VERB_WORD[a.verb]}${amount}${a.all_in ? ` ${t('all-in')}` : ''}`;
}

/** Under the `hands` head, so a change of the data reads the rows again; the round on screen stays (`Round`). */
const roundQuery = (params: HandListParams) => ({
  queryKey: ['hands', 'practice', params] as const,
  queryFn: async ({ signal }: { signal: AbortSignal }) => {
    const list = await getHands(params, signal);
    const details = await Promise.all(list.hands.map((h) => getHandDetail(h.id, h.player_id, signal).catch(() => null)));
    return { hands: practiceRound(list.hands, details), pages: list.total_pages };
  },
  ...HEAVY_QUERY,
});

function Fact({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">
        {hint ? <Tooltip><TooltipTrigger>{label}</TooltipTrigger><TooltipContent>{hint}</TooltipContent></Tooltip> : label}
      </dt>
      <dd>{children}</dd>
    </>
  );
}

const priceText = (p: CallPrice) => `${t('{call} into {pot}', { call: bbText(p.call_bb), pot: bbText(p.pot_bb) })} · ${pct(p.equity_pct, 0)}`;

function Reveal({ hand }: { hand: PracticeHand }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
      <Fact label={t('Played')}>{actionText(hand.played)}</Fact>
      {hand.price && <Fact label={t('Call price')} hint={t('Call ÷ (pot + call). Rake not counted.')}>{priceText(hand.price)}</Fact>}
      <Fact label={t('Result')}><span className={moneyClass(hand.won_bb, 1)}>{signedBb(hand.won_bb)} bb</span></Fact>
      <Fact label="EV" hint={t('All-in EV')}><span className={moneyClass(hand.ev_bb, 1)}>{signedBb(hand.ev_bb)} bb</span></Fact>
    </dl>
  );
}

function Question({ hand }: { hand: PracticeHand }) {
  return (
    <>
      <div className="flex items-center gap-3">
        <span className="flex gap-1">
          {hand.cards.map((c) => <PlayingCard key={c} card={c} size="board" />)}
        </span>
        <span className="flex flex-col text-sm">
          <span className="text-foreground">{hand.position} · {bbText(hand.stack_bb)}</span>
          <span className="text-muted-foreground">{hand.stakes}</span>
        </span>
      </div>
      <p className="flex flex-wrap gap-x-3 gap-y-1 text-sm">
        {hand.front.length === 0 && <span className="text-muted-foreground">{t('Unopened')}</span>}
        {hand.front.map((a, i) => (
          <span key={i}>
            <span className="text-muted-foreground">{a.position}</span> <span className={VERB_TONE[a.verb]}>{actionText(a)}</span>
          </span>
        ))}
        <span className="text-muted-foreground">{t('Pot {amount}', { amount: bbText(hand.pot_bb) })}</span>
      </p>
    </>
  );
}

function Answers({ hand, picked, onPick }: { hand: PracticeHand; picked: PracticeAnswer | null; onPick: (a: PracticeAnswer) => void }) {
  const options: { id: PracticeAnswer; label: string; off?: boolean }[] = [
    { id: 'fold', label: t('Fold') },
    { id: 'call', label: hand.free ? t('Check') : t('Call') },
    { id: 'raise', label: t('Raise'), off: !hand.can_raise },
  ];
  return (
    <div className="flex gap-2">
      {options.map((o) => (
        <Button
          key={o.id}
          size="sm"
          variant={picked === o.id ? 'default' : 'outline'}
          disabled={picked !== null || o.off}
          onClick={() => onPick(o.id)}
        >
          {o.label}
        </Button>
      ))}
    </div>
  );
}

/** One round. The hands are fixed at the start: an import during the round doesn't swap them. */
function Round({ hands, onMore }: { hands: readonly PracticeHand[]; onMore: () => void }) {
  const [round] = useState(hands);
  const [at, setAt] = useState(0);
  const [picked, setPicked] = useState<PracticeAnswer | null>(null);
  const hand = round[at];
  if (!hand) {
    return (
      <div className="flex items-center gap-3 text-sm text-muted-foreground">
        {round.length} / {round.length}
        <Button size="sm" variant="outline" onClick={onMore}>{t('More hands')}</Button>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <span className="text-xs text-muted-foreground">{at + 1} / {round.length}</span>
      <Question hand={hand} />
      <Answers hand={hand} picked={picked} onPick={setPicked} />
      {picked && (
        <>
          <Reveal hand={hand} />
          <Button
            size="sm"
            className="self-start"
            onClick={() => {
              setAt(at + 1);
              setPicked(null);
            }}
          >
            {t('Next')}
          </Button>
        </>
      )}
    </div>
  );
}

/** Draws rounds from one list of hands. A later page gives the older hands; after the last, the first again. */
function Rounds({ query }: { query: ReportQuery }) {
  const [draw, setDraw] = useState({ page: 1, round: 0 });
  const read = useQuery(roundQuery(practiceParams(query, draw.page)));
  if (!read.data) {
    return read.isError
      ? <p className="text-sm text-muted-foreground">{t('Could not load')}</p>
      : <Skeleton className="h-40 w-full" />;
  }
  const { hands, pages } = read.data;
  if (hands.length === 0) return <p className="text-sm text-muted-foreground">{t('No hands')}</p>;
  return (
    <Round
      key={draw.round}
      hands={hands}
      onMore={() => setDraw({ page: draw.page < pages ? draw.page + 1 : 1, round: draw.round + 1 })}
    />
  );
}

export default function DecideFirst({ spot }: { spot: Pick<SavedSpot, 'steps' | 'session_type'> }) {
  const { filter, workspaceId } = useModernFilter();
  const query = useMemo(() => practiceQuery(filter, spot, workspaceId, new Date()), [filter, spot, workspaceId]);
  return (
    <section className="flex flex-col gap-3 brand-panel p-4">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-base text-foreground">{t('Decide first')}</h2>
        <Tooltip>
          <TooltipTrigger className="text-xs text-muted-foreground">{t('First preflop decision')}</TooltipTrigger>
          <TooltipContent>{t('Your real hands, newest first. Answers are not saved or graded.')}</TooltipContent>
        </Tooltip>
      </div>
      <Rounds key={JSON.stringify(query)} query={query} />
    </section>
  );
}
