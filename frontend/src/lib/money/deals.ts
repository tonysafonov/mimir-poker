/**
 * Rakeback deals per room (lib/money/types.ts `RoomDeal`), read from and written to Configuration ›
 * Rakeback (a percent per account, the Rakeback stat's input). No key of its own: a room of the
 * target's hero accounts with a percent is on a fixed deal, without one the player enters amounts,
 * so the percents entered before (Settings › Money) are fixed deals of their rooms as they were.
 * Pure, unit-tested (tests/money-ledger.test.ts).
 */
import type { RakebackConfig, RoomCode } from '@/lib/config/types';
import { withRakeback, withoutRakeback } from '@/lib/config/money';
import type { MoneyAccount, RoomDeal } from './types';

const heroAccounts = (accounts: readonly MoneyAccount[]) => accounts.filter((a) => a.hero);

/** The rooms of the target's hero accounts, in room order, each with its deal. */
export function roomDeals(cfg: RakebackConfig | undefined, accounts: readonly MoneyAccount[]): RoomDeal[] {
  const rooms = [...new Set(heroAccounts(accounts).map((a) => a.room))].sort();
  return rooms.map((room) => {
    const names = new Set(heroAccounts(accounts).filter((a) => a.room === room).map((a) => a.username));
    const pcts = (cfg?.players ?? []).filter((p) => p.room === room && names.has(p.username)).map((p) => p.percent);
    if (pcts.length === 0) return { room, mode: 'amounts' };
    return { room, mode: 'fixed', percent: Math.max(...pcts), mixed: new Set(pcts).size > 1 };
  });
}

/** Rate (percent / 100) per account id of the fixed deals: what the Rakeback stat multiplies rake paid by. */
export function accountRates(cfg: RakebackConfig | undefined, accounts: readonly MoneyAccount[]): Map<number, number> {
  const pct = new Map((cfg?.players ?? []).map((p) => [`${p.room}\u0000${p.username}`, p.percent]));
  const out = new Map<number, number>();
  for (const a of heroAccounts(accounts)) {
    const p = pct.get(`${a.room}\u0000${a.username}`);
    if (p !== undefined) out.set(a.player_id, p / 100);
  }
  return out;
}

/**
 * The rakeback list with a room's deal set for the target's hero accounts in it: `fixed` gives each of
 * them the percent, `amounts` removes their percents. Other rooms and other players' entries stay.
 */
export function withRoomDeal(
  cfg: RakebackConfig,
  accounts: readonly MoneyAccount[],
  room: RoomCode,
  deal: { mode: 'amounts' } | { mode: 'fixed'; percent: number },
): RakebackConfig {
  let next = cfg;
  for (const a of heroAccounts(accounts).filter((x) => x.room === room)) {
    next = deal.mode === 'fixed'
      ? withRakeback(next, { room, username: a.username, percent: deal.percent })
      : withoutRakeback(next, { room, username: a.username });
  }
  return next;
}
