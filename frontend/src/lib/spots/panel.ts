/**
 * The detail panel of the selected Spots row (docs/specs/MODERN-UI.md "Spots" › "Panel"): what kind
 * of row it is, the head's words and figures, the default block that kind gets, the tabs it offers,
 * the queries each part reads, the bet sizes as the panel shows them and the panel's own narrowing
 * (a Split by row or a stat, as removable chips). The rows come from lib/spots/columns.ts. Pure;
 * tests in tests/spots-panel.test.ts.
 *
 * - **Kinds** (`panelKind`): `level` a node of the levels (a pot, a situation, a matchup, a root
 *   entry, an upper level the path names) → the head only; `bet` your bet or raise on a postflop
 *   street → Your bet (the sizes, `mergeSmallSizes`); `preflop` your first decision preflop → the
 *   Action Profit of each choice (Next Actions over the decision, `decisionPath`), one request; the
 *   decision grid with the target and the hand groups are the Range tab's, opened by a click and
 *   kept for the next preflop rows (they cost one request per decision); `move` any other first decision (a check, a call, a fold, all in) →
 *   the head only, its rate in the head; `answer` a line's next action → their (or your) rate
 *   against the field; `rest` the merged lines and Other → hands and Stats, no Range; `root`
 *   nothing selected.
 * - **Requests**: the head reads the row's own numbers (no request); a path past the map (no row)
 *   reads POST /api/reports/spot. The default block, then each tab, Split by and the hands only
 *   when opened. An Other has no chain that says it (`steps` null): nothing is asked for it.
 * - **Bet sizes**: small to large; buckets under `SMALL_SIZE_SHARE` of the bets merge into "Other
 *   sizes" (one alone too); the bluff break-even shows only where the folds got sit at or under it
 *   (`showBreakEven`).
 * - **Narrowing**: a Split by row, a stat or a hand group narrows the panel only (the columns stay),
 *   as a chip; a plain step of a kind already there replaces it, a spot step appends.
 *
 * Not checked against Hand2Note: our own panel (Hand2Note shows a page's reports in its window).
 */
import { st, t } from '@/lib/i18n';
import { fixed, grouped, moneyTone, pct, signed, signedGrouped } from '@/lib/format';
import type { FieldFrequency, Frequency, SpotLine, SpotNode, SpotSize } from '@/lib/focus/types';
import { foldReading, percentBand, sizeUnit, sizesByUnit, type SizeUnit } from '@/lib/focus/lines';
import { isSpotStep } from '@/lib/modern/filter';
import { SPOT_SPLITS } from '@/lib/spots/splits';
import { BREAKDOWN_GROUPS, type BreakdownGroup } from '@/lib/spots/card';
import type { ReportQuery, SpotResponse, SplitType, Step, Street } from '@/lib/reports/types';
import { ANSWER_MONEY_NOTE, evBb, type ColumnItem, type SpotColumns, type SpotPath, type SpotSelection } from '@/lib/spots/columns';
import { MONEY_MIN_HANDS, MOVE_MONEY_NOTE, NO_FIELD_MONEY, NO_NUMBER, RATE_MIN_DECISIONS, holdsZero, ratePct, type CellTone } from '@/lib/spots/column-row';
import { STREET_OF_DIM, isLineDim, lineLetters, parseLine, rateWords, type LineEnd } from '@/lib/spots/lines';
import { pathParts, streetName } from '@/lib/spots/path';
import { bandText, type Interval } from '@/lib/spots/row';
import type { Verb } from '@/lib/spots/decisions';

// ── the row's kind ──────────────────────────────────────────────────────────────────────────

export type PanelKind = 'root' | 'level' | 'bet' | 'preflop' | 'move' | 'answer' | 'rest';

/** The street a row's line is on (its node's level, else the path's last line); null on levels. */
export function selectionStreet(sel: Pick<SpotSelection, 'item' | 'node' | 'path'>): Street | null {
  const node = sel.item?.node ?? sel.item?.line ?? (sel.item ? null : sel.node);
  if (node && isLineDim(node.dim)) return STREET_OF_DIM[node.dim];
  if (!sel.item || (sel.item.kind !== 'answer' && sel.item.kind !== 'move')) return null;
  // a summed answer row holds no node: its path's last line says the street
  const line = [...sel.path.steps].reverse().find((s) => s.k === 'sline');
  return line && line.k === 'sline' ? line.street : null;
}

