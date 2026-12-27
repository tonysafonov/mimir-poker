/**
 * The money ledger of Results (docs/specs/MODERN-UI.md "Results", "Rake and rakeback" and "Months"):
 * the hand side per month, room and currency (POST /api/money/months, ./types.ts) joined with the
 * player's payouts (./payouts.ts) and the fixed rakeback deals' estimates (./deals.ts). Pure,
 * unit-tested (tests/money-ledger.test.ts). Mimir Poker's own: nothing here has a Hand2Note number.
 *
 * Rules:
 * - Currencies never add up: one block per currency (hands by their stakes, payouts by theirs).
 * - Won (from hands) is the result; Won with rakeback = Won + the rakeback and bonus amounts entered.
 *   Estimates of fixed deals are never added: they show grey until an amount is entered.
 * - Payouts join when they are cash (`game` cash), of the target's hero accounts (`MoneyAccount.hero`),
 *   and for a month inside the filter's date window (`monthWindow`). Tournament and both-games payouts
 *   are listed apart and never join a cash total.
 * - A fixed deal's estimate for a month and room without a rakeback amount entered = the rows'
 *   (rake + jackpot fee) × the account's percent: what the Stats tab's Rakeback stat counts.
 * - the rakeback percent = rakeback entered / (rake + jackpot fee) of the same rows: the base the
 *   Rakeback stat multiplies by a deal's percent.
 */
import type { RakebackConfig, RoomCode } from '@/lib/config/types';
import type { Step } from '@/lib/reports/types';
import { accountRates, roomDeals } from './deals';
import type { MoneyAccount, MoneyMonthRow, Payout, RoomDeal } from './types';

export interface MoneyFigures {
  hands: number;
  won: number;
  rake: number;
  jackpot: number;
  /** Rakeback amounts entered. */
  rakeback: number;
  rakebackEntries: number;
  /** Bonus amounts entered. */
  bonus: number;
  bonusEntries: number;
  /** Fixed deals' estimate where no rakeback amount is entered (never added to a total). */
  estimate: number;
  dropPots: number;
  dropWonPots: number;
  dropWon: number;
  dropShare: number;
}

export interface LedgerRoom extends MoneyFigures {
  room: RoomCode;
  payouts: Payout[];
}

export interface LedgerMonth extends MoneyFigures {
  /** 'YYYY-MM' */
  month: string;
  rooms: LedgerRoom[];
  /** The room an inline "+ Add" prefills: the one with the most rake that month, else the first hero room. */
  addRoom: RoomCode | null;
}

export interface LedgerYear extends MoneyFigures {
  year: number;
  /** Newest first. */
  months: LedgerMonth[];
}

export interface LedgerBlock extends MoneyFigures {
  currency: string;
  /** Newest first. */
  years: LedgerYear[];
}

export interface Ledger {
  blocks: LedgerBlock[];
  /** Tournament and both-games payouts of the window, apart from every cash total. */
  tournament: Payout[];
  /** Cash payouts joined (0: "No rakeback entered: totals are Won"). */
  payouts: number;
  deals: RoomDeal[];
}

/** The months a filter's date step covers ('YYYY-MM', inclusive; null = open), or null without a date step. */
export interface MonthWindow {
  from: string | null;
  to: string | null;
}

export function monthWindow(chain: readonly Step[]): MonthWindow | null {
  let w: MonthWindow | null = null;
  const narrow = (from: string | null, to: string | null) => {
    const cur = w ?? { from: null, to: null };
    w = {
      from: from !== null && (cur.from === null || from > cur.from) ? from : cur.from,
      to: to !== null && (cur.to === null || to < cur.to) ? to : cur.to,
    };
  };
  for (const s of chain) {
    if (s.k === 'date') {
      if (s.last_session) narrow(null, null);
      else narrow(s.from ? s.from.slice(0, 7) : null, s.to ? s.to.slice(0, 7) : null);
    } else if (s.k === 'month' && s.year !== undefined && s.v.length > 0) {
      const ms = [...s.v].sort((a, b) => a - b);
      const ym = (m: number) => `${s.year}-${String(m).padStart(2, '0')}`;
      narrow(ym(ms[0]), ym(ms[ms.length - 1]));
    } else if (s.k === 'year' && s.v.length > 0) {
      const ys = [...s.v].sort((a, b) => a - b);
      narrow(`${ys[0]}-01`, `${ys[ys.length - 1]}-12`);
    }
  }
  return w;
}

const inWindow = (month: string, w: MonthWindow | null) =>
  w === null || ((w.from === null || month >= w.from) && (w.to === null || month <= w.to));

/**
 * Payouts apply only when nothing but the time and the room narrows the hands: they are per month and
 * room. Allowed: a date (not Last Session), a calendar month of one year, a year, a room.
 */
export function payoutsApply(chain: readonly Step[]): boolean {
  return chain.every((s) => (s.k === 'date' && !s.last_session) || (s.k === 'month' && s.year !== undefined) || s.k === 'year' || s.k === 'room');
}

const FIGURE_KEYS = [
  'hands', 'won', 'rake', 'jackpot', 'rakeback', 'rakebackEntries', 'bonus', 'bonusEntries',
  'estimate', 'dropPots', 'dropWonPots', 'dropWon', 'dropShare',
] as const satisfies readonly (keyof MoneyFigures)[];

/** The figures part of a ledger row (a room, a month, a year). */
export function figuresOf(x: MoneyFigures): MoneyFigures {
  return Object.fromEntries(FIGURE_KEYS.map((k) => [k, x[k]])) as unknown as MoneyFigures;
}

const zero = (): MoneyFigures => Object.fromEntries(FIGURE_KEYS.map((k) => [k, 0])) as unknown as MoneyFigures;

