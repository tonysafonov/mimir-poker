/**
 * The tab a stat popup opens on when none is remembered (as Hand2Note does). Preflop: the
 * heat map of the stat's action (`heat_<action>`), Fold falling back to Raise when nobody folded,
 * and Bet Sizes when the stat has no action type; postflop: the first tab (Range).
 */
export function defaultPopupTab<T extends string>(preflop: boolean, action: string | null, tabs: readonly T[]): T {
  if (!preflop) return tabs[0];
  const heat = action === 'fold' || action === 'raise' || action === 'call' || action === 'check' ? (`heat_${action}` as T) : null;
  if (heat && tabs.includes(heat)) return heat;
  if (action === 'fold') return 'heat_raise' as T;
  return 'bet_sizes' as T;
}
