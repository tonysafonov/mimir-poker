/**
 * The Spots card (docs/specs/MODERN-UI.md "Spots"): which spot the filter stands on, where its numbers
 * come from, and the header's figures. One page for every depth: no spot step is the tree, a tree
 * node is that node's card (its money from the tree over the steps before it), anything deeper is a
 * card read from POST /api/reports/spot. No number is computed here: every figure is an endpoint's.
 *
 * Pure; tests in tests/spots-card.test.ts.
 */
import { st, t } from '@/lib/i18n';
import type { SpotDim, SpotKeys, SpotLineDim, SpotNode, SpotView } from '@/lib/focus/types';
import { filterLines, isSpotStep, isStartFaced } from '@/lib/modern/filter';
import type { SpotResponse, SplitColumn, SplitType, Step, Street } from '@/lib/reports/types';
import { lineContinues } from '@/lib/spots/lines';
import type { SpotRowData } from '@/lib/spots/row';
import { sameStep } from '@/lib/spots/splits';

/**
 * Step kinds a tree node's steps hold besides its first, by view (`SpotNode.steps`). A line node
 * adds an `sline` per open street: the `start` view's on preflop only, the `pot` view's on the
 * flop, turn and river (`LINE_STREETS`).
 */
export const NODE_KINDS: Record<SpotView, ReadonlySet<Step['k']>> = {
  start: new Set<Step['k']>(['pos', 'raiser', 'stack', 'vs', 'sline']),
  pot: new Set<Step['k']>(['pos', 'stack', 'vs', 'sline']),
};

/** The streets whose lines hang under a view's leaves. Not checked against Hand2Note: our own. */
export const LINE_STREETS: Record<SpotView, readonly Street[]> = {
  start: ['preflop'],
  pot: ['flop', 'turn', 'river'],
};

function nodeTakes(view: SpotView, step: Step): boolean {
  if (!NODE_KINDS[view].has(step.k)) return false;
  return step.k !== 'sline' || LINE_STREETS[view].includes(step.street);
}

/** Hand-start rows with a first raiser in front (spot_tree.py `_RAISER_SPOTS`). */
const RAISER_SPOTS: ReadonlySet<string> = new Set(['open_raise', 'open_raise_allin', 'open_raise_3bet', 'raise_and_call', 'raise_and_calls', 'limp_and_raise']);
/** Pot types with a last raise (spot_tree.py `_RAISED_POTS`). */
const RAISED_POTS: ReadonlySet<string> = new Set(['single_raised', 'three_bet', 'four_bet_plus']);

/**
 * Whether the level `dim` exists under a top-level key (spot_tree.py `_applies`): a level that
 * doesn't is skipped (an unopened hand has no raiser, a limped pot no role), so a leaf there has
 * one key fewer.
 */
export function levelApplies(dim: SpotDim, top: string | undefined): boolean {
  if (top === undefined) return true;
  if (dim === 'raiser') return RAISER_SPOTS.has(top);
  if (dim === 'role') return RAISED_POTS.has(top);
  if (dim === 'place' || dim === 'pair') return top !== 'no_flop';
  return true;
}

/** The number of levels a leaf of `dims` holds under the top key `top` (the skipped ones aside). */
export function leafLevels(dims: readonly SpotDim[], top: string | undefined): number {
  return dims.filter((d) => levelApplies(d, top)).length;
}

/** Where a tree node starts in the filter: the tree over `base` has a node whose steps are `rest`. */
export interface TreeAnchor {
  view: SpotView;
  /** The filter without the node's steps, in order: the tree the node comes from. */
  base: Step[];
  /** The node's steps, in the filter's order. */
  rest: Step[];
}

/**
 * The tree node the filter stands on, if it can be one: a hand-start `faced` step that is the only
 * spot step (`start` view), or a `pot` step with no spot step (`pot` view); the node's other levels
 * are the plain steps of the view's kinds after it, its lines (`sline`) included. Null: no such
 * step, or a spot step goes past it (the spot is deeper than any node).
 */
export function treeAnchor(steps: readonly Step[]): TreeAnchor | null {
  const spot = steps.filter(isSpotStep);
  let i = -1;
  let view: SpotView = 'start';
  if (spot.length === 1 && isStartFaced(spot[0])) {
    i = steps.indexOf(spot[0]);
  } else if (spot.length === 0) {
    i = steps.findIndex((s) => s.k === 'pot');
    view = 'pot';
  }
  if (i < 0) return null;
  const base: Step[] = [];
  const rest: Step[] = [];
  steps.forEach((s, j) => {
    if (j === i || (j > i && nodeTakes(view, s))) rest.push(s);
    else base.push(s);
  });
  return { view, base, rest };
}

