/**
 * Spot tree view of the Spots tab: the request, and how the flat `SpotNode` list becomes rows
 * (contract lib/focus/types.ts). Mimir Poker's own analytics, not checked against Hand2Note. Pure
 * apart from the localStorage helpers; tests in tests/hand-groups.test.ts and
 * tests/spots-tree-lines.test.ts (the line levels: docs/specs/MODERN-UI.md "Spots" › "Lines").
 *
 * The old spot map's row helpers (`MapMemory`, `toggleMapRow`, `visibleEntries`, `mapEntries`,
 * `MAP_COLUMNS`) no longer back a screen (the columns, lib/spots/columns.ts, replaced the map);
 * only their tests read them. They go together with those tests in a separate clean-up, kept apart
 * from the columns change so its diff stays reviewable.
 */
import { st, t } from '@/lib/i18n';
import { spotLinesOptions, spotStreetOptions, spotTreeOptions } from '@/lib/focus/api';
import type { LineRate, SpotDim, SpotGroup, SpotKeys, SpotNode, SpotTreeResponse, SpotView } from '@/lib/focus/types';
import { LINE_STREETS, leafLevels } from '@/lib/spots/card';
import { STREET_OF_DIM, isGroupDim, isLineDim, lineContinues, lineEnd, nextStreet, type LineEnd } from '@/lib/spots/lines';
import { plainChain } from '@/lib/modern/compare';
import { isSpotStep } from '@/lib/modern/filter';
import type { SessionType } from '@/lib/players/types';
import type { ReportQuery, Step, Street } from '@/lib/reports/types';
import { blendedBaseline, vsFold } from '@/lib/focus/fold-cost';
import { FOCUS_MIN_DECISIONS } from '@/lib/focus/rank';
import {
  VS_FOLD_POSTFLOP_NOTE, spotRowFromNode, type Interval, type SpotRowColumns, type SpotRowCompare, type SpotRowData,
} from '@/lib/spots/row';

/**
 * The tree of a query. A dims override; absent = the backend's default for the format, echoed in
 * `SpotTreeResponse.dims`. Its own key part: the Spots tab never replaces Focus's persisted tree.
 */
export const spotTreeQuery = (q: ReportQuery, view: SpotView, dims?: readonly SpotDim[], norm = false) =>
  spotTreeOptions('spots-tree', { ...q, view, ...(dims ? { dims: [...dims] } : {}), ...(norm ? { norm: {} } : {}) });

/** The same tree over a comparison's hands: the shown tree's levels, so the rows join on `id`. No field: only the money is read. */
export const spotTreeCompareQuery = (q: ReportQuery, view: SpotView, dims: readonly SpotDim[] | undefined) =>
  spotTreeOptions('spots-tree-compare', { ...q, chain: plainChain(q.chain), view, ...(dims ? { dims: [...dims] } : {}), field: false });

/** The lines of a tree row, under their own key part for the same reason. */
export const spotLinesQuery = (q: ReportQuery, view: SpotView, node: SpotKeys) =>
  spotLinesOptions('spots-lines', { ...q, view, node });

/**
 * The keys a street request sends as `under`: a node's keys without the `<street>_first` keys that
 * its `<street>_line` keys already say (the backend reads them from the line), so the map's rows and
 * a line card (lib/spots/card.ts `anchorStreets`) ask the same request and share its answer.
 */
export function underKeys(keys: SpotKeys): SpotKeys {
  const out: SpotKeys = { ...keys };
  for (const street of ['preflop', 'flop', 'turn', 'river'] as const) {
    if (out[`${street}_line`] !== undefined) delete out[`${street}_first`];
  }
  return out;
}

/**
 * One street of line levels under a node of the tree `(q, view, dims)` (`SpotTreeQuery.under`):
 * the same dims the tree was asked with (undefined = the backend's default, as the tree's request),
 * the field on, no norm (line levels carry none).
 */
export const spotStreetQuery = (q: ReportQuery, view: SpotView, dims: readonly SpotDim[] | undefined, under: SpotKeys) =>
  spotStreetOptions({ ...q, view, ...(dims ? { dims: [...dims] } : {}), under: underKeys(under) });

/**
 * The same street over a comparison's hands: no field (only the money is read), the lines the shown
 * answer kept as their own rows (`keptLines`), so the two merge alike and their rows join by id.
 */
export const spotStreetCompareQuery = (
  q: ReportQuery, view: SpotView, dims: readonly SpotDim[] | undefined, under: SpotKeys, keep: readonly string[],
) => spotStreetOptions({
  ...q, chain: plainChain(q.chain), view, ...(dims ? { dims: [...dims] } : {}), under: underKeys(under), field: false, lines: { keep: [...keep] },
});

