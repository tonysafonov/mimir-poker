/**
 * "Show Action Profit, bb/hand" of the Reports Preflop Range tab: one global
 * switch, default off, kept across launches (Hand2Note remembers it too). A UI
 * preference only, so localStorage. Read by PreflopRangeTab only (the Ranges tab); the stat popup's preflop heat map is a different grid with a
 * switch of its own in Hand2Note and does not read this store.
 */
import { useSyncExternalStore } from 'react';

export const SHOW_AP_KEY = 'ohm.reports.showActionProfit';

let current: boolean | null = null;
const listeners = new Set<() => void>();

function read(): boolean {
  if (current === null) {
    try {
      current = localStorage.getItem(SHOW_AP_KEY) === '1';
    } catch {
      current = false;
    }
  }
  return current;
}

export function setShowActionProfit(on: boolean): void {
  current = on;
  try {
    localStorage.setItem(SHOW_AP_KEY, on ? '1' : '0');
  } catch {
    // localStorage unavailable: the switch holds for this window
  }
  for (const l of listeners) l();
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function useShowActionProfit(): boolean {
  return useSyncExternalStore(subscribe, read, () => false);
}

/**
 * What a cell shows in Action Profit mode: its profit per hand, or nothing when that is exactly
 * 0 (a fold-only class, a hand-start page) or the class has no hands.
 */
export function cellProfit(apBb: number, hands: number): number | null {
  if (!hands) return null;
  const v = apBb / hands;
  return v === 0 ? null : v;
}

/**
 * The cell's shade family in Action Profit mode: a class with hands is positive when its profit
 * per hand is >= 0 (0 included, as Hand2Note colours it), else negative; no hands: none.
 */
export function profitTone(apBb: number, hands: number): 'pos' | 'neg' | null {
  if (!hands) return null;
  return apBb / hands >= 0 ? 'pos' : 'neg';
}
