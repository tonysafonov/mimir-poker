/**
 * The modern layout's global filter (docs/specs/MODERN-UI.md): one Reports chain shared by every
 * tab. Scope steps (date, stakes, game type, session) say which hands; spot steps (`row`,
 * `next`, `faced`, `betsize`, `line`) and the other plain steps narrow them to a situation. Every
 * tab reads it as a `ReportQuery`; the Stats matrix (General) takes the steps known before the
 * first decision (`MATRIX_KINDS`) and lists the rest as not applied.
 *
 * A comparison (`compare`) and a clean view (`clean`) ride along as their own fields, not as steps:
 * a clean view's stack step would collide with the Stack sizes rows (`pushStep` replaces its own
 * kind), and neither is a situation. Both survive `clearSpot`, `truncateTo` and `withSessionType`.
 *
 * The spot map's `sline` steps (a line on one street) keep an invariant (`settleLines`): one street
 * each, after the anchor (`pot`, or a hand-start `faced`), in street order without a gap from the
 * anchor's first line street. Every edit here keeps it, so the map is never filtered by a line it
 * doesn't show.
 *
 * A session step belongs to Review: it goes on leaving Review or on a load elsewhere, unless a link
 * takes it along or the user keeps it (`kept_session`, `sessionOnArrival`).
 *
 * Pure (no React); tests in tests/modern-filter.test.ts.
 */
import { restoreStrengthStep } from '@/lib/reports/strength-filter';
import { t } from '@/lib/i18n';
import type { ReportQuery, Step, Street, VsKind } from '@/lib/reports/types';
import { boundMs, groupQuickRows, resolvePresets, stepLabel, withoutChipPart, type ChipPart } from '@/lib/reports/steps';
import { statKey } from '@/lib/reports/stat-groups';
import { parseStoredTarget, targetParams } from '@/lib/players/target';
import type { PlayerTarget, SessionType } from '@/lib/players/types';
import { parseSessionType, sessionParam } from '@/lib/session-type';

/** The reported player or alias (lib/players/types.ts). */
export type FilterPlayer = PlayerTarget;

export interface ModernFilter {
  /** Reported player or alias; null = the workspace's active hero. */
  player: FilterPlayer | null;
  /** Cash / Tournament (lib/players/types.ts); absent = the target's most relevant type. */
  session_type?: SessionType;
  steps: Step[];
  /** The baseline of the second column; absent = no comparison. */
  compare?: CompareTarget;
  /** The clean view of each format; absent = none. Only the shown format's part applies. */
  clean?: CleanView;
  /** The start of the session the user keeps on every screen (`sessionKept`); absent = none. */
  kept_session?: string;
  /**
   * A Spots path handed to the other tabs ("Use in other tabs", `setSpotPill`): one removable pill,
   * applied after `steps` on every tab but Spots, whose path is its own (lib/spots/spot-path-state.ts).
   * Absent = none.
   */
  spot?: SpotPill;
}

/** The steps of a spot handed over from the Spots tab, kept apart from the user's own steps. */
export interface SpotPill {
  steps: Step[];
}

/**
 * What the second column shows, always the same situation over other hands: the player's own past
 * (`period`, `previous_period`, `checkpoint`), another target, or the regulars. Not checked against
 * Hand2Note: chosen.
 */
export type CompareTarget =
  | { kind: 'regulars' }
  | { kind: 'period'; from: string; to: string }
  | { kind: 'previous_period' }
  | { kind: 'checkpoint'; id: number }
  | { kind: 'player'; player: PlayerTarget };

/** Clean view of tournament hands: no deep stacks, where play is unlike the rest of the tournament. */
export interface TournamentClean {
  /** Starting stack cap in bb, the cap included (one of `CLEAN_STACK_CHOICES` on screen). */
  max_stack_bb?: number;
}

/** Clean view of cash hands: by who was at the table, without heads-up hands. */
export interface CashClean {
  vs?: VsKind;
  no_hu?: true;
}