/**
 * The first step the tree can't take, or -1. A spot step moves the hit point to one decision, and
 * the tree is about whole hands (a spot step is a 422).
 */
export function treeBlockerIndex(steps: readonly Step[]): number {
  return steps.findIndex(isSpotStep);
}

/** The levels' names (the Levels gear, the path line). */
export const DIM_LABELS: Record<SpotDim, string> = {
  pos: t('Position'),
  raiser: t('Raiser'),
  stack: t('Stack'),
  vs: t('Table'),
  role: t('Role'),
  place: t('Place'),
  pair: t('Positions'),
};

export const DIM_HINTS: Record<SpotDim, string> = {
  pos: t('Your position.'),
  raiser: t('Position of the first raiser in front of you.'),
  stack: t('Your starting stack in big blinds.'),
  vs: t('Who was at the table: a fish, or regulars only. Cash only, and it rests on how players are classified.'),
  role: t('Whether you made the last raise or called it.'),
  place: t('Whether you act last, first or between the others on the flop.'),
  pair: t('Your position against the one opponent left, or multiway.'),
};

/** The backend's default levels by view and format (app/reports/spot_tree.py DEFAULT_DIMS); `vs` is cash only. */
export const DEFAULT_TREE_DIMS: Record<SpotView, Record<SessionType, readonly SpotDim[]>> = {
  start: { cash: ['pos', 'raiser'], tournament: ['stack', 'pos', 'raiser'] },
  pot: { cash: ['role', 'place', 'pair'], tournament: ['stack', 'role', 'place', 'pair'] },
};

const VIEW_DIMS: Record<SpotView, readonly SpotDim[]> = {
  start: ['pos', 'raiser', 'stack', 'vs'],
  pot: ['role', 'place', 'pair', 'stack', 'vs'],
};

/** The levels a view offers; the table's make-up is cash only. */
export function dimChoices(view: SpotView, session: SessionType): SpotDim[] {
  return VIEW_DIMS[view].filter((d) => d !== 'vs' || session === 'cash');
}

/** The picked levels, in the order picked (a new one goes last), the ones the view offers only. */
export function pickDims(values: readonly unknown[], offered: readonly SpotDim[]): SpotDim[] {
  return [...new Set(values)].filter((d): d is SpotDim => offered.includes(d as SpotDim));
}

export const SPOTS_DIMS_STORAGE_KEY = 'ohm.modern.spots.tree-dims';

/** Levels the user picked, per view and format; a level that view no longer offers is dropped. */
export type StoredDims = Record<string, SpotDim[]>;

export const dimsKey = (view: SpotView, session: SessionType) => `${view}:${session}`;

export function parseStoredDims(raw: string | null): StoredDims {
  if (!raw) return {};
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!value || typeof value !== 'object') return {};
  const out: StoredDims = {};
  for (const view of ['start', 'pot'] as const) {
    for (const session of ['cash', 'tournament'] as const) {
      const key = dimsKey(view, session);
      const stored = (value as Record<string, unknown>)[key];
      if (!Array.isArray(stored)) continue;
      out[key] = pickDims(stored, dimChoices(view, session));
    }
  }
  return out;
}

export function readStoredDims(): StoredDims {
  try {
    return parseStoredDims(localStorage.getItem(SPOTS_DIMS_STORAGE_KEY));
  } catch {
    return {};
  }
}

export function storeDims(dims: StoredDims): void {
  try {
    localStorage.setItem(SPOTS_DIMS_STORAGE_KEY, JSON.stringify(dims));
  } catch {
    // localStorage unavailable
  }
}

/**
 * What the map has opened, per view, format and levels (`mapKey`): the open rows and the streets
 * read under rows (node id -> its keys, a street's parent street first). Kept together so an open
 * row always has its street asked for, and kept for the tab's session (sessionStorage) so a card
 * visit, a view switch or a change of levels comes back to the same map. Not checked against
 * Hand2Note: our own.
 */
export interface MapMemory {
  open: ReadonlySet<string>;
  unders: ReadonlyMap<string, SpotKeys>;
  /** The row whose spot was opened last: brought back into view on the way back. */
  last: string | null;
}

export const SPOTS_MAP_MEMORY_KEY = 'ohm.modern.spots.map-open';
export const EMPTY_MAP_MEMORY: MapMemory = { open: new Set(), unders: new Map(), last: null };
/** The view, format and levels a node id holds for. */
export const mapKeyOf = (view: SpotView, session: SessionType, picked: readonly SpotDim[] | undefined) =>
  `${dimsKey(view, session)}|${(picked ?? []).join(',')}`;

type StoredMemory = Record<string, { open: string[]; unders: [string, SpotKeys][]; last: string | null }>;

