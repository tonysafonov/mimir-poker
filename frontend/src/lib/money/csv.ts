/**
 * The Money tab's CSV: one line per year, month, room and currency (the ledger's room rows), with
 * hands, Won, Rake, Jackpot fee, the rakeback and bonus amounts entered and Total = Won + those. No
 * estimates, nothing about taxes. Header and numbers stay English and plain (dot decimals, no
 * grouping) so a spreadsheet reads them. Pure, unit-tested (tests/money-ledger.test.ts).
 */
import { fixed } from '@/lib/format';
import { totalOf, type Ledger } from './ledger';

export const LEDGER_CSV_HEADER = ['Year', 'Month', 'Room', 'Currency', 'Hands', 'Won', 'Rake', 'Jackpot fee', 'Rakeback', 'Bonuses', 'Total'] as const;

const cell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
const amount = (v: number) => fixed(v, 2);

/** The ledger as CSV text, oldest month first; `roomName` names a room code ("GGPoker"). */
export function ledgerCsv(ledger: Ledger, roomName: (room: string) => string): string {
  const lines: string[][] = [[...LEDGER_CSV_HEADER]];
  for (const block of ledger.blocks) {
    const months = block.years.flatMap((y) => y.months).slice().sort((a, b) => a.month.localeCompare(b.month));
    for (const m of months) {
      for (const r of m.rooms) {
        lines.push([
          m.month.slice(0, 4), m.month.slice(5, 7), roomName(r.room), block.currency, String(r.hands),
          amount(r.won), amount(r.rake), amount(r.jackpot), amount(r.rakeback), amount(r.bonus), amount(totalOf(r)),
        ]);
      }
    }
  }
  return `${lines.map((l) => l.map(cell).join(',')).join('\n')}\n`;
}

/** The file name of a year's export. */
export const ledgerCsvFile = (year: number) => `Mimir Poker money ${year}.csv`;
