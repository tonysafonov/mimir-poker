/**
 * Hands list cell formats as Hand2Note 4.1.261 shows them (compared side by side), pure.
 */
import type { ActionItem, HandSummary } from '@/lib/api';
import { formatHandMoney, roundHalfEven, invariantString } from '@/lib/format/h2n';
import { formatStakes, isChipStakes } from '@/lib/utils';
import { cashSymbol, moneyTone, signedGrouped, signedMoneyGrouped, stakesCurrency, trimmed, type MoneyTone } from '@/lib/format/number';

/** Hole cards, higher rank first, then by suit (OrderByRankThenBySuit): "6Q" -> "Q6". */
const RANKS = '23456789TJQKA';
const SUITS = 'cdhs';
export function orderHoleCards(c1: string, c2: string): [string, string] {
  const key = (c: string) => RANKS.indexOf(c[0]) * 4 + Math.max(SUITS.indexOf(c[1]), 0);
  return key(c1) >= key(c2) ? [c1, c2] : [c2, c1];
}

/** A bet / raise / call size in whole big blinds, half to even on amount / big blind (1.5 -> 2, 2.5 -> 2, 19.5 -> 20). */
export function wholeBb(amountOverBb: number): string {
  return invariantString(roundHalfEven(amountOverBb, 0));
}

/** An action token's amount: the backend's whole-bb `w` when the list sends it, else `v` rounded here. */
export function actionAmount(a: ActionItem & { w?: number | null }): string {
  if (a.w != null) return String(a.w);
  return a.v != null ? wholeBb(a.v) : '';
}

/** The all-in mark: a quote after the token ("R19'"). */
export const allInMark = (a: { ai?: boolean | null }) => (a.ai ? "'" : '');

/** A street pot in big blinds: below 5 one decimal, from 5 up a whole number (half to even). */
export function streetPot(v: number): string {
  // Float noise (22.500000000000004) must not break the half-even tie: snap to 1e-9 first
  v = Math.round(v * 1e9) / 1e9;
  return v < 5 ? invariantString(roundHalfEven(v, 1)) : invariantString(roundHalfEven(v, 0));
}

/** Won / EV Diff. money cell: "0$" for zero (shown in the negative colour by the grid), else no trailing zeros. */
export function handWon(v: number, stakes?: string | null): string {
  return (Math.abs(v) < 0.005 ? '0$' : formatHandMoney(v)).replace('$', cashSymbol(stakesCurrency(stakes)));
}

/** Stakes cell: "NL $0.05/$0.10" for cash; tournament blinds as formatStakes. */
export function handStakes(stakes: string): string {
  if (isChipStakes(stakes)) return formatStakes(stakes);
  const m = stakes.match(/^\$?([\d.]+)\/\$?([\d.]+)$/);
  return m ? `NL $${m[1]}/$${m[2]}` : stakes;
}

/*
 * Mimir Poker's own forms for the Hands tab's reader and the shared hand lists (HandExplorer):
 * one number form with the rest of the app (lib/format), not Hand2Note's cell strings above,
 * which the Stats tab's hands list (components/general/GeneralHandRow.tsx) keeps.
 */

/** A hand's result in money: "+$0.07", "-$0.15", "0" for zero (drawn muted, `handMoneyTone`). Tournament chips: "+12,500", "-117,000", "0". */
export function handMoney(v: number, chips = false, stakes?: string | null): string {
  if (chips) return Math.abs(v) < 0.5 ? '0' : signedGrouped(v, 0);
  return Math.abs(v) < 0.005 ? '0' : signedMoneyGrouped(v, stakesCurrency(stakes));
}

/** The money colour of `handMoney`: zero is neutral, not a loss. */
export function handMoneyTone(v: number, chips = false): MoneyTone {
  return moneyTone(v, chips ? 0 : 2);
}

/**
 * Won minus all-in EV, in big blinds, or null when there is no difference to show: a hand without
 * an all-in has its EV equal to its result (backend money.py), and an all-in that ran at its
 * equity has none either (the list's EV Diff. sort uses the same 1e-6 tolerance).
 */
export function evGapBb(h: { won_bb: number; all_in_ev_bb: number | null | undefined }): number | null {
  if (h.all_in_ev_bb === null || h.all_in_ev_bb === undefined) return null;
  const gap = h.won_bb - h.all_in_ev_bb;
  return Math.abs(gap) < 1e-6 ? null : gap;
}

/** The stakes as the rest of the app writes them: "NL2", tournament blinds "125/250" (lib/utils formatStakes). */
export const stakesShort = formatStakes;

/** A row's street pots for a hand read-out (components/hands/HandActions.tsx): the streets it reached. */
export function rowPots(h: Pick<HandSummary, 'flop_cards' | 'flop_pot' | 'turn_card' | 'turn_pot' | 'river_card' | 'river_pot'>): { flop?: number; turn?: number; river?: number } {
  return {
    ...(h.flop_cards.length > 0 ? { flop: h.flop_pot } : {}),
    ...(h.turn_card ? { turn: h.turn_pot } : {}),
    ...(h.river_card ? { river: h.river_pot } : {}),
  };
}

/** A result in big blinds, one decimal, trailing zero dropped, sign first: "-7.5", "+21", "0". */
export function resultBb(v: number): string {
  const r = Math.round(Math.abs(v) * 10) / 10;
  if (r === 0) return '0';
  return `${v > 0 ? '+' : '-'}${trimmed(r, 1)}`;
}