function isKeys(v: unknown): v is SpotKeys {
  return typeof v === 'object' && v !== null && !Array.isArray(v) && Object.values(v).every((x) => typeof x === 'string');
}

/** The stored memory, read leniently: a broken entry is dropped. */
export function parseMapMemory(raw: string | null): Map<string, MapMemory> {
  const out = new Map<string, MapMemory>();
  if (!raw) return out;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return out;
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return out;
  for (const [key, entry] of Object.entries(data as Record<string, unknown>)) {
    if (typeof entry !== 'object' || entry === null) continue;
    const { open, unders, last } = entry as { open?: unknown; unders?: unknown; last?: unknown };
    if (!Array.isArray(open) || !Array.isArray(unders)) continue;
    const pairs = unders.filter((u): u is [string, SpotKeys] => Array.isArray(u) && u.length === 2 && typeof u[0] === 'string' && isKeys(u[1]));
    out.set(key, {
      open: new Set(open.filter((o): o is string => typeof o === 'string')),
      unders: new Map(pairs),
      last: typeof last === 'string' ? last : null,
    });
  }
  return out;
}

export function serializeMapMemory(memory: ReadonlyMap<string, MapMemory>): string {
  const out: StoredMemory = {};
  for (const [key, m] of memory) out[key] = { open: [...m.open], unders: [...m.unders], last: m.last };
  return JSON.stringify(out);
}

export function readMapMemory(): Map<string, MapMemory> {
  try {
    return parseMapMemory(sessionStorage.getItem(SPOTS_MAP_MEMORY_KEY));
  } catch {
    return new Map();
  }
}

export function storeMapMemory(memory: ReadonlyMap<string, MapMemory>): void {
  try {
    sessionStorage.setItem(SPOTS_MAP_MEMORY_KEY, serializeMapMemory(memory));
  } catch {
    // sessionStorage unavailable
  }
}

/**
 * Open or close a row. Opening a row that opens a street not read yet (`under`: its keys) asks for
 * it; closing keeps what was read.
 */
export function toggleMapRow(memory: MapMemory, id: string, opening: boolean, under: { nodeId: string; keys: SpotKeys } | null): MapMemory {
  const open = new Set(memory.open);
  if (opening) open.add(id);
  else open.delete(id);
  const unders = opening && under && !memory.unders.has(under.nodeId)
    ? new Map(memory.unders).set(under.nodeId, under.keys)
    : memory.unders;
  return { ...memory, open, unders };
}

/**
 * One row of the tree, with its children. `node` null: a display group, which no chain says exactly.
 * A first-decision group with one line is drawn as that line (`hideLoneChild`): `id` is the group's,
 * `node` and `row` the line's.
 */
export interface TreeBranch {
  id: string;
  row: SpotRowData;
  node: SpotNode | null;
  children: TreeBranch[];
  /** A line's outcome badge (lib/spots/lines.ts `lineEnd`, or 'allin' over a lone `A`); absent elsewhere. */
  end?: LineEnd | null;
}

const GROUP_NAMES: Record<SpotGroup, { name: string; plain: string }> = {
  // Not "Unopened": the group holds the Unopened row and Posted Blind, and a group named like its
  // first row read "Unopened › Unopened"
  unopened: { name: t('Nobody in front'), plain: t('Nobody had raised or limped in front') },
  one_raiser: { name: t('One raiser'), plain: t('One raise in front, nothing else') },
  limped: { name: t('Limped'), plain: t('Limps in front, no raise') },
  several: { name: t('Several in front'), plain: t('A raise and more action in front') },
  other: { name: t('Other'), plain: t('Hands that fit no other row') },
};

/** The interval of a sum of independent parts; a part without a standard error holds under two hands. */
function summedCi(value: number, ses: readonly (number | null)[], ciZ: number): Interval | null {
  const known = ses.filter((se): se is number => se !== null);
  if (known.length === 0) return null;
  const margin = ciZ * Math.hypot(...known);
  return [value - margin, value + margin];
}

/**
 * The hand-start rows of a display group as one row. Rows partition their hands, so hands, share and
 * contribution add up; the EV is the rows' average by hands, with each row's standard error
 * weighted the same way.
 */
