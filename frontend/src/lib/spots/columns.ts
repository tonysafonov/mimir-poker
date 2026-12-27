/**
 * The Spots page as Finder-style columns (docs/specs/MODERN-UI.md "Spots" › "Columns"): a path of
 * selected rows read into one column per level or decision, each row a click away from the next
 * column. Pure; tests in tests/spots-columns.test.ts.
 *
 * - **Root**: two entry points, not a partition: "Preflop: what you faced" (the `start` tree) and
 *   "Pots that saw a flop" (the `pot` tree's pots past preflop); No flop (and Other) as a muted
 *   footer without a next column.
 * - **Pots** (SRP, 3-bet pot, 4-bet+, Limped) or **situations** (in action order, in the hand-start
 *   groups as sections): the top level of a branch. Its rows add up to the root row.
 * - **Matchup**: the levels under the top one in one column. The last level gives the rows, the
 *   upper ones the section heads ("As raiser · In position"), each section adding up. No column
 *   when the top row is itself a leaf (no level applies).
 * - Per street (`SpotTreeQuery.under`): **your move** (the first-decision groups, sectioned by what
 *   came before: first to act, after their check, facing a bet, ...), then a column per answer in
 *   the group's lines: **their answer** after your action, **your answer** after theirs. A row
 *   that holds several lines (their raise = raise·fold + raise·call) is summed here, its rate over
 *   the column's hands, without a field. A group whose one line is the group itself (b·F, b·C, A)
 *   is drawn as that line (one-line collapse): it ends the hand or opens the next street directly.
 * - The preflop branch stops after preflop: a line that goes on carries a link to its pot
 *   (`potOfPreflopLine`).
 * - A path the map can't say to the end (a Stats link, a saved spot with `next` / `faced` steps):
 *   the map's columns as deep as `treeAnchor` reaches, then one column per step past it: Next
 *   Actions after their action (or the map's level), Faced Next after yours, Bet Sizing for a size.
 *   Steps no column holds are path-line parts (`unmapped`).
 *
 * Row order is fixed and semantic (`levelRank`, `YOUR_ORDER`, `THEIR_ORDER`), never by hands, so a
 * refetch never moves a row. Selections are read off the path by keys, so a change of levels
 * (`dimChoices`) lands on the same node when it still exists; a path the data no longer holds is
 * cut to its deepest surviving prefix (`cut`).
 *
 * Not checked against Hand2Note: our own layout (Hand2Note's page chain made compact) and rules.
 */
import { st, t, tc } from '@/lib/i18n';
import type { LineRate, SpotDim, SpotGroup, SpotKeys, SpotNode, SpotNorm, SpotTreeResponse, SpotView } from '@/lib/focus/types';
import { isScopeStep, isSpotStep, isStartFaced } from '@/lib/modern/filter';
import type { SplitType, Step, Street } from '@/lib/reports/types';
import { stepLabel } from '@/lib/reports/steps';
import { LINE_STREETS, anchorKeys, anchorLines, leafLevels, treeAnchor } from '@/lib/spots/card';
import { pathLabel } from '@/lib/spots/decisions';
import {
  STREET_OF_DIM, isGroupDim, isLineDim, lineContinues, lineEnd, lineLetters, lineWords, moreWords, nextStreet, parseLine, type LineEnd,
} from '@/lib/spots/lines';
import { pathParts, potShortName, streetName } from '@/lib/spots/path';
import { levelWords, plainSpotLabel, type Interval } from '@/lib/spots/row';

// ── the path ──────────────────────────────────────────────────────────────────────────────────

/** The two branches of the map: what you faced preflop (`start`), the pots that saw a flop (`pot`). */
export type SpotBranch = SpotView;

/**
 * Where the Spots page stands: the branch opened at the root and the steps of the selected row (a
 * node's `steps`, a group's `sline … *`, any steps a link brought). Steps, never node ids, so a
 * path survives a change of levels and goes into a link (`?spot=`).
 */
export interface SpotPath {
  branch: SpotBranch | null;
  steps: Step[];
}

export const ROOT_PATH: SpotPath = { branch: null, steps: [] };

/** The flop pots in the column's order; the root's "Pots that saw a flop" is them together. */
export const FLOP_POTS = ['single_raised', 'three_bet', 'four_bet_plus', 'limped'] as const;

/** The step of "Pots that saw a flop": every pot type but No flop. */
export const FLOP_POTS_STEP: Step = { k: 'pot', v: [...FLOP_POTS] };

/** Whether a step is the root's "Pots that saw a flop". */
export function isFlopPots(step: Step): boolean {
  return step.k === 'pot' && step.v.length === FLOP_POTS.length && FLOP_POTS.every((p) => step.v.includes(p))
    && !step.role && !step.place && !step.players;
}

/** One street's line of the path (`sline`): one key, a group's `key*`, or several (merged lines, "Other lines"). */
export interface LineSelection {
  street: Street;
  /** The key without its `*`; null for several keys. */
  key: string | null;
  values: string[];
  /** `key*`: the row of a group or of several lines, not one line. */
  prefix: boolean;
}

/** A path read as the map reads it. */
export interface PathReading {
  branch: SpotBranch | null;
  /** The root's "Pots that saw a flop", nothing deeper. */
  flopPots: boolean;
  /** Steps the trees are read over: plain steps the map can't say (a hand value, several seats). */
  base: Step[];
  /** The map node's level keys (no line levels); null when the path names none. */
  keys: SpotKeys | null;
  lines: LineSelection[];
  /** The map part of the steps (everything before `chain`), scope steps left out. */
  map: Step[];
  /** Steps past the map: from the first spot step after the map node on. */
  chain: Step[];
}

/**
 * The path as the map reads it: the map node as deep as `treeAnchor` reaches (a hand-start `faced`
 * or a `pot` step with its levels and lines), the steps past it as a chain. Scope steps are the
 * bar's and are left out.
 */
export function readPath(path: SpotPath): PathReading {
  const steps = path.steps.filter((s) => !isScopeStep(s));
  const first = steps.findIndex(isSpotStep);
  const from = first >= 0 && isStartFaced(steps[first]) ? first + 1 : first;
  const later = from < 0 ? -1 : steps.findIndex((s, i) => i >= from && isSpotStep(s));
  const map = later < 0 ? steps : steps.slice(0, later);
  const chain = later < 0 ? [] : steps.slice(later);
  const none: PathReading = { branch: path.branch, flopPots: false, base: map, keys: null, lines: [], map, chain };
  const pots = map.findIndex(isFlopPots);
  if (pots >= 0 && !map.some((s) => isStartFaced(s) || (s.k === 'pot' && !isFlopPots(s)))) {
    return { ...none, branch: 'pot', flopPots: true, base: map.filter((_, i) => i !== pots) };
  }
  const anchor = treeAnchor(map);
  const keys = anchor ? anchorKeys(anchor) : null;
  if (!anchor || !keys) return none;
  const lines = anchorLines(anchor.rest).map((s): LineSelection => {
    const one = s.v.length === 1 ? s.v[0] : null;
    return { street: s.street, key: one === null ? null : one.replace(/\*$/, ''), values: [...s.v], prefix: one !== null && one.endsWith('*') };
  });
  return { branch: anchor.view, flopPots: false, base: anchor.base, keys, lines, map, chain };
}

/** A path's street requests in a stable form, for a lookup or a query key. */
export function underId(under: SpotKeys): string {
  return JSON.stringify(Object.entries(under).sort(([a], [b]) => a.localeCompare(b)));
}

/** A node's keys as a street request (`SpotTreeQuery.under`): the `<street>_first` keys go, the line keys say them. */
function underOf(keys: SpotKeys): SpotKeys {
  const out: SpotKeys = { ...keys };
  for (const street of ['preflop', 'flop', 'turn', 'river'] as const) delete out[`${street}_first`];
  return out;
}

const levelKeys = (keys: SpotKeys): [string, string][] => Object.entries(keys).filter(([k]) => !isLineDim(k)) as [string, string][];

