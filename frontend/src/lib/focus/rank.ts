/**
 * Focus's model over the spot trees (lib/focus/types.ts): the win rate on one line (`answerOf`), and
 * the spots ranked by money, which the pick list and the saved spots' keep list read (`rankFocus`).
 * The screen's table is lib/focus/checklist.ts. Pure; tests in tests/focus-rank.test.ts.
 *
 * Mimir Poker's own analytics: nothing here has a Hand2Note number to match. A spot's win rate is a
 * hypothesis to check.
 *
 * How a spot gets ranked:
 * - A spot is a node with exact steps (no "other" on its path). `no_flop` is left out: it is every
 *   hand that ended before a flop, whatever happened in it.
 * - By money: at least `SPOT_EARLY_HANDS` hands. Of a path only the deepest such node stays, so
 *   a parent and its child never count the same hands twice.
 * - By frequency: fewer hands, but one action clearly apart from the field (`frequencyEvidence`).
 *   A frequency settles long before a win rate, so a small database still gets something to read.
 * - Anything else is left out.
 *
 * Order: `FocusSpot.cost`, share x (EV - fold baseline) (lib/focus/fold-cost.ts; needs no norm),
 * losses first, so a blind doesn't lead for having posted a blind. Where the baseline is not known
 * (tournaments, a `multiway` pot) it is share x EV, `contribution_bb100`. A `start` and a `pot` node
 * are two cuts of the same hands, so one family shows once; between them the preflop one goes first
 * unless the money clearly says otherwise (`FOCUS_TIE_BB100`).
 */
import { st, t } from '@/lib/i18n';
import { bb100 as bb100Text, fixed, handCount, moneyTone, pct, grouped } from '@/lib/format';
import { compareSource, plainChain, regularsGate, type CompareSource } from '@/lib/modern/compare';
import { isSpotStep, pills, pushSteps, type CompareTarget, type ModernFilter } from '@/lib/modern/filter';
import { referenceNodeCompare, type ReferenceFile } from '@/lib/reference-file';
import { stepLabel } from '@/lib/reports/steps';
import type { ReportQuery, Step, VsKind } from '@/lib/reports/types';
import {
  SPOT_EARLY_HANDS,
  SPOT_SAMPLE_WORDS,
  bandText,
  nodeCompare,
  normCompare,
  pastCompare,
  spotSampleState,
  type Interval,
  type SpotFigure,
  type SpotRowCompare,
  type SpotRowData,
  type SpotSampleState,
} from '@/lib/spots/row';
import { foldBaselines, spotSeats, vsFold, type VsFold } from './fold-cost';
import type { FocusStack } from './checklist';
import type { NormCohort, SpotAction, SpotNode, SpotTreeQuery, SpotTreeResponse, SpotTreeRules, SpotView } from './types';

/** Spots on the work list. Not checked against Hand2Note: chosen: a review ends in a few items at a time, more stop being worked on. */
export const FOCUS_WORK_SPOTS = 3;

/** Spots on the Keep list. Not checked against Hand2Note: chosen: the same size as the work list. */
export const FOCUS_KEEP_SPOTS = 3;

/**
 * Decisions an action needs before its frequency counts as evidence. Not checked against
 * Hand2Note: chosen: a frequency needs a few hundred samples to settle, and at 200 its interval is
 * about 7 points on either side.
 */
export const FOCUS_MIN_DECISIONS = 200;

/**
 * Points between the player's frequency and the field's that count as apart, on top of the two
 * intervals not touching. Not checked against Hand2Note: chosen: on a big sample the intervals part
 * at a gap too small to act on.
 */
export const FOCUS_MIN_GAP_POINTS = 5;

/**
 * bb/100 of all hands within which two spots of a family count as tied, so the preflop one goes
 * first. Not checked against Hand2Note: chosen: preflop errors create the later spots, so only a
 * clear difference in money puts the postflop spot ahead.
 */
export const FOCUS_TIE_BB100 = 0.25;

export const SPOTS_PATH = '/explore/spots';

