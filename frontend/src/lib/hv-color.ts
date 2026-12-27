/**
 * Hand strength labels and display order from backend/app/hand_value.py.
 * Draw labels through st(). Colours come from the category tokens in index.css.
 */
export const HV_CATEGORY_LABELS = {
  full_house_plus: 'Full house or better',
  flush: 'Flush',
  straight: 'Straight',
  three_kind: 'Three of a kind',
  two_pair: 'Two pair',
  overpair: 'Overpair',
  top_pair: 'Top pair',
  middle_pair: 'Middle pair',
  lower_pair: 'Low pair',
  combo_draw: 'Combo draw',
  flush_draw: 'Flush draw',
  open_draw: 'Two-way straight draw',
  inside_draw: 'Gutshot',
  nut_flush_blocker: 'Nut flush blocker',
  busted_draw: 'Missed draw',
  unpaired_ace: 'Ace high',
  high_card: 'High card',
  board_plays: 'Board plays',
  other: 'Other',
} as const;

export type HvKey = keyof typeof HV_CATEGORY_LABELS;
export const HV_KEYS = Object.keys(HV_CATEGORY_LABELS) as readonly HvKey[];

export function isHvKey(key: string): key is HvKey {
  return Object.hasOwn(HV_CATEGORY_LABELS, key);
}

/** CSS colour for a hand-value category: `var(--hv-<key>)`, neutral `--hv-other` for an unknown key. */
export function hvColor(key: string | null | undefined): string {
  const k = key && isHvKey(key) ? key : 'other';
  return `var(--hv-${k.replaceAll('_', '-')})`;
}
