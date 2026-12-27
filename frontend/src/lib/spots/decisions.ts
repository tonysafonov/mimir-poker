/**
 * A spot's decisions and the answers to them in our own words (the Spots card, docs/specs/MODERN-UI.md
 * "Spots"). The rows are the Next Actions and Faced Next split rows (POST /api/reports/split) and a
 * tree node's lines (POST /api/reports/spot-lines); only names, grouping and order are ours. Keys,
 * steps and numbers stay as the endpoints send them: a row's step is the backend's, with our name
 * as its label (the label is never compared, `sameStep`).
 *
 * The backend names a row the way Hand2Note's report shows it: a named spot when it has one ("3-Bet",
 * "Continuation Bet"), else "<action>, <Street>" ("Fold vs. Raise, Preflop"). Named spots are stat
 * names and stay; the generic ones are told here as "<street>, <what he faced>: <decision>".
 *
 * Pure; tests in tests/spots-card.test.ts.
 */
import { st, t } from '@/lib/i18n';
import { LINE_MIN_SAMPLE, fieldView, type FieldView } from '@/lib/focus/lines';
import type { FieldFrequency, SpotLine, SpotSize } from '@/lib/focus/types';
import { bb100, grouped, moneyTone, pct, signed, toneClass, type MoneyTone } from '@/lib/format';
import type { FacedAction, NextAction, SplitRow, Step, Street } from '@/lib/reports/types';

/** What the player answered at a decision. `call` preflop is a limp in front; postflop his own bet or raise was called. */
export type Facing = 'raise' | 'bet' | 'call' | 'limp' | 'none' | 'paidLimp' | 'bbLimp' | 'bbComplete';
export type Verb = 'fold' | 'check' | 'call' | 'bet' | 'raise';

const STREETS: readonly Street[] = ['preflop', 'flop', 'turn', 'river'];

const STREET_NAMES: Record<Street, string> = { preflop: t('Preflop'), flop: t('Flop'), turn: t('Turn'), river: t('River') };

/** The backend's street captions, for telling a generic caption from a named one (never shown). */
const STREET_CAPTIONS: Record<Street, string> = { preflop: 'Preflop', flop: 'Flop', turn: 'Turn', river: 'River' };

export function streetName(street: Street): string {
  return STREET_NAMES[street];
}

const NEXT_PARTS: Record<NextAction, { facing: Facing; verb: Verb }> = {
  fold_vs_raise: { facing: 'raise', verb: 'fold' },
  call_vs_raise: { facing: 'raise', verb: 'call' },
  raise_vs_raise: { facing: 'raise', verb: 'raise' },
  fold_vs_bet: { facing: 'bet', verb: 'fold' },
  call_vs_bet: { facing: 'bet', verb: 'call' },
  raise_vs_bet: { facing: 'bet', verb: 'raise' },
  fold_vs_limp: { facing: 'paidLimp', verb: 'fold' },
  call_vs_limp: { facing: 'paidLimp', verb: 'call' },
  raise_vs_limp: { facing: 'paidLimp', verb: 'raise' },
  check_vs_bb_limp: { facing: 'bbLimp', verb: 'check' },
  raise_vs_bb_limp: { facing: 'bbLimp', verb: 'raise' },
  check_vs_sb_complete: { facing: 'bbComplete', verb: 'check' },
  raise_vs_sb_complete: { facing: 'bbComplete', verb: 'raise' },
  fold_vs_call: { facing: 'call', verb: 'fold' },
  call_vs_call: { facing: 'call', verb: 'call' },
  raise_vs_call: { facing: 'call', verb: 'raise' },
  check_vs_call: { facing: 'call', verb: 'check' },
  bet_vs_call: { facing: 'call', verb: 'bet' },
  check: { facing: 'none', verb: 'check' },
  bet: { facing: 'none', verb: 'bet' },
  fold: { facing: 'none', verb: 'fold' },
  call: { facing: 'none', verb: 'call' },
  raise: { facing: 'none', verb: 'raise' },
  limp_fold: { facing: 'limp', verb: 'fold' },
  limp_call: { facing: 'limp', verb: 'call' },
  limp_raise: { facing: 'limp', verb: 'raise' },
};

/** A Next Actions key split into what was faced and what was done. */
export function nextParts(a: NextAction): { facing: Facing; verb: Verb } {
  return NEXT_PARTS[a];
}

