/**
 * The replayer's seat facts, pure (spec docs/specs/FIELD.md §15.1; contract lib/opponents/types.ts
 * `SeatFacts`, `SeatFactsResponse`, `NameStats`, `NoteSummary`; tests in tests/seat-facts.test.ts):
 * which players a hand asks about, the seat's numbers line and its tooltip, the popover's stat rows,
 * the note tooltip, the label above the table, the strip under a seat plaque and where the seat's
 * bet goes so the strip never covers it. The client is ./seat-facts-api.ts, the views
 * components/hands/replayer/PlayerSeat.tsx and SeatPopover.tsx.
 *
 * Every number here is "as of now" (the classification pass over the whole workspace's cash hands),
 * not as of the hand the replayer shows: the label above the table says so.
 */
import { t } from '@/lib/i18n';
import { count, fixed, grouped, handCount, plural, signed } from '@/lib/format';
import { classDot } from '@/lib/players/class-colors';
import { isChipStakes } from '@/lib/utils';
import { bandPct } from '@/lib/opponents/strength';
import type { Frequency, MarkerRef, NameStats, NoteSummary, SeatFacts, SeatFactsResponse } from '@/lib/opponents/types';
import type { Point, Rect, SeatGeometry } from '@/components/hands/replayer/seatLayout';
import { BET } from '@/components/hands/replayer/seatLayout';
import { LEGACY_NOTE_WORDS, namesLink, noteDateTimeText } from './notes';
import { markerName } from '@/lib/config/marker-name';

// ── Limits ──────────────────────────────────────────────────────────────────────────────────

/**
 * Under this many cash hands a seat's numbers line is drawn faint (§15.1, §16.1). Not checked
 * against Hand2Note: chosen.
 */
export const SEAT_THIN_HANDS = 30;

/** Ids per seat-facts request: the backend's `SEAT_FACTS_MAX_IDS` (app/player_notes.py), 422 above it. */
export const SEAT_FACTS_MAX_IDS = 10;

// ── Which players a hand asks about ─────────────────────────────────────────────────────────

/** The part of a hand's player the request needs (HandPlayerDetail). */
export interface SeatPlayer {
  player_id?: number | null;
  username: string;
  is_hero: boolean;
}

/**
 * The ids a hand asks seat facts for (§15.1): its players with a database id, minus the hero
 * accounts (`is_hero`, and any name among `heroNames`, the workspace's hero accounts), each once,
 * sorted (the query key), at most `SEAT_FACTS_MAX_IDS`. [] = nothing to ask: a shared hand from a
 * link carries no ids, so the shared-hand page never asks.
 *
 * Hero accounts are matched by name alone: the hand detail does not say its room. A seat whose name
 * equals a hero account's on another room loses its facts (Not checked against Hand2Note: chosen;
 * a name shared across rooms with the user's own account is rare, and showing nothing is the safe
 * side).
 */
export function seatFactIds(players: readonly SeatPlayer[], heroNames: Iterable<string> = []): number[] {
  const heroes = new Set(heroNames);
  const ids = new Set<number>();
  for (const p of players) {
    const id = p.player_id;
    if (typeof id !== 'number' || !Number.isInteger(id) || id <= 0) continue;
    if (p.is_hero || heroes.has(p.username)) continue;
    ids.add(id);
  }
  return [...ids].sort((a, b) => a - b).slice(0, SEAT_FACTS_MAX_IDS);
}

/**
 * A tournament hand, read from its stakes (chip blinds "125/250" have no currency: `isChipStakes`,
 * the rule the hand lists use); the hand detail carries no session type.
 */
export function isTournamentHand(stakes: string): boolean {
  return isChipStakes(stakes);
}

/** The facts by player id; an empty map for no response. */
export function factsById(res: SeatFactsResponse | null | undefined): Map<number, SeatFacts> {
  return new Map((res?.players ?? []).map((p) => [p.player_id, p]));
}

// ── The seat ────────────────────────────────────────────────────────────────────────────────

/** A frequency's value as a whole percent without the sign ("24"); "--" without a sample. */
function wholePct(f: Frequency | null): string {
  return f && f.pct !== null ? fixed(f.pct, 0) : '--';
}

/** "VPIP 24.1% (95% interval 20–28%, 312 chances)"; "VPIP: no chances yet" without a sample. */
export function freqHintLine(label: string, f: Frequency | null): string {
  if (!f || f.pct === null || f.opps === 0) return t('{stat}: no chances yet', { stat: label });
  const value = `${fixed(f.pct, 1)}%`;
  const chances = t('{n} chances', { n: grouped(f.opps) });
  return f.ci
    ? `${label} ${value} (${t('95% interval {band}', { band: bandPct(f.ci) })}, ${chances})`
    : `${label} ${value} (${chances})`;
}