/**
 * The street requests a path needs, read off its steps alone, so they go out with the tree: under
 * the map node when it is a leaf of `dims` (the levels the tree is asked with), then under each of
 * its lines that goes on. None for a node above the leaves, No flop or an Other.
 */
export function pathStreets(path: SpotPath, dims: readonly SpotDim[]): SpotKeys[] {
  const r = readPath(path);
  if (!r.keys || !r.branch) return [];
  if (r.keys.pot === 'no_flop' || Object.values(r.keys).includes('other')) return [];
  const top = r.keys.spot ?? r.keys.pot;
  if (levelKeys(r.keys).length - 1 !== leafLevels(dims, top)) return [];
  const out: SpotKeys[] = [];
  let under: SpotKeys = { ...r.keys };
  for (const street of LINE_STREETS[r.branch]) {
    out.push(under);
    const line = r.lines.find((l) => l.street === street);
    if (!line || line.key === null || line.prefix || !lineContinues(street, line.key)) break;
    under = { ...under, [`${street}_line`]: line.key };
  }
  return out;
}

// ── columns ───────────────────────────────────────────────────────────────────────────────────

/**
 * What a row is: `branch` a root entry, `level` a node of the levels, `move` your first decision
 * on a street (a group), `answer` a line's next action (theirs or yours), `more` the merged thin
 * lines, `other` hands in no row, `footer` the root's No flop / Other.
 */
export type ItemKind = 'branch' | 'level' | 'move' | 'answer' | 'more' | 'other' | 'footer';

export interface ColumnItem {
  /** Stable between refetches: the node's id, or a summed row's `<group id>/<prefix>*`. */
  id: string;
  kind: ItemKind;
  /** The level key or the line key the row says (`xBr` for a summed row; '' at the root's entries). */
  key: string;
  /** Words first ("Bet", "BTN vs BB", "call"). */
  label: string;
  /** The line's letters, drawn muted after the words ("x·B"); null on a level. */
  letters: string | null;
  /** The street started with 3+ players (the "3+" chip). */
  multiway: boolean;
  /** The row's own action is yours (Faced Next follows it past the map). */
  yours: boolean;
  /** The words behind the row, for its tooltip. */
  words: string;
  hands: number;
  /** Of the column's hands (its parent's), 0-1; null at the root's entries. */
  share: number | null;
  ev_bb100: number | null;
  ev_se: number | null;
  ev_ci: Interval | null;
  bb100: number | null;
  contribution_bb100: number | null;
  contribution_ci: Interval | null;
  norm: SpotNorm | null;
  /**
   * The rate the row shows: a group's first-decision rate, a line's own rate, a summed row's
   * (`summed`: client-side, over the column's hands, no field). Null on levels and specials.
   */
  rate: LineRate | null;
  summed: boolean;
  /** Whether the row carries money (levels and your moves; never an answer or a line). */
  money: boolean;
  /** The node read for the row's numbers; null on a summed or an entry row. */
  node: SpotNode | null;
  /** A group drawn as its one line: that line (the next street hangs under it). */
  line: SpotNode | null;
  /** Node ids whose numbers the row sums (a comparison joins on them). */
  members: string[];
  /** The path when this row is selected. */
  path: SpotPath;
  /** Opens a column (the `›`). */
  opens: boolean;
  /** How the hand ended on this row (the `●`); null while it goes on. */
  end: LineEnd | null;
  /** A preflop line that goes on to the flop: the matching pot, in the pot branch. */
  pot: SpotPath | null;
  /**
   * The rows under `THIN_ROW_HANDS` of a section, merged (`open` false: the row holds them; a click
   * shows them) or shown (`open` true: the row after them that hides them again). `key` names the
   * section across refetches (`ColumnsInput.expanded`). Null on every other row.
   */
  toggle: { key: string; open: boolean } | null;
}

export interface ColumnSection {
  id: string;
  /** The section head ("After their check", "As raiser · In position"); null: no head. */
  head: string | null;
  hands: number;
  ev_bb100: number | null;
  items: ColumnItem[];
}

export type ColumnKind = 'root' | 'pots' | 'situations' | 'matchup' | 'move' | 'answer' | 'reply' | 'split';

export type ColumnStatus = 'ready' | 'loading' | 'error' | 'old';

/** A column past the map: one split report over the path's steps before it. */
export interface SplitColumn {
  type: Extract<SplitType, 'next_actions' | 'faced_next' | 'bet_sizing'>;
  /** The path's steps the report runs over (before the column's own step). */
  chain: Step[];
  /** The path's step this column holds; null in the last, open column. */
  selected: Step | null;
}

export interface SpotColumn {
  id: string;
  kind: ColumnKind;
  street: Street | null;
  /** The header's two parts: where ("SRP", "BTN vs BB") and what ("matchup", "flop: your move"). */
  place: string;
  what: string;
  /** The header's tooltip: the words, the notation legend, where the money is. */
  hint: string;
  status: ColumnStatus;
  error?: unknown;
  sections: ColumnSection[];
  /** The selected row's id; null when the path stops at this column. */
  selected: string | null;
  /** A section to bring into view when the path names an upper level (no row is it). */
  focus: string | null;
  /** The hands the column's rows add up to, and their EV; null where nothing is summed (a split). */
  total: { hands: number; ev_bb100: number | null } | null;
  /** Rows carry money (false on answers: a line's money is chosen by how it ended). */
  money: boolean;
  /** The street request it reads (`move`, `answer`, `reply`). */
  under?: SpotKeys;
  split?: SplitColumn;
}

/** A tree response being read: `data` once in (kept while refetching), `error` when it failed. */
export interface Source<T> {
  data?: T;
  error?: unknown;
}

export interface ColumnsInput {
  path: SpotPath;
  /** The `pot` tree over the scope and the path's `base` (the root's numbers, the pot branch). */
  pot?: Source<SpotTreeResponse>;
  /** The `start` tree, asked when the preflop branch is open. */
  start?: Source<SpotTreeResponse>;
  /** A street read under a node (`pathStreets`, `SpotColumns.streets`); undefined = not asked. */
  street?: (under: SpotKeys) => (Source<SpotTreeResponse> & { stale?: boolean }) | undefined;
  /** Sections whose thin rows are shown (`ColumnItem.toggle.key`). */
  expanded?: ReadonlySet<string>;
}

export interface SpotSelection {
  /** The path as deep as the data holds it (the path itself when nothing is cut). */
  path: SpotPath;
  /** The selected row; null at the root or on an upper level no row is. */
  item: ColumnItem | null;
  /** The node the panel's head reads (the row's, or the upper level the path names). */
  node: SpotNode | null;
}

export interface SpotColumns {
  columns: SpotColumn[];
  selection: SpotSelection;
  /** The path asks for a row the data doesn't hold (scope, levels): its name and the name shown instead. */
  cut: { missing: string; shown: string } | null;
  /** Steps no column says: the path line's own parts. */
  unmapped: Step[];
  /** Every street request the columns read, in order (`underId` for a lookup). */
  streets: SpotKeys[];
  base: Step[];
}

// ── order ─────────────────────────────────────────────────────────────────────────────────────

/** The hand-start rows in action order: nobody in front, limps, one raise, several. */
const SITUATION_ORDER = [
  'unopened', 'posted_blind', 'one_limp', 'two_plus_limps', 'open_complete', 'open_raise', 'open_raise_allin',
  'limp_and_raise', 'raise_and_call', 'raise_and_calls', 'open_raise_3bet',
];
const POT_ORDER = [...FLOP_POTS, 'no_flop'];
const SEAT_ORDER = ['EP', 'MP', 'CO', 'BTN', 'SB', 'SBHU', 'BB', 'BBHU'];
const LEVEL_ORDER: Record<string, readonly string[]> = {
  role: ['raiser', 'caller'], place: ['ip', 'oop', 'middle'], vs: ['fish', 'regs'],
};
const GROUP_ORDER: readonly SpotGroup[] = ['unopened', 'limped', 'one_raiser', 'several', 'other'];

const at = (list: readonly string[], key: string) => {
  const i = list.indexOf(key);
  return i < 0 ? list.length : i;
};

