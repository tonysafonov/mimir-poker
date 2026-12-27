/**
 * The Money tab (docs/specs/MODERN-UI.md "Money"): one year of the hero's cash money, per currency —
 * the summary line, the months (newest first) with their payouts, the rooms with their rakeback
 * deals. Built on the ledger (./ledger.ts) of GET /api/money/hero and the payouts / deals the player
 * entered. Pure, unit-tested (tests/money-view.test.ts). Mimir Poker's own: no Hand2Note number.
 */
import type { RakebackConfig, RoomCode } from '@/lib/config/types';
import { moneyGrouped, signedMoneyGrouped, trimmed } from '@/lib/format';
import { t } from '@/lib/i18n';
import { buildLedger, figuresOf, totalOf, type LedgerBlock, type LedgerMonth, type MoneyFigures } from './ledger';
import type { MoneyMonthsResponse, Payout, RoomDeal } from './types';

/** Years with hands or payouts of the hero, newest first. */
export function moneyYears(data: MoneyMonthsResponse | undefined, payouts: readonly Payout[]): number[] {
  const heroKeys = new Set((data?.accounts ?? []).filter((a) => a.hero).map((a) => `${a.room}\u0000${a.username}`));
  const ys = new Set<number>();
  for (const r of data?.rows ?? []) ys.add(Number(r.month.slice(0, 4)));
  for (const p of payouts) if (p.game === 'cash' && heroKeys.has(`${p.room}\u0000${p.username}`)) ys.add(Number(p.month.slice(0, 4)));
  return [...ys].sort((a, b) => b - a);
}

/** Rakeback entered as a percent of rake + jackpot fee; over 100 % it is likely for earlier months. */
export interface PctView {
  text: string;
  over: boolean;
}

export function rakebackPct(f: MoneyFigures): PctView | null {
  const base = f.rake + f.jackpot;
  if (f.rakebackEntries === 0 || base <= 0) return null;
  const p = (f.rakeback / base) * 100;
  return p > 100 ? { text: t('for earlier months?'), over: true } : { text: `${trimmed(p, p < 10 ? 1 : 0)} %`, over: false };
}

export interface MoneyMonthView {
  month: string;
  figures: MoneyFigures;
  pct: PctView | null;
  /** The month's rooms, only when it has more than one. */
  rooms: { room: RoomCode; figures: MoneyFigures }[];
  /** Every payout of the month, its rooms in order. */
  payouts: Payout[];
  /** The room "+" prefills: the one with the most rake that month. */
  addRoom: RoomCode | null;
}

export interface MoneyRoomView {
  room: RoomCode;
  deal: RoomDeal;
  /** "$412.00 of $1,267.28 = 33 %", "≈ +$17.00 est., not entered", "No rakeback entered". */
  text: string;
  estimate: boolean;
  /** The text holds an amount (the money eye hides it). */
  amounts: boolean;
  /** "Cash Drops 115 of 715 won, +$103.30 (even ≈ $103.77)"; null without drops. */
  drops: string | null;
}

export interface MoneyBlockView {
  currency: string;
  summary: MoneyFigures;
  pct: PctView | null;
  /** Columns shown only when the year has them. */
  jackpotCol: boolean;
  bonusCol: boolean;
  months: MoneyMonthView[];
  rooms: MoneyRoomView[];
}

export interface MoneyYearView {
  year: number;
  blocks: MoneyBlockView[];
  /** Cash payouts in the year (0: "No rakeback entered: Total is Won"). */
  payouts: number;
  /** Tournament and both-games payouts of the year: listed apart, never in a cash number. */
  tournament: Payout[];
}

function monthView(m: LedgerMonth): MoneyMonthView {
  const figures = figuresOf(m);
  return {
    month: m.month,
    figures,
    pct: rakebackPct(figures),
    rooms: m.rooms.length > 1 ? m.rooms.map((r) => ({ room: r.room, figures: figuresOf(r) })) : [],
    payouts: m.rooms.flatMap((r) => r.payouts),
    addRoom: m.addRoom,
  };
}

function roomViews(block: LedgerBlock, deals: readonly RoomDeal[]): MoneyRoomView[] {
  const sums = new Map<RoomCode, MoneyFigures>();
  for (const y of block.years) {
    for (const m of y.months) {
      for (const r of m.rooms) {
        const cur = sums.get(r.room);
        const f = figuresOf(r);
        if (!cur) sums.set(r.room, f);
        else for (const k of Object.keys(f) as (keyof MoneyFigures)[]) cur[k] += f[k];
      }
    }
  }
  const cur = block.currency;
  return deals.flatMap((deal) => {
    const f = sums.get(deal.room);
    if (!f) return [];
    const paid = f.rake + f.jackpot;
    let text: string;
    let estimate = false;
    if (f.rakebackEntries > 0) {
      const pct = paid > 0 ? (f.rakeback / paid) * 100 : null;
      text = pct === null
        ? moneyGrouped(f.rakeback, cur)
        : t('{rakeback} of {paid} = {pct} %', { rakeback: moneyGrouped(f.rakeback, cur), paid: moneyGrouped(paid, cur), pct: trimmed(pct, pct < 10 ? 1 : 0) });
    } else if (f.estimate > 0) {
      text = t('≈ {amount} est., not entered', { amount: signedMoneyGrouped(f.estimate, cur) });
      estimate = true;
    } else text = t('No rakeback entered');
    const drops = f.dropPots > 0
      ? t('Cash Drops {won} of {pots} won, {amount} (even ≈ {share})', {
        won: f.dropWonPots, pots: f.dropPots, amount: signedMoneyGrouped(f.dropWon, cur), share: moneyGrouped(f.dropShare, cur),
      })
      : null;
    return [{ room: deal.room, deal, text, estimate, amounts: f.rakebackEntries > 0 || f.estimate > 0, drops }];
  });
}

/** The ledger of one year: that year's rows, and payouts for its months. */
export function yearLedger(data: MoneyMonthsResponse, payouts: readonly Payout[], rakeback: RakebackConfig | undefined, year: number) {
  return buildLedger({
    rows: data.rows.filter((r) => r.month.startsWith(`${year}-`)),
    accounts: data.accounts,
    payouts,
    rakeback,
    window: { from: `${year}-01`, to: `${year}-12` },
    withPayouts: data.hero,
  });
}

/** One year of the hero's money, one block per currency (dollars first). */
export function moneyYear(input: {
  data: MoneyMonthsResponse;
  payouts: readonly Payout[];
  rakeback: RakebackConfig | undefined;
  year: number;
}): MoneyYearView {
  const { data, year } = input;
  const ledger = yearLedger(data, input.payouts, input.rakeback, year);
  const blocks = ledger.blocks
    .map((b): MoneyBlockView | null => {
      const y = b.years.find((x) => x.year === year);
      if (!y) return null;
      const summary = figuresOf(y);
      return {
        currency: b.currency,
        summary,
        pct: rakebackPct(summary),
        jackpotCol: Math.abs(summary.jackpot) >= 0.005,
        bonusCol: summary.bonusEntries > 0,
        months: y.months.map(monthView),
        rooms: roomViews({ ...b, years: [y] }, ledger.deals),
      };
    })
    .filter((b): b is MoneyBlockView => b !== null);
  return { year, blocks, payouts: ledger.payouts, tournament: ledger.tournament };
}

export { totalOf };
