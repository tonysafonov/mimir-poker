/** Local practice only. Rates and eligibility for the BB report always come from Core. */
import { addDays, differenceInCalendarDays, format, parseISO, startOfMonth, subMonths } from 'date-fns';
import type { SavedSpot } from '@/lib/spots/types';
import type { Step } from '@/lib/reports/types';
import { ALL_CLASSES, RANKS } from '@/lib/reports/range-grid';
import { t } from '@/lib/i18n';
import { SEATS, type Assignment, type Attempt, type Bounds, type Chart, type Decision, type DecisionRef,
  type Exercise, type FixedScope, type Play, type StudyScope, type Weights } from './study';

export const TEMPLATES: Assignment[] = [
  { kind: 'mimir-assignment', version: 1, spot: 'vs_open', position: 'BB', opener: 'BTN', count: 3,
    question: t('What would change your choice?') },
  { kind: 'mimir-assignment', version: 1, spot: 'vs_open', position: 'BB', opener: 'SB', count: 3,
    question: t('How does playing in position affect your choice?') },
  { kind: 'mimir-assignment', version: 1, spot: 'rfi', position: 'BTN', opener: null, count: 5,
    question: t('Which factors would make you open here?') },
];
export const actionName = (a: Play | 'unsure' | 'reraise') =>
  a === 'unsure' ? t('Unsure') : a === 'fold' ? t('Fold') : a === 'call' ? t('Call') : t('Raise');

export function seatLabel(a: Pick<Assignment, 'position' | 'opener'>) {
  return a.opener ? a.position + ' vs ' + a.opener : a.position + ' · RFI';
}

function object(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}
function exact(v: Record<string, unknown>, keys: string[]) {
  return keys.length === Object.keys(v).length && keys.every(k => Object.hasOwn(v, k));
}

const situation = ['spot', 'position', 'opener'];
function validSpot(v: Record<string, unknown>) {
  const seat = SEATS.findIndex(s => s === v.position);
  const open = SEATS.findIndex(s => s === v.opener);
  return seat >= 0 && (v.spot === 'rfi' ? v.position !== 'BB' && v.opener === null
    : v.spot === 'vs_open' && open >= 0 && open < seat);
}

export function isAssignment(v: unknown): v is Assignment {
  return object(v) && exact(v, ['kind', 'version', ...situation, 'count', 'question'])
    && v.kind === 'mimir-assignment' && v.version === 1 && validSpot(v)
    && typeof v.question === 'string' && !!v.question.trim() && v.question.length <= 500
    && typeof v.count === 'number' && Number.isInteger(v.count) && v.count >= 1 && v.count <= 30;
}

function positive(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0;
}
function weights(v: unknown): v is Weights {
  return object(v) && exact(v, ['fold', 'call', 'raise'])
    && Object.values(v).every(n => typeof n === 'number' && n >= 0 && n <= 1)
    && Math.abs(Number(v.fold) + Number(v.call) + Number(v.raise) - 1) < 1e-8;
}
export function invalidCell(v: unknown) {
  if (!object(v) || !object(v.cells)) return undefined;
  return Object.entries(v.cells).find(([k, w]) => !ALL_CLASSES.includes(k) || !weights(w))?.[0];
}

export function isChart(v: unknown): v is Chart {
  return object(v) && exact(v, ['kind', 'version', 'format', 'revision', ...situation,
    'open_bb', 'min_stack_bb', 'max_stack_bb', 'cells'])
    && v.kind === 'mimir-chart' && v.version === 1 && v.format === 'cash_6max' && validSpot(v)
    && typeof v.revision === 'string' && !!v.revision.trim() && v.revision.length <= 64
    && positive(v.min_stack_bb) && positive(v.max_stack_bb) && v.min_stack_bb <= v.max_stack_bb
    && (v.spot === 'rfi' ? v.open_bb === null : positive(v.open_bb) && v.open_bb > 1)
    && object(v.cells) && Object.keys(v.cells).length > 0
    && invalidCell(v) === undefined;
}

export function linkedSpot(e: Exercise, spot?: Pick<SavedSpot, 'id' | 'instance_id'>) {
  return !!e.spot_instance_id && !!spot && e.spot_id === spot.id && e.spot_instance_id === spot.instance_id;
}

export function suggestedAssignment(steps: Step[]): Assignment | null {
  if (steps.some(s => (s.k === 'faced' && (s.street !== 'preflop' || !['unopened', 'open_raise'].includes(s.a)))
    || s.k === 'next' || s.k === 'pot' || (s.k === 'row' && !/^P26[FCR]$/.test(s.key)))) return null;
  const pos = steps.find(s => s.k === 'pos');
  const raiser = steps.find(s => s.k === 'raiser');
  const faced = steps.find(s => s.k === 'faced');
  if (!pos || pos.v.length !== 1 || (raiser && raiser.v.length !== 1)) return null;
  if (steps.some(s => (s.k === 'pos' && (s.v.length !== 1 || s.v[0] !== pos.v[0]))
    || (s.k === 'raiser' && (s.v.length !== 1 || s.v[0] !== raiser?.v[0])))) return null;
  const position = pos.v[0];
  const opener = raiser?.v[0] ?? null;
  const rfi = faced?.street === 'preflop' && faced.a === 'unopened';
  if (!rfi && !opener) return null;
  const source = rfi ? TEMPLATES[2] : opener === 'SB' ? TEMPLATES[1] : TEMPLATES[0];
  const proposed = { ...source, position, opener };
  return isAssignment(proposed) ? proposed : null;
}

