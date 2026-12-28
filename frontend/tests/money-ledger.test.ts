import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { BonusEntry } from '../src/lib/config/types';
import { payoutDate, payoutDescription, payoutOf, withPayout, withPayoutEdited, isValidPayout } from '../src/lib/money/payouts';
import { accountRates, roomDeals, withRoomDeal } from '../src/lib/money/deals';
import { buildLedger, monthWindow, payoutsApply, rakebackPercent, totalOf, beforeRakeOf } from '../src/lib/money/ledger';
import type { MoneyAccount, MoneyMonthRow } from '../src/lib/money/types';

const HERO: MoneyAccount = { player_id: 1, room: 'GG', username: 'Hero', hero: true };
const STARS: MoneyAccount = { player_id: 2, room: 'PS', username: 'HeroPS', hero: true };

function row(month: string, room: MoneyMonthRow['room'], player_id: number, x: Partial<MoneyMonthRow> = {}): MoneyMonthRow {
  return {
    month, room, player_id, currency: 'USD', hands: 100, won: 0, rake: 0, jackpot: 0,
    drop_pots: 0, drop_won_pots: 0, drop_won: 0, drop_share: 0, ...x,
  };
}

const old: BonusEntry = { id: 1, room: 'GG', username: 'Hero', date: '2026-10-05', amount: 50, currency: 'USD', description: 'Leaderboard' };

// ── payouts ──────────────────────────────────────────────────────────────────

test('an old bonus reads as a cash bonus of its date month', () => {
  assert.deepEqual(payoutOf(old), {
    id: 1, room: 'GG', username: 'Hero', amount: 50, currency: 'USD', kind: 'bonus', month: '2026-10', game: 'cash',
    date: '2026-10-05', description: 'Leaderboard',
  });
});

test('a payout is stored with a generated description and the month end (today while running)', () => {
  assert.equal(payoutDescription('rakeback', '2026-10'), 'Rakeback, Oct 2026');
  assert.equal(payoutDescription('bonus', '2026-02'), 'Bonus, Feb 2026');
  assert.equal(payoutDate('2026-02', '2026-11-12'), '2026-02-28');
  assert.equal(payoutDate('2024-02', '2026-11-12'), '2024-02-29');
  assert.equal(payoutDate('2026-11', '2026-11-12'), '2026-11-12');
  const cfg = withPayout({ bonuses: [old] }, {
    room: 'GG', username: ' Hero ', amount: 412, currency: 'USD', kind: 'rakeback', month: '2026-10', game: 'cash',
  }, '2026-11-12');
  assert.deepEqual(cfg.bonuses.find((b) => b.id === 2), {
    id: 2, room: 'GG', username: 'Hero', date: '2026-10-31', amount: 412, currency: 'USD', description: 'Rakeback, Oct 2026',
    kind: 'rakeback', for_month: '2026-10', game: 'cash',
  });
});

test('an edit keeps a written description and follows a generated one', () => {
  const input = { room: 'GG' as const, username: 'Hero', amount: 60, currency: 'USD' as const, kind: 'bonus' as const, month: '2026-09', game: 'mtt' as const };
  const kept = withPayoutEdited({ bonuses: [old] }, 1, input, '2026-11-12').bonuses[0];
  assert.equal(kept.description, 'Leaderboard');
  assert.equal(kept.for_month, '2026-09');
  assert.equal(kept.game, 'mtt');
  const gen = withPayout({ bonuses: [] }, { ...input, kind: 'rakeback', month: '2026-10' }, '2026-11-12');
  const edited = withPayoutEdited(gen, 1, { ...input, kind: 'bonus', month: '2026-09' }, '2026-11-12').bonuses[0];
  assert.equal(edited.description, 'Bonus, Sep 2026');
});

test('a payout needs an amount above 0, a month and an account', () => {
  const ok = { room: 'GG' as const, username: 'Hero', amount: 1, currency: 'USD' as const, kind: 'bonus' as const, month: '2026-10', game: 'cash' as const };
  assert.ok(isValidPayout(ok));
  assert.ok(!isValidPayout({ ...ok, amount: 0 }));
  assert.ok(!isValidPayout({ ...ok, month: '2026-13' }));
  assert.ok(!isValidPayout({ ...ok, username: ' ' }));
});

// ── deals ────────────────────────────────────────────────────────────────────