/**
 * A view with the hands that distort a stat taken out, per format, because the two formats mean
 * different things by it. Always a visible pill (`cleanPills`), so a number is never silently
 * narrowed. Not checked against Hand2Note: chosen.
 */
export interface CleanView {
  cash?: CashClean;
  tournament?: TournamentClean;
}

/**
 * The stack caps a tournament clean view offers, in bb. Not checked against Hand2Note: chosen from
 * the cuts players read tournaments by. A choice, not one fixed cap: where the deep part of a
 * tournament ends depends on its structure.
 */
export const CLEAN_STACK_CHOICES = [50, 60, 100] as const;

/**
 * Report on another session type (the bar's Cash / Tournament select): the player and the scope
 * steps date, stakes and game type stay; the picked session and the situation go. A session of
 * the old type is not in the new type's list, and its time window would scope the new type's hands to nothing. The
 * comparison and each format's clean view stay.
 */
export function withSessionType(f: ModernFilter, t: SessionType): ModernFilter {
  if (f.session_type === t) return f;
  return unkept(withoutSpotPill({ ...f, session_type: t, steps: f.steps.filter((s) => isScopeStep(s) && s.k !== 'session') }));
}

export const EMPTY_FILTER: ModernFilter = { player: null, steps: [] };

/** Kinds the top bar edits with its own controls (one step each, never a pill). */
export const SCOPE_KINDS = ['date', 'stakes', 'mode', 'session'] as const;
export type ScopeKind = (typeof SCOPE_KINDS)[number];

/** Kinds whose order matters: each moves the hit point (the decision the numbers are about). */
export const SPOT_KINDS = ['row', 'next', 'faced', 'betsize', 'line'] as const;

export function isScopeStep(step: Step): boolean {
  return (SCOPE_KINDS as readonly string[]).includes(step.k);
}

export function isSpotStep(step: Step): boolean {
  return (SPOT_KINDS as readonly string[]).includes(step.k);
}

/** The scope step of a kind, if set. */
export function scopeStep<K extends ScopeKind>(f: ModernFilter, k: K): Extract<Step, { k: K }> | undefined {
  return f.steps.find((s) => s.k === k) as Extract<Step, { k: K }> | undefined;
}

/** Set (or with null, clear) the one step of a scope kind; it keeps its place, new ones go first. */
export function setScope(f: ModernFilter, k: ScopeKind, step: Step | null): ModernFilter {
  const i = f.steps.findIndex((s) => s.k === k);
  if (step === null) return i < 0 ? f : settleKept({ ...f, steps: f.steps.filter((_, j) => j !== i) });
  if (step.k !== k) throw new Error(`setScope: step kind ${step.k} is not ${k}`);
  const steps = i < 0 ? [step, ...f.steps] : f.steps.map((s, j) => (j === i ? step : s));
  return settleKept({ ...f, steps });
}

/** Replace all steps (the filter dialog's Apply). */
export function withSteps(f: ModernFilter, steps: Step[]): ModernFilter {
  return settleKept({ ...f, steps: settleLines(steps) });
}

// ── The session's reach ───────────────────────────────────────────────────────────────────

function unkept(f: ModernFilter): ModernFilter {
  if (f.kept_session === undefined) return f;
  const next = { ...f };
  delete next.kept_session;
  return next;
}

/** A keep holds one session: it goes with that session, and a live session's growing end doesn't change the start. */
function settleKept(f: ModernFilter): ModernFilter {
  return f.kept_session === scopeStep(f, 'session')?.start ? f : unkept(f);
}

/** Whether the picked session stays on every screen until the user removes it. */
export function sessionKept(f: ModernFilter): boolean {
  const session = scopeStep(f, 'session');
  return session !== undefined && f.kept_session === session.start;
}

/** Keep the picked session on every screen, or go back to the Review rule. */
export function setSessionKept(f: ModernFilter, keep: boolean): ModernFilter {
  const session = scopeStep(f, 'session');
  return keep && session ? { ...f, kept_session: session.start } : unkept(f);
}