/**
 * One request of the Focus screen, over the plain steps of the filter (`focusNotes` names the rest).
 * `norm`: read the norm (regulars, else every other player). `field: false`: the cheap request for a comparison.
 */
export function focusTreeRequest(
  query: ReportQuery,
  view: SpotView,
  options: { norm?: boolean; field?: boolean; dims?: SpotTreeQuery['dims'] } = {},
): SpotTreeQuery {
  return {
    ...query,
    chain: plainChain(query.chain),
    view,
    ...(options.dims ? { dims: options.dims } : {}),
    ...(options.norm ? { norm: {} } : {}),
    ...(options.field === false ? { field: false } : {}),
  };
}

/**
 * The `start` tree every screen shares, one request and one cache entry: with the norm in cash, the
 * only format that has one.
 */
export function focusStartRequest(query: ReportQuery): SpotTreeQuery {
  return focusTreeRequest(query, 'start', { norm: query.session_type !== 'tournament' });
}

/**
 * The situation that opens a spot on the Spots tab: what the tree read (the plain pills) plus the
 * spot's steps, so the hands there are the row's hands. Spot steps Focus did not read are left out.
 */
export function openSteps(filter: ModernFilter, steps: readonly Step[]): Step[] {
  const read = { ...filter, steps: filter.steps.filter((s) => !isSpotStep(s)) };
  return pills(pushSteps(read, steps)).map((p) => p.step);
}

/** Router state of a spot opened from Focus: what its back link restores. */
export interface FocusReturn {
  focus_steps: Step[];
  /** The tournament checklist's stack switch. */
  focus_stack?: FocusStack;
}

// ── the answer ─────────────────────────────────────────────────────────────────────────────

export type FocusVerdict = 'winning' | 'losing' | 'unclear' | 'thin';

export interface FocusAnswer {
  verdict: FocusVerdict;
  headline: string;
  detail: string;
  bb100: SpotFigure;
  ev: SpotFigure;
  hands: string;
  sample: SpotSampleState;
  sample_label: string;
  /** Actual results against all-in EV, in words; null when they match or either is missing. */
  luck: string | null;
}

const HEADLINES: Record<FocusVerdict, string> = {
  winning: t('Winning: the range is above zero.'),
  losing: t('Losing: the range is below zero.'),
  unclear: t('Too close to call.'),
  thin: t('Too few hands to say.'),
};

/** In place of "the win rate can be read", which an interval over zero would contradict. */
const UNCLEAR_ENOUGH_DETAIL = t('A large sample, and the interval still crosses zero: more hands will narrow it.');

/** No colour while the interval holds zero: a red number would say what the headline doesn't. */
function moneyFigure(value: number | null, ci: Interval | null, thin: boolean): SpotFigure {
  if (value === null) return { text: '--', band: null, tone: 'subtle' };
  const tone = thin ? 'subtle' : holdsZero(ci) ? 'plain' : moneyTone(value, 2);
  return { text: bb100Text(value), band: bandText(ci, 1), tone };
}

function verdictOf(sample: SpotSampleState, ci: Interval | null): FocusVerdict {
  if (sample === 'none' || sample === 'thin') return 'thin';
  if (ci === null) return 'unclear';
  if (ci[0] > 0) return 'winning';
  return ci[1] < 0 ? 'losing' : 'unclear';
}

function luckWords(actual: number | null, ev: number | null): string | null {
  if (actual === null || ev === null) return null;
  const gap = actual - ev;
  if (fixed(Math.abs(gap), 2) === fixed(0, 2)) return null;
  const diff = fixed(Math.abs(gap), 2);
  return gap > 0 ? t('Results ran {diff} bb/100 above all-in EV.', { diff }) : t('Results ran {diff} bb/100 below all-in EV.', { diff });
}

