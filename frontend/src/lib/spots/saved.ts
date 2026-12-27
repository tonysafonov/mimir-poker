/**
 * Saved spots as a model (contract: ./types.ts): edits of the document, the work on a spot, before
 * and since, attached hands, and spot files. The screen sends the whole document back after each
 * edit, so every edit here returns a new one and leaves ids to `nextSpotId`.
 *
 * Mimir Poker's own feature, with no Hand2Note behaviour to match. The rules marked "chosen" are
 * product choices. Pure (no React); tests in tests/saved-spots.test.ts.
 */
import { needsStrengthSelection, restoreStrengthStep } from '@/lib/reports/strength-filter';
import { t } from '@/lib/i18n';
import type { HandSummary } from '@/lib/api';
import { formatLocalDate, grouped, plural } from '@/lib/format';
import {
  applySpot, compareQuery, isScopeStep, pillLabel, pills, settleLines, toQuery,
  type CheckpointRef, type ModernFilter, type SpotSituation,
} from '@/lib/modern/filter';
import { targetParams } from '@/lib/players/target';
import type { SessionType, TargetParams } from '@/lib/players/types';
import { isStep } from '@/lib/reports/step-guard';
import { stripUiFields } from '@/lib/reports/steps';
import type { ReportQuery, SpotResponse, SpotStat, Step } from '@/lib/reports/types';
import { isSessionType, sessionParam } from '@/lib/session-type';
import { SPOT_SAMPLE_WORDS, spotSampleState, type SpotSampleState } from './row';
import {
  LOCAL_STEP_KINDS, SAVED_SPOT_LIMITS,
  type SavedSpot, type SavedSpotsDoc, type SpotFile, type SpotFileEntry, type SpotSetFile, type SpotWork,
} from './types';

const { MAX_HANDS, MAX_NAME, MAX_SPOTS, MAX_STEPS } = SAVED_SPOT_LIMITS;

const two = (n: number) => String(n).padStart(2, '0');

/**
 * A time as the document stores it: the local clock, no zone, seconds included (an exact bound of a
 * date step). Never `toISOString()`: the backend refuses a zone, and it would move "since" by hours.
 */