/** A level key's place among its siblings: fixed by meaning, Other always last. */
export function levelRank(dim: string, key: string): number[] {
  if (key === 'other') return [1e6];
  switch (dim) {
    case 'spot': return [at(SITUATION_ORDER, key)];
    case 'pot': return [at(POT_ORDER, key)];
    case 'pos':
    case 'raiser': return [at(SEAT_ORDER, key)];
    case 'pair': {
      if (key === 'multiway') return [1e5];
      const [own, opp] = key.split('_vs_');
      return [at(SEAT_ORDER, own), at(SEAT_ORDER, opp ?? '')];
    }
    case 'stack': return [Number.parseFloat(key) || 0];
    default: return [at(LEVEL_ORDER[dim] ?? [], key)];
  }
}

function compareRanks(a: readonly number[], b: readonly number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const d = (a[i] ?? -1) - (b[i] ?? -1);
    if (d !== 0) return d;
  }
  return 0;
}

/** Your actions: Bet, Check, then Fold, Call, Raise. */
const YOUR_ORDER: Record<string, number> = { b: 0, x: 1, f: 2, c: 3, r: 4 };
/** Their answers: Call (or check behind), Fold, Raise (or bet). */
const THEIR_ORDER: Record<string, number> = { c: 0, x: 0, f: 1, r: 2, b: 2 };
/** What came before your first action on a street: nothing, their check, a bet, a raise. */
const LEAD_ORDER = ['', 'x', 'c', 'b', 'r', 'f', 'A', 'none', 'other'];

// ── words ─────────────────────────────────────────────────────────────────────────────────────

const YOUR_WORDS: Record<string, string> = {
  b: tc('line', 'Bet'), x: tc('line', 'Check'), c: tc('line', 'Call'), r: tc('line', 'Raise'), f: tc('line', 'Fold'),
};
const THEIR_WORDS: Record<string, string> = {
  b: tc('line', 'bet'), x: tc('line', 'check'), c: tc('line', 'call'), r: tc('line', 'raise'), f: tc('line', 'fold'),
};
const LEAD_HEADS: Record<string, string | null> = {
  '': t('First to act'), x: t('After their check'), c: t('After their call'), b: t('Facing a bet'), r: t('Facing a raise'),
  f: t('After their fold'), A: t('All in'), none: null, other: null,
};
const GROUP_HEADS: Record<SpotGroup, string | null> = {
  // the same words as the spot map's groups (lib/spots/tree.ts)
  unopened: t('Nobody in front'), limped: t('Limped'), one_raiser: t('One raiser'), several: t('Several in front'), other: null,
};

/** The notation's legend, in every line column's header tooltip. */
export const LINE_LEGEND = t('Capitals are you, lower case your opponents; in a multiway pot, their strongest answer.');
/** The answer columns' money note. */
export const ANSWER_MONEY_NOTE = t('Money: on your decision row. A line’s money depends on how it ended.');

const SPLIT_WORDS: Record<SplitColumn['type'], string> = {
  next_actions: t('Next Actions'), faced_next: t('Faced Next'), bet_sizing: t('Bet Sizing'),
};

const nodeName = (node: SpotNode) => st(node.label);

// ── sums ──────────────────────────────────────────────────────────────────────────────────────

interface Numbers {
  hands: number;
  ev_bb100: number | null;
  ev_se: number | null;
  ev_ci: Interval | null;
  bb100: number | null;
  contribution_bb100: number | null;
  contribution_ci: Interval | null;
  norm: SpotNorm | null;
}

const numbersOf = (n: SpotNode): Numbers => ({
  hands: n.hands, ev_bb100: n.ev_bb100, ev_se: n.ev_se, ev_ci: n.ev_ci, bb100: n.bb100,
  contribution_bb100: n.contribution_bb100, contribution_ci: n.contribution_ci, norm: n.norm,
});

/**
 * Nodes that partition their hands as one row: hands add, a win rate is the average by hands, its
 * standard error weighted the same way (independent parts).
 */
export function sumNodes(nodes: readonly SpotNode[], ciZ: number): Numbers {
  const hands = nodes.reduce((s, n) => s + n.hands, 0);
  const avg = (pick: (n: SpotNode) => number | null) => {
    const known = nodes.filter((n) => pick(n) !== null);
    const h = known.reduce((s, n) => s + n.hands, 0);
    return h > 0 ? known.reduce((s, n) => s + n.hands * (pick(n) as number), 0) / h : null;
  };
  const ev = avg((n) => n.ev_bb100);
  const rated = nodes.filter((n) => n.ev_bb100 !== null && n.ev_se !== null);
  const ratedHands = rated.reduce((s, n) => s + n.hands, 0);
  const se = rated.length && ratedHands > 0 ? Math.hypot(...rated.map((n) => (n.hands / ratedHands) * (n.ev_se as number))) : null;
  const contribution = nodes.reduce((s, n) => s + n.contribution_bb100, 0);
  const cSes = nodes.map((n) => n.contribution_se).filter((x): x is number => x !== null);
  return {
    hands,
    ev_bb100: ev,
    ev_se: se,
    ev_ci: ev === null || se === null ? null : [ev - ciZ * se, ev + ciZ * se],
    bb100: avg((n) => n.bb100),
    contribution_bb100: nodes.length ? contribution : null,
    contribution_ci: cSes.length ? [contribution - ciZ * Math.hypot(...cSes), contribution + ciZ * Math.hypot(...cSes)] : null,
    norm: null,
  };
}

/** EV in big blinds from a win rate (`hands × bb/100 / 100`): within 0.01 bb of the exact sum. */
export function evBb(hands: number, bb100: number | null): number | null {
  return bb100 === null ? null : (hands * bb100) / 100;
}

function sectionOf(id: string, head: string | null, items: ColumnItem[], numbers?: Pick<Numbers, 'hands' | 'ev_bb100'>): ColumnSection {
  const hands = numbers?.hands ?? items.reduce((s, i) => s + i.hands, 0);
  let ev = numbers?.ev_bb100 ?? null;
  if (!numbers) {
    const rated = items.filter((i) => i.ev_bb100 !== null);
    const h = rated.reduce((s, i) => s + i.hands, 0);
    ev = h > 0 ? rated.reduce((s, i) => s + i.hands * (i.ev_bb100 as number), 0) / h : null;
  }
  return { id, head, hands, ev_bb100: ev, items };
}

// ── items ─────────────────────────────────────────────────────────────────────────────────────

interface ItemBase {
  id: string;
  kind: ItemKind;
  key: string;
  label: string;
  words: string;
  path: SpotPath;
}

function item(base: ItemBase, numbers: Numbers, share: number | null, over: Partial<ColumnItem> = {}): ColumnItem {
  return {
    letters: null, multiway: false, yours: false, rate: null, summed: false, money: true, node: null, line: null, members: [],
    opens: false, end: null, pot: null, toggle: null,
    ...base, ...numbers, share, ...over,
  };
}

const withBase = (branch: SpotBranch, base: readonly Step[], steps: readonly Step[] | null): SpotPath => ({ branch, steps: [...base, ...(steps ?? [])] });

const shareOf = (hands: number, total: number) => (total > 0 ? hands / total : null);

/** A node of the levels as a row. */
function levelItem(node: SpotNode, branch: SpotBranch, base: readonly Step[], total: number, opens: boolean): ColumnItem {
  const other = node.key === 'other' || node.steps === null;
  return item(
    { id: node.id, kind: other ? 'other' : 'level', key: node.key, label: other ? t('Other') : nodeName(node), words: levelWords(node.dim, node.key), path: withBase(branch, base, node.steps) },
    numbersOf(node), shareOf(node.hands, total),
    { node, members: [node.id], opens: opens && !other },
  );
}

// ── the root ──────────────────────────────────────────────────────────────────────────────────

function status<T>(src: Source<T> | undefined): ColumnStatus {
  if (src?.data) return 'ready';
  return src?.error !== undefined ? 'error' : 'loading';
}

