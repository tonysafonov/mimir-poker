/**
 * Review tab, the sessions list: sessions grouped by the day they started, and the totals of this
 * week and this month (docs/specs/MODERN-UI.md › Review). Pure.
 *
 * Times are the list's naive local ISO strings (lib/sessions/format.ts): days are read from the
 * text, never through Date's time zone logic. A session that runs past midnight belongs to the day
 * it started. Not checked against Hand2Note: chosen, as is the week starting on Monday.
 */
import { intlLocale, t } from '@/lib/i18n';
import { shiftForDayStart } from '@/lib/reports/steps';
import { parseLocal } from '@/lib/sessions/format';
import type { SessionRow } from '@/lib/sessions/types';

/** "2026-11-06": a session's local day. */
export function dayKey(iso: string, dayStart = 0): string {
  const s = dayStart && parseLocal(iso);
  if (!s || s.hour >= dayStart) return iso.slice(0, 10);
  return new Date(Date.UTC(s.year, s.month - 1, s.day - 1)).toISOString().slice(0, 10);
}

/** The local day of a moment on this computer's clock. */
export function localDayKey(moment: Date, dayStart = 0): string {
  const now = shiftForDayStart(moment, dayStart);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

export interface SessionDay {
  /** dayKey of its sessions. */
  key: string;
  /** Newest first, as the list. */
  rows: SessionRow[];
}

/** The rows (newest first) in runs of one start day, in the rows' order. */
export function groupByDay(rows: readonly SessionRow[], dayStart = 0): SessionDay[] {
  const out: SessionDay[] = [];
  for (const row of rows) {
    const key = dayKey(row.start, dayStart);
    const last = out[out.length - 1];
    if (last && last.key === key) last.rows.push(row);
    else out.push({ key, rows: [row] });
  }
  return out;
}

/** Days between two day keys (b - a), whole days, calendar arithmetic only. */
function daysBetween(a: string, b: string): number {
  const ms = (k: string) => Date.UTC(+k.slice(0, 4), +k.slice(5, 7) - 1, +k.slice(8, 10));
  return Math.round((ms(b) - ms(a)) / 86_400_000);
}

/**
 * A day group's caption: "Today", "Yesterday", else the short weekday and date in the interface
 * language ("Fri, Nov 6"; the year when it is not this one), or "06-11-2026" in the numeric format.
 */
export function dayCaption(key: string, opts: { today: string; numeric: boolean }): string {
  const s = parseLocal(`${key}T00:00`);
  if (!s) return key;
  const gap = daysBetween(key, opts.today);
  if (gap === 0) return t('Today');
  if (gap === 1) return t('Yesterday');
  const two = (n: number) => String(n).padStart(2, '0');
  if (opts.numeric) return `${two(s.day)}-${two(s.month)}-${s.year}`;
  const sameYear = key.slice(0, 4) === opts.today.slice(0, 4);
  const fmt = new Intl.DateTimeFormat(intlLocale(), { weekday: 'short', day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) });
  return fmt.format(new Date(s.year, s.month - 1, s.day));
}

export interface PeriodTotal {
  sessions: number;
  hands: number;
  /** Cash money; a tournament list's chips are never summed (0 there). */
  currency?: string | null;
  won: number | null;
  /** The same in big blinds (money hidden); 0 for tournaments too. */
  wonBb: number;
  /** Tournament list: tournaments of the period's sessions, as each row counts them. */
  tournaments: number;
}

const EMPTY_TOTAL: PeriodTotal = { sessions: 0, hands: 0, won: 0, wonBb: 0, tournaments: 0 };

/** Old recorded USD rows omit currency. A null amount is a mixed session. */
export function sessionCurrency(rows: readonly SessionRow[]): string | null {
  const first = rows[0]?.currency ?? 'USD';
  return rows.some((r) => r.won === null || r.currency === null || (r.currency ?? 'USD') !== first) ? null : first;
}

/** The rows together. Money only for cash: chips of different tournaments don't add up. */
export function totalOf(rows: readonly SessionRow[], tournament: boolean): PeriodTotal {
  const currency = tournament ? undefined : sessionCurrency(rows);
  return rows.reduce<PeriodTotal>((acc, r) => ({
    sessions: acc.sessions + 1,
    hands: acc.hands + r.hands,
    ...(currency !== undefined ? { currency } : {}),
    won: tournament ? 0 : !currency || acc.won === null || r.won === null ? null : acc.won + r.won,
    wonBb: tournament ? 0 : acc.wonBb + r.won_bb,
    tournaments: acc.tournaments + (r.tournaments ?? 0),
  }), EMPTY_TOTAL);
}

/** The Monday of a day's week, as a day key. */
export function weekStart(key: string): string {
  const d = new Date(Date.UTC(+key.slice(0, 4), +key.slice(5, 7) - 1, +key.slice(8, 10)));
  const back = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - back);
  return d.toISOString().slice(0, 10);
}

export interface PeriodTotals {
  week: PeriodTotal;
  month: PeriodTotal;
}

/**
 * This week (from Monday) and this calendar month on the computer's clock, over the listed rows.
 * A session counts in the period it started in.
 */
export function periodTotals(rows: readonly SessionRow[], today: string, tournament: boolean, dayStart = 0): PeriodTotals {
  const monday = weekStart(today);
  const month = today.slice(0, 7);
  const inWeek = rows.filter((r) => { const k = dayKey(r.start, dayStart); return k >= monday && k <= today; });
  const inMonth = rows.filter((r) => dayKey(r.start, dayStart).slice(0, 7) === month);
  return { week: totalOf(inWeek, tournament), month: totalOf(inMonth, tournament) };
}