/** The action a row stands for: a move's first action of yours, an answer's last action. */
function rowAct(item: Pick<ColumnItem, 'kind' | 'key'>): { you: boolean; act: string } | null {
  const line = parseLine(item.key.replace(/\*$/, ''));
  if (!line || line.special || line.tokens.length === 0) return null;
  const token = item.kind === 'move' ? line.tokens.find((x) => x.you) : line.tokens[line.tokens.length - 1];
  return token ? { you: token.you, act: token.act } : null;
}

const VERBS: Record<string, Verb> = { f: 'fold', x: 'check', c: 'call', b: 'bet', r: 'raise' };

/** The verb of a row's action (the Range lens of a preflop decision); null on a level or a special row. */
export function rowVerb(item: Pick<ColumnItem, 'kind' | 'key'> | null): Verb | null {
  if (!item || (item.kind !== 'move' && item.kind !== 'answer')) return null;
  const a = rowAct(item);
  return a ? VERBS[a.act] ?? null : null;
}

/** What the panel shows for a selection: see the module's comment. */
export function panelKind(sel: Pick<SpotSelection, 'item' | 'node' | 'path'>): PanelKind {
  const it = sel.item;
  if (!it) return sel.node ? 'level' : 'root';
  switch (it.kind) {
    case 'branch':
    case 'level':
    case 'footer':
      return 'level';
    case 'more':
    case 'other':
      return 'rest';
    case 'move': {
      const a = rowAct(it);
      if (!a) return 'move';
      const street = selectionStreet(sel);
      if (street === 'preflop') return 'preflop';
      return a.act === 'b' || a.act === 'r' ? 'bet' : 'move';
    }
    case 'answer': {
      const a = rowAct(it);
      const street = selectionStreet(sel);
      // your bet or raise after their answer reads its sizes from its own line (a summed row has none)
      if (a?.you && (a.act === 'b' || a.act === 'r') && street !== 'preflop' && street !== null && it.node) return 'bet';
      return 'answer';
    }
  }
}

/** Whether nothing can be asked for the row: an Other has no chain that says exactly its hands. */
export function unreadable(sel: Pick<SpotSelection, 'item'>): boolean {
  const it = sel.item;
  return !!it && (it.kind === 'other' || it.kind === 'footer') && it.node !== null && it.node.steps === null;
}

// ── tabs ────────────────────────────────────────────────────────────────────────────────────

export type PanelTab = 'range' | 'stats' | 'graph';

export const PANEL_TABS: readonly { id: PanelTab; label: string; hint: string }[] = [
  { id: 'range', label: t('Range'), hint: t('What you held here: the preflop grid with your target range, the hand strength on each street, the hand groups.') },
  { id: 'stats', label: t('Stats'), hint: t('Every stat of the hands here.') },
  { id: 'graph', label: t('Graph'), hint: t('Your results over the hands here, in the order they were played.') },
];

/** The tabs a kind offers: the merged lines and Other have no Range; an unreadable row none. */
export function panelTabs(kind: PanelKind, sel: Pick<SpotSelection, 'item'>): PanelTab[] {
  if (unreadable(sel)) return [];
  return kind === 'rest' ? ['stats', 'graph'] : ['range', 'stats', 'graph'];
}

/**
 * The tab open when a row is selected: none, so a selection costs only its default block (a
 * preflop decision's grid and hand groups ask once per decision: the Range tab, opened by a click,
 * then kept for the rows after it).
 */
export function defaultTab(kind: PanelKind): PanelTab | null {
  void kind;
  return null;
}

/**
 * The tab shown: the picked one while the row offers it, else the kind's default. `none`: the user
 * closed the tabs (a click on the open one), so the default stays closed too.
 */
export function shownTab(picked: PanelTab | 'none' | null, kind: PanelKind, sel: Pick<SpotSelection, 'item'>): PanelTab | null {
  if (picked === 'none') return null;
  const offered = panelTabs(kind, sel);
  if (picked !== null && offered.includes(picked)) return picked;
  const d = defaultTab(kind);
  return d !== null && offered.includes(d) ? d : null;
}