function rootColumn(r: PathReading, src: Source<SpotTreeResponse> | undefined, selected: string | null): SpotColumn {
  const tree = src?.data;
  const ciZ = tree?.rules.ci_z ?? 1.96;
  const tops = tree?.nodes.filter((n) => n.parent === null) ?? [];
  const flop = tops.filter((n) => (FLOP_POTS as readonly string[]).includes(n.key));
  const sum = sumNodes(flop, ciZ);
  const empty: Numbers = { hands: tree?.total_hands ?? 0, ev_bb100: null, ev_se: null, ev_ci: null, bb100: null, contribution_bb100: null, contribution_ci: null, norm: null };
  const entries = [
    item({ id: 'branch:start', kind: 'branch', key: '', label: t('Preflop: what you faced'), words: t('What stood in front of your first decision: nobody, limps, one raiser, several.'), path: { branch: 'start', steps: [...r.base] } },
      empty, null, { opens: true, money: false }),
    item({ id: 'branch:pot', kind: 'branch', key: '', label: t('Pots that saw a flop'), words: t('How preflop ended: single-raised, 3-bet, 4-bet+ or limped pot, then your role and seats.'), path: { branch: 'pot', steps: [...r.base, FLOP_POTS_STEP] } },
      sum, shareOf(sum.hands, tree?.total_hands ?? 0), { opens: true, members: flop.map((n) => n.id) }),
  ];
  const footer = tops
    .filter((n) => n.key === 'no_flop' || n.key === 'other')
    .sort((a, b) => compareRanks(levelRank('pot', a.key), levelRank('pot', b.key)))
    .map((n) => ({ ...levelItem(n, 'pot', r.base, tree?.total_hands ?? 0, false), kind: 'footer' as const }));
  return {
    id: 'root', kind: 'root', street: null, place: t('All hands'), what: '', hint: t('Two ways into your hands: what you faced before your first decision, or the pot the flop was dealt to.'),
    status: status(src), error: src?.error, focus: null, money: true,
    sections: tree ? [sectionOf('root', null, entries, { hands: tree.total_hands, ev_bb100: tree.ev_bb100 }), ...(footer.length ? [sectionOf('root:footer', null, footer)] : [])] : [],
    selected,
    total: tree ? { hands: tree.total_hands, ev_bb100: tree.ev_bb100 } : null,
  };
}

// ── the levels ────────────────────────────────────────────────────────────────────────────────

function byParent(nodes: readonly SpotNode[]): Map<string | null, SpotNode[]> {
  const out = new Map<string | null, SpotNode[]>();
  for (const n of nodes) {
    if (isLineDim(n.dim)) continue;
    out.set(n.parent, [...(out.get(n.parent) ?? []), n]);
  }
  return out;
}

const sameKeys = (a: SpotKeys, b: SpotKeys) => {
  const x = levelKeys(a);
  const y = levelKeys(b);
  return x.length === y.length && x.every(([k, v]) => (b as Record<string, string>)[k] === v);
};
/** Every level key of `a` is in `b` with the same value (a coarser node of the same hands). */
const within = (a: SpotKeys, b: SpotKeys) => levelKeys(a).every(([k, v]) => (b as Record<string, string>)[k] === v);

/** The top column of a branch: the pots that saw a flop, or the hand-start situations in their groups. */
function topColumn(branch: SpotBranch, r: PathReading, tree: SpotTreeResponse, selected: string | null): SpotColumn {
  const kids = byParent(tree.nodes);
  const tops = (kids.get(null) ?? []).filter((n) => branch === 'start' || (FLOP_POTS as readonly string[]).includes(n.key));
  const total = tops.reduce((s, n) => s + n.hands, 0);
  const rows = tops
    .map((n) => levelItem(n, branch, r.base, total, (kids.get(n.id) ?? []).length > 0 || n.steps !== null))
    .sort((a, b) => compareRanks(levelRank(a.node?.dim ?? '', a.node?.key ?? ''), levelRank(b.node?.dim ?? '', b.node?.key ?? '')));
  let sections: ColumnSection[];
  if (branch === 'pot') {
    sections = [sectionOf('pots', null, rows)];
  } else {
    sections = GROUP_ORDER.flatMap((g) => {
      const items = rows.filter((i) => (i.node?.group ?? 'other') === g);
      // the hands in no group: a muted footer of their own, as the root's No flop
      return items.length ? [sectionOf(g === 'other' ? 'group:other:footer' : `group:${g}`, GROUP_HEADS[g], items)] : [];
    });
  }
  const ev = sumNodes(tops, tree.rules.ci_z).ev_bb100;
  return {
    id: `top:${branch}`, kind: branch === 'pot' ? 'pots' : 'situations', street: null,
    place: branch === 'pot' ? t('Pots that saw a flop') : t('Preflop'),
    what: branch === 'pot' ? '' : t('what you faced'),
    hint: branch === 'pot'
      ? t('How preflop ended, for the pots the flop was dealt to. The rows add up to them.')
      : t('What stood in front of your first decision, in action order. The rows add up to all your hands.'),
    status: 'ready', focus: null, money: true, sections, selected, total: { hands: total, ev_bb100: ev },
  };
}

/**
 * The levels under a top row in one column: the last level's nodes as rows, the upper levels as
 * section heads. Rows are the nodes without nodes under them (an Other can stop a level early).
 */
function matchupColumn(branch: SpotBranch, r: PathReading, tree: SpotTreeResponse, top: SpotNode, place: string): SpotColumn {
  const kids = byParent(tree.nodes);
  const byId = new Map(tree.nodes.map((n) => [n.id, n]));
  const leaves: SpotNode[] = [];
  const walk = (n: SpotNode) => {
    const under = kids.get(n.id) ?? [];
    if (under.length === 0) leaves.push(n);
    else under.forEach(walk);
  };
  (kids.get(top.id) ?? []).forEach(walk);
  const ancestors = (n: SpotNode): SpotNode[] => {
    const out: SpotNode[] = [];
    let p = n.parent === null ? undefined : byId.get(n.parent);
    while (p && p.id !== top.id) {
      out.unshift(p);
      p = p.parent === null ? undefined : byId.get(p.parent);
    }
    return out;
  };
  const groups = new Map<string, { above: SpotNode[]; rows: SpotNode[] }>();
  for (const leaf of leaves) {
    const above = ancestors(leaf);
    const id = above.length ? above[above.length - 1].id : `${top.id}#`;
    const g = groups.get(id) ?? { above, rows: [] };
    g.rows.push(leaf);
    groups.set(id, g);
  }
  const rank = (above: readonly SpotNode[]) => above.flatMap((n) => levelRank(n.dim, n.key));
  const sections = [...groups.entries()]
    // the rows straight under the top row (an Other of the first level) go last
    .sort(([, a], [, b]) => Number(a.above.length === 0) - Number(b.above.length === 0) || compareRanks(rank(a.above), rank(b.above)))
    .map(([id, g]) => {
      const owner = g.above[g.above.length - 1];
      const items = g.rows
        .sort((a, b) => compareRanks(levelRank(a.dim, a.key), levelRank(b.dim, b.key)))
        // a share of the top row, as every row of the column
        .map((n) => levelItem(n, branch, r.base, top.hands, n.steps !== null && !(branch === 'pot' && n.keys.pot === 'no_flop')));
      const head = g.above.length ? g.above.map((n) => (n.key === 'other' ? t('Other') : nodeName(n))).join(' · ') : null;
      // the rows straight under the top row (an Other of the first level) close the column as a footer
      const sid = g.above.length === 0 && groups.size > 1 ? `section:${id}:footer` : `section:${id}`;
      return sectionOf(sid, head, items, owner ? { hands: owner.hands, ev_bb100: owner.ev_bb100 } : undefined);
    });
  return {
    id: `matchup:${top.id}`, kind: 'matchup', street: null, place, what: t('matchup'),
    hint: t('The levels under {name}: the last level gives the rows, the levels above it the section heads. Each section adds up.', { name: place }),
    status: 'ready', focus: null, money: true, sections, selected: null, total: { hands: top.hands, ev_bb100: top.ev_bb100 },
  };
}