/** "Is it real?": the win rate, its interval and the sample, read on the EV number. */
export function answerOf(tree: SpotTreeResponse): FocusAnswer {
  const sample = spotSampleState(tree.total_hands);
  const words = SPOT_SAMPLE_WORDS[sample];
  const verdict = verdictOf(sample, tree.ev_ci ?? tree.bb100_ci);
  const thin = verdict === 'thin';
  return {
    verdict,
    headline: HEADLINES[verdict],
    detail: verdict === 'unclear' && sample === 'enough' ? UNCLEAR_ENOUGH_DETAIL : words.hint,
    bb100: moneyFigure(tree.bb100, tree.bb100_ci, thin),
    ev: moneyFigure(tree.ev_bb100, tree.ev_ci, thin),
    hands: handCount(tree.total_hands, grouped),
    sample,
    sample_label: words.label,
    luck: luckWords(tree.bb100, tree.ev_bb100),
  };
}

// ── frequency evidence ─────────────────────────────────────────────────────────────────────

export interface FrequencyEvidence {
  /** `apart`: the two frequencies clearly differ. `close`: they don't, on enough decisions. */
  state: 'apart' | 'close';
  key: string;
  /** "Fold: you 62.0%, the field 48.1%, over 320 decisions.", after "Close to the field." when `close`. */
  text: string;
  /** The player's frequency minus the field's, in points. */
  gap: number;
}

export function intervalsApart(a: Interval | null, b: Interval | null): boolean {
  return a !== null && b !== null && (a[0] > b[1] || a[1] < b[0]);
}

function evidenceOf(action: SpotAction, own: number, field: number, state: FrequencyEvidence['state']): FrequencyEvidence {
  const numbers = t('{label}: you {own}, the field {field}, over {count} decisions.', { label: st(action.label), own: pct(own), field: pct(field), count: grouped(action.opps) });
  return { state, key: action.key, text: state === 'close' ? `${t('Close to the field.')} ${numbers}` : numbers, gap: own - field };
}

/**
 * The node's action furthest from the field, if any is clearly apart; else its best-sampled action,
 * as "close to the field". Null: no action has the sample, or the field does not cover the spot.
 */
export function frequencyEvidence(node: Pick<SpotNode, 'actions'>, rules: Pick<SpotTreeRules, 'min_coverage'>): FrequencyEvidence | null {
  const read = node.actions.flatMap((action) => {
    const { field, pct: own } = action;
    if (own === null || !field || field.pct === null) return [];
    if (action.opps < FOCUS_MIN_DECISIONS || field.coverage < rules.min_coverage) return [];
    const apart = Math.abs(own - field.pct) >= FOCUS_MIN_GAP_POINTS && intervalsApart(action.ci, field.ci);
    return [{ action, own, field: field.pct, apart }];
  });
  const apart = read.filter((r) => r.apart).sort((a, b) => Math.abs(b.own - b.field) - Math.abs(a.own - a.field))[0];
  if (apart) return evidenceOf(apart.action, apart.own, apart.field, 'apart');
  const close = [...read].sort((a, b) => b.action.opps - a.action.opps)[0];
  return close ? evidenceOf(close.action, close.own, close.field, 'close') : null;
}

// ── ranking ────────────────────────────────────────────────────────────────────────────────

export interface FocusSpot {
  node: SpotNode;
  view: SpotView;
  /** What put it on the list: enough hands to read the money, or a frequency apart from the field. */
  basis: 'money' | 'frequency';
  /** Steps that open it. */
  steps: Step[];
  evidence: FrequencyEvidence | null;
  vs_fold: VsFold | null;
  /** The ranking number: share x (EV - fold baseline), in bb/100 of all hands. */
  cost: number;
}

export interface FocusPlan {
  /** Losing the most, first one first. */
  work: FocusSpot[];
  /** Making the most, strongest first. */
  keep: FocusSpot[];
  /** Every other spot that passed the sample rule, biggest loss first. */
  rest: FocusSpot[];
}

/** One family: the same seat against the same opponent, or against one a node doesn't name. */
export function sameFamily(a: Pick<SpotNode, 'keys'>, b: Pick<SpotNode, 'keys'>): boolean {
  const x = spotSeats(a.keys);
  const y = spotSeats(b.keys);
  if (x.own === undefined || x.own !== y.own) return false;
  return x.opp === undefined || y.opp === undefined || x.opp === y.opp;
}