function add(into: MoneyFigures, f: MoneyFigures): void {
  for (const k of FIGURE_KEYS) into[k] += f[k];
}

function fromRow(r: MoneyMonthRow): MoneyFigures {
  return {
    ...zero(),
    hands: r.hands, won: r.won, rake: r.rake, jackpot: r.jackpot,
    dropPots: r.drop_pots, dropWonPots: r.drop_won_pots, dropWon: r.drop_won, dropShare: r.drop_share,
  };
}

/** Won with rakeback and bonuses: the result plus the amounts entered (estimates left out). */
export const totalOf = (f: MoneyFigures): number => f.won + f.rakeback + f.bonus;

/** Rake + jackpot fee: the Rakeback stat's base (the Stats tab's Rake Paid). */
export const rakePaidOf = (f: MoneyFigures): number => f.rake + f.jackpot;

/** Rakeback entered as a percent of the rake + jackpot fee of the same rows; null without an amount or rake. */
export function rakebackPercent(f: MoneyFigures): number | null {
  const paid = rakePaidOf(f);
  return f.rakebackEntries > 0 && paid > 0 ? (f.rakeback / paid) * 100 : null;
}

/** Won before rake and jackpot fee. */
export const beforeRakeOf = (f: MoneyFigures): number => f.won + f.rake + f.jackpot;

export interface LedgerInput {
  rows: readonly MoneyMonthRow[];
  accounts: readonly MoneyAccount[];
  payouts: readonly Payout[];
  rakeback: RakebackConfig | undefined;
  /** The filter's date window (`monthWindow`). */
  window: MonthWindow | null;
  /** False (a situation filter, another player): no payouts, deals or estimates. */
  withPayouts: boolean;
}

export function buildLedger(input: LedgerInput): Ledger {
  const { rows, accounts, window, withPayouts } = input;
  const heroKeys = new Set(accounts.filter((a) => a.hero).map((a) => `${a.room}\u0000${a.username}`));
  const mine = (p: Payout) => withPayouts && heroKeys.has(`${p.room}\u0000${p.username}`) && inWindow(p.month, window);
  const cash = input.payouts.filter((p) => p.game === 'cash' && mine(p));
  const tournament = input.payouts.filter((p) => p.game !== 'cash' && mine(p))
    .sort((a, b) => b.month.localeCompare(a.month) || a.id - b.id);
  const rates = withPayouts ? accountRates(input.rakeback, accounts) : new Map<number, number>();
  const deals = withPayouts ? roomDeals(input.rakeback, accounts) : [];

  // currency -> month -> room -> cell
  type Cell = { f: MoneyFigures; rows: MoneyMonthRow[]; payouts: Payout[] };
  const tree = new Map<string, Map<string, Map<RoomCode, Cell>>>();
  const cell = (cur: string, month: string, room: RoomCode): Cell => {
    let months = tree.get(cur);
    if (!months) tree.set(cur, (months = new Map()));
    let rooms = months.get(month);
    if (!rooms) months.set(month, (rooms = new Map()));
    let c = rooms.get(room);
    if (!c) rooms.set(room, (c = { f: zero(), rows: [], payouts: [] }));
    return c;
  };
  for (const r of rows) {
    const c = cell(r.currency, r.month, r.room);
    add(c.f, fromRow(r));
    c.rows.push(r);
  }
  for (const p of cash) {
    const c = cell(p.currency, p.month, p.room);
    c.payouts.push(p);
    if (p.kind === 'rakeback') {
      c.f.rakeback += p.amount;
      c.f.rakebackEntries += 1;
    } else {
      c.f.bonus += p.amount;
      c.f.bonusEntries += 1;
    }
  }
  for (const months of tree.values()) {
    for (const rooms of months.values()) {
      for (const c of rooms.values()) {
        if (c.f.rakebackEntries > 0) continue;
        c.f.estimate = c.rows.reduce((s, r) => s + (r.rake + r.jackpot) * (rates.get(r.player_id) ?? 0), 0);
      }
    }
  }

  const heroRooms = [...new Set(accounts.filter((a) => a.hero).map((a) => a.room))].sort();
  const blocks: LedgerBlock[] = [];
  const currencies = [...tree.keys()].sort((a, b) => (a === 'USD' ? -1 : b === 'USD' ? 1 : a.localeCompare(b)));
  for (const currency of currencies) {
    const months = tree.get(currency)!;
    const block: LedgerBlock = { ...zero(), currency, years: [] };
    const byYear = new Map<number, LedgerYear>();
    for (const month of [...months.keys()].sort().reverse()) {
      const rooms = [...months.get(month)!.entries()].sort(([a], [b]) => a.localeCompare(b));
      const m: LedgerMonth = { ...zero(), month, rooms: [], addRoom: null };
      for (const [room, c] of rooms) {
        m.rooms.push({ ...c.f, room, payouts: c.payouts.sort((a, b) => a.id - b.id) });
        add(m, c.f);
      }
      const withRake = m.rooms.filter((r) => r.rake > 0 && heroRooms.includes(r.room)).sort((a, b) => b.rake - a.rake);
      m.addRoom = withRake[0]?.room ?? heroRooms[0] ?? null;
      const year = Number(month.slice(0, 4));
      let y = byYear.get(year);
      if (!y) {
        byYear.set(year, (y = { ...zero(), year, months: [] }));
        block.years.push(y);
      }
      y.months.push(m);
      add(y, m);
      add(block, m);
    }
    blocks.push(block);
  }
  return { blocks, tournament, payouts: cash.length, deals };
}

/** Months as one sorted list (newest first) of a block, for a flat view or the CSV. */
export function blockMonths(block: LedgerBlock): LedgerMonth[] {
  return block.years.flatMap((y) => y.months);
}
