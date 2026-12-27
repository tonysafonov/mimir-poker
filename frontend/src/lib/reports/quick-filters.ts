import { t } from '@/lib/i18n';
import type { QuickFilter } from './types.ts';

export interface QuickSection {
  id: 'preflop' | 'postflop' | 'extras';
  title: string;
  items: QuickFilter[];
}

/**
 * The Quick Filters tab layout: Hand2Note's two columns (preflop, then postflop) in the API order
 * (which is Hand2Note's order), then our own extras in a section of their own. The API order is
 * kept inside every section; nothing is regrouped by street.
 */
export function groupQuickFilters(list: QuickFilter[]): QuickSection[] {
  const sections: QuickSection[] = [
    { id: 'preflop', title: t('Preflop'), items: list.filter((q) => q.h2n && q.group === 'preflop') },
    { id: 'postflop', title: t('Postflop'), items: list.filter((q) => q.h2n && q.group !== 'preflop') },
    { id: 'extras', title: t('More filters'), items: list.filter((q) => !q.h2n) },
  ];
  return sections.filter((s) => s.items.length > 0);
}

/**
 * The quick-filter selection after a toggle. Every item is an independent on/off toggle, as in
 * Hand2Note (all toggled ones must match). The selection is
 * kept in street order (`orderQuick`), so the group's last row, its hit, is on the deepest street:
 * Hand2Note counts the opportunity at the latest street among the toggled filters and needs the
 * earlier streets' ones taken.
 */
export function toggleQuick(selected: readonly string[], key: string, list: readonly QuickFilter[]): string[] {
  const next = selected.includes(key) ? selected.filter((k) => k !== key) : [...selected, key];
  return orderQuick(next, list);
}

const STREET_INDEX: Record<QuickFilter['group'], number> = { preflop: 0, flop: 1, turn: 2, river: 3 };

/**
 * `selected` by street (preflop, flop, turn, river), the list's order within a street; keys not in
 * the list (a row step from elsewhere) last, their order kept. Continuation Bet Flop + Call Open
 * Raise gives [Call Open Raise, Continuation Bet Flop]. The backend sorts a group by street the
 * same way (reports/chain.py group_rows).
 */
export function orderQuick(selected: readonly string[], list: readonly QuickFilter[]): string[] {
  const set = new Set(selected);
  const known = list
    .map((q, i) => ({ q, i }))
    .filter(({ q }) => set.has(q.key))
    .sort((a, b) => STREET_INDEX[a.q.group] - STREET_INDEX[b.q.group] || a.i - b.i)
    .map(({ q }) => q.key);
  const knownSet = new Set(known);
  return [...known, ...selected.filter((k) => !knownSet.has(k))];
}
