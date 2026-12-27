/**
 * Hand list street cells as Hand2Note draws them: a folded hero's later streets are blank, and a street's actions are cut to the
 * first three with a "+N" button that expands the street for every row. The cell lists only the
 * street's relevant actions, and "+N" counts those.
 */
import type { ActionItem, HandSummary } from '@/lib/api';

export const STREETS = ['preflop', 'flop', 'turn', 'river'] as const;
export type Street = (typeof STREETS)[number];

/** Actions a street cell shows before the "+N" button. */
export const MAX_STREET_ACTIONS = 3;

type StreetActions = Pick<HandSummary, 'preflop_actions' | 'flop_actions' | 'turn_actions' | 'river_actions'>;

/**
 * How many streets of the hand are shown (1 = preflop only ... 4 = river): hero's folding street is
 * the last one. Hero never folding shows every street.
 */
export function streetsShown(h: StreetActions): number {
  const lists = [h.preflop_actions, h.flop_actions, h.turn_actions, h.river_actions];
  for (let i = 0; i < lists.length; i++) {
    if (lists[i]?.some((a) => a.h && a.a === 'F')) return i + 1;
  }
  return STREETS.length;
}

/** Whether a street's cells are drawn (false = blank cell, the tail columns stay filled). */
export function streetVisible(h: StreetActions, street: Street): boolean {
  return STREETS.indexOf(street) < streetsShown(h);
}

/**
 * The actions a street cell lists (as Hand2Note does). Preflop: every non-fold action,
 * plus the row player's own fold, where the list stops; villain folds are never listed. Flop, turn
 * and river: every action up to and including the row player's fold.
 */
export function relevantActions(items: readonly ActionItem[], street: Street): ActionItem[] {
  const out: ActionItem[] = [];
  for (const a of items) {
    const heroFold = a.h && a.a === 'F';
    if (street === 'preflop' && a.a === 'F' && !a.h) continue;
    out.push(a);
    if (heroFold) break;
  }
  return out;
}

/** The actions a street cell lists, and how many the "+N" button hides. */
export function limitActions(items: ActionItem[], expanded: boolean): { shown: ActionItem[]; hidden: number } {
  if (expanded || items.length <= MAX_STREET_ACTIONS) return { shown: items, hidden: 0 };
  return { shown: items.slice(0, MAX_STREET_ACTIONS), hidden: items.length - MAX_STREET_ACTIONS };
}
