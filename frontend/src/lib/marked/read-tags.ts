/**
 * Three tags for a hand once it has been read: what kind of mistake it shows, because each asks
 * for something different (study, fewer tables, a break). Ordinary tags of the marks catalogue
 * (lib/marked/types.ts), found by name, so they filter, export and can be renamed like any other;
 * a tag the catalogue lacks is added the first time it is used, never on load. Mimir Poker's own
 * tags, not checked against Hand2Note. Pure apart from `ensureReadTags`.
 */
import type { QueryClient } from '@tanstack/react-query';
import { createTagDef, getTagDefs, tagDefsQueryKey } from '@/lib/marked/api';
import type { TagColor, TagDef, TagRef } from '@/lib/marked/types';

export interface ReadTag {
  /** Name in the catalogue (lower case, as the default tags). */
  name: string;
  label: string;
  /** Colour when the tag is added. */
  color: TagColor;
  hint: string;
}

export const READ_TAGS: readonly ReadTag[] = [
  { name: 'knowledge', label: 'Knowledge', color: 'tag-2', hint: 'You did not know the play: something to study.' },
  { name: 'attention', label: 'Attention', color: 'tag-8', hint: 'You knew the play but were not on it: fewer tables, fewer distractions.' },
  { name: 'tilt', label: 'Tilt', color: 'tag-6', hint: 'Emotion made the decision: a break, not more study.' },
];

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The catalogue's tag of a read tag (names compare as the user sees them: case and outer spaces aside). */
export function readTagDef<T extends Pick<TagDef, 'name'>>(defs: readonly T[], tag: Pick<ReadTag, 'name'>): T | undefined {
  return defs.find((d) => sameName(d.name, tag.name));
}

export function missingReadTags(defs: readonly Pick<TagDef, 'name'>[]): ReadTag[] {
  return READ_TAGS.filter((t) => !readTagDef(defs, t));
}

/** A hand's tag ids with one tag switched: the mark call replaces the list, so the others stay. */
export function toggledTagIds(tags: readonly Pick<TagRef, 'id'>[], id: number): number[] {
  const ids = tags.map((t) => t.id);
  return ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
}

/** The tag filter after a click on a read tag: only that tag, or none when it was the only one. */
export function pickedTagIds(selected: readonly number[], id: number): number[] {
  return selected.length === 1 && selected[0] === id ? [] : [id];
}

/**
 * The catalogue with these tags in it. Reads it fresh first: the cached list can be 30 s old, and
 * adding a tag from it could make a second one of the same name.
 */
export async function ensureReadTags(qc: QueryClient, wanted: readonly ReadTag[] = READ_TAGS): Promise<TagDef[]> {
  const defs = await qc.fetchQuery({ queryKey: tagDefsQueryKey, queryFn: getTagDefs, staleTime: 0 });
  const missing = wanted.filter((t) => !readTagDef(defs, t));
  if (missing.length === 0) return defs;
  const made: TagDef[] = [];
  for (const t of missing) made.push(await createTagDef({ name: t.name, color: t.color }));
  await qc.invalidateQueries({ queryKey: tagDefsQueryKey });
  return [...defs, ...made];
}