test('a room with a percent is a fixed deal; without, the player enters amounts', () => {
  const rb = { players: [{ room: 'PS' as const, username: 'HeroPS', percent: 35 }, { room: 'PS' as const, username: 'Other', percent: 50 }] };
  assert.deepEqual(roomDeals(rb, [HERO, STARS]), [
    { room: 'GG', mode: 'amounts' },
    { room: 'PS', mode: 'fixed', percent: 35, mixed: false },
  ]);
  assert.deepEqual([...accountRates(rb, [HERO, STARS])], [[2, 0.35]]);
  // another player's accounts make no deal
  assert.deepEqual(roomDeals(rb, [{ ...STARS, hero: false }]), []);
  const fixed = withRoomDeal(rb, [HERO, STARS], 'GG', { mode: 'fixed', percent: 30 });
  assert.deepEqual(fixed.players.map((p) => [p.room, p.username, p.percent]), [['GG', 'Hero', 30], ['PS', 'HeroPS', 35], ['PS', 'Other', 50]]);
  const back = withRoomDeal(fixed, [HERO, STARS], 'PS', { mode: 'amounts' });
  assert.deepEqual(back.players.map((p) => p.username), ['Hero', 'Other']);
});

// ── ledger ───────────────────────────────────────────────────────────────────

const ROWS = [
  row('2026-10', 'GG', 1, { won: -11.5, rake: 6.46, jackpot: 1, hands: 4700 }),
  row('2026-10', 'PS', 2, { won: 5, rake: 10, jackpot: 0, hands: 100 }),
  row('2026-02', 'GG', 1, { won: -385.64, rake: 365.65, jackpot: 90, hands: 90000, drop_pots: 3, drop_won_pots: 1, drop_won: 2, drop_share: 1.5 }),
  row('2025-12', 'GG', 1, { won: 10, rake: 1, hands: 10 }),
];
const RB_OCT = payoutOf({ id: 7, room: 'GG', username: 'Hero', date: '2026-10-31', amount: 412, currency: 'USD', description: 'Rakeback, Oct 2026', kind: 'rakeback', for_month: '2026-10' });
const BONUS = payoutOf({ ...old, id: 8, date: '2026-02-10' });
const MTT = payoutOf({ ...old, id: 9, game: 'mtt' });
const OTHER = payoutOf({ ...old, id: 10, username: 'Somebody' });

test('the ledger: years and months newest first, payouts joined, totals add up', () => {
  const l = buildLedger({ rows: ROWS, accounts: [HERO, STARS], payouts: [RB_OCT, BONUS, MTT, OTHER], rakeback: { players: [{ room: 'PS', username: 'HeroPS', percent: 35 }] }, window: null, withPayouts: true });
  assert.equal(l.blocks.length, 1);
  const b = l.blocks[0];
  assert.deepEqual(b.years.map((y) => y.year), [2026, 2025]);
  assert.deepEqual(b.years[0].months.map((m) => m.month), ['2026-10', '2026-02']);
  const oct = b.years[0].months[0];
  assert.equal(oct.rakeback, 412);
  assert.deepEqual(oct.rooms.map((r) => r.room), ['GG', 'PS']);
  // PS on a fixed 35 % deal and no amount: an estimate of (rake + jackpot fee) x 35 %
  assert.equal(oct.rooms[1].estimate, 3.5);
  assert.equal(oct.rooms[0].estimate, 0);
  assert.equal(oct.addRoom, 'PS'); // most rake that month
  assert.ok(Math.abs(totalOf(oct) - (-6.5 + 412)) < 1e-9);
  assert.equal(b.years[0].bonus, 50);
  assert.equal(b.won, -11.5 + 5 - 385.64 + 10);
  assert.equal(b.dropPots, 3);
  assert.equal(l.payouts, 2); // the other account's and the tournament payout stay out
  assert.deepEqual(l.tournament.map((p) => p.id), [9]);
  assert.ok(Math.abs(rakebackPercent(oct)! - 412 / 17.46 * 100) < 1e-9);
  assert.equal(rakebackPercent(b.years[1]), null);
  assert.ok(Math.abs(beforeRakeOf(oct) - (-6.5 + 16.46 + 1)) < 1e-9);
});

test('a month with a payout and no hands still has a row; the window keeps payouts to its months', () => {
  const nov = payoutOf({ ...old, id: 11, date: '2026-11-03' });
  const l = buildLedger({ rows: ROWS, accounts: [HERO], payouts: [nov], rakeback: undefined, window: null, withPayouts: true });
  const m = l.blocks[0].years[0].months[0];
  assert.equal(m.month, '2026-11');
  assert.equal(m.hands, 0);
  assert.equal(m.bonus, 50);
  const w = buildLedger({ rows: ROWS, accounts: [HERO], payouts: [nov], rakeback: undefined, window: { from: '2026-01', to: '2026-10' }, withPayouts: true });
  assert.equal(w.payouts, 0);
});