// ── lines ─────────────────────────────────────────────────────────────────────────────────────

const SPECIAL = new Set(['A', 'none', 'more', 'other']);

/** The group (first decision) a line key belongs to: the key up to your first action ('A', 'none' themselves). */
export function groupOf(key: string): string {
  const bare = key.replace(/\*$/, '');
  if (SPECIAL.has(bare)) return bare;
  const m = bare.startsWith('m') ? 'm' : '';
  const letters = bare.slice(m.length);
  const i = [...letters].findIndex((ch) => ch !== ch.toLowerCase());
  return i < 0 ? bare : m + letters.slice(0, i + 1);
}

/** What came before your first action in a group key: '' (nothing), their group's letter, or a special key. */
function leadOf(key: string): string {
  if (SPECIAL.has(key)) return key;
  const line = parseLine(key);
  if (!line || line.special) return 'other';
  const first = line.tokens.findIndex((x) => x.you);
  return first > 0 ? line.tokens[first - 1].act : '';
}

/** A path with the street's line replaced by `value` (a key or `prefix*`). */
function withLine(path: SpotPath, street: Street, value: string): SpotPath {
  const i = path.steps.findIndex((s) => s.k === 'sline' && s.street === street);
  const step: Step = { k: 'sline', street, v: [value] };
  return { ...path, steps: i < 0 ? [...path.steps, step] : path.steps.map((s, j) => (j === i ? step : s)) };
}

/** Hand-start rows by the raises in front of your first action. */
const SPOT_RAISES: Record<string, number> = {
  open_raise: 1, open_raise_allin: 1, limp_and_raise: 1, raise_and_call: 1, raise_and_calls: 1, open_raise_3bet: 2,
};

/** Postflop order, first to act first: the later seat is in position (the button heads-up, SBHU, acts last). */
const POSTFLOP_ORDER: Record<string, number> = { BBHU: -1, SB: 0, BB: 1, EP: 2, MP: 3, CO: 4, BTN: 5, SBHU: 6 };

/**
 * The one opponent a preflop line that goes on can only be against: you in the big blind facing one
 * raiser with everyone else folded in front, or the small blind first in with only the big blind
 * behind. Null where another player could still come in.
 */
function headsUpOpponent(keys: SpotKeys): string | null {
  const own = keys.pos;
  if ((own === 'BB' || own === 'BBHU') && (keys.spot === 'open_raise' || keys.spot === 'open_raise_allin')) return keys.raiser ?? null;
  if (own === 'SB' && keys.spot === 'unopened') return 'BB';
  if (own === 'SBHU' && keys.spot === 'unopened') return 'BBHU';
  return null;
}

/**
 * The pot a preflop line goes on to (the preflop branch's link), as the pot branch's path: the
 * raises in front of you (`SPOT_RAISES`) and in the line count the pot type, the line's last raise
 * says the role (yours: raiser; theirs: caller). Where only one opponent can be left
 * (`headsUpOpponent`), the matchup too: heads-up, the place by postflop order, your seat (the Matchup
 * row "BB vs BTN" under "As caller · Out of position"); else the role, whose section comes into
 * view. `base` (the steps the map can't say) and `levels` (stack, table) go along. Null for a line
 * that ends preflop or isn't one. Not checked against Hand2Note: our own.
 */
export function potOfPreflopLine(keys: SpotKeys, key: string, base: readonly Step[] = [], levels: readonly Step[] = []): SpotPath | null {
  const line = parseLine(key);
  if (!line || line.special || line.prefix || !lineContinues('preflop', key)) return null;
  const raises = line.tokens.filter((x) => x.act === 'r');
  const total = (SPOT_RAISES[keys.spot ?? ''] ?? 0) + raises.length;
  const type = total === 0 ? 'limped' : total === 1 ? 'single_raised' : total === 2 ? 'three_bet' : 'four_bet_plus';
  const last = raises[raises.length - 1];
  const role = total > 0 ? { role: last?.you ? 'raiser' as const : 'caller' as const } : {};
  const opp = headsUpOpponent(keys);
  const own = keys.pos;
  if (opp && own && POSTFLOP_ORDER[own] !== undefined && POSTFLOP_ORDER[opp] !== undefined) {
    const place = POSTFLOP_ORDER[own] > POSTFLOP_ORDER[opp] ? 'ip' as const : 'oop' as const;
    const pot = { k: 'pot', v: [type], ...role, place, players: 'heads_up', opp: [opp] } as Step;
    return { branch: 'pot', steps: [...base, ...levels, pot, { k: 'pos', v: [own] } as Step] };
  }
  return { branch: 'pot', steps: [...base, ...levels, { k: 'pot', v: [type], ...role }] };
}

/** The level steps of a node a pot link keeps (stack, table): the pot branch has the same levels. */
const POT_LEVEL_STEPS = new Set(['stack', 'vs']);

interface StreetCtx {
  branch: SpotBranch;
  street: Street;
  base: readonly Step[];
  /** The map node's level keys (a pot link reads the situation and the seats). */
  keys: SpotKeys;
  /** The map node's stack and table steps (a pot link keeps them). */
  levels: readonly Step[];
}

/** Whether the street after `street` opens in the branch (`start` stops at preflop). */
const nextInBranch = (branch: SpotBranch, street: Street) => {
  const next = nextStreet(street);
  return next !== null && LINE_STREETS[branch].includes(next) ? next : null;
};

/** A whole line as a row of a line column. */
function lineItem(ctx: StreetCtx, node: SpotNode, prefix: string, total: number, exact: boolean): ColumnItem {
  const line = parseLine(node.key);
  const last = line && !line.special ? line.tokens[line.tokens.length - 1] : undefined;
  const goes = lineContinues(ctx.street, node.key);
  const label = exact
    ? t('No more action')
    : last ? (last.you ? YOUR_WORDS[last.act] : last.act === 'x' ? t('check behind') : THEIR_WORDS[last.act]) : lineWords(node.key, ctx.street);
  return item(
    { id: node.id, kind: 'answer', key: node.key, label, words: lineWords(node.key, ctx.street), path: withBase(ctx.branch, ctx.base, node.steps) },
    numbersOf(node), shareOf(node.hands, total),
    {
      letters: lineLetters(node.key), multiway: !!line?.multiway, yours: !!last?.you, money: false,
      // the rest of the street ended: their (non-)answer over the column's hands
      rate: exact ? summedRate(node.hands, total, prefix, 'they') : node.rate ?? null, summed: exact,
      node, members: [node.id],
      opens: goes && nextInBranch(ctx.branch, ctx.street) !== null,
      end: lineEnd(ctx.street, node.key),
      pot: ctx.branch === 'start' && goes ? potOfPreflopLine(ctx.keys, node.key, ctx.base, ctx.levels) : null,
    },
  );
}

function summedRate(hits: number, opps: number, of: string, who: 'you' | 'they'): LineRate {
  return { hits, opps, pct: opps > 0 ? (hits / opps) * 100 : null, ci: null, of, who, field: null };
}

/**
 * The rows of a line column: the lines under `group` that go past `prefix`, one row per next
 * action (a row holding several lines is summed), the line that is `prefix` itself first ("No
 * more action"), then at the group's own column the merged lines and Other.
 */