export function groupRow(group: SpotGroup, members: readonly SpotNode[], ciZ: number): SpotRowData {
  const hands = members.reduce((sum, n) => sum + n.hands, 0);
  const share = members.reduce((sum, n) => sum + n.share, 0);
  const contribution = members.reduce((sum, n) => sum + n.contribution_bb100, 0);
  const rated = members.filter((n) => n.ev_bb100 !== null);
  const ratedHands = rated.reduce((sum, n) => sum + n.hands, 0);
  const ev = ratedHands > 0 ? rated.reduce((sum, n) => sum + n.hands * (n.ev_bb100 as number), 0) / ratedHands : null;
  const evSes = rated.map((n) => (n.ev_se === null ? null : (n.hands / ratedHands) * n.ev_se));
  return {
    id: `group:${group}`,
    name: GROUP_NAMES[group].name,
    plain: GROUP_NAMES[group].plain,
    hands,
    share,
    ev_bb100: ev,
    ev_ci: ev === null ? null : summedCi(ev, evSes, ciZ),
    contribution_bb100: contribution,
    contribution_ci: summedCi(contribution, members.map((n) => n.contribution_se), ciZ),
    compare: null,
    gain: null,
  };
}

/** A row's second number; a summed group row has none: a comparison's rows don't sum. */
export type TreeCompareOf = (node: SpotNode) => SpotRowCompare | null;

/** Fold baselines of a tree's nodes by id (`foldBaselines`). */
type TreeBaselines = ReadonlyMap<string, number | null>;

/** A row's plain words, blank where they only repeat its name ("Single-raised pot / Single-raised pot"). */
export function withoutEcho(row: SpotRowData): SpotRowData {
  return row.plain.trim().toLowerCase() === row.name.trim().toLowerCase() ? { ...row, plain: '' } : row;
}

/** The node's label in the interface language (the backend sends English). */
function translated(row: SpotRowData): SpotRowData {
  return { ...row, name: st(row.name) };
}

/**
 * A flop, turn or river row: its vs fold is `--`, since it would compare a line's money with folding
 * preflop (the column's hint says so).
 */
export function isPostflopRow(node: Pick<SpotNode, 'dim'>): boolean {
  const dim = node.dim;
  return isLineDim(dim) && STREET_OF_DIM[dim] !== 'preflop';
}

/**
 * A row's share (docs/specs/MODERN-UI.md "Spots" › "The spot map"): of the row above it (its hands
 * over the parent row's), so a row deep in the map reads 30%, not 0.0% of every hand; a top row's is
 * of all the hands in the filter (`SpotNode.share`). Contribution keeps its meaning (of all hands).
 * Not checked against Hand2Note: our own.
 */
export function shareOfParent(hands: number, parentHands: number | null, ownShare: number): number | null {
  if (parentHands === null) return ownShare;
  return parentHands > 0 ? hands / parentHands : null;
}

function branchOf(
  node: SpotNode, byParent: ReadonlyMap<string | null, SpotNode[]>, compareOf?: TreeCompareOf, baselines?: TreeBaselines,
  parentHands: number | null = null,
): TreeBranch {
  const dim = node.dim;
  const line = isLineDim(dim);
  const vs = isPostflopRow(node) ? null : vsFold(node, baselines?.get(node.id) ?? null);
  // a line's name is written by lib/spots/lines.ts (spotRowFromNode), never translated from the backend's
  const row: SpotRowData = {
    ...spotRowFromNode(node, { name: 'label', compare: compareOf?.(node) ?? null, vs_fold: vs }),
    share: shareOfParent(node.hands, parentHands, node.share),
    vs_fold_note: isPostflopRow(node) ? VS_FOLD_POSTFLOP_NOTE : null,
    // a line's money is picked by how the hand ended; a group's is its decision's
    line_money: line && !isGroupDim(dim),
  };
  return hideLoneChild({
    id: node.id,
    row: withoutEcho(line ? row : translated(row)),
    node,
    children: (byParent.get(node.id) ?? []).map((child) => branchOf(child, byParent, compareOf, baselines, node.hands)),
    ...(isLineDim(dim) && !isGroupDim(dim) ? { end: lineEnd(STREET_OF_DIM[dim], node.key) } : {}),
  });
}

const NO_LINE_KEYS: ReadonlySet<string> = new Set(['A', 'none', 'more', 'other']);

/**
 * A branch as drawn (docs/specs/MODERN-UI.md "Spots" › "Lines"), applied from the bottom up:
 * - a lone `A` child (in the hand on the next street with no decision left) is not drawn: its parent
 *   says "all in" (`end`), and the `A` node keeps its id in the list;
 * - a first-decision group with one line is drawn as that line, both rates on it (the line's `first`
 *   is the group's rate); the branch keeps the group's id. Not for "Other lines", `A`, `none` or
 *   Other, which say nothing of the group's decision.
 * Not checked against Hand2Note: our own.
 */
