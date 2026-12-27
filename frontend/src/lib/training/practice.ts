/**
 * Training › Practice, decide first, as a model: which hands a round draws and what one hand shows
 * before and after the answer. A hand goes in as the list row and its detail; `PracticeHand` splits
 * them so that the question holds nothing about how the hand went.
 *
 * Mimir Poker's own feature, with no Hand2Note behaviour to match. There is no solver: nothing here
 * says an answer is right or wrong, and answers are not stored. Pure (no React).
 */
import type { HandAction, HandDetail, HandListParams, HandSummary } from '@/lib/api';
import { denoise } from '@/lib/format';
import { applySpot, toQuery, type ModernFilter } from '@/lib/modern/filter';
import { targetOf } from '@/lib/players/target';
import type { ReportQuery } from '@/lib/reports/types';
import type { SavedSpot } from '@/lib/spots/types';

/** Hands in one round. Not checked against Hand2Note: chosen. */
export const PRACTICE_HANDS = 10;

/** Rows read for a round: a walk has no decision, so some rows give no hand. Not checked against Hand2Note: chosen. */
const PRACTICE_ROWS = 20;

export type PracticeAnswer = 'fold' | 'call' | 'raise';

export type FrontVerb = 'fold' | 'check' | 'call' | 'bet' | 'raise' | 'straddle';

/** One action in front of the player. `amount_bb` as `HandAction` writes it. */
export interface FrontAction {
  position: string;
  verb: FrontVerb;
  amount_bb: number | null;
  all_in: boolean;
}

/** What the call costs; the equity is call / (pot + call), rake not counted. */
export interface CallPrice {
  call_bb: number;
  pot_bb: number;
  equity_pct: number;
}

/** What the player really did at this decision. */
export interface PlayedAction {
  answer: PracticeAnswer;
  verb: Exclude<FrontVerb, 'straddle'>;
  amount_bb: number | null;
  all_in: boolean;
}

export interface PracticeHand {
  id: string;
  /** The question: shown before the answer. */
  cards: [string, string];
  stakes: string;
  position: string;
  stack_bb: number;
  front: FrontAction[];
  pot_bb: number;
  /** Nothing to call: the Call answer reads Check. */
  free: boolean;
  /** False when calling takes his whole stack. */
  can_raise: boolean;
  /** The reveal: shown after the answer. */
  price: CallPrice | null;
  played: PlayedAction;
  won_bb: number;
  ev_bb: number;
}

/**
 * The spot's hands of the player on the bar, with the bar's stakes, game type and clean view. Its
 * date and session don't apply, as in `workPeriods`: the spot is practised over all his hands.
 */
export function practiceQuery(f: ModernFilter, spot: Pick<SavedSpot, 'steps' | 'session_type'>, workspaceId: number, now: Date): ReportQuery {
  const opened = applySpot(f, { steps: spot.steps, session_type: spot.session_type });
  const base = { ...opened, steps: opened.steps.filter((s) => s.k !== 'date' && s.k !== 'session') };
  return toQuery(base, workspaceId, now, spot.session_type);
}

/** Newest first, so the result can't choose the hands. Only hands with the player's cards known. */
export function practiceParams(q: ReportQuery, page: number): HandListParams {
  return { chain: q.chain, ...targetOf(q), page, per_page: PRACTICE_ROWS, sort: 'played_at', order: 'desc', known_pockets_only: true };
}

const PLAYED: Partial<Record<string, { answer: PracticeAnswer; verb: PlayedAction['verb'] }>> = {
  fold: { answer: 'fold', verb: 'fold' },
  check: { answer: 'call', verb: 'check' },
  call: { answer: 'call', verb: 'call' },
  bet: { answer: 'raise', verb: 'bet' },
  raise: { answer: 'raise', verb: 'raise' },
};

const VERBS: ReadonlySet<string> = new Set<FrontVerb>(['fold', 'check', 'call', 'bet', 'raise', 'straddle']);