/** The backend's generic captions of the Next Actions keys (app/reports/spots.py NEXT_CAPTIONS). */
const NEXT_GENERIC: Record<NextAction, string> = {
  fold_vs_raise: 'Fold vs. Raise', call_vs_raise: 'Call vs. Raise', raise_vs_raise: 'Raise vs. Raise',
  fold_vs_bet: 'Fold vs. Bet', call_vs_bet: 'Call vs. Bet', raise_vs_bet: 'Raise vs. Bet',
  fold_vs_limp: 'Facing Limp · Fold', call_vs_limp: 'Facing Limp · Call', raise_vs_limp: 'Facing Limp · Raise',
  check_vs_bb_limp: 'BB vs Limp · Check', raise_vs_bb_limp: 'BB vs Limp · Raise',
  check_vs_sb_complete: 'BB vs SB Complete · Check', raise_vs_sb_complete: 'BB vs SB Complete · Raise',
  fold_vs_call: 'Fold vs. Call', call_vs_call: 'Call vs. Call', raise_vs_call: 'Raise vs. Call',
  check_vs_call: 'Check vs. Call', bet_vs_call: 'Bet vs. Call',
  check: 'Check', bet: 'Bet', fold: 'Fold', call: 'Call', raise: 'Raise',
  limp_fold: 'Limp Fold', limp_call: 'Limp Call', limp_raise: 'Limp Raise',
};

/** The same for the Faced Next keys after a hit (FACED_CAPTIONS; an unnamed raise reads "Villain Raises"). */
const FACED_GENERIC: Partial<Record<FacedAction, string>> = {
  all_fold: 'All Villains Fold', villain_bet: 'Villain Bet', villain_raise: 'Villain Raises',
  villain_squeeze: 'Villain Squeeze', villains_check: 'Villains Check',
  one_call: 'One Villain Call', two_calls: 'Two Villains Call', three_calls: 'Three Villains Call',
  four_plus_calls: 'At Least Four Villains Call', villain_3bet: 'Villain 3-Bet',
  villain_open_4bet: 'Villain Open 4-Bet', villain_limp_call: 'Villain Limp-Call',
  villain_limp_raise: 'Villain Limp-Raise', villain_open_call: 'Villain Open Call',
};

const VERB_NAMES: Record<Verb, string> = {
  fold: t('Fold'), check: t('Check'), call: t('Call'), bet: t('Bet'), raise: t('Raise'),
};

/** What the opponents did, as a row name. */
const ANSWER_NAMES: Partial<Record<FacedAction, string>> = {
  all_fold: t('Everyone folds'),
  villain_bet: t('An opponent bets'),
  villain_raise: t('An opponent raises'),
  villain_squeeze: t('An opponent squeezes'),
  villains_check: t('Opponents check'),
  one_call: t('One opponent calls'),
  two_calls: t('Two opponents call'),
  three_calls: t('Three opponents call'),
  four_plus_calls: t('Four or more call'),
  villain_3bet: t('An opponent 3-bets'),
  villain_open_4bet: t('An opponent 4-bets'),
  villain_limp_call: t('An opponent limp-calls'),
  villain_limp_raise: t('An opponent limp-raises'),
  villain_open_call: t('An opponent calls the open'),
};

/** "Fold" -> "fold", for a name inside a phrase. Abbreviations ("3-Bet") keep their case. */
function lowerFirst(s: string): string {
  return s.length > 1 && s[1] === s[1].toUpperCase() && /[A-ZА-ЯЁ]/.test(s[1]) ? s : s.charAt(0).toLowerCase() + s.slice(1);
}

/** What stood in front of a decision, as the first half of its name ("Preflop, facing a raise"). */
export function facingTitle(street: Street, facing: Facing): string {
  const name = STREET_NAMES[street];
  switch (facing) {
    case 'raise': return t('{street}, facing a raise', { street: name });
    case 'bet': return t('{street}, facing a bet', { street: name });
    case 'call': return street === 'preflop' ? t('Preflop, facing a limp') : t('{street}, after being called', { street: name });
    case 'paidLimp': return t('Facing Limp');
    case 'bbLimp': return t('BB vs Limp');
    case 'bbComplete': return t('BB vs SB Complete');
    case 'limp': return t('Preflop, after your limp');
    default: return t('{street}, next decision', { street: name });
  }
}

export function verbName(verb: Verb): string {
  return VERB_NAMES[verb];
}

/** True when the backend sent the generic caption of this step: "<action>, <Street>" (limps without a street). */
export function isGenericCaption(step: Step, caption: string): boolean {
  if (step.k === 'next') {
    const base = NEXT_GENERIC[step.a];
    return caption === base || caption === `${base}, ${STREET_CAPTIONS[step.street]}`;
  }
  if (step.k === 'faced') {
    const base = FACED_GENERIC[step.a];
    return base !== undefined && (caption === base || caption === `${base}, ${STREET_CAPTIONS[step.street]}`);
  }
  return false;
}