export interface SeatStatsLine {
  /** "24 / 18 · 312": VPIP / PFR · cash hands. */
  text: string;
  /** Under SEAT_THIN_HANDS cash hands: drawn faint (`text-subtle-foreground`, never opacity). */
  thin: boolean;
  /** The tooltip: both intervals, then the sample and its source. */
  hint: string;
}

/**
 * The numbers line under a seat (§15.1): VPIP / PFR · cash hands, on cash hands only. Null on a
 * tournament hand (the numbers are cash numbers: the class dot and the note stay), and without
 * numbers (`stats` null: the seat shows only its class dot and note).
 */
export function seatStatsLine(stats: NameStats | null, tournament: boolean): SeatStatsLine | null {
  if (tournament || !stats) return null;
  return {
    text: `${wholePct(stats.vpip)} / ${wholePct(stats.pfr)} · ${count(stats.hands)}`,
    thin: stats.hands < SEAT_THIN_HANDS,
    hint: [
      freqHintLine('VPIP', stats.vpip),
      freqHintLine('PFR', stats.pfr),
      t('{hands} cash hands in this database, as of now', { hands: grouped(stats.hands) }),
    ].join('\n'),
  };
}

/** The popover's line when the player has no cash numbers (`stats` null). */
export const NO_CASH_HANDS_WORDS = t('No cash hands to read.');

/** The popover's source line above the numbers. */
export const CASH_AS_OF_NOW_WORDS = t('Cash numbers, as of now');

/** One label above the table (§15.1): what "as of now" covers on this hand. */
export function seatFactsLabel(tournament: boolean): string {
  return tournament ? t('Fish / Reg and notes as of now.') : t('Seat numbers as of now, not as of this hand.');
}

/** The class dot's colour class (`bg-chart-fish` / `bg-chart-reg`, by class id); null for No type. */
export function markerDotClass(marker: MarkerRef | null): string | null {
  return classDot(marker);
}

/** "1 note", "3 notes". */
function notesCount(n: number): string {
  return `${grouped(n)} ${plural(n, 'note')}`;
}

/** Whether the seat draws its note icon: at least one note. */
export function seatHasNote(notes: NoteSummary | null | undefined): boolean {
  return !!notes && notes.count > 0 && notes.latest !== null;
}

/**
 * The note icon's tooltip (§15.1): the newest note with its date ("Nov 12, 2026, 14:05", the
 * app's medium date; or the carried-over undated note's words), then its text (the backend's
 * first NOTE_PREVIEW_CHARS), then how many there are in all when more than one. Null without notes.
 */
export function seatNoteHint(notes: NoteSummary | null | undefined): string | null {
  if (!seatHasNote(notes)) return null;
  const latest = notes!.latest!;
  const date = latest.updated_at ? noteDateTimeText(latest.updated_at) || LEGACY_NOTE_WORDS : LEGACY_NOTE_WORDS;
  const lines = [date, latest.text.trim()];
  if (notes!.count > 1) lines.push(t('{notes} in all', { notes: notesCount(notes!.count) }));
  return lines.filter((l) => l !== '').join('\n');
}

/** Whether a seat draws its strip at all: a marker, a numbers line or a note. */
export function seatStripShown(facts: SeatFacts | null | undefined, tournament: boolean): boolean {
  return !!facts && (!!facts.marker || seatStatsLine(facts.stats, tournament) !== null || seatHasNote(facts.notes));
}

/** "Open in Names": the Field tab's Names part with this player's panel open. */
export const seatNamesLink = namesLink;

/** The seat plaque's extra words for screen readers: class, numbers, notes. */
export function seatFactsSpeech(facts: SeatFacts, tournament: boolean): string {
  const parts: string[] = [];
  if (facts.marker) parts.push(t('class {name}', { name: markerName(facts.marker) }));
  const line = seatStatsLine(facts.stats, tournament);
  if (line) {
    parts.push(t('VPIP {vpip}, PFR {pfr}, {hands} cash hands', {
      vpip: wholePct(facts.stats!.vpip),
      pfr: wholePct(facts.stats!.pfr),
      hands: grouped(facts.stats!.hands),
    }));
  }
  if (seatHasNote(facts.notes)) parts.push(notesCount(facts.notes.count));
  return parts.join(', ');
}

// ── The popover's numbers ───────────────────────────────────────────────────────────────────