export function localDateTime(d: Date): string {
  return `${formatLocalDate(d)}T${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
}

/** Optional user text as the backend keeps it: trimmed, blank = null. */
function cleanText(text: string | null | undefined): string | null {
  return text?.trim() || null;
}

// ── The situation ─────────────────────────────────────────────────────────────────────────

/**
 * The situation on screen: the pills, then the spot pill's steps (`ModernFilter.spot`, "Use in other
 * tabs"). The Spots tab doesn't read the pill: there `spotsPath` (its path's steps, the root = [])
 * follows the pills instead; null = another tab.
 */
export function shownSituation(f: ModernFilter, spotsPath: readonly Step[] | null = null): Step[] {
  const own = pills(f).map((p) => p.step);
  const tail = spotsPath ?? f.spot?.steps ?? [];
  return tail.length > 0 ? [...own, ...tail] : own;
}

/**
 * What a spot stores: the situation on screen (`shownSituation`), without the editor models a line
 * step keeps (the backend refuses unknown fields on a step). The scope stays out: opening a spot
 * keeps the user's own.
 */
export function situationSteps(f: ModernFilter, spotsPath: readonly Step[] | null = null): Step[] {
  return stripUiFields(shownSituation(f, spotsPath));
}

/** The pills in a line: a spot's description, and the name offered when saving. */
export function situationName(steps: readonly Step[]): string {
  return steps.map(pillLabel).join(' · ').slice(0, MAX_NAME);
}

/** The name a new saved spot gets: the situation on screen (`shownSituation`) in a line, labels included. */
export function shownName(f: ModernFilter, spotsPath: readonly Step[] | null = null): string {
  return situationName(shownSituation(f, spotsPath));
}

/**
 * Why the situation on screen (`shownSituation`) can't be saved; null when it can. Empty and
 * over-long ones are a 422. A saved spot is one line of steps, opened on the bar (`applySpot`): when
 * the spot pill's (or the Spots path's) street lines would not hold after the bar's own steps (a
 * hand-start situation or a line of the bar's anchors them otherwise, `settleLines`), it would
 * reopen as another situation, so it isn't saved. Not checked against Hand2Note: our own.
 */
export function saveBlock(f: ModernFilter, doc: SavedSpotsDoc, spotsPath: readonly Step[] | null = null): string | null {
  const steps = shownSituation(f, spotsPath);
  if (steps.length === 0) return t('Narrow the filter to a situation first.');
  if (settleLines(steps).length !== steps.length) {
    return t("Saved after the filter's own preflop situation or line, the spot's street lines would be lost. Remove those steps to save it.");
  }
  return stepsSaveBlock(steps.length, doc);
}

/** Why a situation of `count` steps can't be saved (the Spots panel's Save this spot); null when it can. */
export function stepsSaveBlock(count: number, doc: SavedSpotsDoc): string | null {
  if (count === 0) return t('Pick a spot first.');
  if (count > MAX_STEPS) return t('A saved spot holds at most {n} steps.', { n: MAX_STEPS });
  return doc.spots.length >= MAX_SPOTS ? t('A database holds at most {n} saved spots.', { n: MAX_SPOTS }) : null;
}

/** Steps compared without labels and editor models. */
const stepsKey = (steps: readonly Step[]) => JSON.stringify(stripUiFields(steps, false));

/** Whether the screen shows this spot now (`shownSituation`: on Spots, the bar's pills and the path). */
export function isOpenSpot(f: ModernFilter, spot: SavedSpot, spotsPath: readonly Step[] | null = null): boolean {
  return stepsKey(shownSituation(f, spotsPath)) === stepsKey(spot.steps);
}

/**
 * What `openSpot` takes. The session type goes along only when it differs from the one shown:
 * `withSessionType` also drops a picked session, and with no type picked yet it would do that
 * on a spot of the type already on screen.
 */
export function spotSituation(spot: SavedSpot, shown: SessionType): SpotSituation {
  return { steps: spot.steps, ...(spot.session_type === shown ? {} : { session_type: spot.session_type }) };
}

// ── Editing the document ──────────────────────────────────────────────────────────────────

export function nextSpotId(doc: SavedSpotsDoc): number {
  return doc.spots.reduce((top, s) => Math.max(top, s.id), 0) + 1;
}

export interface NewSpot {
  name: string;
  steps: Step[];
  session_type: SessionType;
  note?: string | null;
}

function newSpot(id: number, spot: NewSpot, now: Date): SavedSpot {
  return {
    id,
    name: spot.name.trim(),
    steps: spot.steps,
    session_type: spot.session_type,
    note: cleanText(spot.note),
    created_at: localDateTime(now),
    work: null,
    hand_ids: [],
  };
}

export function addSpot(doc: SavedSpotsDoc, spot: NewSpot, now: Date): SavedSpotsDoc {
  return { spots: [...doc.spots, newSpot(nextSpotId(doc), spot, now)] };
}

function changeSpot(doc: SavedSpotsDoc, id: number, change: (spot: SavedSpot) => SavedSpot): SavedSpotsDoc {
  return { spots: doc.spots.map((s) => (s.id === id ? change(s) : s)) };
}

/** A new name and note; a blank name keeps the old one, since a spot must have one. */
export function editSpot(doc: SavedSpotsDoc, id: number, edit: { name: string; note: string }): SavedSpotsDoc {
  return changeSpot(doc, id, (s) => ({ ...s, name: edit.name.trim() || s.name, note: cleanText(edit.note) }));
}

export function removeSpot(doc: SavedSpotsDoc, id: number): SavedSpotsDoc {
  return { spots: doc.spots.filter((s) => s.id !== id) };
}

// ── The work on a spot ────────────────────────────────────────────────────────────────────

/** The spots in progress. The backend allows any number; one is the default, and more is said on screen. */
export function activeSpots(doc: SavedSpotsDoc): SavedSpot[] {
  return doc.spots.filter((s) => s.work?.status === 'active');
}

/** Other spots in progress: starting this one ends them, unless the user asks for both. */
export function otherActive(doc: SavedSpotsDoc, id: number): SavedSpot[] {
  return activeSpots(doc).filter((s) => s.id !== id);
}

/** The line a screen shows while more than one spot is in progress; null otherwise. */
export function activeNotice(doc: SavedSpotsDoc): string | null {
  const n = activeSpots(doc).length;
  return n > 1 ? t('{n} {noun} in progress at once. The default is one: mark the others done to go back to it.', { n, noun: plural(n, 'spot') }) : null;
}

const finished = (spot: SavedSpot): SavedSpot => (spot.work?.status === 'active' ? { ...spot, work: { ...spot.work, status: 'done' } } : spot);

/** A checkpoint's moment as a stored time (`CheckpointRef`: its first 19 characters are the bound). */
function pointTime(point: CheckpointRef): string {
  const at = point.checkpoint_at.slice(0, 19);
  return at.length === 10 ? `${at}T00:00:00` : at;
}

export interface StartWork {
  /** The work counts from this checkpoint; absent = from now. */
  checkpoint?: CheckpointRef | null;
  /** Keep the other spots in progress too. By default they are marked done. */
  alongside?: boolean;
  target?: string | null;
  target_date?: string | null;
}

/**
 * Start work on a spot. One active item is the default, so the others are marked done, with
 * what they hold kept, unless `alongside` says otherwise. `started_at` is the checkpoint's own
 * moment when one is picked: it is what the work falls back to if that checkpoint is deleted.
 */
export function startWork(doc: SavedSpotsDoc, id: number, now: Date, options: StartWork = {}): SavedSpotsDoc {
  const { checkpoint = null, alongside = false, target = null, target_date: targetDate = null } = options;
  const work: SpotWork = {
    checkpoint_id: checkpoint?.id ?? null,
    started_at: checkpoint ? pointTime(checkpoint) : localDateTime(now),
    status: 'active',
    target: cleanText(target),
    target_date: cleanText(targetDate),
  };
  return { spots: doc.spots.map((s) => (s.id === id ? { ...s, work } : alongside ? s : finished(s))) };
}

export function finishWork(doc: SavedSpotsDoc, id: number): SavedSpotsDoc {
  return changeSpot(doc, id, finished);
}

/** Back to a finished spot, from the same start. The one-active default applies as in `startWork`. */
export function resumeWork(doc: SavedSpotsDoc, id: number, options: { alongside?: boolean } = {}): SavedSpotsDoc {
  return {
    spots: doc.spots.map((s) => {
      if (s.id === id) return s.work ? { ...s, work: { ...s.work, status: 'active' } } : s;
      return options.alongside ? s : finished(s);
    }),
  };
}

/** Forget the work on a spot; the spot itself, its note and its hands stay. */
export function clearWork(doc: SavedSpotsDoc, id: number): SavedSpotsDoc {
  return changeSpot(doc, id, (s) => ({ ...s, work: null }));
}

/** The user's own target and date, as typed. Nothing reads or compares them. */
export function setTarget(doc: SavedSpotsDoc, id: number, target: string, targetDate: string): SavedSpotsDoc {
  return changeSpot(doc, id, (s) => (s.work ? { ...s, work: { ...s.work, target: cleanText(target), target_date: cleanText(targetDate) } } : s));
}

// ── Before and since ──────────────────────────────────────────────────────────────────────

export interface WorkMoment {
  /** Local time the work counts from: the bound of both periods. */
  at: string;
  /** The checkpoint it counts from; null = the start time. */
  checkpoint_name: string | null;
  /** The work's checkpoint is gone, so `at` is the stored start time. */
  checkpoint_lost: boolean;
}

/** Where the work counts from. A live checkpoint wins, so moving it moves the work; a deleted one reads as `started_at`. */
export function workMoment(work: SpotWork, checkpoints: readonly (CheckpointRef & { name?: string })[]): WorkMoment {
  const point = work.checkpoint_id === null ? undefined : checkpoints.find((p) => p.id === work.checkpoint_id);
  if (point) return { at: pointTime(point), checkpoint_name: point.name ?? null, checkpoint_lost: false };
  return { at: work.started_at, checkpoint_name: null, checkpoint_lost: work.checkpoint_id !== null };
}

export interface WorkPeriods {
  moment: WorkMoment;
  before: ReportQuery;
  since: ReportQuery;
}

/** `compareQuery` reads the work's moment through a checkpoint of its own, whichever reference it has. */
const WORK_POINT = 0;

/**
 * The spot's two queries, for the player on the bar: `before` is every hand up to the work's
 * moment, `since` every hand from it. Not checked against Hand2Note: chosen: the bar's stakes, game
 * type and clean view apply, and its date and session don't, because the moment is what splits
 * the hands here: a "This week" on the bar would empty `before`. Nothing is stored, so a rebuild
 * can't leave an old number.
 *
 * `since` ends with today as a whole day, not with the current second, so its query key holds
 * for the day and the query refetches with new hands instead of on every render.
 */
export function workPeriods(
  f: ModernFilter,
  spot: SavedSpot,
  workspaceId: number,
  now: Date,
  checkpoints: readonly (CheckpointRef & { name?: string })[],
): WorkPeriods | null {
  if (!spot.work) return null;
  const moment = workMoment(spot.work, checkpoints);
  const opened = applySpot(f, { steps: spot.steps, session_type: spot.session_type });
  const base = { ...opened, steps: opened.steps.filter((s) => s.k !== 'date' && s.k !== 'session') };
  const before = compareQuery(base, { kind: 'checkpoint', id: WORK_POINT }, workspaceId, now, spot.session_type, [{ id: WORK_POINT, checkpoint_at: moment.at }]);
  const since = compareQuery(base, { kind: 'period', from: moment.at, to: formatLocalDate(now) }, workspaceId, now, spot.session_type);
  return before && since ? { moment, before, since } : null;
}

/** The numbers before and since show when the spot's response has them: the spot's own stat, then money. */
const WORK_STATS = ['stat_value', 'ev_bb100', 'bb100'] as const;

export interface WorkFigure {
  id: string;
  caption: string;
  before: SpotStat | null;
  since: SpotStat | null;
}

/** The stats of both periods, row by row; a stat only one side has keeps its row. */
export function workFigures(before: SpotResponse | undefined | null, since: SpotResponse | undefined | null): WorkFigure[] {
  const of = (r: SpotResponse | undefined | null, id: string) => r?.stats.find((s) => s.id === id) ?? null;
  return WORK_STATS.flatMap((id) => {
    const [b, s] = [of(before, id), of(since, id)];
    const shown = b ?? s;
    return shown ? [{ id, caption: shown.caption, before: b, since: s }] : [];
  });
}

export interface WorkSample {
  hands: number;
  state: SpotSampleState;
  label: string;
  hint: string;
}

/** A period's sample in words, the same rule as a spot row: a number never goes out without it. */
export function workSample(response: Pick<SpotResponse, 'hands'>): WorkSample {
  const state = spotSampleState(response.hands);
  return { hands: response.hands, state, ...SPOT_SAMPLE_WORDS[state] };
}

// ── Hands of a spot ───────────────────────────────────────────────────────────────────────

export const SPOT_FULL_MESSAGE = t('A spot holds at most {n} attached hands.', { n: grouped(MAX_HANDS) });

export function spotFull(spot: { hand_ids: readonly string[] }): boolean {
  return spot.hand_ids.length >= MAX_HANDS;
}

/** The document unchanged when the hand is already there or the spot is full: nothing to write. */
export function attachHand(doc: SavedSpotsDoc, spotId: number, handId: string): SavedSpotsDoc {
  const spot = doc.spots.find((s) => s.id === spotId);
  if (!spot || spot.hand_ids.includes(handId) || spotFull(spot)) return doc;
  return changeSpot(doc, spotId, (s) => ({ ...s, hand_ids: [...s.hand_ids, handId] }));
}

export function detachHand(doc: SavedSpotsDoc, spotId: number, handId: string): SavedSpotsDoc {
  return changeSpot(doc, spotId, (s) => ({ ...s, hand_ids: s.hand_ids.filter((id) => id !== handId) }));
}

/** The spot's chain alone, no scope and no clean view: the marked hands of a situation, whenever they were played. */
export function spotChain(spot: SavedSpot): Step[] {
  return toQuery({ player: null, steps: spot.steps }, 0, new Date(0), spot.session_type).chain;
}

/** Whose hands the spot lists: the player on the bar, in the spot's session type. */
export function spotHandTarget(f: ModernFilter, spot: SavedSpot): TargetParams {
  return { ...targetParams(f.player), ...sessionParam(spot.session_type) };
}

export interface SpotHandRow {
  hand: HandSummary;
  attached: boolean;
  marked: boolean;
}

export interface SpotHandList {
  rows: SpotHandRow[];
  /** Attached ids with no row: cleared from the database, or not this player's hands. */
  missing: number;
}

/**
 * The one list of a spot: attached hands in the order attached, then the marked hands of the
 * situation that aren't attached. Marks are per hand and player, so a hand marked for two
 * players is one row here.
 */
export function spotHandRows(ids: readonly string[], attached: readonly HandSummary[], marked: readonly HandSummary[]): SpotHandList {
  const byId = new Map<string, HandSummary>();
  for (const hand of attached) if (!byId.has(hand.id)) byId.set(hand.id, hand);
  const pinned = new Set(ids);
  const seen = new Set<string>();
  const markedIds = new Set(marked.map((h) => h.id));
  const rows = ids.flatMap((id): SpotHandRow[] => {
    const hand = byId.get(id);
    return hand ? [{ hand, attached: true, marked: hand.marked || markedIds.has(id) }] : [];
  });
  for (const hand of marked) {
    if (pinned.has(hand.id) || seen.has(hand.id)) continue;
    seen.add(hand.id);
    rows.push({ hand, attached: false, marked: true });
  }
  return { rows, missing: ids.filter((id) => !byId.has(id)).length };
}

/** The hand a typed number means: the exact id, else the only match; null when it says none or several. */
export function pickHand(hands: readonly HandSummary[], total: number, text: string): HandSummary | null {
  const id = text.trim();
  return hands.find((h) => h.id === id) ?? (total === 1 ? hands[0] ?? null : null);
}

// ── Spot files ────────────────────────────────────────────────────────────────────────────

/** Start of a spot code: a file's content as one line of text, for a chat or a paste box. */
export const SPOT_CODE_PREFIX = 'mimir-spot:';

/** Longest file or code read. Not checked against Hand2Note: chosen: a full set of 500 long spots stays well under it. */
export const SPOT_TEXT_LIMIT = 2_000_000;

const FILE_VERSION = 1;
const isLocalStep = (s: Step) => (LOCAL_STEP_KINDS as readonly string[]).includes(s.k);

/** A spot as a file holds it: name, type and steps, without the steps that name this database's data. */
export function spotFileEntry(spot: SavedSpot): SpotFileEntry {
  return { name: spot.name, session_type: spot.session_type, steps: spot.steps.filter((s) => !isLocalStep(s)) };
}

/** Steps a share would leave out. */
export function localSteps(spot: SavedSpot): number {
  return spot.steps.filter(isLocalStep).length;
}

/** Why a spot can't be shared; null when it can. */
export function shareBlock(spot: SavedSpot): string | null {
  return localSteps(spot) === spot.steps.length ? t('All its steps name tables, tournaments or players of this database.') : null;
}

/** The file of the picked spots: one is a `mimir-spot`, several a set; null when none can be shared. */
export function sharePayload(name: string, spots: readonly SavedSpot[]): SpotFile | SpotSetFile | null {
  const entries = spots.filter((s) => shareBlock(s) === null).map(spotFileEntry);
  if (entries.length === 0) return null;
  if (entries.length === 1) return { version: FILE_VERSION, kind: 'mimir-spot', ...entries[0] };
  return { version: FILE_VERSION, kind: 'mimir-spot-set', name: name.trim() || 'Spot set', spots: entries };
}

export function spotFileName(payload: SpotFile | SpotSetFile): string {
  const name = payload.name.replace(/[^\p{L}\p{N}_-]+/gu, ' ').trim().slice(0, 80);
  return `${name || 'spot'}.mimir-spot.json`;
}

export function spotFileText(payload: SpotFile | SpotSetFile): string {
  return JSON.stringify(payload, null, 2);
}

function toBase64Url(text: string): string {
  let binary = '';
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function fromBase64Url(code: string): string {
  const binary = atob(code.replaceAll('-', '+').replaceAll('_', '/'));
  return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
}

export function spotCode(payload: SpotFile | SpotSetFile): string {
  return `${SPOT_CODE_PREFIX}${toBase64Url(JSON.stringify(payload))}`;
}

export interface SkippedSpot {
  name: string;
  reason: string;
}

/** What a file or a code holds. */
export type SpotRead =
  | { ok: false; error: string }
  | {
    ok: true;
    /** The set's name; null for a single spot. */
    set_name: string | null;
    entries: SpotFileEntry[];
    skipped: SkippedSpot[];
    /** Steps taken out of `entries`: they name someone else's data, or are a scope. */
    left_out: number;
  };

const NOT_A_SPOT = t('This is not a spot file or a spot code.');

function parseSpotText(text: string): unknown {
  try {
    const trimmed = text.trim();
    return JSON.parse(trimmed.startsWith(SPOT_CODE_PREFIX) ? fromBase64Url(trimmed.slice(SPOT_CODE_PREFIX.length)) : trimmed);
  } catch {
    return null;
  }
}

/** A local or scope step, by kind alone: it goes whatever else it holds. */
function isDroppedKind(raw: unknown): boolean {
  const k = (raw as { k?: unknown } | null)?.k;
  return typeof k === 'string' && ((LOCAL_STEP_KINDS as readonly string[]).includes(k) || isScopeStep({ k } as Step));
}

/**
 * One spot of a file, which may come from anyone. A step this version can't read fails the spot,
 * since without it the spot would mean something else; local and scope steps are only narrowing
 * and go, as the sender's side does for local ones.
 */
function readEntry(raw: unknown): { entry: SpotFileEntry; left_out: number } | SkippedSpot {
  const e = (raw && typeof raw === 'object' ? raw : {}) as { name?: unknown; session_type?: unknown; steps?: unknown };
  const name = typeof e.name === 'string' ? e.name.trim().slice(0, MAX_NAME) : '';
  const shown = name || t('Unnamed spot');
  if (!name) return { name: shown, reason: t('It has no name.') };
  if (!isSessionType(e.session_type)) return { name: shown, reason: t('It does not say cash or tournament.') };
  if (!Array.isArray(e.steps)) return { name: shown, reason: t("It has a step this version can't read.") };
  const kept = e.steps.filter((s) => !isDroppedKind(s));
  if (!kept.every(isStep)) return { name: shown, reason: t("It has a step this version can't read.") };
  const restored = kept.map(restoreStrengthStep);
  if (restored.some(needsStrengthSelection)) return { name: shown, reason: t('Reselect hand strength for this spot.') };
  const steps = stripUiFields(restored);
  if (steps.length === 0) return { name: shown, reason: t("No situation is left without the steps of the sender's database.") };
  if (steps.length > MAX_STEPS) return { name: shown, reason: t('A saved spot holds at most {n} steps.', { n: MAX_STEPS }) };
  return { entry: { name, session_type: e.session_type, steps }, left_out: e.steps.length - steps.length };
}

/** Read a pasted code, a pasted file or a file's text. */
export function readSpotText(text: string): SpotRead {
  if (text.length > SPOT_TEXT_LIMIT) return { ok: false, error: t('This is too long for a spot file.') };
  const raw = parseSpotText(text);
  if (!raw || typeof raw !== 'object') return { ok: false, error: NOT_A_SPOT };
  const file = raw as { version?: unknown; kind?: unknown; name?: unknown; spots?: unknown };
  if (file.kind !== 'mimir-spot' && file.kind !== 'mimir-spot-set') return { ok: false, error: NOT_A_SPOT };
  if (typeof file.version === 'number' && file.version > FILE_VERSION) return { ok: false, error: t('This file comes from a newer version of Mimir Poker.') };
  if (file.version !== FILE_VERSION) return { ok: false, error: NOT_A_SPOT };
  const isSet = file.kind === 'mimir-spot-set';
  if (isSet && !Array.isArray(file.spots)) return { ok: false, error: NOT_A_SPOT };
  const read = (isSet ? file.spots as unknown[] : [raw]).map(readEntry);
  const entries: SpotFileEntry[] = [];
  const skipped: SkippedSpot[] = [];
  let leftOut = 0;
  for (const r of read) {
    if ('entry' in r) {
      entries.push(r.entry);
      leftOut += r.left_out;
    } else skipped.push(r);
  }
  return { ok: true, set_name: isSet && typeof file.name === 'string' ? file.name.trim() || null : null, entries, skipped, left_out: leftOut };
}

export interface SpotImport {
  doc: SavedSpotsDoc;
  added: number;
  /** Already saved: same type, same steps. */
  repeats: number;
  /** Past the workspace's limit. */
  over: number;
}

/** Add a file's spots as new ones, with no work, note or hands: those belong to the sender's database. */
export function importSpots(doc: SavedSpotsDoc, entries: readonly SpotFileEntry[], now: Date): SpotImport {
  const keyOf = (s: Pick<SavedSpot, 'session_type' | 'steps'>) => `${s.session_type}:${stepsKey(s.steps)}`;
  const known = new Set(doc.spots.map(keyOf));
  const spots = [...doc.spots];
  let id = nextSpotId(doc);
  let repeats = 0;
  let over = 0;
  for (const entry of entries) {
    const key = keyOf(entry);
    if (known.has(key)) repeats += 1;
    else if (spots.length >= MAX_SPOTS) over += 1;
    else {
      known.add(key);
      spots.push(newSpot(id, entry, now));
      id += 1;
    }
  }
  return { doc: { spots }, added: spots.length - doc.spots.length, repeats, over };
}
