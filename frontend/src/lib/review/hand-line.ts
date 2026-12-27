/**
 * Review tab, a hand to look at in a few words: the pot it became and where the player last acted
 * ("3-bet pot · river call"), or for an all-in the street it went in on ("all-in on the flop").
 * Read from the hand list row's actions (lib/api.ts HandSummary). Pure.
 *
 * Words of our own, not Hand2Note's: the pot is named by the preflop raises (none: limped; one:
 * single-raised; two: 3-bet; three: 4-bet; more: 5-bet+). Not checked against Hand2Note: chosen.
 */
import type { ActionItem, HandSummary } from '@/lib/api';
import { signedBb, trimmed } from '@/lib/format';
import { t, tc } from '@/lib/i18n';

type Streets = Pick<HandSummary, 'preflop_actions' | 'flop_actions' | 'turn_actions' | 'river_actions'>;

export type LineStreet = 'preflop' | 'flop' | 'turn' | 'river';
const STREETS: readonly LineStreet[] = ['preflop', 'flop', 'turn', 'river'];

const actionsOf = (h: Streets, s: LineStreet): readonly ActionItem[] => h[`${s}_actions`] ?? [];

export type PotKind = 'limped' | 'single' | '3bet' | '4bet' | '5bet';

/** The pot by its preflop raises; null when nobody put money in voluntarily (a walk). */
export function potKind(h: Streets): PotKind | null {
  const pre = actionsOf(h, 'preflop');
  const raises = pre.filter((a) => a.a === 'R').length;
  if (raises === 0) return pre.some((a) => a.a === 'C') ? 'limped' : null;
  return raises === 1 ? 'single' : raises === 2 ? '3bet' : raises === 3 ? '4bet' : '5bet';
}

/** The first street with an all-in on it, by anyone; null without one. */
export function allInStreet(h: Streets): LineStreet | null {
  return STREETS.find((s) => actionsOf(h, s).some((a) => a.ai)) ?? null;
}

/** The player's last action and its street; null when the list has none of theirs. */
export function lastOwnAction(h: Streets): { street: LineStreet; action: ActionItem } | null {
  for (let i = STREETS.length - 1; i >= 0; i--) {
    const own = actionsOf(h, STREETS[i]).filter((a) => a.h);
    if (own.length) return { street: STREETS[i], action: own[own.length - 1] };
  }
  return null;
}

const POT_WORDS: Record<PotKind, string> = {
  limped: tc('hand line', 'limped pot'),
  single: tc('hand line', 'single-raised pot'),
  '3bet': tc('hand line', '3-bet pot'),
  '4bet': tc('hand line', '4-bet pot'),
  '5bet': tc('hand line', '5-bet+ pot'),
};

const STREET_WORDS: Record<LineStreet, string> = {
  preflop: tc('hand line', 'preflop'),
  flop: tc('hand line', 'flop'),
  turn: tc('hand line', 'turn'),
  river: tc('hand line', 'river'),
};

const ACTION_WORDS: Record<string, string> = {
  F: tc('hand line', 'fold'),
  X: tc('hand line', 'check'),
  C: tc('hand line', 'call'),
  B: tc('hand line', 'bet'),
  R: tc('hand line', 'raise'),
};

const ALL_IN_WORDS: Record<LineStreet, string> = {
  preflop: t('all-in preflop'),
  flop: t('all-in on the flop'),
  turn: t('all-in on the turn'),
  river: t('all-in on the river'),
};

function lastActionWords(h: Streets): string | null {
  const last = lastOwnAction(h);
  if (!last) return null;
  const word = last.action.ai ? tc('hand line', 'all-in') : ACTION_WORDS[last.action.a];
  return word ? tc('hand line', '{street} {action}', { street: STREET_WORDS[last.street], action: word }) : null;
}

/** "3-bet pot · river call"; the parts that can't be read are left out ('' with neither). */
export function handLine(h: Streets): string {
  const pot = potKind(h);
  const parts: string[] = [];
  if (pot) parts.push(POT_WORDS[pot]);
  const last = lastActionWords(h);
  if (last) parts.push(last);
  return parts.join(' · ');
}

/**
 * An all-in's EV is said when it differs from the result by at least this, bb: rounds out the
 * stored two decimals (as Home's records do). Not checked against Hand2Note: chosen.
 */
export const ALL_IN_EV_MIN_BB = 0.05;

/**
 * A hand of the Review list in words, facts only: the pot, then the call it was listed for ("river
 * call 33.5 bb") or the player's last action, then, when an all-in's EV differs from the result,
 * the street of the all-in and that EV ("all-in on the turn · all-in EV -68.7 bb"). Never a verdict.
 */
export function factLine(
  h: Streets & Pick<HandSummary, 'won_bb' | 'all_in_ev_bb'>,
  call?: { call_bb: number; street: LineStreet },
): string {
  const parts: string[] = [];
  const pot = potKind(h);
  if (pot) parts.push(POT_WORDS[pot]);
  const allIn = allInStreet(h);
  const ev = allIn !== null && Math.abs(h.all_in_ev_bb - h.won_bb) >= ALL_IN_EV_MIN_BB;
  if (call) {
    parts.push(tc('hand line', '{street} call {bb} bb', { street: STREET_WORDS[call.street], bb: trimmed(call.call_bb, 1) }));
  } else if (!ev) {
    const last = lastActionWords(h);
    if (last) parts.push(last);
  }
  if (ev && allIn) {
    parts.push(ALL_IN_WORDS[allIn]);
    parts.push(t('all-in EV {bb} bb', { bb: signedBb(h.all_in_ev_bb) }));
  }
  return parts.join(' · ');
}

/** "all-in preflop", "all-in on the flop"; '' without an all-in. */
export function allInWords(h: Streets): string {
  const street = allInStreet(h);
  if (!street) return '';
  return ALL_IN_WORDS[street];
}