/**
 * The node whose steps are `rest` (any order, labels aside); undefined when none has. Searched in
 * the base tree's nodes, then in each loaded street's (`subtrees`, the responses to `under`): a line
 * node is only in its street's.
 */
export function findNode(
  nodes: readonly SpotNode[],
  rest: readonly Step[],
  subtrees: readonly (readonly SpotNode[] | undefined)[] = [],
): SpotNode | undefined {
  for (const list of [nodes, ...subtrees]) {
    const found = list?.find((n) => n.steps !== null
      && n.steps.length === rest.length
      && n.steps.every((s) => rest.some((r) => sameStep(r, s))));
    if (found) return found;
  }
  return undefined;
}

const START_DIM: Partial<Record<Step['k'], SpotDim>> = { pos: 'pos', raiser: 'raiser', stack: 'stack', vs: 'vs' };

type PotStep = Extract<Step, { k: 'pot' }>;

/**
 * The `pot` view's levels a node's steps say, as the backend writes them (spot_tree.py
 * `node_steps`): the `pot` step's `role` gives Role and `place` Place; `players: 'multiway'`, or
 * `players: 'heads_up'` with `opp` and the `pos` step after it (the own seat), give Positions; a
 * `stack` or `vs` step its own level. Role and place sit in one step, in the view's order; the
 * others in the filter's.
 */
function potLevels(rest: readonly Step[]): SpotDim[] {
  const pot = rest.find((s): s is PotStep => s.k === 'pot');
  const headsUp = pot?.players === 'heads_up' && (pot.opp?.length ?? 0) > 0;
  const out: SpotDim[] = [];
  for (const s of rest) {
    if (s.k === 'pot') {
      if (s.role) out.push('role');
      if (s.place) out.push('place');
      if (s.players === 'multiway') out.push('pair');
    } else if (s.k === 'pos' && headsUp) out.push('pair');
    else if (s.k === 'stack' || s.k === 'vs') out.push(s.k);
  }
  return [...new Set(out)];
}

/** The levels a node's steps need, by view. */
function neededLevels(anchor: TreeAnchor): SpotDim[] {
  if (anchor.view === 'pot') return potLevels(anchor.rest);
  return anchor.rest.flatMap((s) => (START_DIM[s.k] ? [START_DIM[s.k] as SpotDim] : []));
}

/**
 * The levels to read a node's tree with: the shown ones (`shown`, else the format's default,
 * `defaults`) when they start with the levels the node's steps need; else those levels first and
 * the shown ones after them, so the node exists and the levels under it show. A `start` node's
 * levels must come in the filter's order; a `pot` node's role and place sit in one step, so any
 * order of the levels it needs will do. A node with lines (`anchorLines`) must be a leaf, since
 * lines hang under leaves only: exactly the levels it needs. Undefined = the backend's default (the
 * Spots tree's own request, so the card reuses it).
 */
export function anchorDims(anchor: TreeAnchor, shown: readonly SpotDim[] | undefined, defaults: readonly SpotDim[]): SpotDim[] | undefined {
  const keep = shown ? [...shown] : undefined;
  const need = neededLevels(anchor);
  const leaf = anchorLines(anchor.rest).length > 0;
  const levels = shown ?? defaults;
  const head = levels.slice(0, need.length);
  const leads = anchor.view === 'start'
    ? need.every((d, j) => head[j] === d)
    : head.length === need.length && need.every((d) => head.includes(d));
  if (leads && (!leaf || levels.length === need.length)) return keep;
  return leaf ? need : [...need, ...levels.filter((d) => !need.includes(d))];
}

// ── lines under a node ────────────────────────────────────────────────────────────────────────

type LineStep = Extract<Step, { k: 'sline' }>;

/** A node's lines (`sline` steps), in street order. */
export function anchorLines(rest: readonly Step[]): LineStep[] {
  return filterLines(rest);
}

/** A `stack` step's bucket key (spot_tree.py `STACK_BUCKETS`: '0-20' ... '100+'). */
function stackKey(step: Extract<Step, { k: 'stack' }>): string {
  return step.hi === null ? `${step.lo}+` : `${step.lo}-${step.hi}`;
}

/**
 * The keys of the leaf a node's steps name (`SpotNode.keys` without line levels), read off the
 * steps as the backend writes them (spot_tree.py `node_steps`), so a card's streets can be asked for
 * together with its tree. Null when a step is none a node writes (several positions, several pot
 * types): such a filter is no node. Not checked against Hand2Note: our own.
 */
