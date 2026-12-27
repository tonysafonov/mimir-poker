/**
 * A player class's swatch (Fish / Reg, docs/specs/FIELD.md §14.5): the Field's type tokens
 * (`chart-fish` warm stone, `chart-reg` light cool; DESIGN-TOKENS.md "Player types"), the colours
 * of the Field's composition chart, never a tag colour (green / red read as won / lost here).
 * Drawn by the class id, not the colour a marker carries: an older backend, a cached answer or a
 * stored marker still saying `tag-3` / `tag-7` draws the same. Class strings are spelled out so
 * Tailwind's scanner sees them.
 */
import type { PlayerClassColor } from '@/lib/config/types';

const DOT: Record<PlayerClassColor, string> = {
  'chart-fish': 'bg-chart-fish',
  'chart-reg': 'bg-chart-reg',
};

/** The colour of a class id (1 Fish, 2 Reg); null for any other id. */
export function classColor(id: number): PlayerClassColor | null {
  return id === 1 ? 'chart-fish' : id === 2 ? 'chart-reg' : null;
}

/** The swatch's fill class of a class (by its id); null without a class or for an unknown id. */
export function classDot(marker: { id: number } | null | undefined): string | null {
  const color = marker ? classColor(marker.id) : null;
  return color ? DOT[color] : null;
}