export function hideLoneChild(branch: TreeBranch): TreeBranch {
  if (branch.children.length !== 1) return branch;
  const only = branch.children[0].node;
  if (!only || !isLineDim(only.dim)) return branch;
  if (only.key === 'A') return { ...branch, children: [], end: 'allin' };
  const group = branch.node;
  if (group && isGroupDim(group.dim) && !isGroupDim(only.dim) && !NO_LINE_KEYS.has(only.key)) {
    // the line holds every hand of the group: its money is the decision's, not picked by the end
    const line = branch.children[0];
    // drawn in the group's place: the group's share of the row above
    return { ...line, id: branch.id, row: { ...line.row, share: branch.row.share, line_money: false } };
  }
  return branch;
}

function isOther(branch: TreeBranch): boolean {
  return branch.node?.key === 'other' || branch.id === 'group:other';
}

/**
 * The tree. In the `start` view rows of a display group sit under one summed row; a group with a
 * single row stays that row. Order: by hands, 'other' always last and always there, or the rows
 * stop adding up to the win rate.
 */
export function buildTree(nodes: readonly SpotNode[], ciZ: number, compareOf?: TreeCompareOf, baselines?: TreeBaselines): TreeBranch[] {
  const byParent = new Map<string | null, SpotNode[]>();
  for (const node of nodes) byParent.set(node.parent, [...(byParent.get(node.parent) ?? []), node]);
  const top = byParent.get(null) ?? [];

  const groups = new Map<SpotGroup, SpotNode[]>();
  const branches: TreeBranch[] = [];
  for (const node of top) {
    if (node.group === null) branches.push(branchOf(node, byParent, compareOf, baselines));
    else groups.set(node.group, [...(groups.get(node.group) ?? []), node]);
  }
  for (const [group, members] of groups) {
    if (members.length === 1) {
      branches.push(branchOf(members[0], byParent, compareOf, baselines));
    } else {
      const row = groupRow(group, members, ciZ);
      const baseline = blendedBaseline(members.map((m) => ({ hands: m.hands, baseline: baselines?.get(m.id) ?? null })));
      branches.push({
        id: `group:${group}`,
        row: { ...row, vs_fold: vsFold(row, baseline) },
        node: null,
        children: members.map((m) => branchOf(m, byParent, compareOf, baselines, row.hands)),
      });
    }
  }
  return branches.sort((a, b) => Number(isOther(a)) - Number(isOther(b)) || b.row.hands - a.row.hands);
}

/** The branch with this id anywhere in the tree; undefined when none. */
export function findBranch(branches: readonly TreeBranch[], id: string): TreeBranch | undefined {
  for (const branch of branches) {
    if (branch.id === id) return branch;
    const inner = findBranch(branch.children, id);
    if (inner) return inner;
  }
  return undefined;
}

/**
 * The branch that draws a node: its own, or its group's when the group is drawn as this one line
 * (`hideLoneChild`: the branch keeps the group's id); undefined when none does.
 */
export function findNodeBranch(branches: readonly TreeBranch[], nodeId: string): TreeBranch | undefined {
  for (const branch of branches) {
    if (branch.id === nodeId || branch.node?.id === nodeId) return branch;
    const inner = findNodeBranch(branch.children, nodeId);
    if (inner) return inner;
  }
  return undefined;
}

export interface TreeEntry {
  branch: TreeBranch;
  depth: number;
  expanded: boolean;
}

/** The rows on screen: every branch whose parents are open. */
export function visibleEntries(branches: readonly TreeBranch[], open: ReadonlySet<string>, depth = 0): TreeEntry[] {
  return branches.flatMap((branch) => {
    const expanded = branch.children.length > 0 && open.has(branch.id);
    const entry: TreeEntry = { branch, depth, expanded };
    return expanded ? [entry, ...visibleEntries(branch.children, open, depth + 1)] : [entry];
  });
}

// ── line levels ───────────────────────────────────────────────────────────────────────────────

/**
 * Whether a node is a leaf of the levels `dims`: its keys hold the top level and every level that
 * exists under it (`levelApplies`: no raiser under Unopened, no role in a limped pot).
 */
export function isLeaf(node: Pick<SpotNode, 'dim' | 'keys'>, dims: readonly SpotDim[]): boolean {
  if (isLineDim(node.dim)) return false;
  const top = node.keys.spot ?? node.keys.pot;
  return Object.keys(node.keys).filter((k) => !isLineDim(k)).length === leafLevels(dims, top) + 1;
}

/**
 * The street that opens under a node, read on request (`SpotTreeQuery.under` = the node's `keys`);
 * null when none does. A leaf of the levels opens its view's first line street (`start` preflop,
 * `pot` the flop; not No flop). A line opens the next street while it goes on (`lineContinues`: not
 * after a fold, `A`, `none`, merged lines or the river), within its view's streets (`start` stops
 * at preflop). A group's lines come with it, so a group opens none; nothing opens under Other (no
 * steps). Not checked against Hand2Note: our own.
 */
