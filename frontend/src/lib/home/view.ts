/**
 * What Home shows and for whom (docs/specs/MODERN-UI.md "Home"). Pure but for the stored session
 * type (`readHomeType` / `writeHomeType`).
 *
 * - The session type: Cash or Tournaments, one switch over the whole screen (the card's stats and
 *   stake, the curve, the records, the highlight). The level, the medals and the badge shelf are
 *   the whole career's: time on the game doesn't split by format. The pick is remembered across
 *   launches; a pick the player has no hands of falls back to the type with more hands.
 * - Whose Home it is: the active hero gets the career (card, level, badges); anyone else the rail
 *   reports on (another player, an alias, a multi-select) gets a profile: the sample first, no
 *   badges, no level.
 */
import type { PlayerTarget, SessionType } from '@/lib/players/types';
import type { CareerResponse } from './types';

/** localStorage key of the picked session type (global: a player's game, not a workspace's). */
export const HOME_TYPE_KEY = 'ohm.home.sessionType';

export function parseHomeType(raw: string | null): SessionType | null {
  return raw === 'cash' || raw === 'tournament' ? raw : null;
}

export function readHomeType(): SessionType | null {
  try {
    return parseHomeType(localStorage.getItem(HOME_TYPE_KEY));
  } catch {
    return null;
  }
}

export function writeHomeType(type: SessionType): void {
  try {
    localStorage.setItem(HOME_TYPE_KEY, type);
  } catch {
    // localStorage unavailable: the pick lasts until the window reloads
  }
}

/** The session type with more hands; cash on a tie or with none. */
export function mainType(career: Pick<CareerResponse, 'cash' | 'tournament'>): SessionType {
  return (career.tournament?.hands ?? 0) > (career.cash?.hands ?? 0) ? 'tournament' : 'cash';
}

/** The session types the player has hands of, cash first. */
export function typesOf(career: Pick<CareerResponse, 'cash' | 'tournament'>): SessionType[] {
  return [career.cash ? 'cash' : null, career.tournament ? 'tournament' : null].filter((x): x is SessionType => x !== null);
}

/** The type Home shows: the pick when the player has hands of it, else the main type. */
export function shownType(career: Pick<CareerResponse, 'cash' | 'tournament'>, picked: SessionType | null): SessionType {
  return picked && typesOf(career).includes(picked) ? picked : mainType(career);
}

/**
 * What an error adds to "Couldn't load the career figures": the client's message without the
 * same words again (`getCareer` puts them first), or null when it says nothing more.
 */
export function errorDetail(message: string, prefix: string): string | null {
  const rest = message.startsWith(prefix) ? message.slice(prefix.length).replace(/^[:.\s]+/, '') : message;
  return rest.trim() ? rest.trim() : null;
}

/**
 * Home reads as a profile when the rail reports on anyone but the active hero. The rail stores the
 * hero as no player (`null`, RailPlayer's pick), so any target is someone else: another player, an
 * alias, a multi-select. A coach reading a student's alias gets the profile too.
 */
export function isProfile(player: PlayerTarget | null): boolean {
  return player !== null;
}