export function anchorKeys(anchor: TreeAnchor): SpotKeys | null {
  const keys: SpotKeys = {};
  const pot = anchor.rest.find((s): s is PotStep => s.k === 'pot');
  for (const s of anchor.rest) {
    switch (s.k) {
      case 'faced':
        keys.spot = s.a;
        break;
      case 'pot':
        if (s.v.length !== 1) return null;
        keys.pot = s.v[0];
        if (s.role) keys.role = s.role;
        if (s.place) keys.place = s.place;
        if (s.players === 'multiway') keys.pair = 'multiway';
        break;
      case 'pos':
        if (s.v.length !== 1) return null;
        if (anchor.view === 'start') keys.pos = s.v[0];
        else if (pot?.players === 'heads_up' && pot.opp?.length === 1) keys.pair = `${s.v[0]}_vs_${pot.opp[0]}`;
        else return null;
        break;
      case 'raiser':
        if (s.v.length !== 1) return null;
        keys.raiser = s.v[0];
        break;
      case 'stack':
        keys.stack = stackKey(s);
        break;
      case 'vs':
        keys.vs = s.v;
        break;
      case 'sline':
        break;
      default:
        return null;
    }
  }
  return keys;
}

/** The line level of a street (`<street>_line`). */
export const lineDim = (street: Street): SpotLineDim => `${street}_line`;

/**
 * The street requests a line card needs (`SpotTreeQuery.under`): for each of its lines, the street
 * holding it, under `keys` (the leaf's) plus the lines of the streets before it. Built from keys,
 * so they go out together with the tree, none waiting for another. Stops at a line that can't have
 * a street under it (a group's `prefix*`, merged lines, a fold, the river): what follows is no node.
 */
export function anchorStreets(keys: SpotKeys, lines: readonly LineStep[]): { street: Street; under: SpotKeys }[] {
  const out: { street: Street; under: SpotKeys }[] = [];
  let under: SpotKeys = { ...keys };
  for (const line of lines) {
    out.push({ street: line.street, under });
    const key = line.v.length === 1 ? line.v[0] : null;
    if (key === null || !lineContinues(line.street, key)) break;
    under = { ...under, [lineDim(line.street)]: key };
  }
  return out;
}

/**
 * The `under` of every street a card's tree request needs, sent with it (`anchorStreets` over the
 * keys read off the steps); none when the steps name no leaf (`anchorKeys` null) or hold no line.
 */
export function anchorUnders(anchor: TreeAnchor | null): SpotKeys[] {
  if (!anchor) return [];
  const keys = anchorKeys(anchor);
  return keys ? anchorStreets(keys, anchorLines(anchor.rest)).map((s) => s.under) : [];
}

/**
 * Whether the card's Overview is the map under its node (docs/specs/MODERN-UI.md "Spots" › "One way
 * down"): every node of the `pot` view (its levels, leaves, groups and lines) and a first-decision
 * group or a line of the `start` view. Such a card shows no Next Actions or Faced Next: what happened
 * next is the map's own rows under the node, opening in place. A `start` node of the levels keeps
 * Your decision (Next Actions joined with its lines, Action Profit and the field) above its map
 * rows. A spot no node is (a `next`, `row` or `line` step past the node, several seats or pot types)
 * keeps the decision Overview. Read off the steps, so the Overview's requests are known before the
 * tree answers. Not checked against Hand2Note: our own.
 */
export function mapOverviewAt(anchor: TreeAnchor | null): boolean {
  if (!anchor || anchorKeys(anchor) === null) return false;
  return anchor.view === 'pot' || anchorLines(anchor.rest).length > 0;
}

// ── the header ────────────────────────────────────────────────────────────────────────────────

/** The figures of the header that a tree node doesn't have: the decision at a deeper spot. */
export interface SpotDecisionFigures {
  /** How often the decision was taken, 0-100, over `opps` chances. */
  share: number | null;
  opps: number | null;
  /** Action Profit, bb per decision. */
  profit: number | null;
}

const statValue = (spot: Pick<SpotResponse, 'stats'>, id: string): number | null => {
  const v = spot.stats.find((s) => s.id === id)?.value;
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
};

/**
 * A spot's header from POST /api/reports/spot: hands and EV bb/100 (no range: the endpoint sends
 * none), no share or contribution (they belong to a tree).
 */
export function headerFromSpot(spot: Pick<SpotResponse, 'hands' | 'stats'>, name: string, plain: string): SpotRowData {
  return {
    id: 'spot',
    name,
    plain,
    hands: spot.hands,
    share: null,
    ev_bb100: statValue(spot, 'ev_bb100'),
    ev_ci: null,
    contribution_bb100: null,
    contribution_ci: null,
  };
}

