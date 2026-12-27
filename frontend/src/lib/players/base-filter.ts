/**
 * Hand2Note's player base filter of the Multiple Players tab: Base Stats (Hands, VPIP, PFR, VPIP-PFR), Winnings (cash:
 * Won EV, bb/100 EV, Won from Hero; tournament: Chip EV per tournament, Tournaments) and Other
 * (Poker Site, Color Marker, Fish / Reg, Alias / Excluding Alias). The backend applies it
 * (GET /api/players, backend app/api/players.py PlayerFilter). Pure; tests in tests/player-base-filter.test.ts.
 *
 * Left out, with the reason: Hand2Note's Badge (no badges here); Tournament ROI (needs every
 * player's buy-ins and prizes, which only the hero's own tournament summaries carry); the
 * "Additional Stats" boolean stat expression (Mimir Poker has no stat expression language or
 * evaluator over player-level stats to build it on).
 */
import type { PlayerFilterParams } from '../api';
import { shortenAlways } from '../format';
import type { SessionType } from './types';
import { pluralWord, t } from '@/lib/i18n';

/** A From / To pair as typed (empty = open end). */
export interface RangeText {
  from: string;
  to: string;
}

export type RangeKey = 'hands' | 'vpip' | 'pfr' | 'gap' | 'won_ev' | 'bb100_ev' | 'won_from_hero' | 'tournaments' | 'chip_ev_t';

export interface BaseFilterDraft {
  ranges: Partial<Record<RangeKey, RangeText>>;
  site: string;
  /** Colour marker id as a string; '' = any. */
  marker: string;
  reg: '' | 'reg' | 'fish';
  /** Alias ids as strings; '' = none. */
  alias: string;
  excludeAlias: string;
}

export const EMPTY_BASE_FILTER: BaseFilterDraft = { ranges: {}, site: '', marker: '', reg: '', alias: '', excludeAlias: '' };

export interface RangeField {
  key: RangeKey;
  label: string;
  /** Whole numbers only (Hand2Note takes whole numbers there: Hands, Tournaments). */
  int?: boolean;
}

export interface RangeSection {
  title: string;
  fields: RangeField[];
}

/** The range sections of a session type, in Hand2Note's order. */
export function rangeSections(session: SessionType): RangeSection[] {
  const base: RangeSection = {
    title: t('Base Stats'),
    fields: [
      { key: 'hands', label: t('Hands'), int: true },
      { key: 'vpip', label: 'VPIP' },
      { key: 'pfr', label: 'PFR' },
      { key: 'gap', label: 'VPIP-PFR' },
    ],
  };
  const winnings: RangeSection = session === 'tournament'
    ? { title: t('Winnings'), fields: [{ key: 'chip_ev_t', label: 'Chip EV' }, { key: 'tournaments', label: t('Tournaments'), int: true }] }
    : { title: t('Winnings'), fields: [{ key: 'won_ev', label: 'Won EV' }, { key: 'bb100_ev', label: 'bb/100 EV' }, { key: 'won_from_hero', label: 'Won from Hero' }] };
  return [base, winnings];
}

function parseNum(text: string, int: boolean): number | undefined {
  const s = text.trim().replace(',', '.');
  if (s === '') return undefined;
  const n = Number(s);
  if (!Number.isFinite(n)) return undefined;
  return int ? Math.trunc(n) : n;
}

/**
 * The draft as query parameters for `session`: ranges of the other session type are left out, a
 * From above its To is swapped, Hands From becomes the list's min_hands (returned apart: the
 * endpoint's own parameter, default 20 there).
 */
export function baseFilterParams(d: BaseFilterDraft, session: SessionType): { filter: PlayerFilterParams; minHands?: number } {
  const f: PlayerFilterParams = {};
  let minHands: number | undefined;
  const fields = rangeSections(session).flatMap((s) => s.fields);
  for (const field of fields) {
    const r = d.ranges[field.key];
    if (!r) continue;
    let lo = parseNum(r.from, !!field.int);
    let hi = parseNum(r.to, !!field.int);
    if (lo !== undefined && hi !== undefined && lo > hi) [lo, hi] = [hi, lo];
    if (field.key === 'hands') {
      minHands = lo;
      if (hi !== undefined) f.max_hands = hi;
      continue;
    }
    const k = field.key;
    if (lo !== undefined) (f as Record<string, number>)[`${k}_min`] = lo;
    if (hi !== undefined) (f as Record<string, number>)[`${k}_max`] = hi;
  }
  if (d.site) f.site = d.site;
  if (d.marker) f.marker = Number(d.marker);
  if (d.reg) f.reg = d.reg === 'reg';
  if (d.alias) f.alias_id = Number(d.alias);
  if (d.excludeAlias) f.exclude_alias_id = Number(d.excludeAlias);
  return { filter: f, minHands };
}

/** Whether the draft filters anything. */
export function isBaseFilterSet(d: BaseFilterDraft): boolean {
  return Object.values(d.ranges).some((r) => r && (r.from.trim() !== '' || r.to.trim() !== ''))
    || d.site !== '' || d.marker !== '' || d.reg !== '' || d.alias !== '' || d.excludeAlias !== '';
}

/**
 * Hand2Note's summary line: "x players, y hands
 * found", both counts shortened ("1.2k", "44k", "2.5m").
 */
export function foundSummary(players: number, hands: number): string {
  return t('{players} {playerWord}, {hands} {handWord} found', {
    players: shortenAlways(players), playerWord: pluralWord(players, 'player', 'players'),
    hands: shortenAlways(hands), handWord: pluralWord(hands, 'hand', 'hands'),
  });
}

/** Undo / redo of a value (the Multiple Players selection: Hand2Note's undo / redo of that selection). */
export interface History<T> {
  past: T[];
  present: T;
  future: T[];
}

export const historyOf = <T,>(present: T): History<T> => ({ past: [], present, future: [] });

/** A new present; the redo list is dropped. */
export function pushHistory<T>(h: History<T>, next: T): History<T> {
  return { past: [...h.past, h.present], present: next, future: [] };
}

export function undoHistory<T>(h: History<T>): History<T> {
  if (h.past.length === 0) return h;
  return { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future] };
}

export function redoHistory<T>(h: History<T>): History<T> {
  if (h.future.length === 0) return h;
  return { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1) };
}