function trieItems(ctx: StreetCtx, group: SpotNode, lines: readonly SpotNode[], prefix: string, total: number, groupPath: SpotPath): ColumnItem[] {
  const explicit = lines.filter((l) => !SPECIAL.has(l.key));
  const out: ColumnItem[] = [];
  const exact = explicit.find((l) => l.key === prefix);
  if (exact) out.push(lineItem(ctx, exact, prefix, total, true));
  const next = new Map<string, SpotNode[]>();
  for (const l of explicit) {
    if (l.key.length <= prefix.length || !l.key.startsWith(prefix)) continue;
    const ch = l.key[prefix.length];
    next.set(ch, [...(next.get(ch) ?? []), l]);
  }
  const order = (ch: string) => (ch === ch.toLowerCase() ? THEIR_ORDER[ch] ?? 9 : YOUR_ORDER[ch.toLowerCase()] ?? 9);
  for (const [ch, ls] of [...next.entries()].sort(([a], [b]) => order(a) - order(b))) {
    const key = prefix + ch;
    if (ls.length === 1 && ls[0].key === key) {
      out.push(lineItem(ctx, ls[0], prefix, total, false));
      continue;
    }
    const hands = ls.reduce((s, l) => s + l.hands, 0);
    const yours = ch !== ch.toLowerCase();
    const act = ch.toLowerCase();
    out.push(item(
      { id: `${group.id}/${key}*`, kind: 'answer', key, label: yours ? YOUR_WORDS[act] : THEIR_WORDS[act], words: lineWords(`${key}*`, ctx.street), path: withLine(groupPath, ctx.street, `${key}*`) },
      { hands, ev_bb100: null, ev_se: null, ev_ci: null, bb100: null, contribution_bb100: null, contribution_ci: null, norm: null },
      shareOf(hands, total),
      {
        letters: lineLetters(`${key}*`).replace(/…$/, ''), multiway: key.startsWith('m'), yours, money: false,
        rate: summedRate(hands, total, prefix, yours ? 'you' : 'they'), summed: true, members: ls.map((l) => l.id), opens: true,
      },
    ));
  }
  if (prefix === group.key) {
    for (const l of lines.filter((x) => x.key === 'more' || x.key === 'other')) {
      const merged = l.steps?.filter((s) => s.k === 'sline').at(-1);
      const n = merged && merged.k === 'sline' ? merged.v.length : 0;
      out.push(item(
        { id: l.id, kind: l.key === 'more' ? 'more' : 'other', key: l.key, label: l.key === 'more' ? moreWords(n) : t('Other'), words: lineWords(l.key, ctx.street), path: withBase(ctx.branch, ctx.base, l.steps) },
        numbersOf(l), shareOf(l.hands, total), { money: false, node: l, members: [l.id] },
      ));
    }
  }
  return out;
}

interface MoveRow {
  item: ColumnItem;
  group: SpotNode;
  lines: SpotNode[];
  /** A group drawn as its one line (`line` set). */
  collapsed: boolean;
}

/** Your first decisions on a street as rows, sectioned by what came before them. */
function moveRows(ctx: StreetCtx, nodes: readonly SpotNode[]): MoveRow[] {
  const groups = nodes.filter((n) => isGroupDim(n.dim) && STREET_OF_DIM[n.dim as keyof typeof STREET_OF_DIM] === ctx.street);
  const lineDim = `${ctx.street}_line`;
  return groups.map((g) => {
    const lines = nodes.filter((n) => n.parent === g.id && n.dim === lineDim);
    const lone = lines.length === 1 ? lines[0] : null;
    const collapsed = !!lone && (lone.key === g.key || (SPECIAL.has(lone.key) && lone.key !== 'more'));
    const line = parseLine(g.key);
    const own = line && !line.special ? line.tokens.find((x) => x.you) : undefined;
    const special = g.key === 'other' || g.steps === null ? 'other' : g.key === 'A' || g.key === 'none' ? g.key : null;
    const shown = collapsed && lone ? lone : g;
    const goes = collapsed && lone ? lineContinues(ctx.street, lone.key) && nextInBranch(ctx.branch, ctx.street) !== null : false;
    const label = special === 'other' ? t('Other') : special === 'A' ? t('All in') : special === 'none' ? lineWords('none', ctx.street) : own ? YOUR_WORDS[own.act] : g.key;
    const rowItem = item(
      { id: g.id, kind: special === 'other' ? 'other' : 'move', key: g.key, label, words: lineWords(g.key, ctx.street), path: withBase(ctx.branch, ctx.base, shown.steps) },
      numbersOf(g), null,
      {
        letters: special === 'other' || special === 'none' ? null : lineLetters(g.key), multiway: !!line?.multiway, yours: special === null,
        rate: g.rate ?? null, node: g, line: collapsed ? lone : null, members: [g.id],
        opens: special === null && (collapsed ? goes : lines.length > 0),
        end: collapsed && lone ? lineEnd(ctx.street, lone.key) ?? (lone.key === 'A' ? 'allin' : null) : g.key === 'A' ? 'allin' : null,
        pot: ctx.branch === 'start' && collapsed && lone && lineContinues('preflop', lone.key) ? potOfPreflopLine(ctx.keys, lone.key, ctx.base, ctx.levels) : null,
      },
    );
    return { item: rowItem, group: g, lines, collapsed };
  });
}

function moveSections(rows: readonly MoveRow[], street: Street): ColumnSection[] {
  const leads = new Map<string, ColumnItem[]>();
  for (const r of rows) {
    const lead = leadOf(r.group.key);
    leads.set(lead, [...(leads.get(lead) ?? []), r.item]);
  }
  const yourRank = (i: ColumnItem) => {
    const line = i.node ? parseLine(i.node.key) : null;
    const own = line && !line.special ? line.tokens.find((x) => x.you) : undefined;
    return own ? YOUR_ORDER[own.act] ?? 9 : 9;
  };
  return [...leads.entries()]
    .sort(([a], [b]) => at(LEAD_ORDER, a) - at(LEAD_ORDER, b))
    .map(([lead, items]) => sectionOf(
      `lead:${lead}`,
      street === 'preflop' && lead === '' ? null : LEAD_HEADS[lead] ?? null,
      [...items].sort((a, b) => yourRank(a) - yourRank(b)),
    ));
}

// ── building ──────────────────────────────────────────────────────────────────────────────────

interface Builder {
  r: PathReading;
  input: ColumnsInput;
  columns: SpotColumn[];
  streets: SpotKeys[];
  selection: SpotSelection;
  cut: SpotColumns['cut'];
}

const parts = (steps: readonly Step[]) => pathParts(steps);

/** The name of what the path asks for at a street: its line part ("Flop x·B"), else the node's. */
function askedName(steps: readonly Step[], street: Street | null): string {
  const ps = parts(steps);
  const line = street ? ps.find((p) => p.kind === 'line' && p.step.k === 'sline' && p.step.street === street) : undefined;
  return (line ?? ps.find((p) => p.kind === 'node') ?? ps[ps.length - 1])?.label ?? t('All hands');
}

function select(b: Builder, column: SpotColumn, it: ColumnItem): void {
  column.selected = it.id;
  b.selection = { path: it.path, item: it, node: it.node ?? it.line };
}

function cutHere(b: Builder, street: Street | null): void {
  b.cut = { missing: askedName(b.r.map, street), shown: b.selection.item?.label ?? t('All hands') };
}

function findItem(col: SpotColumn, pred: (i: ColumnItem) => boolean): ColumnItem | undefined {
  for (const s of col.sections) {
    const found = s.items.find(pred);
    if (found) return found;
  }
  return undefined;
}

/** A street's columns under `parent` (a leaf of the levels, or a line going on), then the next street's. */
function streetColumns(b: Builder, ctx: StreetCtx, under: SpotKeys, place: string, parentPath: SpotPath): void {
  b.streets.push(under);
  const src = b.input.street?.(under);
  // `stale`: a neighbour's street, shown greyed while the selection settles (the screen's debounce)
  const bad = src?.data !== undefined && src.data.under === undefined;
  const old = bad || !!src?.stale;
  const sel = b.r.lines.find((l) => l.street === ctx.street);
  const moveCol: SpotColumn = {
    id: `move:${underId(under)}`, kind: 'move', street: ctx.street, place, what: t('{street}: your move', { street: streetName(ctx.street).toLowerCase() }),
    hint: `${t('Your first decision on the {street}, by what came before it. The rate is how often you chose it there.', { street: streetName(ctx.street).toLowerCase() })} ${LINE_LEGEND}`,
    status: old ? 'old' : status(src), error: src?.error, sections: [], selected: null, focus: null, money: true, under, total: null,
  };
  b.columns.push(moveCol);
  if (!src?.data || bad) return;
  const rows = moveRows(ctx, src.data.nodes);
  moveCol.sections = moveSections(rows, ctx.street);
  const total = rows.reduce((s, r) => s + r.group.hands, 0);
  const rated = rows.filter((r) => r.group.ev_bb100 !== null);
  const ratedHands = rated.reduce((s, r) => s + r.group.hands, 0);
  moveCol.total = { hands: total, ev_bb100: ratedHands > 0 ? rated.reduce((s, r) => s + r.group.hands * (r.group.ev_bb100 as number), 0) / ratedHands : null };
  // no % column: your rate after what came before is the row's number (the rate line), not its share
  if (!sel || src.stale) return;

  const asked = sel.key ?? sel.values[0] ?? '';
  const groupKey = groupOf(asked);
  const row = rows.find((x) => x.group.key === groupKey);
  if (!row) {
    cutHere(b, ctx.street);
    return;
  }
  select(b, moveCol, row.item);

  if (row.collapsed) {
    const lone = row.item.line ?? row.lines[0];
    // `bC*` and `bC` name the same hands when the group is its one line
    if (sel.key !== groupKey) {
      cutHere(b, ctx.street);
      return;
    }
    goOn(b, ctx, lone, parentPath);
    return;
  }
  if (sel.key === groupKey && sel.prefix) {
    // the group itself: its answers open, nothing chosen
    answerColumns(b, ctx, row, groupKey, null, parentPath);
    return;
  }
  answerColumns(b, ctx, row, groupKey, sel, parentPath);
}