// ── queries ─────────────────────────────────────────────────────────────────────────────────

/** The query of a path: the bar's query (scope, clean view, the steps kept on the bar), the path's steps, the panel's chips. */
export function pathQuery(query: ReportQuery, path: SpotPath, narrow: readonly Step[] = []): ReportQuery {
  return { ...query, chain: [...query.chain, ...path.steps, ...narrow] };
}

/**
 * The decision a preflop move belongs to: its path without the preflop line, so the grid splits every
 * hand of the decision by what it did and Next Actions prices each choice.
 */
export function decisionPath(path: SpotPath): SpotPath {
  return { ...path, steps: path.steps.filter((s) => !(s.k === 'sline' && s.street === 'preflop')) };
}

const DECIDED: Partial<Record<Verb, 'fold' | 'call' | 'raise' | 'check'>> = { fold: 'fold', call: 'call', raise: 'raise', check: 'check' };

/**
 * The step that picks the row's choice at a preflop decision (`next` after the decision's `faced`):
 * the hand groups then read the hands where you made it, with its Action Profit per group. Null
 * without a verb or a decision to pick it at.
 */
export function decisionChoiceStep(path: SpotPath, verb: Verb | null): Step | null {
  const a = verb ? DECIDED[verb] : undefined;
  if (!a) return null;
  const faced = [...path.steps].reverse().find((s) => isSpotStep(s));
  if (faced?.k !== 'faced' || faced.street !== 'preflop') return null;
  return { k: 'next', street: 'preflop', a } as Step;
}

/** The query Your bet reads its lines over: the steps before the map node (`SpotColumns.base`). */
export function linesQuery(query: ReportQuery, model: Pick<SpotColumns, 'base'>): ReportQuery {
  return { ...query, chain: [...query.chain, ...model.base] };
}

/** The selected row's parent: the row selected in the column before the selection's (a preflop move's matchup). */
export function parentItem(model: Pick<SpotColumns, 'columns' | 'selection'>): ColumnItem | null {
  const id = model.selection.item?.id;
  if (!id) return null;
  const holds = (c: SpotColumns['columns'][number], itemId: string | null) => (itemId === null ? undefined
    : c.sections.flatMap((s) => s.items).find((i) => i.id === itemId));
  const at = model.columns.findIndex((c) => c.selected === id && holds(c, id) !== undefined);
  for (let i = at - 1; i >= 0; i -= 1) {
    const found = holds(model.columns[i], model.columns[i].selected);
    if (found) return found;
  }
  return null;
}

/** The node whose keys Your bet asks for: the row's own (a group drawn as its line keeps the group's). */
export function betNode(sel: Pick<SpotSelection, 'item'>): SpotNode | null {
  return sel.item?.node ?? sel.item?.line ?? null;
}

/**
 * Whether the path ends on a line of the map (a `sline` after the node, no spot step after it): its
 * hands are picked by how the hand went later, so the Decisions splits (from the hit) and the hand
 * groups' "worse than folding" line say nothing. Not checked against Hand2Note: our own.
 */
export function endsOnLine(path: Pick<SpotPath, 'steps'>): boolean {
  const last = [...path.steps].reverse().find((s) => s.k === 'sline' || isSpotStep(s));
  return last?.k === 'sline';
}

/** Split by's groups for a path: a line leaves out the Decisions group (see `endsOnLine`). */
export function splitGroups(path: Pick<SpotPath, 'steps'>): BreakdownGroup[] {
  const known = new Set(SPOT_SPLITS.map((s) => s.type));
  const hidden: ReadonlySet<SplitType> = endsOnLine(path) ? new Set<SplitType>(['next_actions', 'faced_next', 'bet_sizing']) : new Set();
  return BREAKDOWN_GROUPS
    .map((g) => ({ ...g, types: g.types.filter((type) => known.has(type) && !hidden.has(type)) }))
    .filter((g) => g.types.length > 0);
}

/** The split shown: the picked one while the groups hold it, else the first. */
export function shownSplit(picked: SplitType | null, groups: readonly BreakdownGroup[]): SplitType | null {
  const all = groups.flatMap((g) => g.types);
  return picked !== null && all.includes(picked) ? picked : all[0] ?? null;
}

