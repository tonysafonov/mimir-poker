/**
 * Payouts (lib/money/types.ts `Payout`) read from and written to Configuration › Bonuses. Pure,
 * unit-tested (tests/money-payouts.test.ts).
 *
 * Stored as a `BonusEntry` so the Bonus stat and the graph's rakeback line keep reading it: the form
 * asks no description, so a generated one is stored ("Rakeback, Oct 2026": English, a stored value);
 * the date is the last day of the month it is for, or today while that month is running (the Bonus
 * stat counts an entry on the days the report's hands cover; not checked against Hand2Note: chosen).
 */
import type { BonusCurrency, BonusEntry, BonusesConfig, RoomCode } from '@/lib/config/types';
import { sortBonuses, withBonus } from '@/lib/config/money';
import type { Payout, PayoutGame, PayoutKind } from './types';

const MONTH_ABBR = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export const isMonth = (s: string): boolean => MONTH_RE.test(s);

/** A stored entry as a payout: an entry without the payout fields is a cash bonus of its date's month. */
export function payoutOf(b: BonusEntry): Payout {
  return {
    id: b.id,
    room: b.room,
    username: b.username,
    amount: b.amount,
    currency: b.currency,
    kind: b.kind ?? 'bonus',
    month: b.for_month && isMonth(b.for_month) ? b.for_month : b.date.slice(0, 7),
    game: b.game ?? 'cash',
    date: b.date,
    description: b.description,
  };
}

export function payoutsOf(cfg: BonusesConfig | undefined): Payout[] {
  return (cfg?.bonuses ?? []).map(payoutOf);
}

/** The stored description of a payout the form adds: "Rakeback, Oct 2026" / "Bonus, Oct 2026". */
export function payoutDescription(kind: PayoutKind, month: string): string {
  const [y, m] = month.split('-').map(Number);
  return `${kind === 'rakeback' ? 'Rakeback' : 'Bonus'}, ${MONTH_ABBR[m - 1]} ${y}`;
}

/** The stored date: the month's last day, or `today` ('YYYY-MM-DD') when that is earlier. */
export function payoutDate(month: string, today: string): string {
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const end = `${month}-${String(last).padStart(2, '0')}`;
  return today < end && today.startsWith(month) ? today : end;
}

/** What the form sends: the room's account, the amount and the payout fields. */
export interface PayoutInput {
  room: RoomCode;
  username: string;
  amount: number;
  currency: BonusCurrency;
  kind: PayoutKind;
  month: string;
  game: PayoutGame;
}

export function isValidPayout(p: PayoutInput): boolean {
  return Number.isFinite(p.amount) && p.amount > 0 && isMonth(p.month) && p.username.trim() !== '';
}

function entryOf(p: PayoutInput, today: string): Omit<BonusEntry, 'id'> {
  return {
    room: p.room,
    username: p.username.trim(),
    date: payoutDate(p.month, today),
    amount: p.amount,
    currency: p.currency,
    description: payoutDescription(p.kind, p.month),
    kind: p.kind,
    for_month: p.month,
    game: p.game,
  };
}

/** The list with the payout added (a new id, as a bonus gets). */
export function withPayout(cfg: BonusesConfig, p: PayoutInput, today: string): BonusesConfig {
  return withBonus(cfg, entryOf(p, today));
}

/**
 * The list with entry `id` replaced by the edited payout (same id). A description the player wrote
 * (an entry from the old Settings form) stays; a generated one follows the new kind and month.
 */
export function withPayoutEdited(cfg: BonusesConfig, id: number, p: PayoutInput, today: string): BonusesConfig {
  return {
    bonuses: sortBonuses(cfg.bonuses.map((b) => {
      if (b.id !== id) return b;
      const next = { ...entryOf(p, today), id };
      const old = payoutOf(b);
      const generated = b.description === payoutDescription(old.kind, old.month);
      return generated ? next : { ...next, description: b.description };
    })),
  };
}

/**
 * The list with entries `ids` turned into bonuses (a room switched to a fixed deal keeps its amounts
 * as bonuses, so the Stats tab's Rakeback (the deal) and Bonus never count the same money). A
 * generated description follows the kind; one the player wrote stays.
 */
export function asBonuses(cfg: BonusesConfig, ids: readonly number[]): BonusesConfig {
  const set = new Set(ids);
  return {
    bonuses: cfg.bonuses.map((b) => {
      if (!set.has(b.id)) return b;
      const old = payoutOf(b);
      const generated = b.description === payoutDescription(old.kind, old.month);
      return { ...b, kind: 'bonus', ...(generated ? { description: payoutDescription('bonus', old.month) } : {}) };
    }),
  };
}

/** The list without entries `ids`. */
export function withoutPayouts(cfg: BonusesConfig, ids: readonly number[]): BonusesConfig {
  const set = new Set(ids);
  return { bonuses: cfg.bonuses.filter((b) => !set.has(b.id)) };
}

/** The rakeback amounts entered for a room's accounts (any month, any games). */
export function rakebackOfRoom(payouts: readonly Payout[], room: RoomCode, usernames: ReadonlySet<string>): Payout[] {
  return payouts.filter((p) => p.kind === 'rakeback' && p.room === room && usernames.has(p.username));
}