/** Chips in front of each player and the antes, after these preflop actions (the replayer's rules). */
function chipsAfter(actions: readonly HandAction[]): { bets: Map<string, number>; antes: Map<string, number> } {
  const bets = new Map<string, number>();
  const antes = new Map<string, number>();
  for (const a of actions) {
    const amount = a.amount_bb ?? 0;
    const shown = bets.get(a.player) ?? 0;
    switch (a.action) {
      case 'post_ante': antes.set(a.player, (antes.get(a.player) ?? 0) + amount); break;
      case 'post_sb': case 'post_bb': case 'call': case 'bet': bets.set(a.player, shown + amount); break;
      // A straddle is the player's total post, a raise its "to" amount
      case 'straddle': case 'raise': bets.set(a.player, Math.max(shown, amount)); break;
    }
  }
  return { bets, antes };
}

/** The actions worth reading: a fold counts only from a player who has already acted. */
function frontActions(actions: readonly HandAction[]): FrontAction[] {
  const acted = new Set<string>();
  return actions.flatMap((a): FrontAction[] => {
    if (!VERBS.has(a.action) || (a.action === 'fold' && !acted.has(a.player))) return [];
    acted.add(a.player);
    return [{ position: a.position, verb: a.action as FrontVerb, amount_bb: a.amount_bb, all_in: a.is_all_in }];
  });
}

/**
 * One hand as a question: the row player's first preflop decision. Null when he has none (a walk)
 * or his cards aren't known. Actions name the workspace's hero "Hero", so the row player is found
 * through his seat: he may be someone else.
 *
 * The call is capped by his stack, and the pot counts each player up to what he himself would have
 * in: a bigger shove comes back to the raiser, as far as it is above him.
 */
export function practiceHand(row: HandSummary, detail: HandDetail): PracticeHand | null {
  const seat = detail.players.find((p) => (row.player_id === undefined ? p.is_hero : p.player_id === row.player_id));
  if (!seat?.card1 || !seat.card2) return null;
  const preflop = detail.actions.filter((a) => a.street === 'preflop');
  const own = (a: HandAction) => (seat.is_hero ? a.is_hero : !a.is_hero && a.player === seat.username);
  const at = preflop.findIndex((a) => own(a) && PLAYED[a.action] !== undefined);
  if (at < 0) return null;

  const decision = preflop[at];
  const before = preflop.slice(0, at);
  const { bets, antes } = chipsAfter(before);
  const mine = bets.get(decision.player) ?? 0;
  const top = Math.max(0, ...bets.values());
  const left = seat.stack_bb > 0 ? seat.stack_bb - mine - (antes.get(decision.player) ?? 0) : Infinity;
  const call = denoise(Math.max(0, Math.min(top - mine, left)));
  const dead = (detail.cash_drop_bb ?? 0) + [...antes.values()].reduce((sum, v) => sum + v, 0);
  const pot = [...bets.values()].reduce((sum, v) => sum + Math.min(v, mine + call), dead);
  const played = PLAYED[decision.action]!;

  return {
    id: row.id,
    cards: [seat.card1, seat.card2],
    stakes: detail.stakes,
    position: seat.position,
    stack_bb: seat.stack_bb,
    front: frontActions(before),
    pot_bb: pot,
    free: call === 0,
    can_raise: denoise(left - call) > 0,
    price: call > 0 ? { call_bb: call, pot_bb: pot, equity_pct: (100 * call) / (pot + call) } : null,
    played: { ...played, amount_bb: decision.amount_bb, all_in: decision.is_all_in },
    won_bb: row.won_bb,
    ev_bb: row.all_in_ev_bb,
  };
}

/** A round: the rows that have a decision, up to `PRACTICE_HANDS`. `details[i]` belongs to `rows[i]`; null = it could not be read. */
export function practiceRound(rows: readonly HandSummary[], details: readonly (HandDetail | null)[]): PracticeHand[] {
  return rows
    .flatMap((row, i) => {
      const detail = details[i];
      const hand = detail ? practiceHand(row, detail) : null;
      return hand ? [hand] : [];
    })
    .slice(0, PRACTICE_HANDS);
}