export function handClass(cards: Decision['cards']) {
  if (!cards || cards[0] === cards[1] || cards.some(c => !/^[AKQJT2-9][cdhs]$/.test(c))) return null;
  const [a, b] = [...cards].sort((x, y) => RANKS.findIndex(r => r === x[0]) - RANKS.findIndex(r => r === y[0]));
  return a[0] + b[0] + (a[0] === b[0] ? '' : a[1] === b[1] ? 's' : 'o');
}
export function fits(a: Assignment, chart: Chart) {
  return a.position === chart.position && a.opener === chart.opener && a.spot === chart.spot;
}
// Match the server's bb conversion tolerance. Display rounding would merge different bets.
const BB_TOLERANCE = 1e-8;
export function exclusion(d: Decision, a: Assignment, chart: Chart | null) {
  if (d.opener !== a.opener || (chart && !fits(a, chart))) return t('Different position');
  const cls = handClass(d.cards);
  if (!cls) return t('Unknown cards');
  if (!chart) return null;
  if (chart.open_bb !== d.open_bb && (chart.open_bb === null || d.open_bb === null
    || Math.abs(chart.open_bb - d.open_bb) > BB_TOLERANCE)) return t('Different open size');
  const stack = a.spot === 'rfi' ? d.stack_bb : d.effective_stack_bb;
  if (!(stack >= chart.min_stack_bb - BB_TOLERANCE && stack <= chart.max_stack_bb + BB_TOLERANCE)) return t('Outside the stack range');
  const cell = chart.cells[cls];
  if (!cell) return t('Missing chart cell');
  if (cell.raise > 0 && !d.can_raise) return t('Raise unavailable');
  return null;
}
export function coverage(decisions: Decision[], a: Assignment, chart: Chart | null) {
  const reasons = new Map<string, number>();
  const eligible = decisions.filter(d => {
    const reason = exclusion(d, a, chart);
    if (reason) reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
    return !reason;
  });
  return { eligible, reasons };
}

export function draw(decisions: Decision[], n: number, random = Math.random): DecisionRef[] {
  const pool = [...decisions];
  for (let i = 0; i < Math.min(n, pool.length); i++) {
    const j = i + Math.floor(random() * (pool.length - i));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, n).map(({ hand_id, action_index }) => ({ hand_id, action_index }));
}
export const decisionKey = (d: DecisionRef) => d.hand_id + ':' + d.action_index;

export function progress(e: Exercise, attempts: Attempt[]) {
  const history = attempts.filter(a => a.exercise_id === e.id);
  const latest = new Map(history.map(a => [decisionKey(a), a]));
  const pending = e.scope.queue.filter(d => !latest.has(decisionKey(d)));
  const review = e.scope.queue.filter(d => latest.get(decisionKey(d))?.repeat);
  return { pending, review, history, completed: e.scope.queue.length - pending.length };
}

export const day = (d: Date) => format(d, 'yyyy-MM-dd');
export const yesterday = (now: Date) => day(addDays(now, -1));

/** Keep both windows on whole calendar days, even across clock changes. */
export function windows(now: Date, selected?: Bounds) {
  const month = startOfMonth(now);
  if (selected && selected.date_from <= selected.date_to && selected.date_to < day(now)) {
    const start = parseISO(selected.date_from);
    const length = differenceInCalendarDays(parseISO(selected.date_to), start) + 1;
    if (length > 0) return {
      A: { date_from: day(addDays(start, -length)), date_to: yesterday(start) }, B: selected,
    };
  }
  return {
    A: { date_from: day(subMonths(month, 2)), date_to: yesterday(subMonths(month, 1)) },
    B: { date_from: day(subMonths(month, 1)), date_to: yesterday(month) },
  };
}
export function outsideData(bounds: Pick<StudyScope, 'A' | 'B'>, data: Bounds) {
  return [bounds.A, bounds.B].some(p => p.date_to < data.date_from || p.date_from > data.date_to);
}

/** Offer two non-overlapping windows inside the available complete days. Never apply automatically. */
export function availableWindows(data: Bounds, now: Date) {
  const last = data.date_to < day(now) ? data.date_to : yesterday(now);
  const start = parseISO(data.date_from);
  const days = differenceInCalendarDays(parseISO(last), start) + 1;
  if (days < 2) return null;
  const middle = addDays(start, Math.floor(days / 2));
  return {
    A: { date_from: data.date_from, date_to: yesterday(middle) },
    B: { date_from: day(middle), date_to: last },
  };
}

export function validWindows({ A, B }: Pick<StudyScope, 'A' | 'B'>, now: Date) {
  const valid = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(parseISO(s).getTime());
  return [A, B].every(p => valid(p.date_from) && valid(p.date_to) && p.date_from <= p.date_to)
    && A.date_to < B.date_from && B.date_to < day(now);
}
export function scopeOf({ workspace_id, player_id, site_id, stakes, A, B }: StudyScope): StudyScope {
  return { workspace_id, player_id, site_id, stakes, A, B };
}
/** A partial checkpoint day cannot be reproduced by a day-based comparison. */
export function followUp(s: FixedScope, now: Date, startHour = 0): StudyScope | null {
  if (!s.checkpoint_date) return null;
  const after = parseISO(s.checkpoint_date);
  if (!Number.isFinite(after.getTime())) return null;
  const opening = new Date(after);
  opening.setHours(startHour, 0, 0, 0);
  const first = day(addDays(after, after > opening ? 1 : 0));
  const today = addDays(now, now.getHours() < startHour ? -1 : 0);
  const result = { ...scopeOf(s), A: s[s.period], B: { date_from: first, date_to: yesterday(today) } };
  return validWindows(result, today) ? result : null;
}
