/**
 * A player class's name on screen (docs/specs/FIELD.md §14.5). The two classes are fixed
 * (lib/config/types.ts PLAYER_CLASSES, backend app/config_sections.py DEFAULT_MARKERS: id 1 "Fish",
 * id 2 "Reg") and their English names are what the backend sends; they are drawn in the interface
 * language (Names, the seat popover, the player dialog, the Extras player page). A name other than
 * the seeded one for its id (none today) is drawn as sent. Not checked against Hand2Note: chosen.
 */
import { tc } from '@/lib/i18n';

/** The seeded markers' ids and English names, as app/config_sections.py DEFAULT_MARKERS stores them. */
export const SEEDED_MARKER_NAMES: Readonly<Record<number, string>> = { 1: 'Fish', 2: 'Reg' };

function seededWord(name: string): string {
  if (name === 'Fish') return tc('marker', 'Fish');
  if (name === 'Reg') return tc('marker', 'Reg');
  return name;
}

/** Whether the marker still has the name the backend seeded it with (same id, same name; no id: no). */
export function hasSeededName(m: { id?: number; name: string }): boolean {
  return m.id !== undefined && SEEDED_MARKER_NAMES[m.id] === m.name;
}

/** The marker's name as drawn: a seeded default translated, a name the user typed as typed. */
export function markerName(m: { id?: number; name: string }): string {
  return hasSeededName(m) ? seededWord(m.name) : m.name;
}
