/**
 * Spots tab model (docs/specs/MODERN-UI.md): which breakdowns it offers, the stored choice, and
 * how a breakdown row narrows the global filter. Pure apart from the localStorage helpers.
 */
import { t } from '@/lib/i18n';
import { stackLabel } from '@/lib/reports/steps';
import { namedStep } from '@/lib/spots/decisions';
import type { ReportQuery, SpotKind, SplitRow, SplitType, Step } from '@/lib/reports/types';

export interface SpotSplit {
  type: SplitType;
  label: string;
  hint: string;
}

/**
 * The breakdowns the Spots page offers on its Breakdowns tab (grouped there by
 * `BREAKDOWN_GROUPS`, lib/spots/card.ts). Players / Tables stay out (they belong to Review / Opponents);
 * the time breakdowns (hour, day of week, month of year, month, year) belong to Results
 * (lib/results/breakdown.ts): a stored pick of one of them falls back to the default here.
 */
export const SPOT_SPLITS: readonly SpotSplit[] = [
  { type: 'next_actions', label: t('Next Actions'), hint: t("Your next decision after this spot") },
  { type: 'faced_next', label: t('Faced Next'), hint: t('What the opponents did after your action') },
  { type: 'bet_sizing', label: t('Bet Sizing'), hint: t('Size of your bet or raise') },
  { type: 'positions', label: t('Positions'), hint: t("Hero's position") },
  { type: 'results', label: t('Stakes and game'), hint: t('Stakes and game type') },
  { type: 'stack_sizes', label: t('Stack sizes'), hint: t('Starting stack in big blinds') },
  { type: 'table_size', label: t('Table size'), hint: t('Seats at the table') },
  { type: 'flop_hand', label: t('Flop hand'), hint: t("Hero's made hand or draw on the flop") },
  { type: 'turn_hand', label: t('Turn hand'), hint: t("Hero's made hand or draw on the turn") },
  { type: 'river_hand', label: t('River hand'), hint: t("Hero's made hand on the river") },
  { type: 'preflop_category', label: t('Preflop Hand Category'), hint: t('Known hole cards by rank, gap and suit') },
  { type: 'rooms', label: t('Poker Rooms'), hint: t('Poker room of the hand') },
  { type: 'sessions', label: t('Sessions'), hint: t('One row per session played') },
];

export const DEFAULT_SPLIT: SplitType = 'next_actions';
/** The breakdown picked on the Breakdowns tab (the old "Break down by" choice, same key). */
export const SPLIT_STORAGE_KEY = 'ohm.modern.spots.split';
export const STATS_PANEL_STORAGE_KEY = 'ohm.modern.spots.stats';

export function isSpotSplit(v: unknown): v is SplitType {
  return SPOT_SPLITS.some((s) => s.type === v);
}

export function splitLabel(type: SplitType): string {
  return SPOT_SPLITS.find((s) => s.type === type)?.label ?? type;
}

export function readStoredSplit(): SplitType {
  try {
    const v = localStorage.getItem(SPLIT_STORAGE_KEY);
    return isSpotSplit(v) ? v : DEFAULT_SPLIT;
  } catch {
    return DEFAULT_SPLIT;
  }
}

export function storeSplit(type: SplitType): void {
  try {
    localStorage.setItem(SPLIT_STORAGE_KEY, type);
  } catch {
    // localStorage unavailable
  }
}

export function readStoredFlag(key: string, fallback: boolean): boolean {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : v === '1';
  } catch {
    return fallback;
  }
}

export function storeFlag(key: string, value: boolean): void {
  try {
    localStorage.setItem(key, value ? '1' : '0');
  } catch {
    // localStorage unavailable
  }
}

/**
 * Breakdowns whose rows are plain steps of one kind: the global filter holds at most one step of
 * that kind (pushStep replaces it in place). These are shown as facets: the report leaves that
 * step out, so every option stays visible and the chosen one is highlighted.
 */
const FACET_KIND: Partial<Record<SplitType, Step['k']>> = {
  positions: 'pos',
  results: 'game',
  stack_sizes: 'stack',
  hour_of_day: 'hour',
  table_size: 'tsize',
  format: 'mode',
  rooms: 'room',
  day_of_week: 'dow',
  year: 'year',
  // a Sessions row sets the filter's session scope (one session at a time)
  sessions: 'session',
  // month_of_year / month stay out: both add a `month` step (with and without a year), so one
  // facet would drop or highlight the other's step
};

export function facetKind(type: SplitType): Step['k'] | null {
  return FACET_KIND[type] ?? null;
}

/** Index in `steps` of the step a facet breakdown selects, or -1. */
export function facetIndex(type: SplitType, steps: readonly Step[]): number {
  const kind = facetKind(type);
  return kind ? steps.findIndex((s) => s.k === kind) : -1;
}

