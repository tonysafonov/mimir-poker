import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { MoneyMonthRow, MoneyMonthsResponse } from '../src/lib/money/types';
import { payoutOf } from '../src/lib/money/payouts';
import { moneyYear, moneyYears, rakebackPct, yearLedger } from '../src/lib/money/view';
import { ledgerCsv } from '../src/lib/money/csv';

const row = (month: string, room: MoneyMonthRow['room'], player_id: number, x: Partial<MoneyMonthRow> = {}): MoneyMonthRow => ({
  month, room, player_id, currency: 'USD', hands: 100, won: 0, rake: 0, jackpot: 0, drop_pots: 0, drop_won_pots: 0, drop_won: 0, drop_share: 0, ...x,
});
const DATA: MoneyMonthsResponse = {
  hero: true,
  accounts: [
    { player_id: 1, room: 'GG', username: 'Hero', hero: true },
    { player_id: 2, room: 'PS', username: 'HeroPS', hero: true },
  ],
  rows: [
    row('2026-10', 'GG', 1, { won: -11.5, rake: 6.46, jackpot: 1.86, hands: 4700 }),
    row('2026-02', 'GG', 1, { won: -345.68, rake: 361.47, jackpot: 93.94, hands: 89000, drop_pots: 3, drop_won_pots: 1, drop_won: 2, drop_share: 1.5 }),
    row('2026-02', 'PS', 2, { won: 5, rake: 10, hands: 500 }),
    row('2025-12', 'GG', 1, { won: 10, rake: 1, hands: 10 }),
  ],
};
const RB = payoutOf({ id: 1, room: 'GG', username: 'Hero', date: '2026-10-31', amount: 412, currency: 'USD', description: 'Rakeback, Oct 2026', kind: 'rakeback', for_month: '2026-10' });
const NOV = payoutOf({ id: 2, room: 'GG', username: 'Hero', date: '2026-11-03', amount: 50, currency: 'USD', description: 'Leaderboard' });

test('years with hands or the hero payouts, newest first', () => {
  assert.deepEqual(moneyYears(DATA, [RB]), [2026, 2025]);
  assert.deepEqual(moneyYears(DATA, [payoutOf({ ...NOV, id: 3, date: '2027-01-05' } as never)]), [2027, 2026, 2025]);
  assert.deepEqual(moneyYears(undefined, []), []);
});

test('a year: summary, months newest first with payouts, rooms only when a month has several', () => {
  const v = moneyYear({ data: DATA, payouts: [RB, NOV], rakeback: { players: [{ room: 'PS', username: 'HeroPS', percent: 35 }] }, year: 2026 });
  assert.equal(v.blocks.length, 1);
  const b = v.blocks[0];
  assert.deepEqual(b.months.map((m) => m.month), ['2026-11', '2026-10', '2026-02']);
  const nov = b.months[0];
  assert.equal(nov.figures.hands, 0); // a payout with no hands still has its month
  assert.equal(nov.payouts.length, 1);
  assert.deepEqual(b.months[1].rooms, []); // one room: no room rows
  assert.deepEqual(b.months[2].rooms.map((r) => r.room), ['GG', 'PS']);
  assert.equal(b.months[2].addRoom, 'GG');
  assert.equal(b.summary.rakeback, 412);
  assert.equal(b.summary.bonus, 50);
  assert.ok(b.jackpotCol && b.bonusCol);
  assert.equal(b.months[1].pct?.text, 'for earlier months?');
  assert.equal(b.months[1].pct?.over, true);
  assert.equal(v.payouts, 2);
  // rooms: GG enters amounts, PS on a fixed 35 % deal shows an estimate
  assert.deepEqual(b.rooms.map((r) => [r.room, r.deal.mode, r.text]), [
    ['GG', 'amounts', '$412.00 of $463.73 = 89 %'],
    ['PS', 'fixed', '≈ +$3.50 est., not entered'],
  ]);
  assert.equal(b.rooms[0].drops, 'Cash Drops 1 of 3 won, +$2.00 (even ≈ $1.50)');
  assert.equal(b.rooms[1].drops, null);
  assert.ok(b.rooms[1].estimate && b.rooms[1].amounts);
});

test('a year without payouts and the percent base', () => {
  const v = moneyYear({ data: DATA, payouts: [], rakeback: undefined, year: 2025 });
  assert.equal(v.payouts, 0);
  assert.equal(v.blocks[0].pct, null);
  assert.equal(v.blocks[0].bonusCol, false);
  assert.equal(v.blocks[0].jackpotCol, false);
  assert.equal(v.blocks[0].rooms[0].text, 'No rakeback entered');
  assert.equal(rakebackPct({ hands: 1, won: 0, rake: 300, jackpot: 100, rakeback: 100, rakebackEntries: 1, bonus: 0, bonusEntries: 0, estimate: 0, dropPots: 0, dropWonPots: 0, dropWon: 0, dropShare: 0 })?.text, '25 %');
  assert.deepEqual(moneyYear({ data: { ...DATA, hero: false, accounts: [], rows: [] }, payouts: [RB], rakeback: undefined, year: 2026 }).blocks, []);
});

test('the CSV: the year by month, room and currency with the amounts entered', () => {
  const l = yearLedger(DATA, [RB], undefined, 2026);
  const lines = ledgerCsv(l, (r) => r).trim().split('\n');
  assert.equal(lines[0], 'Year,Month,Room,Currency,Hands,Won,Rake,Jackpot fee,Rakeback,Bonuses,Total');
  assert.deepEqual(lines.slice(1), [
    '2026,02,GG,USD,89000,-345.68,361.47,93.94,0.00,0.00,-345.68',
    '2026,02,PS,USD,500,5.00,10.00,0.00,0.00,0.00,5.00',
    '2026,10,GG,USD,4700,-11.50,6.46,1.86,412.00,0.00,400.50',
  ]);
});
