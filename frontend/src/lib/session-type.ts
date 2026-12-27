/**
 * Session type helpers (contract: lib/players/types.ts `SessionType`, `SessionTypeCounts`), pure.
 *
 * Hand2Note's screens report on one session type, Cash or Tournament. A screen stores the type the
 * user picked; nothing stored (null) = the target's most relevant type (`SessionTypeCounts`), cash
 * until that is known. Requests only carry `session_type` for tournaments, so cash requests (and
 * their query keys, the persisted cache) are what they were before.
 */
import type { SessionType, SessionTypeCounts } from './players/types';
import { t as tr } from './i18n';

export const SESSION_TYPES: readonly SessionType[] = ['cash', 'tournament'];

export function isSessionType(v: unknown): v is SessionType {
  return v === 'cash' || v === 'tournament';
}

/** A stored value: a session type, anything else → null (= the most relevant one). */
export function parseSessionType(v: unknown): SessionType | null {
  return isSessionType(v) ? v : null;
}

/** The type a screen shows: the stored pick, else the target's most relevant type, else cash. */
export function resolveSessionType(stored: SessionType | null | undefined, counts: SessionTypeCounts | null | undefined): SessionType {
  return stored ?? counts?.most_relevant ?? 'cash';
}

/** Request params of a session type: `{}` for cash, `{session_type: 'tournament'}` otherwise. */
export function sessionParam(t: SessionType | null | undefined): { session_type?: SessionType } {
  return t === 'tournament' ? { session_type: 'tournament' } : {};
}

/** Select item label (Hand2Note's Sessions "Cash/Tournament" select). */
export function sessionLabel(t: SessionType): string {
  return t === 'tournament' ? tr('Tournament') : tr('Cash');
}

/** Hands of one session type in the counts. */
export function handsOf(counts: SessionTypeCounts | null | undefined, t: SessionType): number {
  if (!counts) return 0;
  return t === 'tournament' ? counts.tournament_hands : counts.cash_hands;
}