/** The next street under a line that goes on, if the branch has one. */
function goOn(b: Builder, ctx: StreetCtx, line: SpotNode, parentPath: SpotPath): void {
  const next = nextInBranch(ctx.branch, ctx.street);
  if (!next || !lineContinues(ctx.street, line.key)) return;
  streetColumns(b, { ...ctx, street: next }, underOf(line.keys), `${streetName(ctx.street)} ${lineLetters(line.key, { multiway: true })}`, parentPath);
}

/** The answer columns under a group, as deep as the path's line goes. */
function answerColumns(b: Builder, ctx: StreetCtx, row: MoveRow, groupKey: string, sel: LineSelection | null, parentPath: SpotPath): void {
  const groupPath = row.item.path;
  let prefix = groupKey;
  let total = row.group.hands;
  // `asked`: the key the path names (no `*`); merged lines name several
  const asked = sel?.key ?? null;
  for (;;) {
    const theirs = prefix === groupKey || (() => {
      const p = parseLine(prefix);
      const last = p && !p.special ? p.tokens[p.tokens.length - 1] : undefined;
      return !!last?.you;
    })();
    const col: SpotColumn = {
      id: `answer:${row.group.id}:${prefix}`, kind: theirs ? 'answer' : 'reply', street: ctx.street,
      place: `${streetName(ctx.street)} ${lineLetters(prefix, { multiway: true })}`,
      what: theirs ? t('their answer') : t('your answer'),
      hint: `${lineWords(`${prefix}*`, ctx.street)}. ${LINE_LEGEND} ${ANSWER_MONEY_NOTE}`,
      status: 'ready', sections: [], selected: null, focus: null, money: false, under: underOf(row.group.keys), total: { hands: total, ev_bb100: null },
    };
    const items = trieItems(ctx, row.group, row.lines, prefix, total, groupPath);
    col.sections = [sectionOf(`trie:${prefix}`, null, items, { hands: total, ev_bb100: null })];
    b.columns.push(col);
    if (!sel) return;
    if (asked === null) {
      // several lines: the merged row of the group's own column
      const more = prefix === groupKey ? findItem(col, (i) => i.kind === 'more') : undefined;
      if (more) select(b, col, more);
      else cutHere(b, ctx.street);
      return;
    }
    if (asked === prefix) {
      // the exact line that is this prefix ("No more action"), or the prefix row itself (nothing chosen)
      if (sel.prefix) return;
      const exact = findItem(col, (i) => i.node?.key === prefix && i.kind === 'answer');
      if (!exact) {
        cutHere(b, ctx.street);
        return;
      }
      select(b, col, exact);
      goOn(b, ctx, exact.node as SpotNode, parentPath);
      return;
    }
    if (!asked.startsWith(prefix)) {
      cutHere(b, ctx.street);
      return;
    }
    const key = asked.slice(0, prefix.length + 1);
    const whole = findItem(col, (i) => i.node?.key === key && !i.summed);
    const inner = findItem(col, (i) => i.summed && i.id.endsWith(`/${key}*`));
    if (whole && asked === key && !sel.prefix) {
      select(b, col, whole);
      goOn(b, ctx, whole.node as SpotNode, parentPath);
      return;
    }
    if (!inner) {
      cutHere(b, ctx.street);
      return;
    }
    select(b, col, inner);
    prefix = key;
    total = inner.hands;
    if (asked === key && sel.prefix) {
      // the summed row itself: its column opens with nothing chosen
      sel = null;
    }
  }
}

function branchColumns(b: Builder, branch: SpotBranch): void {
  const r = b.r;
  const src = branch === 'pot' ? b.input.pot : b.input.start;
  const tree = src?.data;
  if (!tree) {
    b.columns.push({
      id: `top:${branch}`, kind: branch === 'pot' ? 'pots' : 'situations', street: null,
      place: branch === 'pot' ? t('Pots that saw a flop') : t('Preflop'), what: branch === 'pot' ? '' : t('what you faced'),
      hint: '', status: status(src), error: src?.error, sections: [], selected: null, focus: null, money: true, total: null,
    });
    return;
  }
  const topKey = branch === 'pot' ? r.keys?.pot : r.keys?.spot;
  if (branch === 'pot' && topKey === 'no_flop') return;
  const topCol = topColumn(branch, r, tree, null);
  b.columns.push(topCol);
  if (!r.keys || topKey === undefined) return;
  const top = tree.nodes.find((n) => n.parent === null && n.key === topKey);
  const topItem = top ? findItem(topCol, (i) => i.id === top.id) : undefined;
  if (!top || !topItem) {
    cutHere(b, null);
    return;
  }
  select(b, topCol, topItem);
  const kids = byParent(tree.nodes);

  const firstName = branch === 'pot' ? potShortName(top.key) : nodeName(top);
  let leaf: SpotNode | undefined = top;
  if ((kids.get(top.id) ?? []).length > 0) {
    const col = matchupColumn(branch, r, tree, top, firstName);
    b.columns.push(col);
    const keys = r.keys;
    if (levelKeys(keys).length <= 1) return;
    const rows = col.sections.flatMap((s) => s.items);
    const found = rows.find((i) => i.node && sameKeys(i.node.keys, keys)) ?? rows.find((i) => i.node && within(i.node.keys, keys));
    if (!found) {
      const upper = tree.nodes.find((n) => sameKeys(n.keys, keys));
      if (upper) {
        // an upper level the path names (a link's role): no row is it; its section comes into view
        col.focus = col.sections.find((s) => s.items.some((i) => i.node && within(keys, i.node.keys)))?.id ?? null;
        b.selection = { path: { branch, steps: [...r.map] }, item: null, node: upper };
      } else {
        cutHere(b, null);
      }
      return;
    }
    select(b, col, found);
    leaf = found.node ?? undefined;
  }
  if (!leaf || leaf.steps === null || leaf.key === 'other' || leaf.keys.pot === 'no_flop') return;
  const ctx: StreetCtx = {
    branch, street: LINE_STREETS[branch][0], base: r.base, keys: leaf.keys,
    levels: leaf.steps.filter((x) => POT_LEVEL_STEPS.has(x.k)),
  };
  streetColumns(b, ctx, underOf(leaf.keys), streetPlace(branch, leaf, top, firstName), b.selection.path);
}

/** A seat's short name ("BB"; the blinds heads-up without their HU). */
const seatShort = (key: string) => key.replace(/HU$/, '');

/**
 * The street columns' place: the leaf's name; preflop both seats when the leaf names them ("BB vs
 * BTN", where the leaf alone reads "vs Button" under the Big Blind's section).
 */