export interface NameStatRow {
  /** Stat names stay English (lib/i18n/README.md). */
  label: string;
  /** "24.1%", "+3.2"; "--" without a sample. */
  value: string;
  /** "20–28%" (the 95% interval); null without one. */
  band: string | null;
  /** "312 chances" ("312 hands" for bb/100); '' without a sample. */
  sample: string;
  /** Faint: under SEAT_THIN_HANDS chances (bb/100: hands). Not checked against Hand2Note: chosen. */
  thin: boolean;
}

function freqRow(label: string, f: Frequency | null): NameStatRow {
  if (!f || f.pct === null || f.opps === 0) return { label, value: '--', band: null, sample: '', thin: true };
  return {
    label,
    value: `${fixed(f.pct, 1)}%`,
    band: f.ci ? bandPct(f.ci) : null,
    sample: t('{n} chances', { n: grouped(f.opps) }),
    thin: f.opps < SEAT_THIN_HANDS,
  };
}

/**
 * The full NameStats as the popover lists them (§15.1): VPIP, PFR, 3-Bet, Limp, Fold to Steal BB,
 * WTSD with their intervals and chances, then bb/100 over his cash hands (no interval: the
 * classification pass keeps the total only).
 */
export function nameStatRows(stats: NameStats): NameStatRow[] {
  return [
    freqRow('VPIP', stats.vpip),
    freqRow('PFR', stats.pfr),
    freqRow('3-Bet', stats.three_bet),
    freqRow('Limp', stats.limp),
    freqRow('Fold to Steal BB', stats.fold_to_steal),
    freqRow('WTSD', stats.wtsd),
    stats.bb100 === null
      ? { label: 'bb/100', value: '--', band: null, sample: '', thin: true }
      : {
        label: 'bb/100',
        value: signed(stats.bb100, 1),
        band: null,
        sample: handCount(stats.hands, grouped),
        thin: stats.hands < SEAT_THIN_HANDS,
      },
  ];
}

// ── Geometry: the strip under a seat plaque ─────────────────────────────────────────────────

/**
 * The facts strip (marker dot, numbers line, note icon) sits just under the seat plaque, on the
 * replayer's fixed stage (seatLayout.ts). Not checked against Hand2Note: chosen.
 */
export const SEAT_STRIP = { h: 14, gap: 1 } as const;

/** The strip's rect for a seat: the plaque's width, `SEAT_STRIP.gap` under it. */
export function seatStripRect(g: SeatGeometry): Rect {
  return { x: g.box.x, y: g.box.y + g.box.h + SEAT_STRIP.gap, w: g.box.w, h: SEAT_STRIP.h };
}

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** The bet's rect around its centre (`BET` size, as the layout's own check uses). */
export function betRect(p: Point): Rect {
  return { x: p.x - BET.w / 2, y: p.y - BET.h / 2, w: BET.w, h: BET.h };
}

/** The sideways nudge of a moved bet: steps and the farthest it goes (stage px). */
const BET_NUDGE_STEP = 2;
const BET_NUDGE_MAX = 80;

/**
 * Where a seat's bet (and its collected amount at the result) goes when the seat has a strip
 * (seats whose bet sits just below them, at the top of the table): the layout's place when the strip
 * does not touch it; else straight down off the strip, nudged sideways in small steps (nearest
 * first) until it clears every rect in `avoid` (the pot, the board, the other seats' plaques, cards
 * and strips). Tested for 2 to 10 seats, one board and two (tests/seat-facts.test.ts).
 */
export function betClearOfStrip(g: SeatGeometry, strip: Rect | null, avoid: readonly Rect[] = []): Point {
  if (!strip || !overlaps(betRect(g.bet), strip)) return g.bet;
  const y = strip.y + strip.h + BET.h / 2;
  const clear = (p: Point) => {
    const r = betRect(p);
    return !overlaps(r, strip) && avoid.every((a) => !overlaps(r, a));
  };
  for (let dx = 0; dx <= BET_NUDGE_MAX; dx += BET_NUDGE_STEP) {
    for (const x of dx === 0 ? [g.bet.x] : [g.bet.x - dx, g.bet.x + dx]) {
      if (clear({ x, y })) return { x, y };
    }
  }
  return { x: g.bet.x, y };
}

/** Every seat's strip and bet on one stage: the strips of the seats in `withStrip`, the bets moved off them. */
export function stageWithStrips(seats: readonly SeatGeometry[], withStrip: (i: number) => boolean, fixed: readonly Rect[]): { strip: Rect | null; bet: Point }[] {
  const strips = seats.map((g, i) => (withStrip(i) ? seatStripRect(g) : null));
  return seats.map((g, i) => {
    const others = seats.flatMap((o, j) => (j === i ? [] : [o.box, o.cards, ...(strips[j] ? [strips[j]!] : [])]));
    return { strip: strips[i], bet: betClearOfStrip(g, strips[i], [...fixed, ...others]) };
  });
}
