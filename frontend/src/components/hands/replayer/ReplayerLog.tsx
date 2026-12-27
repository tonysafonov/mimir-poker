import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { positionClass } from '@/lib/general-notation';
import type { ActionVerb, Snapshot, StreetKey } from './useReplayerState';
import { PlayingCard } from './Cards';
import { ACTION_TEXT } from './PlayerSeat';
import { amountText, cardsText, type AmountFormat } from './replayText';

const STREET_TEXT: Record<StreetKey, string> = {
  preflop: 'text-muted-foreground',
  flop: 'text-street-flop',
  turn: 'text-street-turn',
  river: 'text-street-river',
  result: 'text-muted-foreground',
};

const LOG_VERB: Record<ActionVerb, () => string> = {
  fold: () => t('folds'),
  check: () => t('checks'),
  call: () => t('calls'),
  bet: () => t('bets'),
  raise: () => t('raises to'),
};

interface LogRow {
  step: number;
  street: StreetKey;
  label: string;
  cards: string[];
  actions: { step: number; position: string; isHero: boolean; text: string; verbClass: string }[];
}

/** One row per street reached so far: the street, its new cards, then each action. Future steps stay hidden. */
function logRows(snapshots: readonly Snapshot[], upTo: number, f: AmountFormat): LogRow[] {
  const rows: LogRow[] = [];
  for (let step = 0; step <= upTo && step < snapshots.length; step++) {
    const e = snapshots[step].event;
    if (e.kind === 'start') rows.push({ step, street: 'preflop', label: t('Preflop'), cards: [], actions: [] });
    else if (e.kind === 'street') rows.push({ step, street: e.street, label: e.label, cards: e.cards, actions: [] });
    else if (e.kind === 'action' && rows.length > 0) {
      const a = e.action;
      const verb = LOG_VERB[a.verb]();
      rows[rows.length - 1].actions.push({
        step,
        position: e.position,
        isHero: e.isHero,
        text: `${verb}${a.amount === null ? '' : ` ${amountText(a.amount, f)}`}${a.allIn ? t(', all-in') : ''}`,
        verbClass: a.allIn ? 'text-act-allin' : ACTION_TEXT[a.verb],
      });
    }
  }
  return rows;
}

/** The hand so far, street by street; click an action to jump to it. */
export default function ReplayerLog({
  snapshots,
  currentStep,
  format,
  onGoToStep,
}: {
  snapshots: readonly Snapshot[];
  currentStep: number;
  format: AmountFormat;
  onGoToStep: (step: number) => void;
}) {
  const rows = logRows(snapshots, currentStep, format);
  return (
    <ol aria-label={t('Actions so far')} className="divide-y divide-border-subtle rounded-card border border-border-subtle bg-surface-sunken">
      {rows.map((row) => (
        <li key={row.step} className="flex items-start gap-3 px-3 py-1.5">
          <button
            type="button"
            onClick={() => onGoToStep(row.step)}
            className={cn('flex w-28 shrink-0 items-center gap-1.5 rounded-control text-left text-xs font-semibold hover:text-foreground', STREET_TEXT[row.street])}
          >
            {row.label}
            {row.cards.length > 0 && (
              <span className="flex gap-0.5" aria-label={cardsText(row.cards)}>
                {row.cards.map((c, i) => (
                  <PlayingCard key={i} card={c} size="mini" className="shadow-none" />
                ))}
              </span>
            )}
          </button>
          <span className="flex min-w-0 flex-1 flex-wrap gap-x-1 gap-y-0.5 text-xs">
            {row.actions.length === 0 && <span className="py-0.5 text-subtle-foreground">{t('No action yet')}</span>}
            {row.actions.map((a) => (
              <button
                key={a.step}
                type="button"
                onClick={() => onGoToStep(a.step)}
                aria-current={a.step === currentStep ? 'step' : undefined}
                className={cn(
                  'rounded-control px-1.5 py-0.5 hover:bg-overlay-hover',
                  a.step === currentStep && 'bg-overlay-selected ring-1 ring-primary/60',
                )}
              >
                <span className={cn('font-semibold', a.isHero ? 'text-primary' : positionClass(a.position))}>
                  {a.isHero ? `${t('Hero')} ${a.position}` : a.position}
                </span>{' '}
                <span className={a.verbClass}>{a.text}</span>
              </button>
            ))}
          </span>
        </li>
      ))}
    </ol>
  );
}
