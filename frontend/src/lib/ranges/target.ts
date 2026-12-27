/**
 * A preflop range the user draws, and how the filter's hands read against it: which starting hands
 * of the target are missing, which hands were played outside it. Kept per workspace in localStorage,
 * as class names only. No range comes with the app. Pure; tests in tests/range-target.test.ts.
 *
 * Mimir Poker's own analytics: nothing here has a Hand2Note number to match.
 *
 * The range grid counts the hands of the filter, and hands of a class that was dealt and folded are
 * not among them when the filter ends on an action. So "missing" can't be read off a dealt count:
 * it compares a class with the hands it would have had if the target were played as drawn.
 */
import { t } from '@/lib/i18n';
import { count, grouped, plural } from '@/lib/format';
import { ALL_CLASSES, classCombos } from '@/lib/reports/range-grid';

/**
 * Share of its expected hands from which a target class counts as played. Not checked against
 * Hand2Note: chosen: on a big sample a forgotten hand still shows up a few times (short stacks, a
 * different table), so a class has to fall well under its share, not to zero, to count as missing.
 */
export const TARGET_PLAYED_SHARE = 0.25;

/**
 * Expected hands a class needs before its absence says anything. Not checked against Hand2Note:
 * chosen: at 3 expected hands a class that is played still has no hands about one time in twenty.
 */
export const TARGET_MIN_EXPECTED_HANDS = 3;

/** Starting hands a list shows and exports. Not checked against Hand2Note: chosen: what fits a note kept by the table. */
export const TARGET_LIST_MAX = 12;

export const TARGET_NAME_MAX = 60;

export interface RangeTarget {
  id: string;
  name: string;
  /** Hand classes ("AKs", "QQ") in grid order. */
  classes: string[];
}

export interface RangeTargets {
  targets: RangeTarget[];
  /** The target shown; null only without targets. */
  active: string | null;
}

export const NO_TARGETS: RangeTargets = { targets: [], active: null };

export function targetsKey(workspaceId: number): string {
  return `ohm.modern.ranges.targets.${workspaceId}`;
}

/** Valid classes only, once each, in grid order. */
function cleanClasses(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const set = new Set(v);
  return ALL_CLASSES.filter((c) => set.has(c));
}

/** Stored JSON -> targets; anything malformed is left out, so a damaged entry costs only itself. */
export function parseTargets(raw: string | null): RangeTargets {
  if (!raw) return NO_TARGETS;
  try {
    const v = JSON.parse(raw) as { targets?: unknown; active?: unknown } | null;
    if (!Array.isArray(v?.targets)) return NO_TARGETS;
    const targets: RangeTarget[] = [];
    for (const t of v.targets as { id?: unknown; name?: unknown; classes?: unknown }[]) {
      if (typeof t?.id !== 'string' || targets.some((x) => x.id === t.id)) continue;
      targets.push({ id: t.id, name: typeof t.name === 'string' ? t.name.slice(0, TARGET_NAME_MAX) : '', classes: cleanClasses(t.classes) });
    }
    const active = targets.find((t) => t.id === v.active)?.id ?? targets[0]?.id ?? null;
    return { targets, active };
  } catch {
    return NO_TARGETS;
  }
}

/** `null` without targets (nothing stored). */
export function serializeTargets(s: RangeTargets): string | null {
  return s.targets.length ? JSON.stringify(s) : null;
}

export function activeTarget(s: RangeTargets): RangeTarget | null {
  return s.targets.find((t) => t.id === s.active) ?? null;
}

/** The name on screen: a name being typed can be empty. */
export function targetTitle(target: RangeTarget): string {
  return target.name.trim() || t('Untitled target');
}

function nextId(s: RangeTargets): string {
  return String(s.targets.reduce((max, t) => Math.max(max, Number(t.id) || 0), 0) + 1);
}

/** A new empty target, shown at once. */
export function addTarget(s: RangeTargets): RangeTargets {
  const id = nextId(s);
  return { targets: [...s.targets, { id, name: `Target ${s.targets.length + 1}`, classes: [] }], active: id };
}

export function pickTarget(s: RangeTargets, id: string): RangeTargets {
  return s.targets.some((t) => t.id === id) ? { ...s, active: id } : s;
}

export function renameTarget(s: RangeTargets, id: string, name: string): RangeTargets {
  return { ...s, targets: s.targets.map((t) => (t.id === id ? { ...t, name: name.slice(0, TARGET_NAME_MAX) } : t)) };
}

export function drawTarget(s: RangeTargets, id: string, classes: readonly string[]): RangeTargets {
  return { ...s, targets: s.targets.map((t) => (t.id === id ? { ...t, classes: cleanClasses(classes) } : t)) };
}

/** Without it; the shown target falls to the first one left. */
export function removeTarget(s: RangeTargets, id: string): RangeTargets {
  const targets = s.targets.filter((t) => t.id !== id);
  return { targets, active: s.active === id ? (targets[0]?.id ?? null) : s.active };
}

/** Put a removed target back (undo), shown; a new target may have taken its id since. */
export function restoreTarget(s: RangeTargets, t: RangeTarget): RangeTargets {
  const id = s.targets.some((x) => x.id === t.id) ? nextId(s) : t.id;
  return { targets: [...s.targets, { ...t, id }], active: id };
}