/**
 * Our name of a Next Actions or Faced Next step ("Preflop, facing a raise: fold", "Flop: everyone
 * folds"); null for any other step and for the hand-start situations, which keep the tree's names.
 */
export function ourStepName(step: Step): string | null {
  if (step.k === 'next') {
    const { facing, verb } = NEXT_PARTS[step.a];
    // Nothing to name in front: the street says enough ("Turn: check")
    const context = facing === 'none' ? STREET_NAMES[step.street] : facingTitle(step.street, facing);
    return t('{context}: {decision}', { context, decision: lowerFirst(VERB_NAMES[verb]) });
  }
  if (step.k === 'faced') {
    const answer = ANSWER_NAMES[step.a];
    return answer === undefined ? null : t('{context}: {decision}', { context: STREET_NAMES[step.street], decision: lowerFirst(answer) });
  }
  return null;
}

/**
 * The name a split row shows and its step carries into the filter: ours where the backend's is
 * generic, else the backend's (a named spot, a hand-start situation, any other split), translated.
 */
export function rowName(row: Pick<SplitRow, 'caption' | 'filter'>): string {
  if (isGenericCaption(row.filter, row.caption)) return ourStepName(row.filter) ?? st(row.caption);
  return st(row.caption);
}

/** The row's step with the row's name as its label (the filter's path shows it). */
export function namedStep(row: Pick<SplitRow, 'caption' | 'filter'>): Step {
  return { ...row.filter, label: rowName(row) };
}

/**
 * The label a step shows in a path: ours for a generic Next Actions / Faced Next step (a stored
 * chain still carrying the backend's label included), else its own.
 */
export function pathLabel(step: Step, fallback: (s: Step) => string): string {
  if ((step.k === 'next' || step.k === 'faced') && (!step.label || isGenericCaption(step, step.label))) {
    return ourStepName(step) ?? fallback(step);
  }
  return fallback(step);
}

// ── decisions ─────────────────────────────────────────────────────────────────────────────────

/** One decision of the player: a Next Actions row, a tree line, or both joined. */
export interface DecisionRow {
  /** The split row's key, or `line:<key>` for a line on its own. */
  key: string;
  verb: Verb | null;
  /** The row's name in its group: the decision ("Fold"), or a line's name. */
  name: string;
  /** The stat name the backend gives this decision ("3-Bet"); null when it has none. */
  named: string | null;
  /** Pushed on a click: one level deeper. Null = no step says this decision alone. */
  step: Step | null;
  /** Decisions taken. */
  hands: number;
  /** Decisions possible; null = not known. */
  opps: number | null;
  /** How often, 0-100; null without a sample. */
  share: number | null;
  /** Action Profit, bb per decision (`ap_bbh`); null = not read here. */
  profit: number | null;
  /** All-in adjusted win rate of the hands that took it; null = none. */
  ev: number | null;
  /** Other players in the same spot and games (a tree line's field). */
  field: FieldFrequency | null;
  sized: SpotLine['sized'];
  sizes: SpotSize[];
}

export interface DecisionGroup {
  /** `<street>:<facing>`, or `lines` for a tree node's own lines. */
  key: string;
  street: Street;
  facing: Facing | null;
  title: string;
  rows: DecisionRow[];
  /** Rows of the group with no decision taken, left out. */
  empty: number;
}

const value = (row: SplitRow, id: string): number | null => {
  const v = row.values[id];
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
};

function decisionRow(row: SplitRow): DecisionRow | null {
  if (row.filter.k !== 'next') return null;
  const { verb } = NEXT_PARTS[row.filter.a];
  const generic = isGenericCaption(row.filter, row.caption);
  return {
    key: row.key,
    verb,
    name: VERB_NAMES[verb],
    named: generic ? null : st(row.caption),
    step: namedStep(row),
    hands: value(row, 'hands') ?? 0,
    opps: value(row, 'opps'),
    share: value(row, 'stat_value'),
    profit: value(row, 'ap_bbh'),
    ev: value(row, 'ev_bb100'),
    field: null,
    sized: null,
    sizes: [],
  };
}

/**
 * Next Actions rows as decision groups: one per street and what was faced, in the order the
 * backend sends them (street by street). The rows of a group answer one situation, so their shares
 * are of the same chances. Rows nobody took are left out and counted.
 */