/** Router state of a link that takes the picked session along (`sessionOnArrival`). */
export const SESSION_LINK = { keep_session: true } as const;

export function carriesSession(state: unknown): boolean {
  return !!state && typeof state === 'object' && (state as { keep_session?: unknown }).keep_session === true;
}

/**
 * The filter on arriving at a screen, or on a load: a session scopes Review, and goes anywhere else
 * unless a link took it along (`carried`) or the user keeps it. A session a Spots or Results row set
 * follows the same rule. So a stored session can't narrow another screen unseen. Not checked against
 * Hand2Note: chosen.
 */
export function sessionOnArrival(f: ModernFilter, arrival: { review: boolean; carried: boolean }): ModernFilter {
  if (arrival.review || arrival.carried || sessionKept(f)) return f;
  return setScope(f, 'session', null);
}

/** Key of the last pill's step (lib/reports/stat-groups statKey): the stat that set it is drawn selected. */
export function lastPillKey(f: ModernFilter): string | null {
  const p = pills(f);
  return p.length ? statKey(p[p.length - 1].step) : null;
}

/** The pills: every step the scope controls don't show, with its index in `steps`. */
export function pills(f: ModernFilter): { step: Step; index: number }[] {
  return f.steps.flatMap((step, index) => (isScopeStep(step) ? [] : [{ step, index }]));
}

/**
 * Add a step (a split row, a stat cell, a range cell). A plain step of a kind that is already
 * there replaces it in place (positions, cells, hand values are one selection each; a hand value
 * per street, a result flag per flag: Went to Showdown and Won Hand both hold, as two Hand2Note
 * pages would); spot steps append, because their order is the line.
 */
export function pushStep(f: ModernFilter, step: Step): ModernFilter {
  if (step.k === 'sline') return { ...f, steps: settleLines(pushLine(f.steps, step)) };
  if (!isSpotStep(step)) {
    const i = f.steps.findIndex((s) => s.k === step.k
      // A Month of Year row still belongs to the selected calendar month, including its year.
      && (step.k !== 'month' || (s.k === 'month' && (s.year === undefined) === (step.year === undefined)))
      && (step.k !== 'hv' || (s.k === 'hv' && s.street === step.street))
      && (step.k !== 'result' || (s.k === 'result' && s.v === step.v)));
    if (i >= 0) return { ...f, steps: settleLines(f.steps.map((s, j) => (j === i ? step : s))) };
  }
  return { ...f, steps: settleLines([...f.steps, step]) };
}

/** Add several steps (a stat cell's chain), skipping ones already there. */
export function pushSteps(f: ModernFilter, steps: readonly Step[]): ModernFilter {
  const key = (s: Step) => JSON.stringify({ ...s, label: undefined });
  const have = new Set(f.steps.map(key));
  return steps.reduce((acc, s) => (have.has(key(s)) ? acc : pushStep(acc, s)), f);
}

/**
 * Remove the step at `index`. Removing a spot step also removes the spot steps after it: they
 * were relative to its hit point and would silently mean something else. Plain steps stay, but
 * for the lines (`settleLines`): removing a street's line removes the later streets' lines, and
 * removing the anchor removes every line.
 */
export function removeStep(f: ModernFilter, index: number): ModernFilter {
  const target = f.steps[index];
  if (!target) return f;
  const cut = isSpotStep(target);
  return { ...f, steps: settleLines(f.steps.filter((s, j) => j !== index && !(cut && j > index && isSpotStep(s)))) };
}

/**
 * The × of one pill of step `index`: an Actions-tab line has a pill per part (Faced, Preflop,
 * Flop, ...; `stepChips`), and removing one keeps the line with the other parts in place (later
 * steps stay). When nothing is left, or for any other pill, the step goes as with `removeStep`.
 */
export function removeStepPart(f: ModernFilter, index: number, part: ChipPart | null): ModernFilter {
  const target = f.steps[index];
  if (!target) return f;
  const next = withoutChipPart(target, part);
  if (!next) return removeStep(f, index);
  return { ...f, steps: settleLines(f.steps.map((s, j) => (j === index ? next : s))) };
}