// ── narrowing ───────────────────────────────────────────────────────────────────────────────

/**
 * The panel's chips with one more step: a plain step of a kind already there replaces it (one
 * selection per kind; a hand value per street), a spot step appends (its order is the line).
 */
export function narrowWith(narrow: readonly Step[], step: Step): Step[] {
  if (!isSpotStep(step) && step.k !== 'sline') {
    const i = narrow.findIndex((s) => s.k === step.k && (step.k !== 'hv' || (s.k === 'hv' && s.street === step.street)));
    if (i >= 0) return narrow.map((s, j) => (j === i ? step : s));
  }
  return [...narrow, step];
}

/** Without the chip at `index`; a spot step takes the spot steps after it along (they were relative to it). */
export function narrowWithout(narrow: readonly Step[], index: number): Step[] {
  const target = narrow[index];
  if (!target) return [...narrow];
  if (!isSpotStep(target)) return narrow.filter((_, i) => i !== index);
  return narrow.filter((s, i) => i < index || (i > index && !isSpotStep(s)));
}

// ── the head ────────────────────────────────────────────────────────────────────────────────

export interface HeadMoney {
  /** "EV +383 bb (+28.0 bb/100)", "EV — (under 50 hands)". */
  ev: string;
  tone: CellTone;
  /** "field +19.4 bb/100"; null where the tree read none. */
  field: string | null;
  /** "actual +351 bb"; null when not known. */
  actual: string | null;
  /** The interval, for the tooltip. */
  title: string;
}

export interface PanelHead {
  /** The path above the row, muted ("SRP · Raiser · IP · BTN vs BB"); null at the root. */
  context: string | null;
  /** "Flop: they check, you bet", "BTN vs BB", "All hands". */
  title: string;
  /** The title's words, for its tooltip; null when the title says them. */
  titleHint: string | null;
  /** The line's letters ("x·B"); null on a level. */
  letters: string | null;
  end: LineEnd | null;
  /** Hands, full number. */
  hands: string | null;
  /** The rate line ("you: 68% after their check · field 64%"); null without a rate. */
  rate: string | null;
  rateThin: boolean;
  rateTitle: string | null;
  /** The rate line names the field (its tooltip explains it). */
  rateField: boolean;
  money: HeadMoney | null;
  /** Why the money is muted or missing (a decision's, a line's). */
  moneyNote: string | null;
  /** "vs fold +19.81 bb/100" on a preflop level; null elsewhere. */
  vsFold: string | null;
  /** How often and Action Profit of a path past the map (POST /api/reports/spot). */
  decision: string | null;
}

/** "they check, you bet": a sentence's start lowered after the street's name. */
const lowerFirst = (s: string) => (s ? s[0].toLowerCase() + s.slice(1) : s);

interface Figures {
  hands: number;
  ev_bb100: number | null;
  ev_ci: Interval | null;
  bb100: number | null;
  norm: SpotNode['norm'];
}

/** The head's money: EV bb and bb/100, the field's bb/100, actual won. Muted on your moves and while the interval holds 0. */
export function headMoney(f: Figures, muted: boolean): HeadMoney | null {
  if (f.ev_bb100 === null) return null;
  const field = f.norm?.source === 'pool' ? t('field {value} bb/100', { value: signed(f.norm.ev_bb100, 1) }) : null;
  const won = evBb(f.hands, f.bb100);
  const actual = won === null ? null : t('actual {value} bb', { value: signedGrouped(won, 0) });
  const band = bandText(f.ev_ci, 1);
  const ev100 = band ? t('EV {value} bb/100, likely {band}', { value: signed(f.ev_bb100, 1), band }) : t('EV {value} bb/100', { value: signed(f.ev_bb100, 1) });
  const title = field ? ev100 : `${ev100}\n${NO_FIELD_MONEY}`;
  if (f.hands < MONEY_MIN_HANDS) {
    return { ev: t('EV {value} (under {n} hands)', { value: NO_NUMBER, n: MONEY_MIN_HANDS }), tone: 'muted', field, actual: null, title };
  }
  const ev = evBb(f.hands, f.ev_bb100) as number;
  return {
    ev: t('EV {bb} bb ({rate} bb/100)', { bb: signedGrouped(ev, 0), rate: signed(f.ev_bb100, 1) }),
    tone: muted || holdsZero(f.ev_ci) ? 'muted' : moneyTone(ev, 0),
    field,
    actual,
    title,
  };
}