export function opensStreet(node: Pick<SpotNode, 'dim' | 'key' | 'keys' | 'steps'>, view: SpotView, dims: readonly SpotDim[]): Street | null {
  if (node.steps === null || Object.values(node.keys).includes('other')) return null;
  const dim = node.dim;
  if (isLineDim(dim)) {
    if (isGroupDim(dim)) return null;
    const street = STREET_OF_DIM[dim];
    if (!lineContinues(street, node.key)) return null;
    const next = nextStreet(street);
    return next !== null && LINE_STREETS[view].includes(next) ? next : null;
  }
  if (!isLeaf(node, dims) || (view === 'pot' && node.keys.pot === 'no_flop')) return null;
  return LINE_STREETS[view][0];
}

/**
 * Whether a node can open a street not read yet: `opensStreet` gives one and `loaded` (the ids of
 * nodes whose street came in) doesn't hold it.
 */
export function expandable(
  node: Pick<SpotNode, 'id' | 'dim' | 'key' | 'keys' | 'steps'>,
  view: SpotView,
  dims: readonly SpotDim[],
  loaded: ReadonlySet<string> = new Set(),
): boolean {
  return opensStreet(node, view, dims) !== null && !loaded.has(node.id);
}

/** The list with parents first, siblings in their order; a node whose parent isn't in it goes. */
function parentsFirst(nodes: readonly SpotNode[]): SpotNode[] {
  const children = new Map<string | null, SpotNode[]>();
  for (const node of nodes) children.set(node.parent, [...(children.get(node.parent) ?? []), node]);
  const out: SpotNode[] = [];
  const walk = (parent: string | null) => {
    for (const node of children.get(parent) ?? []) {
      out.push(node);
      walk(node.id);
    }
  };
  walk(null);
  return out;
}

/**
 * The flat list with one street read under node `under` (its id) added: the response's groups and
 * lines (`sub`, a `SpotTreeQuery.under` answer). Additive: no node already there changes. A street
 * read again under the same node replaces the earlier one (a refetch); a later street read under a
 * line that is gone goes with it. Nodes of `sub` not hanging under `under` are left out.
 */
export function mergeSubtree(nodes: readonly SpotNode[], under: string, sub: readonly SpotNode[]): SpotNode[] {
  const inside = new Set([under]);
  const added: SpotNode[] = [];
  for (const node of sub) {
    if (node.parent === null || !inside.has(node.parent)) continue;
    added.push(node);
    inside.add(node.id);
  }
  // the street read before under the same node: its groups, then their lines (parents come first)
  const groups = new Set<string>();
  const before = new Set<string>();
  for (const node of nodes) {
    if (!isLineDim(node.dim) || node.parent === null) continue;
    if (node.parent === under) {
      before.add(node.id);
      if (isGroupDim(node.dim)) groups.add(node.id);
    } else if (groups.has(node.parent)) {
      before.add(node.id);
    }
  }
  const fresh = new Set(added.map((n) => n.id));
  return parentsFirst([...nodes.filter((n) => !before.has(n.id) && !fresh.has(n.id)), ...added]);
}

/** The node a street's answer hangs under: the parent of its first node whose parent isn't in it. */
export function subtreeRoot(sub: readonly SpotNode[]): string | null {
  const ids = new Set(sub.map((n) => n.id));
  return sub.find((n) => n.parent !== null && !ids.has(n.parent))?.parent ?? null;
}

/**
 * The base tree with each street's answer merged in (`mergeSubtree`), in the order given: a
 * street's parent street first. An answer of a backend older than line levels (no `under` echoed:
 * it sent the base tree) is skipped, as is one that hangs under no node of the list.
 */
export function mergeStreets(nodes: readonly SpotNode[], subs: readonly (Pick<SpotTreeResponse, 'nodes' | 'under'> | undefined)[]): SpotNode[] {
  let out: SpotNode[] = [...nodes];
  for (const sub of subs) {
    if (!sub || sub.under === undefined) continue;
    const root = subtreeRoot(sub.nodes);
    if (root === null || !out.some((n) => n.id === root)) continue;
    out = mergeSubtree(out, root, sub.nodes);
  }
  return out;
}

/** A street read under a node, as the map draws it. */
export type StreetState =
  | { status: 'loading' }
  | { status: 'error'; error: unknown }
  /** A backend older than line levels: it ignored `under` and sent the base tree. */
  | { status: 'old' }
  /** `empty`: no hand reached the street there. `unstored`: hands without a stored line, in Other. */
  | { status: 'done'; empty: boolean; unstored: number };

