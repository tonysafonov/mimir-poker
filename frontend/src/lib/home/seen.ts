/**
 * Which badge levels the player has already been shown, so a new one can be announced once. Kept
 * per workspace in localStorage (`ohm.home.badges.<workspace>`): a UI memory, not data. The shelf
 * is the whole career's, so one memory serves both session types. A memory kept per type for a
 * while (`...<workspace>.tournament`) is read once more and merged in, then dropped, so a level
 * already shown there is not announced again. Only the hero's shelf is remembered: a profile has
 * none. Pure but for `readSeen` / `writeSeen`.
 */
import type { Badge } from './badges';

export type SeenBadges = Record<string, number>;

export const seenKey = (workspaceId: number) => `ohm.home.badges.${workspaceId}`;
/** The tournament memory of the per-type shelf: read and merged, never written. */
export const legacySeenKey = (workspaceId: number) => `ohm.home.badges.${workspaceId}.tournament`;

export function parseSeen(raw: string | null): SeenBadges | null {
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(raw);
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    return Object.fromEntries(Object.entries(v).filter((e): e is [string, number] => typeof e[1] === 'number'));
  } catch {
    return null;
  }
}

/** Two memories as one: the higher level of each badge; null only when both are. */
export function mergeSeen(a: SeenBadges | null, b: SeenBadges | null): SeenBadges | null {
  if (a === null || b === null) return a ?? b;
  const out: SeenBadges = { ...a };
  for (const [id, level] of Object.entries(b)) out[id] = Math.max(out[id] ?? 0, level);
  return out;
}

export function seenOf(badges: readonly Badge[]): SeenBadges {
  return Object.fromEntries(badges.filter((b) => b.earned > 0).map((b) => [b.def.id, b.earned]));
}

/** Badges with a level the player hasn't seen. A first visit announces nothing: the whole shelf is new then. */
export function newBadges(seen: SeenBadges | null, badges: readonly Badge[]): Badge[] {
  if (seen === null) return [];
  return badges.filter((b) => b.earned > (seen[b.def.id] ?? 0));
}

export function readSeen(workspaceId: number): SeenBadges | null {
  try {
    return mergeSeen(parseSeen(localStorage.getItem(seenKey(workspaceId))), parseSeen(localStorage.getItem(legacySeenKey(workspaceId))));
  } catch {
    return null;
  }
}

export function writeSeen(workspaceId: number, seen: SeenBadges): void {
  try {
    localStorage.setItem(seenKey(workspaceId), JSON.stringify(seen));
    localStorage.removeItem(legacySeenKey(workspaceId));
  } catch {
    // localStorage unavailable: a badge is announced again next time
  }
}
