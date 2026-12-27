/**
 * The one place to mark a hand (components/marked/MarkPanel.tsx: the row's right-click "Mark…",
 * key M and the Mark button of a hand being read open the same panel): marked or not, the three
 * read tags (./read-tags.ts) and the user's own tags. Pure.
 *
 * Rules, as the mark API has them (lib/marked/api.ts): any tag marks the hand; clearing every tag
 * leaves it marked; unmarking removes its tags too.
 */
import { READ_TAGS, readTagDef, type ReadTag } from './read-tags';
import type { TagDef, TagRef } from './types';

/** The catalogue split for the panel: the read tags first (with their catalogue entry once it exists), then the user's own. */
export function splitTags(defs: readonly TagDef[]): { read: { tag: ReadTag; def: TagDef | undefined }[]; own: TagDef[] } {
  const read = READ_TAGS.map((tag) => ({ tag, def: readTagDef(defs, tag) }));
  const readIds = new Set(read.flatMap((r) => (r.def ? [r.def.id] : [])));
  return { read, own: defs.filter((d) => !readIds.has(d.id)) };
}

/** The tags a marked hand carries, said in a few words for a button: "Marked", "Marked · Tilt", "Marked · 3 tags". */
export function markSummary(marked: boolean, tags: readonly Pick<TagRef, 'name'>[], words: { marked: string; tags: (n: number) => string }): string | null {
  if (!marked) return null;
  if (tags.length === 0) return words.marked;
  if (tags.length === 1) return `${words.marked} · ${tags[0].name}`;
  return `${words.marked} · ${words.tags(tags.length)}`;
}

/** A tag's name as drawn: a read tag by its label ("Tilt"; translate where drawn), any other as the user wrote it. */
export function tagLabel(name: string): { text: string; read: boolean } {
  const rt = READ_TAGS.find((r) => readTagDef([{ name }], r));
  return rt ? { text: rt.label, read: true } : { text: name, read: false };
}

/** The ids after a tag is switched on or off (the mark call replaces the list). */
export function switchedTag(ids: readonly number[], id: number, on: boolean): number[] {
  const has = ids.includes(id);
  if (on) return has ? [...ids] : [...ids, id];
  return ids.filter((x) => x !== id);
}