const statValue = (spot: Pick<SpotResponse, 'stats'>, id: string): number | null => {
  const v = spot.stats.find((s) => s.id === id)?.value;
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
};

/** The context above a row: the path's parts before the row's own, a node's upper levels included. */
function contextOf(path: SpotPath, kind: PanelKind): string | null {
  const parts = pathParts(path.steps);
  if (parts.length === 0) return null;
  const last = parts[parts.length - 1];
  const before = parts.slice(0, -1).map((p) => p.label);
  if (kind === 'level' && last.kind === 'node' && last.levels && last.levels.length > 1) {
    before.push(last.levels.slice(0, -1).map((l) => l.short).join(' · '));
  } else if (kind !== 'level' && kind !== 'root') {
    // a line row: the node and the streets before it are the context, the row is the title
    return before.join(' › ') || null;
  }
  return before.join(' › ') || null;
}

export interface HeadExtras {
  /** The root column's total (the root and a branch with no numbers of its own). */
  total?: { hands: number; ev_bb100: number | null } | null;
  /** POST /api/reports/spot for a path past the map (no row). */
  spot?: Pick<SpotResponse, 'hands' | 'stats'> | null;
  /** A preflop level's vs fold (lib/focus/fold-cost.ts `vsFold`). */
  vsFold?: { value: number } | null;
}

/** The head of the panel for a selection. */
export function panelHead(sel: SpotSelection, extras: HeadExtras = {}): PanelHead {
  const kind = panelKind(sel);
  const it = sel.item;
  const street = selectionStreet(sel);
  const head: PanelHead = {
    context: contextOf(sel.path, kind), title: t('All hands'), titleHint: null, letters: null, end: null,
    hands: null, rate: null, rateThin: false, rateTitle: null, rateField: false, money: null, moneyNote: null, vsFold: null, decision: null,
  };
  if (extras.vsFold) head.vsFold = t('vs fold {value} bb/100', { value: signed(extras.vsFold.value, 2) });

  if (it) {
    const line = it.kind === 'move' || it.kind === 'answer' || it.kind === 'more';
    head.title = line && street ? t('{street}: {words}', { street: streetName(street), words: lowerFirst(it.words) }) : it.label;
    head.titleHint = line ? null : it.words !== it.label ? it.words : null;
    head.letters = it.letters;
    head.end = it.end;
    head.hands = grouped(it.hands);
    if (it.rate) {
      const words = rateWords(it.rate, it.key.replace(/\*$/, ''));
      // a summed row has no field of its own
      head.rate = it.summed ? words.own : words.text;
      head.rateField = !it.summed && words.field !== null;
      head.rateThin = it.rate.opps < RATE_MIN_DECISIONS;
      head.rateTitle = t('{hits} of {opps}', { hits: grouped(it.rate.hits), opps: grouped(it.rate.opps) });
    }
    const isBranch = it.kind === 'branch' && it.id === 'branch:start';
    if (it.money && !isBranch) {
      head.money = headMoney(it, it.kind === 'move');
      if (it.kind === 'move') head.moneyNote = MOVE_MONEY_NOTE;
    } else if (isBranch && extras.total) {
      head.money = headMoney({ hands: extras.total.hands, ev_bb100: extras.total.ev_bb100, ev_ci: null, bb100: null, norm: null }, false);
    } else if (!it.money && it.kind !== 'branch') {
      head.moneyNote = ANSWER_MONEY_NOTE;
    }
    return head;
  }
  if (sel.node) {
    const n = sel.node;
    head.title = n.label;
    head.hands = grouped(n.hands);
    head.money = headMoney(n, false);
    return head;
  }
  if (sel.path.steps.length === 0 && sel.path.branch === null && extras.total) {
    head.hands = grouped(extras.total.hands);
    head.money = headMoney({ hands: extras.total.hands, ev_bb100: extras.total.ev_bb100, ev_ci: null, bb100: null, norm: null }, false);
    return head;
  }
  // a path past the map: the spot's own numbers
  const parts = pathParts(sel.path.steps);
  if (parts.length > 0) {
    head.title = parts[parts.length - 1].label;
    head.titleHint = parts[parts.length - 1].title !== head.title ? parts[parts.length - 1].title : null;
  }
  if (extras.spot) {
    head.hands = grouped(extras.spot.hands);
    const ev = statValue(extras.spot, 'ev_bb100');
    head.money = headMoney({ hands: extras.spot.hands, ev_bb100: ev, ev_ci: null, bb100: statValue(extras.spot, 'bb100'), norm: null }, false);
    const share = statValue(extras.spot, 'stat_value');
    const profit = statValue(extras.spot, 'ap_bbh');
    const bits = [
      ...(share !== null ? [t('taken {pct}', { pct: pct(share, 1) })] : []),
      ...(profit !== null ? [t('Action Profit {value} bb per decision', { value: signed(profit, 2) })] : []),
    ];
    head.decision = bits.length ? bits.join(' · ') : null;
  }
  return head;
}

