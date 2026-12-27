/** Restore pre-v40 selections only when they cover complete rows (hand_value.strength_filter). */
import { HV_KEYS, isHvKey } from '@/lib/hv-color';
import type { Step, Street } from './types';

const DRAWS = ['combo_draw', 'flush_draw', 'open_draw', 'inside_draw'];
const RIVER_ONLY = ['nut_flush_blocker', 'busted_draw', 'board_plays'];

export function needsStrengthSelection(step: Step): boolean {
  if (step.k !== 'hv') return false;
  const excluded = step.street === 'river' ? DRAWS : RIVER_ONLY;
  return step.street === 'preflop' || !Array.isArray(step.cats) || !step.cats.length
    || step.cats.some((key) => !isHvKey(key) || excluded.includes(key));
}

// The first click after a reselect prompt starts a fresh selection on that street.
export function toggleStrength(street: Street, selected: string[], key: string): string[] {
  if (needsStrengthSelection({ k: 'hv', street, cats: selected })) return [key];
  return selected.includes(key) ? selected.filter((item) => item !== key) : [...selected, key];
}

/**
 * Keep an ambiguous filter intact for the user to remove or replace. Dropping it
 * would silently widen the query. A successful upgrade discards its old caption.
 */
export function restoreStrengthStep(step: Step): Step {
  if (step.k !== 'hv' || !Array.isArray(step.cats) || step.cats.every(isHvKey)) return step;
  const keys = new Set(step.cats);
  function replace(old: string[], ...current: string[]) {
    if (!old.every((key) => keys.has(key))) return;
    for (const key of old) keys.delete(key);
    for (const key of current) keys.add(key);
  }
  replace(['tpwk', step.street === 'river' ? 'tptk' : 'tpgk'], 'top_pair');
  replace(['set', 'two_pairs_plus'], 'full_house_plus', 'flush', 'straight', 'three_kind', 'two_pair');
  if (step.street === 'river') {
    replace(['low_pair'], 'lower_pair');
  } else {
    replace(['trash', 'kq_kj_qj'], 'high_card');
    if (step.street === 'flop') {
      replace(['ace_high', 'overcards_akj'], 'unpaired_ace');
      replace(['low_pair', 'low_pockets', 'draw', 'gutshot'], 'lower_pair', ...DRAWS);
    } else {
      replace(['low_pair', 'draw_pair'], 'lower_pair');
      replace(['ace_high', 'overcards_akj', 'draw', 'gutshot'], 'unpaired_ace', ...DRAWS);
    }
  }
  const cats = HV_KEYS.filter((key) => keys.has(key));
  if (cats.length !== keys.size) return step;
  const restored: Step = { k: 'hv', street: step.street, cats };
  return needsStrengthSelection(restored) ? step : restored;
}
