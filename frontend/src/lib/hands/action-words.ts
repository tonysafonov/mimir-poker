/**
 * Actions in words, one form for every hand view (the hands list line, the hand read-out, the
 * panel): "raise 4.5", "3-bet 14", "call", "bet 3", "all-in 19". Amounts in big blinds with one
 * decimal, trailing zeros dropped (lib/format `bb`), never Hand2Note's letter notation ("R2 C2
 * R14'"), so no legend is needed. A preflop raise is named by its place among the street's
 * raises: the first is a raise, then 3-bet, 4-bet, 5-bet (the 5th and later too). Our own words,
 * not checked against Hand2Note: chosen. Pure.
 *
 * `actionWord`: the hand detail's ids (`post_sb`, `raise`, `uncalled`, ...; backend
 * app/api/hands.py) as a verb, for sentences ("raises to"). An id with no entry reads with its
 * underscores as spaces.
 */
import type { ActionItem, HandAction } from '@/lib/api';
import { bb } from '@/lib/format';
import { t, tc } from '@/lib/i18n';

const ACTION_WORDS: Readonly<Record<string, () => string>> = {
  fold: () => t('folds'),
  check: () => t('checks'),
  call: () => t('calls'),
  bet: () => t('bets'),
  raise: () => t('raises to'),
  post_sb: () => t('posts SB'),
  post_bb: () => t('posts BB'),
  post_ante: () => t('posts ante'),
  straddle: () => t('straddles'),
  // The part of a bet nobody called, given back
  uncalled: () => t('gets back'),
};

export function actionWord(action: string): string {
  return ACTION_WORDS[action]?.() ?? action.replace(/_/g, ' ');
}

export type ActionStreet = 'preflop' | 'flop' | 'turn' | 'river';

/** What a token says, for its colour: `back` = an uncalled bet returned, `post` = a straddle. */
export type TokenKind = 'fold' | 'check' | 'call' | 'bet' | 'raise' | 'allin' | 'back' | 'post';

export interface ActionToken {
  text: string;
  kind: TokenKind;
  /** The row's player acted (drawn stronger). */
  own: boolean;
}

/** A bet size in words: one decimal, trailing zeros dropped ("4.5", "14", "0.5"). */
export const tokenAmount = (amountBb: number): string => bb(amountBb, 1);

/** "raise", "3-bet", "4-bet", "5-bet" for the n-th raise (1-based) of a preflop street; "raise" after the flop. */
export function raiseName(n: number, street: ActionStreet): string {
  if (street !== 'preflop' || n <= 1) return tc('action', 'raise');
  if (n === 2) return tc('action', '3-bet');
  if (n === 3) return tc('action', '4-bet');
  return tc('action', '5-bet');
}

interface Step {
  verb: 'fold' | 'check' | 'call' | 'bet' | 'raise';
  amount: number | null | undefined;
  allIn: boolean;
  own: boolean;
}

/** One action as a token; `raiseNo` = its place among the street's raises (raises only). */
function token(s: Step, street: ActionStreet, raiseNo: number, callAmount: boolean): ActionToken {
  const amount = s.amount != null && s.amount > 0 ? tokenAmount(s.amount) : '';
  if (s.verb === 'fold') return { text: tc('action', 'fold'), kind: 'fold', own: s.own };
  if (s.verb === 'check') return { text: tc('action', 'check'), kind: 'check', own: s.own };
  if (s.verb === 'call') {
    if (s.allIn) return { text: callAmount && amount ? `${tc('action', 'call all-in')} ${amount}` : tc('action', 'call all-in'), kind: 'allin', own: s.own };
    return { text: callAmount && amount ? `${tc('action', 'call')} ${amount}` : tc('action', 'call'), kind: 'call', own: s.own };
  }
  if (s.allIn) return { text: amount ? `${tc('action', 'all-in')} ${amount}` : tc('action', 'all-in'), kind: 'allin', own: s.own };
  const name = s.verb === 'bet' ? tc('action', 'bet') : raiseName(raiseNo, street);
  return { text: amount ? `${name} ${amount}` : name, kind: s.verb, own: s.own };
}

const LIST_VERBS: Readonly<Record<string, Step['verb']>> = { F: 'fold', X: 'check', C: 'call', B: 'bet', R: 'raise' };

/**
 * A hands-list street (`HandSummary.<street>_actions`) as tokens. The list's own rule picks the
 * actions (lib/hands/street-cells.ts `relevantActions`: no villain folds preflop, nothing after the
 * row player's fold); raises are counted over every action of the street. Calls carry no amount
 * here: the line stays short, the read-out has them.
 */
export function listTokens(items: readonly ActionItem[], street: ActionStreet): ActionToken[] {
  const out: ActionToken[] = [];
  let raises = 0;
  for (const a of items) {
    const verb = LIST_VERBS[a.a];
    if (!verb) continue;
    if (verb === 'raise') raises += 1;
    const ownFold = a.h && verb === 'fold';
    if (street === 'preflop' && verb === 'fold' && !a.h) continue;
    out.push(token({ verb, amount: a.v, allIn: !!a.ai, own: a.h }, street, raises, false));
    if (ownFold) break;
  }
  return out;
}

/** A plain-text line of tokens ("call · raise 4.5 · call"), for tooltips and labels. */
export function tokensText(tokens: readonly Pick<ActionToken, 'text'>[]): string {
  return tokens.map((x) => x.text).join(' · ');
}

const DETAIL_VERBS: ReadonlySet<string> = new Set(['fold', 'check', 'call', 'bet', 'raise']);

/**
 * One hand-detail action as a token (`own`: the row player acted). Posts of blinds and antes give
 * null: they are in the pot, not in the line. A straddle reads "straddle 2" (its total post), an
 * uncalled bet "gets back 3". `raiseNo`: the place of this raise among the street's raises.
 */
export function detailToken(a: Pick<HandAction, 'action' | 'amount_bb' | 'is_all_in'>, street: ActionStreet, raiseNo: number, own: boolean): ActionToken | null {
  if (DETAIL_VERBS.has(a.action)) {
    return token({ verb: a.action as Step['verb'], amount: a.amount_bb, allIn: a.is_all_in, own }, street, raiseNo, true);
  }
  const amount = a.amount_bb != null && a.amount_bb > 0 ? ` ${tokenAmount(a.amount_bb)}` : '';
  if (a.action === 'straddle' || a.action === 'post_straddle') return { text: `${tc('action', 'straddle')}${amount}`, kind: 'post', own };
  if (a.action === 'uncalled') return { text: `${tc('action', 'gets back')}${amount}`, kind: 'back', own };
  return null;
}
