/**
 * Layout of a Stats response (POST /api/reports/spot): the headline groups in order (the large
 * numbers above the grid, each a main stat followed by its sub-stats), then the grid. Pure; shared
 * by the Reports Stats tab, the Sessions stats block and the modern Spots panel.
 */
import { chainParam } from './api';
import type { SpotStat, Step } from './types';

const HEADLINES = ['headline1', 'headline2', 'headline3'] as const;

// Wire values the backend sent before the groups were renamed, mapped to the same positions.
// Recorded landing demo responses and responses persisted in IndexedDB before the rename still
// carry them; drop this map once the demo is re-recorded (`make landing-demo`) and old caches
// are gone.
const LEGACY_GROUP: Readonly<Record<string, (typeof HEADLINES)[number]>> = {
  anchor1: 'headline1', anchor2: 'headline2', anchor3: 'headline3',
};

function headlineOf(stat: SpotStat): string | undefined {
  const g: string | undefined = stat.group;
  return g === undefined ? undefined : (LEGACY_GROUP[g] ?? g);
}

export interface StatGroups {
  /** Non-empty headline groups in order (headline1, headline2, headline3). */
  headlines: SpotStat[][];
  /** Grid stats in response order (a stat without a group goes here). */
  grid: SpotStat[];
}

export function groupStats(stats: readonly SpotStat[]): StatGroups {
  const headlines = HEADLINES.map((h) => stats.filter((s) => headlineOf(s) === h)).filter((g) => g.length > 0);
  const grid = stats.filter((s) => s.group === 'grid' || s.group === undefined);
  return { headlines, grid };
}

/** Key of a clicked stat's step (the page's `selectedRow.key` for tab 'stats'; labels ignored). */
export function statKey(step: Step): string {
  return chainParam([step]);
}

/** Whether `stat` is the clicked one: its filter step has the selected key. */
export function isSelectedStat(stat: SpotStat, selectedKey: string | null | undefined): boolean {
  return !!stat.filter && selectedKey != null && statKey(stat.filter) === selectedKey;
}