// ── answers ─────────────────────────────────────────────────────────────────────────────────

export interface RateBlock {
  /** "they called 45% of your bets" (the head's rate line says it). */
  own: string;
  /** What the big number is of, without it: the row's words ("They check, you bet, they call"). */
  caption: string;
  /** "45%". */
  value: string;
  /** The field's "41%"; null without one (a summed row, none read). */
  field: string | null;
  /** "622 of 1,368". */
  sample: string;
  /** "38% to 52%"; null without an interval. */
  band: string | null;
  thin: boolean;
  /** The field's share of the target's games, for the tooltip. */
  coverage: string | null;
}

/** An answer row's rate against the field, as the panel's block. Null without a rate. */
export function rateBlock(item: Pick<ColumnItem, 'rate' | 'summed' | 'key'> & Partial<Pick<ColumnItem, 'words'>>): RateBlock | null {
  const r = item.rate;
  if (!r) return null;
  const words = rateWords(r, item.key.replace(/\*$/, ''));
  const field: FieldFrequency | null = item.summed ? null : r.field;
  return {
    own: words.own,
    caption: item.words || words.own,
    value: ratePct(r.pct),
    field: field ? ratePct(field.pct) : null,
    sample: t('{hits} of {opps}', { hits: grouped(r.hits), opps: grouped(r.opps) }),
    band: percentBand(r.ci),
    thin: r.opps < RATE_MIN_DECISIONS,
    coverage: field ? pct(field.coverage * 100, 0) : null,
  };
}

// ── bet sizes ───────────────────────────────────────────────────────────────────────────────

/** Buckets under this share of the bets (percent) merge into "Other sizes". Not checked against Hand2Note: chosen. */
export const SMALL_SIZE_SHARE = 5;

/** The merged bucket's id. */
export const OTHER_SIZES = 'other_sizes';

function mergeFrequency(list: readonly (Frequency | null)[]): Frequency | null {
  const known = list.filter((f): f is Frequency => f !== null);
  if (known.length === 0) return null;
  const hits = known.reduce((s, f) => s + f.hits, 0);
  const opps = known.reduce((s, f) => s + f.opps, 0);
  // no interval: the buckets' own are not merged; the reading needs one, so it says nothing
  return { hits, opps, pct: opps > 0 ? (hits / opps) * 100 : null, ci: null };
}

/** Small bets first: a bigger bet needs more folds, so the break-even orders them; without one on every bucket the order stays. */
function smallFirst<T extends Pick<SpotSize, 'required_fold'>>(list: readonly T[]): T[] {
  if (!list.every((s) => s.required_fold !== null)) return [...list];
  return list
    .map((s, i) => ({ s, i }))
    .sort((a, b) => (a.s.required_fold as [number, number])[0] - (b.s.required_fold as [number, number])[0] || a.i - b.i)
    .map(({ s }) => s);
}

/**
 * A line's sizes as Your bet shows them: per unit (a preflop raise has two), small to large, the
 * buckets under `SMALL_SIZE_SHARE` merged into one "Other sizes" row at the end (counts and folds
 * summed, no break-even: it spans different bets); one small bucket alone merges too.
 */