/** The ids above a node: its path's prefixes. */
function ancestors(id: string): string[] {
  const parts = id.split('/');
  return parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join('/'));
}

/** Two listed spots saying the same hands twice: a node and its parent, or two cuts of one family. */
function overlap(a: FocusSpot, b: FocusSpot): boolean {
  if (a.view !== b.view) return sameFamily(a.node, b.node);
  return ancestors(a.node.id).includes(b.node.id) || ancestors(b.node.id).includes(a.node.id);
}

function toSpot(node: SpotNode, tree: SpotTreeResponse, baselines: ReadonlyMap<string, number | null>): FocusSpot | null {
  if (node.steps === null || node.keys.pot === 'no_flop' || node.hands <= 0) return null;
  const evidence = frequencyEvidence(node, tree.rules);
  const money = node.hands >= SPOT_EARLY_HANDS && node.ev_bb100 !== null;
  const apart = evidence?.state === 'apart';
  if (!money && !apart) return null;
  const known = baselines.get(node.id) ?? null;
  const vs_fold = vsFold(node, known);
  return {
    node,
    view: tree.view,
    basis: money ? 'money' : 'frequency',
    steps: node.steps,
    evidence,
    vs_fold,
    cost: node.contribution_bb100 - node.share * (vs_fold ? (known ?? 0) : 0),
  };
}

/** Of each path, the deepest of these spots. */
function deepest(spots: readonly FocusSpot[]): FocusSpot[] {
  const above = new Set(spots.flatMap((s) => ancestors(s.node.id)));
  return spots.filter((s) => !above.has(s.node.id));
}

function spotsOf(tree: SpotTreeResponse): FocusSpot[] {
  const baselines = foldBaselines(tree);
  const all = tree.nodes.flatMap((node) => toSpot(node, tree, baselines) ?? []);
  return [
    ...deepest(all.filter((s) => s.basis === 'money')),
    ...deepest(all.filter((s) => s.basis === 'frequency')),
  ];
}

const lossFirst = (a: FocusSpot, b: FocusSpot) => a.cost - b.cost;

/** In a family, the preflop spot goes ahead of a postflop one it nearly ties with. */
function preflopFirst(sorted: readonly FocusSpot[]): FocusSpot[] {
  const out = [...sorted];
  for (let i = 0; i < out.length; i += 1) {
    const post = out[i];
    if (post.view !== 'pot') continue;
    const j = out.findIndex((s, k) => k > i && s.view === 'start' && sameFamily(s.node, post.node)
      && s.cost - post.cost <= FOCUS_TIE_BB100);
    if (j > i) out.splice(i, 0, ...out.splice(j, 1));
  }
  return out;
}

/** The first `n` that don't repeat hands already picked. */
function pick(spots: readonly FocusSpot[], n: number): FocusSpot[] {
  const out: FocusSpot[] = [];
  for (const s of spots) {
    if (out.length === n) break;
    if (!out.some((p) => overlap(p, s))) out.push(s);
  }
  return out;
}

/** Field gap weighted by how often the spot comes up: the order of the spots listed by frequency. */
const frequencyWeight = (s: FocusSpot) => s.node.share * Math.abs(s.evidence?.gap ?? 0);

/** The ranked spots, from the trees that have arrived (`start`, `pot`). */
export function rankFocus(trees: readonly (SpotTreeResponse | undefined)[]): FocusPlan {
  const spots = trees.flatMap((tree) => (tree ? spotsOf(tree) : []));
  const money = spots.filter((s) => s.basis === 'money').sort(lossFirst);
  const frequency = spots.filter((s) => s.basis === 'frequency').sort((a, b) => frequencyWeight(b) - frequencyWeight(a));
  const losses = preflopFirst(money.filter((s) => s.cost < 0));
  const work = pick([...losses, ...frequency], FOCUS_WORK_SPOTS);
  const keep = pick(money.filter((s) => s.cost > 0).reverse(), FOCUS_KEEP_SPOTS);
  const shown = new Set([...work, ...keep]);
  return {
    work,
    keep,
    rest: [...money, ...frequency].filter((s) => !shown.has(s)),
  };
}