function streetPlace(branch: SpotBranch, leaf: SpotNode, top: SpotNode, firstName: string): string {
  if (branch === 'pot' && leaf === top) return firstName;
  if (branch === 'start' && leaf.keys.pos && leaf.keys.raiser) {
    return t('{own} vs {opp}', { own: seatShort(leaf.keys.pos), opp: seatShort(leaf.keys.raiser) });
  }
  return nodeName(leaf);
}

/** The split that follows a row past the map: Faced Next after your action, Next Actions after theirs. */
function nextSplit(yours: boolean): SplitColumn['type'] {
  return yours ? 'faced_next' : 'next_actions';
}

/** The columns past the map: one per `next` / `faced` / `betsize` step, then the open one. */
function chainColumns(b: Builder, steps: readonly Step[]): Step[] {
  const r = b.r;
  const unmapped: Step[] = [];
  let expect = nextSplit(b.selection.item?.yours ?? false);
  let place = b.selection.item?.label ?? t('All hands');
  const mapLen = r.map.length;
  r.chain.forEach((step, i) => {
    const before = steps.slice(0, mapLen + i);
    let type: SplitColumn['type'] | null = null;
    if (step.k === 'next') type = 'next_actions';
    else if (step.k === 'faced') type = 'faced_next';
    else if (step.k === 'betsize') type = 'bet_sizing';
    if (type) {
      b.columns.push({
        id: `split:${i}`, kind: 'split', street: step.k === 'next' || step.k === 'faced' ? step.street : null, place, what: SPLIT_WORDS[type],
        hint: t('A report past the map: the hands of the steps before it.'),
        status: 'ready', sections: [], selected: null, focus: null, money: true, total: null, split: { type, chain: before, selected: step },
      });
    } else {
      unmapped.push(step);
    }
    place = pathLabel(step, stepLabel);
    expect = step.k === 'next' || step.k === 'betsize' ? 'faced_next' : 'next_actions';
  });
  b.columns.push({
    id: `split:${r.chain.length}`, kind: 'split', street: null, place, what: SPLIT_WORDS[expect],
    hint: t('A report past the map: the hands of the steps before it.'),
    status: 'ready', sections: [], selected: null, focus: null, money: true, total: null, split: { type: expect, chain: [...steps], selected: null },
  });
  b.selection = { path: { branch: r.branch, steps: [...steps] }, item: null, node: null };
  return unmapped;
}

// ── thin rows ─────────────────────────────────────────────────────────────────────────────────

/** Rows under this many hands merge per section (as the backend's thin lines). Not checked against Hand2Note: chosen. */
export const THIN_ROW_HANDS = 20;

/** The columns whose rows merge when thin: the levels' last one and the line columns. */
const MERGING: ReadonlySet<ColumnKind> = new Set<ColumnKind>(['matchup', 'move', 'answer', 'reply']);

/** The merged row's words: how many rows it holds. */
export function thinWords(rows: number): string {
  return t('{n} rows under {min} hands', { n: rows, min: THIN_ROW_HANDS });
}

const ZERO: Numbers = { hands: 0, ev_bb100: null, ev_se: null, ev_ci: null, bb100: null, contribution_bb100: null, contribution_ci: null, norm: null };

/**
 * One section's thin rows merged into one row (or shown, with a row after them that hides them):
 * rows under `THIN_ROW_HANDS` hands, never the selected row, a merged or Other row. Two at least, and
 * never every row (the section already is their sum). The merged row sums their hands, shares and
 * money, so the visible rows add up to the section; a click shows them. Not checked against
 * Hand2Note: our own.
 */
function mergeThin(column: SpotColumn, section: ColumnSection, expanded: ReadonlySet<string> | undefined, ciZ: number): ColumnSection {
  const key = `${column.id}|${section.id}`;
  const thin = section.items.filter((i) => (i.kind === 'level' || i.kind === 'move' || i.kind === 'answer')
    && i.hands < THIN_ROW_HANDS && i.id !== column.selected);
  if (thin.length < 2 || thin.length === section.items.length) return section;
  const base = { kind: 'more' as const, key: 'thin', path: column.sections[0]?.items[0]?.path ?? ROOT_PATH };
  if (expanded?.has(key)) {
    const hide = item({ ...base, id: `thin:${key}:hide`, label: t('Hide rows under {min} hands', { min: THIN_ROW_HANDS }), words: '' }, ZERO, null,
      { money: false, toggle: { key, open: true } });
    return { ...section, items: [...section.items, hide] };
  }
  const nodes = thin.map((i) => i.node).filter((n): n is SpotNode => n !== null);
  const numbers = nodes.length === thin.length ? { ...sumNodes(nodes, ciZ), contribution_bb100: null, contribution_ci: null } : { ...ZERO, hands: thin.reduce((sum, i) => sum + i.hands, 0) };
  const shares = thin.map((i) => i.share);
  const merged = item(
    { ...base, id: `thin:${key}`, label: thinWords(thin.length), words: thin.map((i) => `${i.label} ${i.letters ?? ''}`.trim()).join(', ') },
    numbers,
    shares.every((x) => x !== null) ? shares.reduce((sum: number, x) => sum + (x as number), 0) : null,
    { money: thin.some((i) => i.money), members: thin.flatMap((i) => i.members), toggle: { key, open: false } },
  );
  const rest = section.items.filter((i) => !thin.includes(i));
  // after the rows it doesn't hold, before Other and the merged lines (Other stays last)
  const tail = rest.findIndex((i) => i.kind === 'more' || i.kind === 'other');
  const cut = tail < 0 ? rest.length : tail;
  return { ...section, items: [...rest.slice(0, cut), merged, ...rest.slice(cut)] };
}

/**
 * The columns of a path over the trees and streets read so far. A column whose data is still out is
 * there with its status and ends the list; a selection the data doesn't hold ends it too (`cut`).
 */
export function buildColumns(input: ColumnsInput): SpotColumns {
  const r = readPath(input.path);
  const steps = input.path.steps.filter((s) => !isScopeStep(s));
  const b: Builder = { r, input, columns: [], streets: [], selection: { path: { branch: null, steps: [...r.base] }, item: null, node: null }, cut: null };
  const keyTop = r.keys?.pot;
  const rootSel = r.branch === 'pot' && keyTop === 'no_flop'
    ? input.pot?.data?.nodes.find((n) => n.parent === null && n.key === 'no_flop')?.id ?? null
    : r.branch === 'pot' ? 'branch:pot' : r.branch === 'start' ? 'branch:start' : null;
  const root = rootColumn(r, input.pot, null);
  b.columns.push(root);
  const rootItem = rootSel ? findItem(root, (i) => i.id === rootSel) : undefined;
  if (rootItem) select(b, root, rootItem);
  else if (rootSel && r.branch) {
    // before the pot tree is in, the branch is known from the path
    root.selected = rootSel;
    b.selection = { path: { branch: r.branch, steps: [...r.base] }, item: null, node: null };
  }
  if (r.branch && !(r.branch === 'pot' && keyTop === 'no_flop')) branchColumns(b, r.branch);
  // the path itself while nothing is cut: its own steps, whatever the deepest row's are
  if (!b.cut && r.chain.length === 0 && b.selection.item) b.selection = { ...b.selection, path: { branch: r.branch, steps: [...steps] } };
  let unmapped = [...r.base];
  if (r.chain.length > 0) {
    const last = b.columns[b.columns.length - 1];
    if (!b.cut && b.columns.length > 1 && last.selected === null && last.status === 'ready') b.columns.pop();
    unmapped = [...unmapped, ...chainColumns(b, steps)];
  }
  const ciZ = input.pot?.data?.rules.ci_z ?? 1.96;
  for (const column of b.columns) {
    if (MERGING.has(column.kind)) column.sections = column.sections.map((sec) => mergeThin(column, sec, input.expanded, ciZ));
  }
  return { columns: b.columns, selection: b.selection, cut: b.cut, unmapped, streets: b.streets, base: [...r.base] };
}

/** The panel's words for a node of the map ("Single-raised pot, you made the last raise, ..."). */
export function selectionWords(sel: SpotSelection): string {
  if (sel.item) return sel.item.words;
  return sel.node ? plainSpotLabel(sel.node.keys) : '';
}