export function decisionGroups(rows: readonly SplitRow[]): DecisionGroup[] {
  const groups = new Map<string, DecisionGroup>();
  for (const row of rows) {
    const decision = decisionRow(row);
    if (!decision || row.filter.k !== 'next') continue;
    const { street } = row.filter;
    const { facing } = NEXT_PARTS[row.filter.a];
    const key = `${street}:${facing}`;
    let group = groups.get(key);
    if (!group) {
      group = { key, street, facing, title: facingTitle(street, facing), rows: [], empty: 0 };
      groups.set(key, group);
    }
    if (decision.hands > 0) group.rows.push(decision);
    else group.empty += 1;
  }
  const order = (g: DecisionGroup) => STREETS.indexOf(g.street);
  return [...groups.values()].filter((g) => g.rows.length > 0 || g.empty > 0).sort((a, b) => order(a) - order(b));
}

const LINE_VERBS: ReadonlySet<string> = new Set<Verb>(['fold', 'check', 'call', 'bet', 'raise']);

function lineRow(line: SpotLine): DecisionRow {
  const verb = LINE_VERBS.has(line.key) ? (line.key as Verb) : null;
  return {
    key: `line:${line.key}`,
    verb,
    name: verb ? VERB_NAMES[verb] : st(line.label),
    named: null,
    step: null,
    hands: line.hits,
    opps: line.opps,
    share: line.pct,
    profit: null,
    ev: null,
    field: line.field,
    sized: line.sized,
    sizes: line.sizes,
  };
}

/** A decision group's chances: its rows' opportunities (they share them), else the decisions taken. */
export function groupChances(group: Pick<DecisionGroup, 'rows'>): number {
  const opps = Math.max(0, ...group.rows.map((r) => r.opps ?? 0));
  return opps > 0 ? opps : group.rows.reduce((sum, r) => sum + r.hands, 0);
}

export interface OwnDecision {
  /** The spot's own decision; null when nothing says it. */
  own: DecisionGroup | null;
  /** True when the money of `own` comes from Next Actions rows (profit, EV, a step per row). */
  priced: boolean;
  /** The decisions after it, for "Where it leads". */
  later: DecisionGroup[];
}

/**
 * What the player does at this spot. A tree node's lines say it with the field beside them; where
 * the next Next Actions group is the same decision (the hand-start rows that end on an opponent's
 * action: Open Raise, ...) the two are one group, the lines adding the field and the sizes, the rows
 * the money and the step. Where the node's hit is his own first action (Unopened, Posted Blind) the
 * Next Actions rows are the decisions after it, so the lines stand alone. Without a node (`lines`
 * null), the Next Actions group with the most chances (`groupChances`) is the decision, unless the
 * spot is his own action (`ownAction`): then the spot is the decision, and every group comes after it.
 */
export function ownDecision(groups: readonly DecisionGroup[], lines: readonly SpotLine[] | null, ownAction = false): OwnDecision {
  // At a spot that is his own action the head says the decision; what he decides next follows
  if (lines === null && ownAction) return { own: null, priced: false, later: [...groups] };
  if (lines === null) {
    // The decision with the most chances, not the first by street: a rare branch (a limp, two
    // hands) sorted first must not stand for the spot. Ties keep the earlier group.
    const own = groups.reduce<DecisionGroup | null>((best, g) => (best === null || groupChances(g) > groupChances(best) ? g : best), null);
    return { own, priced: own !== null, later: groups.filter((g) => g !== own) };
  }
  if (lines.length === 0) return { own: null, priced: false, later: [...groups] };
  const verbsOnly = lines.every((l) => LINE_VERBS.has(l.key));
  const street = lines[0].street;
  const same = verbsOnly ? groups.find((g) => g.street === street && g.facing === 'none') : undefined;
  if (same) {
    const rows = same.rows.map((row) => {
      const line = lines.find((l) => l.key === row.verb);
      return line ? { ...row, field: line.field, sized: line.sized, sizes: line.sizes } : row;
    });
    // A line with no row (taken by nobody here) still shows its share and the field's
    const extra = lines.filter((l) => !same.rows.some((r) => r.verb === l.key) && l.hits > 0).map(lineRow);
    const title = t('{street}, first decision', { street: STREET_NAMES[street] });
    return { own: { ...same, title, rows: [...rows, ...extra] }, priced: true, later: groups.filter((g) => g !== same) };
  }
  const own: DecisionGroup = {
    key: 'lines',
    street,
    facing: null,
    title: verbsOnly ? t('{street}, first decision', { street: STREET_NAMES[street] }) : t('Lines in this pot'),
    rows: lines.map(lineRow),
    empty: 0,
  };
  return { own, priced: false, later: [...groups] };
}

// ── answers ───────────────────────────────────────────────────────────────────────────────────