/** A street request's state from its query (data kept while a refetch runs or fails). */
export function streetState(q: { data?: Pick<SpotTreeResponse, 'nodes' | 'under' | 'unstored_hands'>; isError: boolean; error: unknown }): StreetState {
  if (q.data) {
    if (q.data.under === undefined) return { status: 'old' };
    return { status: 'done', empty: q.data.nodes.length === 0, unstored: q.data.unstored_hands };
  }
  return q.isError ? { status: 'error', error: q.error } : { status: 'loading' };
}

/** An open row's street that no hand reached, in words. */
export const NO_STREET_WORDS: Record<Street, string> = {
  preflop: t('No hands here.'),
  flop: t('No hands reached the flop here.'),
  turn: t('No hands reached the turn here.'),
  river: t('No hands reached the river here.'),
};

/** A row of the map, or a line under an open row saying where its street stands. */
export type MapEntry =
  | {
    kind: 'row';
    id: string;
    branch: TreeBranch;
    /** The row it hangs under (keyboard: ArrowLeft); null at the top. */
    parentId: string | null;
    depth: number;
    /** The indent in rem: 1 per level, 0.75 per line level. */
    indent: number;
    expanded: boolean;
    /** Has rows under it, or a street to read. */
    expandable: boolean;
    /** The street it opens (`opensStreet`); null for none. */
    opens: Street | null;
    /** Its street's state; null when not asked or nothing to read. */
    state: StreetState | null;
  }
  /** The heading of a street's first rows ("Flop"), above the first row of a new street. */
  | {
    kind: 'section';
    id: string;
    parentId: string | null;
    depth: number;
    indent: number;
    street: Street;
  }
  | {
    kind: 'status';
    id: string;
    parentId: string;
    /** The node whose street it is (`SpotNode.id`; a group drawn as its line: the line's). */
    nodeId: string;
    depth: number;
    indent: number;
    street: Street;
    state: StreetState;
  };

export interface MapEntryContext {
  /** The street a node opens (`opensStreet` with the map's view and dims), null for none. */
  opens: (node: SpotNode) => Street | null;
  /** The street read under a node, by `SpotNode.id`; undefined = not asked. */
  state: (nodeId: string) => StreetState | undefined;
}

const LEVEL_INDENT = 1;
const LINE_INDENT = 0.75;

export interface EntryParent { id: string | null; depth: number; indent: number; street: Street | null }

/**
 * The map's rows on screen (docs/specs/MODERN-UI.md "Spots" › "The spot map"): every branch whose
 * parents are open, and under an open row whose street is loading, failed, came from an older
 * backend, reached no hand, or holds hands without a stored line, one status line. Where the rows
 * under a row start a new street, a section line names it ("Flop") above them, and the street is
 * named again on the next row after such an opened street, so the way back reads. A row is
 * expandable when it has rows under it or a street still to read (a lone `A` read under it leaves
 * neither: its badge says all in). `parent` starts the list under a row (the Spots card's tree,
 * below its node: `street` the node's own line street, null for a node of the levels). Not checked
 * against Hand2Note: our own.
 */
export function mapEntries(
  branches: readonly TreeBranch[],
  open: ReadonlySet<string>,
  ctx: MapEntryContext,
  parent: EntryParent = { id: null, depth: 0, indent: 0, street: null },
): MapEntry[] {
  const out: MapEntry[] = [];
  // a street opened under the previous row: this row's street is named again, so the way back reads
  let nested = false;
  branches.forEach((branch, i) => {
    const node = branch.node;
    const opens = node ? ctx.opens(node) : null;
    const state = node && opens !== null ? ctx.state(node.id) ?? null : null;
    const lone = state?.status === 'done' && !state.empty && branch.children.length === 0;
    const expandable = branch.children.length > 0 || (opens !== null && !lone);
    const expanded = expandable && open.has(branch.id);
    const own = node && isLineDim(node.dim) ? STREET_OF_DIM[node.dim] : null;
    const indent = parent.id === null ? 0 : parent.indent + (own ? LINE_INDENT : LEVEL_INDENT);
    if (own !== null && ((i === 0 && own !== parent.street) || nested)) {
      out.push({ kind: 'section', id: `${branch.id}#section`, parentId: parent.id, depth: parent.depth, indent, street: own });
    }
    nested = false;
    out.push({ kind: 'row', id: branch.id, branch, parentId: parent.id, depth: parent.depth, indent, expanded, expandable, opens, state });
    if (!expanded) return;
    const under: EntryParent = { id: branch.id, depth: parent.depth + 1, indent, street: own };
    const inner = mapEntries(branch.children, open, ctx, under);
    nested = own !== null && inner.some((e) => e.kind === 'section');
    out.push(...inner);
    const shown = state ?? (branch.children.length === 0 && opens !== null ? { status: 'loading' as const } : null);
    const says = shown !== null && opens !== null && (shown.status !== 'done' || shown.empty || shown.unstored > 0);
    if (says && node) {
      out.push({ kind: 'status', id: `${branch.id}#street`, parentId: branch.id, nodeId: node.id, depth: parent.depth + 1, indent: indent + LINE_INDENT, street: opens, state: shown });
    }
  });
  return out;
}