/** Keep the steps up to and including `index` (a click on a pill: back to that point). */
export function truncateTo(f: ModernFilter, index: number): ModernFilter {
  const keep = new Set(f.steps.map((_, j) => j).filter((j) => j <= index || isScopeStep(f.steps[j])));
  return { ...f, steps: settleLines(f.steps.filter((_, j) => keep.has(j))) };
}

/** Everything but the scope (top bar "Clear"). */
export function clearSpot(f: ModernFilter): ModernFilter {
  return withoutSpotPill({ ...f, steps: f.steps.filter(isScopeStep) });
}

/**
 * Everything that narrows the hands of the shown format: the player, every step and the clean view.
 * "Clear filters" on a screen left with no hands, where a date or a clean view can be the cause and
 * `clearSpot` would change nothing. The comparison stays, and so does the other format's clean view.
 */
export function clearAll(f: ModernFilter, session: SessionType = f.session_type ?? 'cash'): ModernFilter {
  const cleared = cleanPills(f, session).reduce((next, { field }) => setCleanField(next, field, null), f);
  return unkept(withoutSpotPill({ ...cleared, player: null, steps: [] }));
}

/** The scope strip's Reset: as `clearAll`, keeping the player. The session type is kept by both. */
export function resetScope(f: ModernFilter, session: SessionType = f.session_type ?? 'cash'): ModernFilter {
  return { ...clearAll(f, session), player: f.player };
}

/** What a saved spot, a Focus row or a spot file hands over: the situation, and its session type if it has one. */
export interface SpotSituation {
  steps: readonly Step[];
  session_type?: SessionType;
}

/**
 * Open a spot: its situation replaces the current one. The player, the scope, the comparison and
 * the clean view stay; a spot of the other session type switches type first (`withSessionType`).
 * Scope steps in the spot are left out: opening a spot keeps the scope the user has set.
 */
export function applySpot(f: ModernFilter, spot: SpotSituation): ModernFilter {
  const base = clearSpot(spot.session_type ? withSessionType(f, spot.session_type) : f);
  return { ...base, steps: settleLines([...base.steps, ...spot.steps.filter((s) => !isScopeStep(s))]) };
}

// ── Lines (the spot map's line levels) ───────────────────────────────────────────────────

/**
 * The hand-start situations: a preflop `faced` step with one of these is a `start` map node's first
 * step (lib/spots/card.ts `treeAnchor`) and anchors the preflop line.
 */
export const START_FACED: ReadonlySet<string> = new Set([
  'unopened', 'one_limp', 'two_plus_limps', 'posted_blind', 'open_raise', 'open_raise_3bet',
  'raise_and_call', 'raise_and_calls', 'open_raise_allin', 'limp_and_raise', 'open_complete',
]);

export function isStartFaced(step: Step): boolean {
  return step.k === 'faced' && step.street === 'preflop' && START_FACED.has(step.a);
}

type LineStep = Extract<Step, { k: 'sline' }>;

const STREET_ORDER: readonly Street[] = ['preflop', 'flop', 'turn', 'river'];
const streetIndex = (street: Street) => STREET_ORDER.indexOf(street);

/**
 * Where the filter's lines may start, and the streets they may hold, in order: a hand-start `faced`
 * anchors the preflop line only (the `start` view's lines stop there), a `pot` step the flop, turn
 * and river. `index`: the anchor step; null = no anchor, no line. The hand-start `faced` wins, as
 * in `treeAnchor`. Not checked against Hand2Note: our own.
 */
export function lineAnchor(steps: readonly Step[]): { index: number; streets: readonly Street[] } | null {
  const faced = steps.findIndex(isStartFaced);
  if (faced >= 0) return { index: faced, streets: ['preflop'] };
  const pot = steps.findIndex((s) => s.k === 'pot');
  return pot >= 0 ? { index: pot, streets: ['flop', 'turn', 'river'] } : null;
}