test('currencies never add up', () => {
  const eur = row('2026-10', 'WMX', 3, { currency: 'EUR', won: 20, rake: 2 });
  const l = buildLedger({ rows: [...ROWS, eur], accounts: [HERO, { player_id: 3, room: 'WMX', username: 'H', hero: true }], payouts: [], rakeback: undefined, window: null, withPayouts: true });
  assert.deepEqual(l.blocks.map((b) => [b.currency, b.won]), [['USD', -11.5 + 5 - 385.64 + 10], ['EUR', 20]]);
});

test('one PokerStars account can play the same limit in three currencies', () => {
  const rows = (['USD', 'EUR', 'GBP'] as const).map((currency, i) =>
    row('2026-10', 'PS', 2, { currency, won: i + 1 }));
  const l = buildLedger({ rows, accounts: [STARS], payouts: [], rakeback: undefined, window: null, withPayouts: true });
  assert.deepEqual(l.blocks.map((b) => [b.currency, b.won]), [['USD', 1], ['EUR', 2], ['GBP', 3]]);
});

test('no payouts for a situation filter or another player', () => {
  const l = buildLedger({ rows: ROWS, accounts: [HERO], payouts: [RB_OCT], rakeback: { players: [{ room: 'GG', username: 'Hero', percent: 30 }] }, window: null, withPayouts: false });
  assert.equal(l.payouts, 0);
  assert.equal(l.blocks[0].estimate, 0);
  assert.deepEqual(l.deals, []);
  const notHero = buildLedger({ rows: ROWS, accounts: [{ ...HERO, hero: false }], payouts: [RB_OCT], rakeback: undefined, window: null, withPayouts: true });
  assert.equal(notHero.payouts, 0);
  assert.ok(payoutsApply([]));
  assert.ok(payoutsApply([{ k: 'date', from: '2026-01-01' }]));
  assert.ok(!payoutsApply([{ k: 'pos', v: ['BTN'] }]));
  // payouts are per month and room: a month of a year, a year and a room keep them
  assert.ok(payoutsApply([{ k: 'month', v: [10], year: 2026 }, { k: 'room', v: [1] }, { k: 'year', v: [2026] }]));
  assert.ok(!payoutsApply([{ k: 'month', v: [10] }]));
  assert.ok(!payoutsApply([{ k: 'date', last_session: true }]));
  assert.deepEqual(monthWindow([{ k: 'month', v: [3, 1], year: 2026 }]), { from: '2026-01', to: '2026-03' });
  assert.deepEqual(monthWindow([{ k: 'year', v: [2025] }, { k: 'date', from: '2025-06-02' }]), { from: '2025-06', to: '2025-12' });
  assert.ok(!payoutsApply([{ k: 'mode', v: 'fast' }]));
  assert.deepEqual(monthWindow([{ k: 'date', from: '2026-01-05', to: '2026-03-01T10:00:00' }]), { from: '2026-01', to: '2026-03' });
  assert.equal(monthWindow([]), null);
});


test('a room switched to a fixed deal: its rakeback amounts become bonuses or go', async () => {
  const { asBonuses, withoutPayouts, rakebackOfRoom, payoutOf: of } = await import('../src/lib/money/payouts');
  const rb = { id: 4, room: 'GG' as const, username: 'Hero', date: '2026-10-31', amount: 412, currency: 'USD' as const, description: 'Rakeback, Oct 2026', kind: 'rakeback' as const, for_month: '2026-10' };
  const written = { ...rb, id: 5, description: 'From the affiliate' };
  const cfg = { bonuses: [old, rb, written] };
  const ids = rakebackOfRoom(cfg.bonuses.map(of), 'GG', new Set(['Hero'])).map((p) => p.id);
  assert.deepEqual(ids, [4, 5]);
  assert.deepEqual(rakebackOfRoom(cfg.bonuses.map(of), 'GG', new Set(['Other'])), []);
  const kept = asBonuses(cfg, ids).bonuses;
  assert.deepEqual(kept.map((b) => [b.id, b.kind ?? null, b.description]), [
    [1, null, 'Leaderboard'], [4, 'bonus', 'Bonus, Oct 2026'], [5, 'bonus', 'From the affiliate'],
  ]);
  assert.equal(kept[1].amount, 412);
  assert.deepEqual(withoutPayouts(cfg, ids).bonuses.map((b) => b.id), [1]);
});
