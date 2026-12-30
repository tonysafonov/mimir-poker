/**
 * The highlight beside the record hands: the best session in cash, the best tournament in
 * tournaments, each with the session facts that are no single hand underneath.
 */
import { Trophy } from 'lucide-react';
import { Progress } from '@/components/ui/progress';
import { Panel, PanelHeader } from '@/components/ui/panel';
import { duration, formatMediumDate, formatSessionDate, grouped, pct, signedGrouped, signedMoneyGrouped, toneClass, winningsTone } from '@/lib/format';
import { bestFinish, bestTournament, finalTables, finishText } from '@/lib/home/highlight';
import { moneyIn } from '@/lib/home/tournament-curve';
import type { CareerFacts } from '@/lib/home/types';
import { DURATION_HINT } from '@/lib/sessions/time-hints';
import type { TournamentRow } from '@/lib/tournaments/types';
import { cn } from '@/lib/utils';
import { t } from '@/lib/i18n';

function Fact({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3" title={hint}>
      <dt className="truncate text-xs text-muted-foreground">{label}</dt>
      <dd className="shrink-0 text-sm font-medium text-foreground">{value}</dd>
    </div>
  );
}

function Headline({ title, amount, detail, tone, lines }: { title: string; amount: string; detail: string | null; tone: number; lines: string[] }) {
  return (
    <div className="flex flex-col gap-1">
      <p className="truncate text-sm text-muted-foreground">{title}</p>
      <p className={cn('flex h-row items-center text-xl font-semibold tabular-nums', toneClass(winningsTone(tone)))}>{amount}</p>
      {detail && <p className="text-xs text-subtle-foreground">{detail}</p>}
      {lines.map((l) => <p key={l} className="truncate text-xs text-muted-foreground">{l}</p>)}
    </div>
  );
}

function SessionFacts({ facts }: { facts: CareerFacts }) {
  const share = facts.sessions > 0 ? facts.winning_sessions / facts.sessions : 0;
  return (
    <div className="flex flex-col gap-2 border-t border-border-subtle pt-3">
      <div className="flex flex-col gap-1">
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-xs text-muted-foreground">{t('Winning sessions')}</span>
          <span className="text-sm font-medium text-foreground">{t('{hits} of {sample}', { hits: grouped(facts.winning_sessions), sample: grouped(facts.sessions) })} · {pct(share * 100, 0)}</span>
        </div>
        <Progress value={share * 100} className="h-1.5" aria-label={t('Winning sessions')} />
      </div>
      <dl className="flex flex-col gap-1">
        <Fact label={t('Table time')} value={t('{count} h', { count: grouped(Math.round(facts.played_s / 3600)) })} hint={DURATION_HINT} />
        <Fact label={t('Longest session')} value={duration(facts.longest_session_s)} hint={DURATION_HINT} />
        <Fact label={t('Most hands in a day')} value={grouped(facts.best_day_hands)} />
      </dl>
    </div>
  );
}

export default function HighlightPanel({ view, facts, rows, currency, hideMoney }: {
  view: 'cash' | 'tournament';
  facts: CareerFacts;
  /** Tournament rows (tournament view only). */
  rows: readonly TournamentRow[];
  /** The main currency, the one the curve draws. */
  currency: string | null;
  hideMoney: boolean;
}) {
  const s = facts.best_session;
  const top = view === 'tournament' ? bestTournament(rows, currency) : null;
  const finish = view === 'tournament' ? bestFinish(rows) : null;
  return (
    <Panel aria-label={view === 'tournament' ? t('Best tournament') : t('Best session')} className="gap-3">
      <PanelHeader icon={<Trophy />} title={view === 'tournament' ? t('Best tournament') : t('Best session')} />

      {view === 'cash' && (s ? (
        <Headline
          title={formatSessionDate(s.start)}
          amount={hideMoney || s.won === null ? `${signedGrouped(s.won_bb, 1)} bb` : signedMoneyGrouped(s.won, s.currency ?? undefined)}
          detail={hideMoney || s.won === null ? null : `${signedGrouped(s.won_bb, 1)} bb`}
          tone={s.won_bb}
          lines={[t('{hands} hands · {time} · EV {ev} bb', { hands: grouped(s.hands), time: duration(s.duration_s), ev: signedGrouped(s.won_ev_bb, 1) })]}
        />
      ) : <p className="text-sm text-muted-foreground">{t('No winning session yet.')}</p>)}

      {view === 'tournament' && (top ? (
        <Headline
          title={top.name || t('Tournament')}
          amount={hideMoney ? `${signedGrouped(top.bb_won, 1)} bb` : moneyIn(top.net_won as number, top.currency)}
          detail={top.first_hand_at ? formatMediumDate(top.first_hand_at) : null}
          tone={top.net_won as number}
          lines={[t('Place {place}', { place: finishText(top) })]}
        />
      ) : <p className="text-sm text-muted-foreground">{t('No tournament won money yet.')}</p>)}

      <div className="mt-auto flex flex-col gap-2">
        {view === 'tournament' && (
          <dl className="flex flex-col gap-1 border-t border-border-subtle pt-3">
            <Fact label={t('Best finish')} value={finish ? finishText(finish) : '--'} />
            <Fact label={t('Final tables')} value={grouped(finalTables(rows))} />
            <Fact label={t('Wins')} value={grouped(rows.filter((r) => r.place === 1).length)} />
          </dl>
        )}
        <SessionFacts facts={facts} />
      </div>
    </Panel>
  );
}