function holdsZero(ci: Interval | null): boolean {
  return ci === null || (ci[0] <= 0 && ci[1] >= 0);
}

// ── the second number ──────────────────────────────────────────────────────────────────────

/** Nodes of a comparison request by id: `SpotNode.id` joins two requests of one view. */
export function nodesById(tree: SpotTreeResponse | undefined): Map<string, SpotNode> | undefined {
  return tree && new Map(tree.nodes.map((n) => [n.id, n]));
}

/**
 * A row's second number for the filter's comparison; null when none is set or it has no such spot.
 * The regulars come with the node, every other target from its own request (`others`).
 */
export function spotCompare(
  node: SpotNode,
  target: CompareTarget | undefined,
  others: ReadonlyMap<string, SpotNode> | undefined,
  ciZ: number,
  baseline: ReportQuery | null = null,
  checkpoints: readonly { id: number; name: string }[] = [],
): SpotRowCompare | null {
  if (!target) return null;
  if (target.kind === 'regulars') return node.norm ? normCompare(node.norm) : null;
  if (!others) return null;
  const { name, hint, ownPast } = compareSource(target, baseline, checkpoints);
  const other = others.get(node.id);
  return ownPast ? pastCompare(node, other, name, ciZ, hint) : nodeCompare(other, name, hint);
}

/** The comparison in force, as a spot tree reads it (components/reports/compare-context.ts). */
export interface SpotTreeCompare {
  source: Pick<CompareSource, 'name'>;
  target: CompareTarget | null;
  baseline: ReportQuery | null;
  reference: ReferenceFile | null;
  block: string | null;
}

/**
 * A row's second number from whatever is compared: a loaded file by the tree's view and levels,
 * anything else as `spotCompare`. Null without a comparison, or when it can't be read here.
 */
export function comparedSpot(
  node: SpotNode,
  tree: Pick<SpotTreeResponse, 'view' | 'dims' | 'rules'>,
  compare: SpotTreeCompare | null,
  others: ReadonlyMap<string, SpotNode> | undefined,
  checkpoints: readonly { id: number; name: string }[] = [],
): SpotRowCompare | null {
  if (!compare) return null;
  if (compare.reference) return compare.block ? null : referenceNodeCompare(compare.reference, tree.view, tree.dims, node.id);
  return spotCompare(node, compare.target ?? undefined, others, tree.rules.ci_z, compare.baseline, checkpoints);
}

/** Why a spot tree shows no second number; null when it does. The regulars' block is about reports: a tree reads them. */
export function treeCompareNote(compare: SpotTreeCompare | null): string | null {
  if (!compare?.block || compare.target?.kind === 'regulars') return null;
  return `${compare.source.name}: ${st(compare.block)}`;
}

/** The rule regulars didn't pass, on a tree compared with them; null when they passed or aren't compared. */
export function regularsNote(target: CompareTarget | null | undefined, tree: Parameters<typeof regularsGate>[0]): string | null {
  if (target?.kind !== 'regulars') return null;
  const gate = regularsGate(tree);
  return gate.open ? null : gate.reason;
}

// ── selection ──────────────────────────────────────────────────────────────────────────────

export interface FocusSelection {
  /** Hands by who was at the table: fish, regulars, the rest. Same shape as a spot row. */
  rows: SpotRowData[];
  /** Hands with a fish at the table, 0-1. */
  fish_share: number;
  /** Any hand with a known table: false = no player types to read. */
  known: boolean;
  /** Regulars' share (0-1) of the other seats in the player's games; null: not read. */
  regs_seats: number | null;
}

const SELECTION_NAMES: Record<VsKind | 'other', string> = {
  fish: t('With a fish at the table'),
  regs: t('Regulars only'),
  other: t('Everything else'),
};