/** One answer of the opponents to the player's action (a Faced Next row). */
export interface AnswerRow {
  key: string;
  name: string;
  /** The stat name the backend gives it ("Villain 3-Bet"); null when it has none. */
  named: string | null;
  step: Step;
  hands: number;
  /** Hands where it could happen; null = not known. */
  opps: number | null;
  /** How often, 0-100. */
  share: number | null;
  ev: number | null;
}

export interface AnswerGroup {
  street: Street;
  title: string;
  rows: AnswerRow[];
  empty: number;
}

/**
 * Faced Next rows by street. A later street's rows follow one of the earlier answers (Villains
 * Check on the turn after one call on the flop), so their chances are that answer's hands.
 */
export function answerGroups(rows: readonly SplitRow[]): AnswerGroup[] {
  const groups = new Map<Street, AnswerGroup>();
  for (const row of rows) {
    if (row.filter.k !== 'faced') continue;
    const { street } = row.filter;
    let group = groups.get(street);
    if (!group) {
      group = { street, title: STREET_NAMES[street], rows: [], empty: 0 };
      groups.set(street, group);
    }
    const hands = value(row, 'hands') ?? 0;
    if (hands <= 0) {
      group.empty += 1;
      continue;
    }
    const generic = isGenericCaption(row.filter, row.caption);
    const answer = ANSWER_NAMES[row.filter.a];
    group.rows.push({
      key: row.key,
      name: generic && answer ? answer : st(row.caption),
      named: generic ? null : st(row.caption),
      step: namedStep(row),
      hands,
      opps: value(row, 'opps'),
      share: value(row, 'stat_value'),
      ev: value(row, 'ev_bb100'),
    });
  }
  return [...groups.values()].sort((a, b) => STREETS.indexOf(a.street) - STREETS.indexOf(b.street));
}

// ── as text ───────────────────────────────────────────────────────────────────────────────────

/** `subtle`: a thin sample or no value, drawn in the lowest text level; else a money tone. */
export type DecisionTone = MoneyTone | 'subtle';

export interface DecisionRowView {
  /** "44.6%"; "--" without a sample. */
  share: string;
  /** Bar width, 0-100. */
  bar: number;
  /** "1,415 of 1,885", or the hands alone when the chances aren't known. */
  sample: string;
  thin: boolean;
  field: FieldView | null;
  /** The field's place on the bar, 0-100; null = none. */
  fieldMark: number | null;
  /** Action Profit, bb per decision, "+7.19"; null = not read here. */
  profit: string | null;
  profitTone: DecisionTone;
  ev: string;
  evTone: DecisionTone;
}

const clampPct = (v: number) => Math.max(0, Math.min(100, v));

/** The text colour class of a tone. */
export function toneText(tone: DecisionTone): string {
  return tone === 'subtle' ? 'text-subtle-foreground' : toneClass(tone);
}

/** A missing number in the decision table. */
export const NO_VALUE = '—';

export function decisionRowView(row: DecisionRow): DecisionRowView {
  const thin = (row.opps ?? row.hands) < LINE_MIN_SAMPLE;
  const field = fieldView(row.field);
  return {
    share: row.share === null ? NO_VALUE : pct(row.share, 1),
    bar: row.share === null ? 0 : clampPct(row.share),
    sample: row.opps === null ? grouped(row.hands) : t('{hits} of {opps}', { hits: grouped(row.hands), opps: grouped(row.opps) }),
    thin,
    field,
    fieldMark: row.field?.pct == null ? null : clampPct(row.field.pct),
    profit: row.profit === null ? null : signed(row.profit, 2),
    profitTone: row.profit === null || thin ? 'subtle' : moneyTone(row.profit, 2),
    // signed, one decimal: as the panel's head writes bb/100
    ev: row.ev === null ? NO_VALUE : signed(row.ev, 1),
    evTone: row.ev === null || thin ? 'subtle' : moneyTone(row.ev, 2),
  };
}

export interface AnswerRowView {
  share: string;
  sample: string;
  thin: boolean;
  ev: string;
  evTone: DecisionTone;
}

export function answerRowView(row: AnswerRow): AnswerRowView {
  const thin = row.hands < LINE_MIN_SAMPLE;
  return {
    share: row.share === null ? '--' : pct(row.share, 1),
    sample: row.opps === null ? grouped(row.hands) : t('{hits} of {opps}', { hits: grouped(row.hands), opps: grouped(row.opps) }),
    thin,
    ev: row.ev === null ? '--' : bb100(row.ev),
    evTone: row.ev === null || thin ? 'subtle' : moneyTone(row.ev, 2),
  };
}