/**
 * A rate under `FOCUS_MIN_DECISIONS` chances (lib/focus/rank.ts) reads as thin: drawn in the lowest
 * text level. Not checked against Hand2Note: chosen, the threshold Focus reads a frequency from.
 */
export function thinRate(rate: Pick<LineRate, 'opps'>): boolean {
  return rate.opps < FOCUS_MIN_DECISIONS;
}

/**
 * The rates a line row shows, each with the key it rates (lib/spots/lines.ts `rateWords`): the
 * node's own; a group drawn as its one line (`drawnAsLine`, `hideLoneChild`) shows the group's first
 * (the line's `first`), and its own only when it rates something else.
 */
export function nodeRates(
  node: Pick<SpotNode, 'key' | 'rate' | 'first' | 'keys' | 'dim'>,
  drawnAsLine: boolean,
): { rate: LineRate; key: string }[] {
  const out: { rate: LineRate; key: string }[] = [];
  const dim = node.dim;
  if (drawnAsLine && node.first && isLineDim(dim)) {
    const group = node.keys[`${STREET_OF_DIM[dim]}_first`];
    if (group !== undefined) out.push({ rate: node.first, key: group });
  }
  // A line that ends with your first action (`xX`, `bF`) rates what its group rates: said once
  const same = (a: LineRate, b: LineRate) => a.of === b.of && a.who === b.who && a.hits === b.hits && a.opps === b.opps;
  if (node.rate && !out.some((r) => same(r.rate, node.rate as LineRate))) out.push({ rate: node.rate, key: node.key });
  return out;
}

/**
 * The line keys a street's answer kept as their own rows, for the comparison's request of the same
 * street (`LineRules.keep`), so the two answers merge thin lines alike and join by id.
 */
export function keptLines(sub: readonly SpotNode[]): string[] {
  return sub.filter((n) => isLineDim(n.dim) && !isGroupDim(n.dim) && !NO_LINE_KEYS.has(n.key)).map((n) => n.key);
}

/** Optional columns of the map that don't depend on the answer: set by the view and the format. */
export type MapColumns = Readonly<Pick<SpotRowColumns, 'vs_fold' | 'action'>>;

/**
 * The map's columns, one set per view and format, fixed before any street loads, so opening one
 * never changes the grid: Name, Hands, Share, EV bb/100, Contribution, and in the `start` view on
 * cash vs fold. The `pot` view has none: its rows are flop, turn and river spots and lines, where vs
 * fold would compare with folding preflop (`isPostflopRow`). Not checked against Hand2Note: our own.
 */
export const MAP_COLUMNS: Record<SpotView, Record<SessionType, MapColumns>> = {
  start: { cash: { vs_fold: true, action: true }, tournament: { vs_fold: false, action: true } },
  pot: { cash: { vs_fold: false, action: true }, tournament: { vs_fold: false, action: true } },
};

/**
 * The map's columns with the comparison's, which the bar sets before any answer: `compare` with a
 * comparison on, `gain` with the regulars as its target (their norm).
 */
export function mapColumns(view: SpotView, session: SessionType, comparison: { compare: boolean; gain: boolean }): SpotRowColumns {
  return { ...MAP_COLUMNS[view][session], ...comparison };
}

/** The row above the tree: what the rows add up to. */
export function totalRow(r: Pick<SpotTreeResponse, 'total_hands' | 'ev_bb100' | 'ev_ci'>): SpotRowData {
  return {
    id: 'total',
    name: t('All hands in the filter'),
    plain: '',
    hands: r.total_hands,
    share: 1,
    ev_bb100: r.ev_bb100,
    ev_ci: r.ev_ci,
    contribution_bb100: r.ev_bb100,
    contribution_ci: r.ev_ci,
    compare: null,
    gain: null,
  };
}

const STEP_WORDS: Record<string, string> = {
  date: t('date'), hour: t('hour'), dow: t('day of week'), month: t('month'), year: t('year'), session: t('session'),
  known: t('known cards'), cells: t('hole cards'), hv: t('hand value'), sline: t('street line'),
};

/** Step kinds as words, for "left out of" notes. */
export function stepKindWords(kinds: readonly string[]): string {
  return kinds.map((k) => STEP_WORDS[k] ?? k).join(', ');
}