/**
 * The steps with the `sline` invariant kept: lines after the anchor, one per street, in street
 * order without a gap from the anchor's first line street. A line that breaks it goes (with no
 * anchor, every line), and so does every later street's: it was read under the one that went.
 * The steps come back as they were when nothing goes.
 */
export function settleLines(steps: readonly Step[]): Step[] {
  if (!steps.some((s) => s.k === 'sline')) return steps as Step[];
  const anchor = lineAnchor(steps);
  const kept = new Set<number>();
  if (anchor) {
    for (const street of anchor.streets) {
      const j = steps.findIndex((s, i) => i > anchor.index && s.k === 'sline' && s.street === street);
      if (j < 0) break;
      kept.add(j);
    }
  }
  const out = steps.filter((s, j) => s.k !== 'sline' || kept.has(j));
  return out.length === steps.length ? (steps as Step[]) : out;
}

/**
 * Push a street's line: it replaces that street's line in place, and the later streets' lines go
 * (they were read under the old one). A new street goes after the line of the street before it, or
 * last. `settleLines` then drops it if the street before it has no line.
 */
function pushLine(steps: readonly Step[], step: LineStep): Step[] {
  const at = streetIndex(step.street);
  const rest = steps.filter((s) => s.k !== 'sline' || streetIndex(s.street) <= at);
  const same = rest.findIndex((s) => s.k === 'sline' && s.street === step.street);
  if (same >= 0) return rest.map((s, j) => (j === same ? step : s));
  let before = -1;
  rest.forEach((s, j) => {
    if (s.k === 'sline' && streetIndex(s.street) < at) before = j;
  });
  return before < 0 ? [...rest, step] : [...rest.slice(0, before + 1), step, ...rest.slice(before + 1)];
}

/** The filter's lines (`sline` steps) in street order. */
export function filterLines(steps: readonly Step[]): LineStep[] {
  return steps
    .filter((s): s is LineStep => s.k === 'sline')
    .sort((a, b) => streetIndex(a.street) - streetIndex(b.street));
}

// ── Clean view ────────────────────────────────────────────────────────────────────────────

/** The fields of a clean view, across both formats. */
export interface CleanFields {
  max_stack_bb: number;
  vs: VsKind;
  no_hu: true;
}
export type CleanField = keyof CleanFields;

const CLEAN_FORMAT: Record<CleanField, SessionType> = { max_stack_bb: 'tournament', vs: 'cash', no_hu: 'cash' };

/** Set (or with null, clear) one field of the clean view; a view left empty is removed, so an unused filter stays as it was. */
export function setCleanField<K extends CleanField>(f: ModernFilter, field: K, value: CleanFields[K] | null): ModernFilter {
  const format = CLEAN_FORMAT[field];
  const part = { ...f.clean?.[format], [field]: value } as Record<string, unknown>;
  if (value === null) delete part[field];
  const clean = { ...f.clean, [format]: part } as CleanView;
  if (Object.keys(part).length === 0) delete clean[format];
  const next = { ...f };
  if (Object.keys(clean).length > 0) next.clean = clean;
  else delete next.clean;
  return next;
}

/** One pill of a clean view: the field its × clears and the step it adds to the chain. */
export interface CleanPill {
  field: CleanField;
  step: Step;
}

/** The clean view of the session type shown, as steps: what `toQuery` adds and the bar shows as pills. */
export function cleanPills(f: ModernFilter, session: SessionType = f.session_type ?? 'cash'): CleanPill[] {
  if (session === 'tournament') {
    const cap = f.clean?.tournament?.max_stack_bb;
    // Cap included: the stack filter's `incl` (a stack of exactly 60 bb is under a 60 bb cap)
    return cap === undefined ? [] : [{ field: 'max_stack_bb', step: { k: 'stack', lo: 0, hi: cap, incl: true, label: t('Stack up to {cap} bb', { cap }) } }];
  }
  const { vs, no_hu: noHeadsUp } = f.clean?.cash ?? {};
  return [
    ...(vs ? [{ field: 'vs' as const, step: { k: 'vs', v: vs } as Step }] : []),
    ...(noHeadsUp ? [{ field: 'no_hu' as const, step: { k: 'nohu' } as Step }] : []),
  ];
}

