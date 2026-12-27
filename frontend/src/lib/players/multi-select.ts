/**
 * Rules of the Multiple Players tab that are not layout: ignored players, what Apply reports on and
 * the footer buttons. Pure; the dialog feeds it its state.
 *
 * Hand2Note: the grid's right-click "Ignore Player" ignores the row's player
 * (the row is dimmed), "Return Ignored Players" (shown only while any is ignored) empties it, Apply
 * with nothing ticked reports on the filtered players minus the ignored ones, and Reset
 * clears the base filter, the selection and the ignored set. Ignoring a ticked player
 * leaves it ticked (it only adds to the ignored set), and
 * Apply with ticked players reports on all of them, ignored or not. Create Alias keeps the
 * ignored players too (it takes the ticked players, else the filtered ones; neither looks at the
 * ignored set).
 */

export type IgnoredIds = ReadonlySet<number>;

export const NO_IGNORED: IgnoredIds = new Set();

export function ignorePlayer(ignored: IgnoredIds, id: number): IgnoredIds {
  if (ignored.has(id)) return ignored;
  return new Set([...ignored, id]);
}

/** Return Ignored Players: the menu entry exists only while some player is ignored. */
export function canReturnIgnored(ignored: IgnoredIds): boolean {
  return ignored.size > 0;
}

export function returnIgnored(): IgnoredIds {
  return NO_IGNORED;
}

/**
 * Apply with nothing ticked: every filtered player except the ignored ones, in order. (Ticked
 * players are applied as ticked: the ignored set plays no part then.)
 */
export function applyIds(filteredIds: readonly number[], ignored: IgnoredIds): number[] {
  return ignored.size === 0 ? [...filteredIds] : filteredIds.filter((id) => !ignored.has(id));
}

/**
 * Footer of the tab: Reset only while the base filter is set (it clears the selection and the
 * ignored players too); Apply only while some player matches the filter and search, ticked
 * players or not (Hand2Note: visible while any player is filtered in).
 */
export function footerButtons(baseFilterSet: boolean, total: number): { reset: boolean; apply: boolean } {
  return { reset: baseFilterSet, apply: total > 0 };
}
