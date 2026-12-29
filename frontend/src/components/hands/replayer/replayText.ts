import { t } from '@/lib/i18n';
/** Replayer wording: amounts in BB or cash, seat action labels, and the caption for each step. Pure, for tests. */
import { bb, moneyGrouped, stakesCurrency } from '@/lib/format';
import { SUIT_SYMBOL } from '@/lib/suits';
import type { ActionVerb, ReplayEvent, SeatAction } from './useReplayerState';

export interface AmountFormat {
  showBb: boolean;
  stakes?: string;
  bbAmount: number;
}

/** "2.5" (BB) or "$0.25". */
export function amountText(valueBb: number, f: AmountFormat): string {
  return f.showBb ? bb(valueBb, 2) : moneyGrouped(valueBb * f.bbAmount, stakesCurrency(f.stakes));
}

/** Unit suffix after a BB amount; amounts carry their own sign. */
export function unitText(f: AmountFormat): string {
  return f.showBb ? 'bb' : '';
}

const SEAT_VERB: Record<ActionVerb, () => string> = {
  fold: () => t('Fold'),
  check: () => t('Check'),
  call: () => t('Call'),
  bet: () => t('Bet'),
  raise: () => t('Raise'),
};

/** Short label on the seat: "Raise 7.5", "Call 2", "Check". */
export function seatActionText(a: SeatAction, f: AmountFormat): string {
  const verb = SEAT_VERB[a.verb]();
  return a.amount === null ? verb : `${verb} ${amountText(a.amount, f)}`;
}

/** "Q♥ 8♠ 4♣" */
export function cardsText(cards: readonly string[]): string {
  return cards
    .map((c) => {
      const rank = c.slice(0, -1).toUpperCase();
      return `${rank === '10' ? 'T' : rank}${SUIT_SYMBOL[c.slice(-1).toLowerCase()] ?? ''}`;
    })
    .join(' ');
}

const ACTOR_VERB: Record<ActionVerb, (amount: string) => string> = {
  fold: () => t('folds'),
  check: () => t('checks'),
  call: (a) => t('calls {amount}', { amount: a }),
  bet: (a) => t('bets {amount}', { amount: a }),
  raise: (a) => t('raises to {amount}', { amount: a }),
};

/** One line for a step: "CO raises to 2.5 bb", "Flop: Q♥ 8♠ 4♣", "Blinds: SB 0.5, BB 1". Empty for the result (the result line shows it). */
export function eventCaption(e: ReplayEvent, f: AmountFormat): string {
  const unit = unitText(f);
  const amt = (v: number) => (unit ? `${amountText(v, f)} ${unit}` : amountText(v, f));
  switch (e.kind) {
    case 'start':
      return e.blinds.length === 0
        ? t('Preflop')
        : t('Blinds: {blinds}', { blinds: e.blinds.map((b) => `${b.isHero ? t('Hero') : b.position} ${amountText(b.amount, f)}`).join(', ') });
    case 'action': {
      const actor = e.isHero ? t('Hero') : e.position;
      const text = ACTOR_VERB[e.action.verb](e.action.amount === null ? '' : amt(e.action.amount));
      return `${actor} ${text}${e.action.allIn ? t(', all-in') : ''}`;
    }
    case 'street':
      return `${e.label}: ${cardsText(e.cards)}`;
    case 'result':
      return '';
  }
}