/** The decision figures of a deeper spot; null when the spot is no decision of the player. */
export function decisionFigures(spot: Pick<SpotResponse, 'stats'>): SpotDecisionFigures | null {
  const share = statValue(spot, 'stat_value');
  const profit = statValue(spot, 'ap_bbh');
  if (share === null && profit === null) return null;
  const opps = statValue(spot, 'opps');
  return { share, opps, profit };
}

/** A node's title in the interface language: its levels' labels, each translated. */
export function nodeTitle(node: Pick<SpotNode, 'title'>): string {
  return node.title.split(' · ').map((part) => st(part)).join(' · ');
}

// ── errors ────────────────────────────────────────────────────────────────────────────────────

/**
 * A failed request in words. The backend's message can be a JSON validation list (a step this
 * screen can't read, from an old link): that is said plainly and its text kept for a tooltip.
 */
export function errorWords(error: unknown): { text: string; detail: string | null } {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  const raw = message.replace(/^Reports \/[\w-]+ failed: /, '');
  if (/^\s*[[{]/.test(raw) || /validation|422|Unprocessable/i.test(raw)) {
    return { text: t('This filter has a step the screen can’t read. Remove the last step or go back to All hands.'), detail: raw || null };
  }
  if (/fetch|network|Failed to fetch|Bad Gateway|ECONNREFUSED/i.test(raw)) {
    return { text: t('The app’s engine didn’t answer. Try again in a moment.'), detail: raw || null };
  }
  return { text: raw ? t('Couldn’t read this spot: {reason}', { reason: raw }) : t('Couldn’t read this spot.'), detail: null };
}

// ── other breakdowns ──────────────────────────────────────────────────────────────────────────

/**
 * Columns a breakdown shows until "All columns" is on, in this order of preference, at most
 * `SHORT_COLUMN_COUNT`. Not checked against Hand2Note: chosen: hands, then how often and its
 * money for a decision, the preflop frequencies for a plain split, then the win rates.
 */
export const SHORT_COLUMN_ORDER = ['hands', 'stat_value', 'ap_bbh', 'vpip', 'pfr', 'bb100', 'ev_bb100'] as const;
export const SHORT_COLUMN_COUNT = 5;

/** The short column set of a response's columns: ids in the response's order. */
export function shortColumnIds(columns: readonly Pick<SplitColumn, 'id'>[]): string[] {
  const have = new Set(columns.map((c) => c.id));
  const picked = SHORT_COLUMN_ORDER.filter((id) => have.has(id)).slice(0, SHORT_COLUMN_COUNT);
  // EV bb/100 is the screen's win rate: keep it in the short set even past the count
  if (have.has('ev_bb100') && !picked.includes('ev_bb100')) picked[picked.length - 1] = 'ev_bb100';
  const keep = new Set<string>(picked);
  return columns.map((c) => c.id).filter((id) => keep.has(id));
}

/** Plain headers of the short set; the rest keep the report's own. */
export const SHORT_COLUMN_HEADERS: Record<string, string> = {
  hands: t('Hands'),
  stat_value: t('How often'),
  ap_bbh: t('Profit, bb'),
  bb100: 'bb/100',
  ev_bb100: 'EV bb/100',
};

export interface BreakdownGroup {
  label: string;
  types: readonly SplitType[];
}

/** The breakdowns in groups, by the question each answers. Players / Tables stay out (Review, Opponents). */
export const BREAKDOWN_GROUPS: readonly BreakdownGroup[] = [
  { label: t('Decisions'), types: ['next_actions', 'faced_next', 'bet_sizing'] },
  { label: t('Seat and table'), types: ['positions', 'stack_sizes', 'table_size'] },
  { label: t('Cards'), types: ['preflop_category', 'flop_hand', 'turn_hand', 'river_hand'] },
  // the time breakdowns are Results' (lib/results/breakdown.ts)
  { label: t('Game and sessions'), types: ['results', 'rooms', 'sessions'] },
];

export const SPOTS_BREAKDOWNS_OPEN_KEY = 'ohm.spots.breakdowns-open';
export const SPOTS_ALL_COLUMNS_KEY = 'ohm.spots.all-columns';
export const SPOTS_OVERLAPS_OPEN_KEY = 'ohm.spots.overlaps-open';

/**
 * Whether a path stands on a first-decision group or a line of the map (a tree node with `sline`
 * steps, `treeAnchor`): a line step is plain, so the hit stays at the hand start, and its hands are
 * picked by how the hand went later (Hand groups leave out their Action Profit then). A `pot` leaf
 * without a line is none: its hands are picked by preflop facts only. A spot step after the line (a
 * deeper spot) moves the hit, so that is none either. Not checked against Hand2Note: our own.
 */
export function isLineCard(steps: readonly Step[]): boolean {
  const anchor = treeAnchor(steps);
  return anchor !== null && anchor.rest.some((s) => s.k === 'sline');
}