/**
 * The query the report runs with: a facet breakdown without its own step. `clean`: the clean view's
 * steps, which stay: a pill on the bar applies to every number under it, this report included.
 */
export function reportQueryFor(type: SplitType, query: ReportQuery, clean: readonly Step[] = []): ReportQuery {
  const kind = facetKind(type);
  const own = (s: Step) => s.k === kind && !clean.some((c) => sameStep(c, s));
  if (!kind || !query.chain.some(own)) return query;
  return { ...query, chain: query.chain.filter((s) => !own(s)) };
}

/** Steps compared without their label, key order ignored. */
export function sameStep(a: Step, b: Step): boolean {
  return canonical(a) === canonical(b);
}

function canonical(step: Step): string {
  const entries = Object.entries(step).filter(([k]) => k !== 'label').sort(([x], [y]) => x.localeCompare(y));
  return JSON.stringify(entries);
}

/** The highlighted row of a facet breakdown: the one whose step is in the filter. */
export function selectedRowKey(type: SplitType, steps: readonly Step[], rows: readonly SplitRow[]): string | null {
  const i = facetIndex(type, steps);
  if (i < 0) return null;
  const step = steps[i];
  return rows.find((r) => sameStep(r.filter, step))?.key ?? null;
}

/**
 * The step a row click pushes; bare numeric captions ("13", "[40; 80]") get a readable pill label,
 * a decision or an answer our name ("Preflop, facing a raise: fold", lib/spots/decisions.ts).
 */
export function rowStep(type: SplitType, row: SplitRow): Step {
  const f = row.filter;
  if (f.k === 'next' || f.k === 'faced') return namedStep(row);
  if (type === 'hour_of_day' && f.k === 'hour') {
    return { ...f, label: f.v.length === 1 ? `${f.v[0]}:00-${(f.v[0] + 1) % 24}:00` : t('Hour {caption}', { caption: row.caption }) };
  }
  if (type === 'stack_sizes' && f.k === 'stack') return { ...f, label: t('Stack {range}', { range: stackLabel(f.lo, f.hi) }) };
  return f;
}

/** Kinds whose page has no hero action to answer (no Faced next rows). */
const NO_HERO_ACTION: ReadonlySet<SpotKind> = new Set<SpotKind>([
  'plain', 'villain', 'hand_value', 'session', 'table', 'opponent',
]);
/** Whether a spot of this kind has opponents' answers to read (Faced Next rows): an action of his that isn't a fold. */
export function answersFollow(kind: SpotKind | undefined): boolean {
  return kind !== undefined && !NO_HERO_ACTION.has(kind) && kind !== 'hero_fold';
}

/** Kinds whose hit can be a hero bet or raise (Bet sizing rows). */
const SIZEABLE: ReadonlySet<SpotKind> = new Set<SpotKind>(['hero_bet', 'hero_raise', 'hero_mixed']);

/**
 * Why a breakdown has no rows, as a short message, given the spot's kind and whether the chain
 * the breakdown ran on has an all-in step. Faced next needs a hero action to follow; Bet sizing
 * needs a hero bet or raise (a mixed hero spot may hold some); Next actions is empty under any
 * all-in step (the backend leaves it empty whatever the spot's kind, as Hand2Note shows it).
 */
export function emptyReason(
  type: SplitType, kind: SpotKind | undefined, hasAllin = false,
): { title: string; detail: string; suggest: SplitType | null } {
  if (type === 'faced_next' && (kind === undefined || NO_HERO_ACTION.has(kind))) {
    return {
      title: t('Pick a situation first'),
      detail: t('Faced Next follows an action of yours. Pick one first, in Overview or Next Actions.'),
      suggest: 'next_actions',
    };
  }
  if (type === 'bet_sizing' && (kind === undefined || !SIZEABLE.has(kind))) {
    return {
      title: t('Pick a bet or raise first'),
      detail: t('Bet Sizing splits your bet or raise by its size. Pick one first, in Overview or Next Actions.'),
      suggest: 'next_actions',
    };
  }
  if (type === 'faced_next' && kind === 'hero_fold') {
    return {
      title: t('The hand ends here'),
      detail: t('The hero folded, so there is nothing to face next. Go back a step or pick another line.'),
      suggest: null,
    };
  }
  if (type === 'next_actions' && hasAllin) {
    return {
      title: t('Not split under an all-in filter'),
      detail: t('Next Actions has no rows when the filter has an all-in step. Try Faced Next.'),
      suggest: 'faced_next',
    };
  }
  if (type === 'next_actions') {
    return { title: t('No next decision'), detail: t('The hero has no decision after this spot.'), suggest: null };
  }
  return { title: t('Nothing to break down'), detail: t('This breakdown has no rows for the current filter.'), suggest: null };
}