/**
 * Clean steps first: they are plain steps, and between spot rows they would split a quick-filter
 * group. The spot pill's steps last: a situation handed over from the Spots tab, after the user's own.
 * The user's steps and the pill's keep their lines each against their own anchor (`settleLines`):
 * the pill's lines were read under the pill's `pot` step, so a hand-start `faced` or a line of the
 * user's never drops them, and every query applies the lines the pill shows.
 */
function withCleanSteps(f: ModernFilter, session: SessionType): Step[] {
  const clean = cleanPills(f, session).map((p) => p.step);
  const steps = f.spot ? [...settleLines(f.steps), ...settleLines(f.spot.steps)] : f.steps;
  return clean.length > 0 ? [...clean, ...steps] : steps;
}

// ── The spot pill ("Use in other tabs") ──────────────────────────────────────────────────

/**
 * Hand a Spots path to the other tabs: its steps (scope aside) as the one spot pill, replacing the
 * one there; no steps clears it. Not checked against Hand2Note: our own.
 */
export function setSpotPill(f: ModernFilter, steps: readonly Step[]): ModernFilter {
  const own = steps.filter((s) => !isScopeStep(s));
  return own.length === 0 ? withoutSpotPill(f) : { ...f, spot: { steps: settleLines(own) } };
}

/** The filter without its spot pill: what the Spots tab reads (its path is its own), and the pill's ×. */
export function withoutSpotPill(f: ModernFilter): ModernFilter {
  if (f.spot === undefined) return f;
  const next = { ...f };
  delete next.spot;
  return next;
}

// ── Queries ───────────────────────────────────────────────────────────────────────────────

/**
 * The filter as a Reports query (relative date presets resolved to today's dates), the clean view
 * included. `session`: the type shown (the filter's pick, else the target's most relevant one;
 * resolved by the caller). The filter is one page (the filter dialog edits all of it), so its
 * quick filters are one group (`groupQuickRows`; only consecutive rows group, a row pushed after
 * another spot step stays its own).
 */
export function toQuery(f: ModernFilter, workspaceId: number, now: Date = new Date(), session: SessionType = f.session_type ?? 'cash', dayStart?: number): ReportQuery {
  return { workspace_id: workspaceId, ...targetParams(f.player), ...sessionParam(session), chain: resolvePresets(groupQuickRows(withCleanSteps(f, session), 1), now, dayStart) };
}

const DAY_MS = 86_400_000;
const isDay = (bound: string) => bound.length === 10;

const msBound = (ms: number, day: boolean) => new Date(ms).toISOString().slice(0, day ? 10 : 19);
const localMs = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds());

/**
 * The window of the same length right before a date step's: whole days stay whole days (days are
 * inclusive), exact times stay exact, and an open end counts up to `now`. Null when the step has
 * no start, or is Last Session (no dates here). Not checked against Hand2Note: chosen.
 */
function previousPeriod(step: Extract<Step, { k: 'date' }>, now: Date): Extract<Step, { k: 'date' }> | null {
  const { from, to, last_session: lastSession } = step;
  if (!from || lastSession) return null;
  const start = boundMs(from);
  const end = to ? boundMs(to) + (isDay(to) ? DAY_MS : 0) : localMs(now);
  const length = end - start;
  if (!Number.isFinite(length) || length <= 0) return null;
  if (to && isDay(from) && isDay(to)) return { k: 'date', from: msBound(start - length, true), to: msBound(start - DAY_MS, true) };
  return { k: 'date', from: msBound(start - length, false), to: msBound(start, false) };
}