const SELECTION_PLAIN: Record<VsKind | 'other', string> = {
  fish: t('At least one opponent is a fish'),
  regs: t('Every opponent is a regular'),
  other: t('No fish, and at least one opponent of no known type'),
};

function selectionRow(key: VsKind | 'other', nodes: readonly SpotNode[], ciZ: number): SpotRowData {
  const share = nodes.reduce((sum, n) => sum + n.share, 0);
  const contribution = nodes.reduce((sum, n) => sum + n.contribution_bb100, 0);
  // A node of one hand has no spread of its own, and next to thousands of hands adds nothing to the band
  const known = nodes.some((n) => n.contribution_se !== null);
  // The nodes hold different hands, so their errors add as squares
  const margin = known ? ciZ * Math.hypot(...nodes.map((n) => n.contribution_se ?? 0)) : null;
  const read = share > 0 && nodes.length > 0;
  return {
    id: key,
    name: SELECTION_NAMES[key],
    plain: SELECTION_PLAIN[key],
    hands: nodes.reduce((sum, n) => sum + n.hands, 0),
    share,
    ev_bb100: read ? contribution / share : null,
    ev_ci: read && margin !== null ? [(contribution - margin) / share, (contribution + margin) / share] : null,
    contribution_bb100: read ? contribution : null,
    contribution_ci: read && margin !== null ? [contribution - margin, contribution + margin] : null,
  };
}

function regsSeats(cohort: NormCohort | null | undefined): number | null {
  if (!cohort?.used) return null;
  const field = cohort.games.reduce((sum, g) => sum + g.field_hands, 0);
  return field > 0 ? cohort.games.reduce((sum, g) => sum + g.reg_hands, 0) / field : null;
}

/**
 * The selection block from a tree with the `vs` dim: its leaves, grouped by who was at the table,
 * so a row's hands are the `vs` step's. `cohort`: from a request that read the regulars, for their
 * share of the seats.
 */
export function selectionOf(tree: SpotTreeResponse, cohort?: NormCohort | null): FocusSelection {
  const parents = new Set(tree.nodes.map((n) => n.parent));
  const leaves = tree.nodes.filter((n) => !parents.has(n.id));
  const group = (key: VsKind) => leaves.filter((n) => n.keys.vs === key);
  const rest = leaves.filter((n) => n.keys.vs !== 'fish' && n.keys.vs !== 'regs');
  const rows = [
    selectionRow('fish', group('fish'), tree.rules.ci_z),
    selectionRow('regs', group('regs'), tree.rules.ci_z),
    selectionRow('other', rest, tree.rules.ci_z),
  ];
  const [fish, regs] = rows;
  return {
    rows: rows.filter((r) => r.hands > 0),
    fish_share: fish.share ?? 0,
    known: fish.hands + regs.hands > 0,
    regs_seats: regsSeats(cohort),
  };
}

// ── what the numbers leave out ─────────────────────────────────────────────────────────────

/**
 * The steps that keep Focus from reading the filter's hands, by name. A spot step points at one
 * decision, and the trees read whole hands: their numbers would be other hands than Spots, Results
 * and Hands show under the same filter, so the screen says so instead of giving a verdict.
 */
export function focusBlockers(chain: readonly Step[]): string[] {
  return chain.filter(isSpotStep).map((s) => stepLabel(s));
}

/** What the screen must say about the request behind its numbers, one sentence each. */
export function focusNotes(tree: SpotTreeResponse): string[] {
  const notes: string[] = [];
  if (tree.blocked_steps.length > 0) notes.push(t('No field numbers under a filter on cards: an opponent\'s cards are his showdowns only.'));
  else if (tree.ignored_steps.length > 0) notes.push(t('The field reads every date, for sample size. Your own numbers follow the filter.'));
  if (tree.unstored_hands > 0) notes.push(t('{hands} not sorted into spots until the rebuild ends.', { hands: handCount(tree.unstored_hands, grouped) }));
  return notes;
}
