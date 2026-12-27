/**
 * Which cached queries read players' Fish / Reg classes, pure (docs/specs/FIELD.md §3.2, §17.2).
 *
 * A class set by hand (players.color_tag) or a Fish / Reg rule edit changes no data generation,
 * so the import refresh never reaches these reads; a marker write refreshes them instead
 * (`invalidateNameData` with `classChanged`, lib/players/notes-api.ts):
 *   - every query whose key holds a chain with a `{ k: 'vs' }` step ("Tables with a fish" /
 *     "Only regs"): Reports views, hand lists, the graph, General and its popups, Focus. The chain
 *     may sit in the key as step objects or as a JSON string (`chainParam`, `queryKeyOf`), once or
 *     twice encoded;
 *   - the whole spot tree (`['focus', ...]`, `['spot-street', ...]`): its regulars baseline and its
 *     `vs` level read classes whatever the chain.
 */

/** Key prefixes refreshed after a class change whatever their chain. */
export const CLASS_READER_PREFIXES: readonly (readonly string[])[] = [['focus'], ['spot-street']];

const MAX_DEPTH = 12;

function holdsVsStep(v: unknown, depth: number): boolean {
  if (depth > MAX_DEPTH) return false;
  if (typeof v === 'string') {
    // a JSON-encoded chain (or a key encoding one): parse it only when it can hold the step
    if (!v.includes('vs')) return false;
    const head = v.trimStart()[0];
    if (head !== '[' && head !== '{' && head !== '"') return false;
    try {
      return holdsVsStep(JSON.parse(v), depth + 1);
    } catch {
      return false;
    }
  }
  if (Array.isArray(v)) return v.some((x) => holdsVsStep(x, depth + 1));
  if (v !== null && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (o.k === 'vs') return true;
    return Object.values(o).some((x) => holdsVsStep(x, depth + 1));
  }
  return false;
}

/** Whether a query key holds a chain with a `vs` step anywhere in it. */
export function keyHasVsStep(queryKey: readonly unknown[]): boolean {
  return holdsVsStep(queryKey, 0);
}

/** Whether a cached query reads players' classes (module docstring): refresh it after a class change. */
export function readsPlayerClasses(queryKey: readonly unknown[]): boolean {
  const startsWith = (prefix: readonly string[]) => prefix.every((p, i) => queryKey[i] === p);
  return CLASS_READER_PREFIXES.some(startsWith) || keyHasVsStep(queryKey);
}