/** A checkpoint as `compareQuery` reads it (lib/api.ts `Checkpoint`). */
export interface CheckpointRef {
  id: number;
  /** The moment, read as a local time: its first 19 characters are an exact date bound. */
  checkpoint_at: string;
}

/**
 * The second column's query: the same situation and clean view over other hands. Null = this
 * comparison does not apply, and the control says why:
 * - `previous_period` without a start date, under Last Session, or with a session picked (a
 *   session has no window of the same length before it);
 * - `checkpoint` that no longer exists;
 * - `regulars`: no report target reads them yet.
 * `period` and `checkpoint` replace the date and the picked session. `checkpoint` shows the hands
 * before it, from the filter's own start date: the first column stays the filter as set. A filter
 * that starts at or after the checkpoint has no such window, so the baseline is every hand before
 * it (the "since X, compared with before X" pairing). Not checked against Hand2Note: chosen.
 * `player` keeps the whole chain; a player without hands of this type gets an empty column.
 */
export function compareQuery(
  f: ModernFilter,
  c: CompareTarget,
  workspaceId: number,
  now: Date = new Date(),
  session: SessionType = f.session_type ?? 'cash',
  checkpoints: readonly CheckpointRef[] = [],
): ReportQuery | null {
  const base = toQuery(f, workspaceId, now, session);
  const date = base.chain.find((s): s is Extract<Step, { k: 'date' }> => s.k === 'date');
  const over = (period: Step): ReportQuery => ({
    ...base, chain: [period, ...base.chain.filter((s) => s.k !== 'date' && s.k !== 'session')],
  });
  switch (c.kind) {
    case 'regulars': return null;
    case 'player': return { workspace_id: workspaceId, ...targetParams(c.player), ...sessionParam(session), chain: base.chain };
    case 'period': return over({ k: 'date', from: c.from, to: c.to });
    case 'previous_period': {
      const previous = date && !scopeStep(f, 'session') ? previousPeriod(date, now) : null;
      return previous && over(previous);
    }
    case 'checkpoint': {
      const point = checkpoints.find((p) => p.id === c.id);
      if (!point) return null;
      const to = point.checkpoint_at.slice(0, 19);
      const from = date?.last_session ? undefined : date?.from;
      return over({ k: 'date', ...(from && boundMs(from) < boundMs(to) ? { from } : {}), to });
    }
  }
}

// ── The General matrix ────────────────────────────────────────────────────────────────────

/**
 * The kinds the General matrix applies: the scope and the steps known before the player's first
 * decision, so every cell is the same count over fewer hands. Steps decided during or after the
 * hand stay out, because they select on how it went, and so do spot steps: they have a hit point
 * and the matrix cells don't. Mirrors the backend's list (general_filters.py), which takes a
 * session as the date range `matrixChain` turns it into.
 */
export const MATRIX_KINDS = [
  'date', 'stakes', 'mode', 'session', 'pos', 'stack', 'tsize', 'room', 'hour', 'dow', 'month', 'year', 'game', 'table', 'tourn', 'with',
  'nohu', 'bounty', 'vs',
] as const satisfies readonly Step['k'][];

export function isMatrixStep(step: Step): boolean {
  return (MATRIX_KINDS as readonly string[]).includes(step.k);
}

/**
 * The part of the filter the General matrix takes, the clean view included. A session becomes its
 * exact date range (datetime bounds). Other steps are left out and listed by `matrixIgnored`.
 */
export function matrixChain(f: ModernFilter, now: Date = new Date(), session: SessionType = f.session_type ?? 'cash'): Step[] {
  return resolvePresets(withCleanSteps(f, session), now).flatMap((s): Step[] => {
    if (s.k === 'session') return [{ k: 'date', from: s.start, to: s.end, label: s.label }];
    return isMatrixStep(s) ? [s] : [];
  });
}

/** Steps the General matrix can't apply, clean view included: the screen names them, so none is dropped silently. */
export function matrixIgnored(f: ModernFilter, session: SessionType = f.session_type ?? 'cash'): Step[] {
  return withCleanSteps(f, session).filter((s) => !isMatrixStep(s));
}