export function mergeSmallSizes(sizes: readonly SpotSize[], min = SMALL_SIZE_SHARE): SpotSize[] {
  return sizesByUnit(sizes).flatMap(({ unit, sizes: list }) => {
    const small = list.filter((s) => s.share !== null && s.share < min);
    if (small.length === 0 || small.length === list.length) return smallFirst(list);
    const kept = smallFirst(list.filter((s) => !small.includes(s)));
    const merged: SpotSize = {
      // a preflop raise's unit stays in the id, so the two units' rows keep apart
      bucket: unit === null ? OTHER_SIZES : `${OTHER_SIZES}_${unit}`,
      label: t('Other sizes'),
      count: small.reduce((s, x) => s + x.count, 0),
      share: small.reduce((s, x) => s + (x.share ?? 0), 0),
      required_fold: null,
      fold: mergeFrequency(small.map((s) => s.fold)),
      field_fold: mergeFrequency(small.map((s) => s.field_fold)),
    };
    return [...kept, merged];
  });
}

/**
 * Whether a size shows the bluff break-even: only where the folds got sit at or under it (the
 * interval under the band, or touching it with the point inside or under the band). A point over
 * the band reads as met, whatever the interval's tail; too thin to say or nothing to compare: no.
 */
export function showBreakEven(size: Pick<SpotSize, 'fold' | 'required_fold'>): boolean {
  const reading = foldReading(size.fold, size.required_fold);
  if (reading === 'below') return true;
  return reading === 'inside' && size.fold?.pct != null && size.required_fold !== null && size.fold.pct <= size.required_fold[1];
}

export interface BetSizeRow {
  bucket: string;
  /** A preflop raise's unit (two lists of the same raises); null postflop. */
  unit: SizeUnit;
  label: string;
  share: string;
  count: string;
  fold: string;
  foldThin: boolean;
  foldTitle: string | null;
  field: string;
  /** "44–52%"; null where it isn't shown. */
  breakEven: string | null;
  /** "close" or "short"; null where the break-even isn't shown. */
  reading: string | null;
}

const foldText = (f: Frequency | null) => (f === null || f.pct === null ? NO_NUMBER : pct(f.pct, 0));

/** One row of Your bet's table. */
export function betSizeRow(size: SpotSize): BetSizeRow {
  const shown = showBreakEven(size);
  const reading = foldReading(size.fold, size.required_fold);
  const band = size.required_fold;
  const merged = size.bucket.startsWith(`${OTHER_SIZES}_`) ? size.bucket.slice(OTHER_SIZES.length + 1) : null;
  return {
    bucket: size.bucket,
    unit: merged === 'prev' || merged === 'bb' ? merged : sizeUnit(size.bucket),
    // the backend's bucket label; "Other sizes" is already ours
    label: merged !== null || size.bucket === OTHER_SIZES ? size.label : st(size.label),
    share: size.share === null ? NO_NUMBER : size.count > 0 && size.share < 0.5 ? `<${pct(1, 0)}` : pct(size.share, 0),
    count: grouped(size.count),
    fold: foldText(size.fold),
    foldThin: size.fold === null || size.fold.opps < 20,
    foldTitle: size.fold ? t('{hits} of {opps}', { hits: grouped(size.fold.hits), opps: grouped(size.fold.opps) }) : null,
    field: foldText(size.field_fold),
    breakEven: shown && band ? t('{lo}–{hi}%', { lo: fixed(band[0], 0), hi: fixed(band[1], 0) }) : null,
    reading: !shown ? null : reading === 'inside' ? t('close') : t('short'),
  };
}

/** A bet line's caption: "everyone folded 42% · field 48%" (whole percent, as the table under it). */
export function betLineCaption(line: Pick<SpotLine, 'hits' | 'opps' | 'pct' | 'field'>): string {
  const own = line.pct === null ? NO_NUMBER : ratePct(line.pct);
  const field = line.field?.pct == null ? null : ratePct(line.field.pct);
  return field ? t('everyone folded {pct} · field {field}', { pct: own, field }) : t('everyone folded {pct}', { pct: own });
}

/** The letters of a bet line's key, for its caption ("x·B"). */
export const betLineLetters = (key: string) => lineLetters(key);
