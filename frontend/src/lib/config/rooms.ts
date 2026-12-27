import { t } from '@/lib/i18n';
/** Pure helpers of the Poker Sites section (contract: RoomsConfig in ./types.ts). No React, unit-tested. */
import { signed } from '../format/number';
import type { RoomCode, RoomsConfig } from './types';

export const SHIFT_MIN = -23;
export const SHIFT_MAX = 23;

/**
 * Rows of Settings › Clocks: the rooms the hero plays first (in the order given, e.g.
 * most hands first), then the others in the sites list's order. Every room is listed, so a shift is
 * never hidden behind a picker. Not checked against Hand2Note: it shows one room at a time.
 */
export function roomOrder<T extends { code: string }>(sites: readonly T[], heroRooms: readonly string[]): T[] {
  const first = heroRooms.filter((c, i) => heroRooms.indexOf(c) === i)
    .map((c) => sites.find((s) => s.code === c))
    .filter((s): s is T => s !== undefined);
  return [...first, ...sites.filter((s) => !first.includes(s))];
}

/** Every shift the select offers, -23 … +23. */
export const SHIFT_OPTIONS: readonly number[] = Array.from({ length: SHIFT_MAX - SHIFT_MIN + 1 }, (_, i) => SHIFT_MIN + i);

/** "+3", "0", "-5". */
export const shiftLabel = (hours: number): string => signed(hours, 0);

/** The room's shift (0 when unset). */
export const shiftOf = (cfg: RoomsConfig, room: RoomCode): number => cfg.time_zone_shift[room] ?? 0;

/** The config with `room` shifted by `hours`; 0 removes the room (the canonical form lists shifted rooms only). */
export function withShift(cfg: RoomsConfig, room: RoomCode, hours: number): RoomsConfig {
  const next = { ...cfg.time_zone_shift };
  if (hours === 0) delete next[room];
  else next[room] = hours;
  return { ...cfg, time_zone_shift: next };
}

/** Rooms with a shift other than 0. */
export const shiftedRooms = (cfg: RoomsConfig): RoomCode[] =>
  (Object.keys(cfg.time_zone_shift) as RoomCode[]).filter((r) => (cfg.time_zone_shift[r] ?? 0) !== 0);

export type RoomClock = 'utc' | 'stated' | 'local';

/** How a room's hand times are read, in a few words for the room's row (GET /api/sites `clock`). */
export function clockShort(clock: RoomClock | undefined): string {
  switch (clock) {
    case 'utc':
      return t('Read as UTC');
    case 'stated':
      return t('Time zone named in the history');
    default:
      return t("No time zone: this computer's clock");
  }
}

/** How a room's hand times are read, in one line (GET /api/sites `clock`). */
export function clockText(name: string, clock: RoomClock | undefined): string {
  switch (clock) {
    case 'utc':
      return t("{name} history times are read as UTC. Times are shown on your computer's clock.", { name });
    case 'stated':
      return t("{name} histories name their time zone. Times are converted to your computer's clock.", { name });
    default:
      return t("{name} histories carry no time zone. Times are read as your computer's clock.", { name });
  }
}