/**
 * Whether the matrix applies more than the scope. Such numbers have no Hand2Note reference (the
 * matrix was only matched over a whole scope), and the screen says so.
 */
export function matrixNarrowed(f: ModernFilter, session: SessionType = f.session_type ?? 'cash'): boolean {
  return withCleanSteps(f, session).some((s) => isMatrixStep(s) && !isScopeStep(s));
}

// ── Pill text ─────────────────────────────────────────────────────────────────────────────

export { stepLabel as pillLabel };

// ── Persistence (localStorage per workspace, `?f=` links) ────────────────────────────────────

export function storageKey(workspaceId: number): string {
  return `ohm.modern.filter.${workspaceId}`;
}

/** A stored comparison; undefined when malformed. */
function parseCompare(v: unknown): CompareTarget | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const c = v as Record<string, unknown>;
  switch (c.kind) {
    case 'regulars': return { kind: 'regulars' };
    case 'previous_period': return { kind: 'previous_period' };
    case 'period': return typeof c.from === 'string' && typeof c.to === 'string' && c.from && c.to ? { kind: 'period', from: c.from, to: c.to } : undefined;
    case 'checkpoint': return Number.isInteger(c.id) ? { kind: 'checkpoint', id: c.id as number } : undefined;
    case 'player': {
      const player = parseStoredTarget(c.player);
      return player ? { kind: 'player', player } : undefined;
    }
    default: return undefined;
  }
}

/** A stored clean view: only the fields that hold a valid value; undefined when none does. */
function parseClean(v: unknown): CleanView | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const { cash, tournament } = v as { cash?: Record<string, unknown>; tournament?: Record<string, unknown> };
  const cap = tournament?.max_stack_bb;
  const vs = cash?.vs;
  const out: CleanView = {};
  if (typeof cap === 'number' && Number.isFinite(cap) && cap > 0) out.tournament = { max_stack_bb: cap };
  const part: CashClean = { ...(vs === 'regs' || vs === 'fish' ? { vs } : {}), ...(cash?.no_hu === true ? { no_hu: true as const } : {}) };
  if (Object.keys(part).length > 0) out.cash = part;
  return Object.keys(out).length > 0 ? out : undefined;
}

/** A stored or linked filter (older ones have no `compare` or `clean`); anything malformed is the empty filter. */
export function parseFilter(raw: string | null | undefined): ModernFilter {
  if (!raw) return EMPTY_FILTER;
  try {
    const v = JSON.parse(raw) as Partial<ModernFilter>;
    const steps = Array.isArray(v.steps) ? v.steps.filter((s): s is Step => !!s && typeof s === 'object' && typeof (s as Step).k === 'string') : [];
    // A player or an alias; filters stored before aliases hold {id, username, site} (site may be missing)
    const p = v.player as unknown;
    const legacy = p && typeof p === 'object' && !('kind' in p) ? { ...(p as object), site: String((p as { site?: unknown }).site ?? '') } : p;
    const session = parseSessionType(v.session_type);
    const compare = parseCompare(v.compare);
    const clean = parseClean(v.clean);
    const kept = typeof v.kept_session === 'string' ? { kept_session: v.kept_session } : {};
    const pill = Array.isArray(v.spot?.steps) ? v.spot.steps.filter((s): s is Step => !!s && typeof s === 'object' && typeof (s as Step).k === 'string' && !isScopeStep(s as Step)) : [];
    const spot = pill.length > 0 ? { spot: { steps: settleLines(pill.map(restoreStrengthStep)) } } : {};
    return settleKept({ player: parseStoredTarget(legacy), ...(session ? { session_type: session } : {}), steps: settleLines(steps.map(restoreStrengthStep)), ...(compare ? { compare } : {}), ...(clean ? { clean } : {}), ...kept, ...spot });
  } catch {
    return EMPTY_FILTER;
  }
}

export function serializeFilter(f: ModernFilter): string {
  return JSON.stringify(f);
}