/**
 * - `played`: in the target, with its share of the hands;
 * - `missing`: in the target, far under its share;
 * - `unclear`: in the target, no hands, but too few were expected to tell;
 * - `extra`: outside the target, with hands;
 * - `outside`: outside the target, no hands.
 */
export type TargetCellState = 'played' | 'missing' | 'unclear' | 'extra' | 'outside';

/** The state in words (a cell's label; the grid's marks only support them). */
export const TARGET_STATE_WORDS: Record<TargetCellState, string> = {
  played: t('played'),
  missing: t('missing'),
  unclear: t('too few hands to tell'),
  extra: t('extra'),
  outside: t('not played'),
};

export interface TargetCell {
  cls: string;
  state: TargetCellState;
  hands: number;
  /** Hands the class would have if the target's hands spread over its classes by combos; 0 outside it. */
  expected: number;
}

export interface TargetComparison {
  cells: Map<string, TargetCell>;
  /** Starting hands in the target. */
  target_size: number;
  /** Most expected hands first: the costliest gap leads. */
  missing: TargetCell[];
  unclear: TargetCell[];
  /** Most hands first. */
  extra: TargetCell[];
  /** Hands of the filter inside the target. */
  hands_inside: number;
  /** Hands of the filter outside the target. */
  hands_extra: number;
}

/**
 * The filter's range against a target. Expected hands come from the hands inside the target, so a
 * wider range does not raise them. Any hand outside the target is extra by definition; a missing
 * class needs evidence. With no hands inside the target there is nothing to expect from, so its
 * classes read `unclear`, not `missing`.
 */
export function compareTarget(target: readonly string[], cells: readonly { cls: string; hands: number }[]): TargetComparison {
  const inTarget = new Set(target);
  const hands = new Map(cells.map((c) => [c.cls, c.hands]));
  const combos = target.reduce((sum, c) => sum + classCombos(c), 0);
  const handsInside = target.reduce((sum, c) => sum + (hands.get(c) ?? 0), 0);

  const out = new Map<string, TargetCell>();
  for (const cls of ALL_CLASSES) {
    const n = hands.get(cls) ?? 0;
    if (!inTarget.has(cls)) {
      out.set(cls, { cls, state: n > 0 ? 'extra' : 'outside', hands: n, expected: 0 });
      continue;
    }
    const expected = combos ? (handsInside * classCombos(cls)) / combos : 0;
    const played = n > 0 && n >= TARGET_PLAYED_SHARE * expected;
    const state = played ? 'played' : expected >= TARGET_MIN_EXPECTED_HANDS ? 'missing' : 'unclear';
    out.set(cls, { cls, state, hands: n, expected });
  }

  const all = [...out.values()];
  const extra = all.filter((c) => c.state === 'extra').sort((a, b) => b.hands - a.hands);
  return {
    cells: out,
    target_size: inTarget.size,
    missing: all.filter((c) => c.state === 'missing').sort((a, b) => b.expected - a.expected),
    unclear: all.filter((c) => c.state === 'unclear'),
    extra,
    hands_inside: handsInside,
    hands_extra: extra.reduce((sum, c) => sum + c.hands, 0),
  };
}

/** The first starting hands of a list, and how many more there are. */
export function shortList<T>(list: readonly T[], max = TARGET_LIST_MAX): { shown: T[]; more: number } {
  return { shown: list.slice(0, max), more: Math.max(0, list.length - max) };
}

/** One list as a line: "AJo, KTs and 3 more". */
export function listText(list: readonly string[], max = TARGET_LIST_MAX): string {
  const { shown, more } = shortList(list, max);
  return more ? t('{list} and {count} more', { list: shown.join(', '), count: grouped(more) }) : shown.join(', ');
}

export function missingLine(c: TargetComparison): string {
  return t('Missing {n} of {total} {noun}', { n: grouped(c.missing.length), total: grouped(c.target_size), noun: plural(c.target_size, 'starting hand') });
}

export function extraLine(c: TargetComparison): string {
  const n = c.extra.length;
  return t('Extra {n} {noun}, played {times} {timesNoun}', { n: grouped(n), noun: plural(n, 'starting hand'), times: count(c.hands_extra), timesNoun: plural(c.hands_extra, 'time') });
}

export function unclearLine(c: TargetComparison): string {
  return t('{n} too few hands to tell', { n: grouped(c.unclear.length) });
}

/**
 * The short list to keep or send: the target's name, the filter it was read on, the counts, then
 * the forgotten and the extra hands. `situation` = the filter in words, '' for none.
 */
export function targetListText(name: string, situation: string, c: TargetComparison, max = TARGET_LIST_MAX): string {
  const lines = [name];
  if (situation) lines.push(situation);
  lines.push(missingLine(c), extraLine(c));
  if (c.unclear.length) lines.push(unclearLine(c));
  if (c.missing.length) lines.push('', t('Forgotten: {list}', { list: listText(c.missing.map((m) => m.cls), max) }));
  if (c.extra.length) lines.push('', t('Extra: {list}', { list: listText(c.extra.map((e) => `${e.cls} (${count(e.hands)})`), max) }));
  return lines.join('\n');
}

const ILLEGAL_FILE_CHARS = /[\\/:*?"<>|]/g;

/** "<name>, forgotten hands.txt". */
export function targetListFileName(name: string): string {
  const clean = name.replace(ILLEGAL_FILE_CHARS, '').trim();
  return `${clean || 'Target'}, forgotten hands.txt`;
}
