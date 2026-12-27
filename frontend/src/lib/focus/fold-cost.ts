/**
 * What folding every hand of a spot costs, and a spot's EV against that. Pure.
 *
 * Folding costs the blind already posted, in bb/100 of the hands in that seat; any other seat folds
 * for free. The seat is the player's own: `pos` in the `start` view, the first half of `pair` in the
 * `pot` view (never `raiser`, or the second half of `pair`: those are the opponent's). A node above
 * the seat level takes its seats' baselines by hands.
 *
 * Null = not known, and no number stands in for it: a `multiway` pot or an 'other' names no seat, a
 * tree cut by other levels has none to read, and a blind posted out of turn isn't the seat's. Cash
 * only: tournament antes change the price, so a tournament tree has no baseline at all.
 */
import type { Interval } from '@/lib/spots/row';
import type { SpotKeys, SpotNode, SpotTreeResponse } from './types';

// not checked against Hand2Note: chosen
/** Big blind: folding every hand loses one blind per hand. */
export const FOLD_BASELINE_BB = -100;
/** Small blind: half a blind per hand. */
export const FOLD_BASELINE_SB = -50;
/** Any other seat. */
export const FOLD_BASELINE_OTHER = 0;

const OTHER = 'other';
const POSTED_BLIND = 'posted_blind';

/** The bb/100 of folding every hand from a seat (`Pos`). */
export function foldBaseline(pos: string): number {
  if (pos === 'BB' || pos === 'BBHU') return FOLD_BASELINE_BB;
  if (pos === 'SB' || pos === 'SBHU') return FOLD_BASELINE_SB;
  return FOLD_BASELINE_OTHER;
}

/** The seats of a node: `own` the player's, `opp` the raiser's or the one opponent's, when its path says. */
export function spotSeats(keys: SpotKeys): { own?: string; opp?: string } {
  const { pos, raiser, pair } = keys;
  if (pos) return { own: pos, ...(raiser ? { opp: raiser } : {}) };
  if (!pair || pair === 'multiway') return {};
  const [own, opp] = pair.split('_vs_');
  return { own, opp };
}

/** Parts' baselines by hands; null when no part has hands, or one that has is not known. */
export function blendedBaseline(parts: readonly { hands: number; baseline: number | null }[]): number | null {
  const played = parts.filter((p) => p.hands > 0);
  const hands = played.reduce((sum, p) => sum + p.hands, 0);
  if (hands === 0 || played.some((p) => p.baseline === null)) return null;
  return played.reduce((sum, p) => sum + p.hands * (p.baseline as number), 0) / hands;
}

/** Each node's baseline by id, `start` and `pot` alike. A tournament tree gives an empty map. */
export function foldBaselines(tree: Pick<SpotTreeResponse, 'session_type' | 'nodes'>): ReadonlyMap<string, number | null> {
  const out = new Map<string, number | null>();
  if (tree.session_type !== 'cash') return out;
  const children = new Map<string, SpotNode[]>();
  for (const node of tree.nodes) {
    if (node.parent !== null) children.set(node.parent, [...(children.get(node.parent) ?? []), node]);
  }
  const read = (node: SpotNode): number | null => {
    if (node.keys.spot === POSTED_BLIND) return null;
    const { own } = spotSeats(node.keys);
    if (own !== undefined) return own === OTHER ? null : foldBaseline(own);
    return blendedBaseline((children.get(node.id) ?? []).map((n) => ({ hands: n.hands, baseline: out.get(n.id) ?? null })));
  };
  // The list has parents first: backwards, every child is read before its parent
  for (const node of [...tree.nodes].reverse()) out.set(node.id, read(node));
  return out;
}

export interface VsFold {
  /** EV - baseline, bb/100 of the spot's hands. */
  value: number;
  ci: Interval | null;
}

/** A spot's EV against folding it; null without a baseline or an EV. */
export function vsFold(spot: { ev_bb100: number | null; ev_ci: Interval | null }, baseline: number | null): VsFold | null {
  if (baseline === null || spot.ev_bb100 === null) return null;
  return { value: spot.ev_bb100 - baseline, ci: spot.ev_ci && [spot.ev_ci[0] - baseline, spot.ev_ci[1] - baseline] };
}
