/** Date/time formatters shared by pages. Output strings are stable; tests pin them. */
import { intlLocale } from '@/lib/i18n';

/**
 * Format a Date as 'YYYY-MM-DD' in the user's local timezone.
 *
 * Don't use `toISOString().slice(0, 10)` for this: it converts to UTC first,
 * so east of UTC it returns yesterday's date shortly after midnight.
 */
export function formatLocalDate(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Local 24h "HH:MM" of a Date. */
export function formatHHMM(d: Date): string {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

// One formatter per shape: building an Intl.DateTimeFormat costs far more than formatting with it,
// and `toLocale*String(locale, options)` builds a new one on every call (hover tooltips, tables).
const CLOCK = new Intl.DateTimeFormat(intlLocale(), { hour: '2-digit', minute: '2-digit', hour12: false });
const WEEKDAY_DATE = new Intl.DateTimeFormat(intlLocale(), { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
const MEDIUM_DATE = new Intl.DateTimeFormat(intlLocale(), { month: 'short', day: 'numeric', year: 'numeric' });
const SHORT_DATE = new Intl.DateTimeFormat(intlLocale(), { month: 'short', day: 'numeric' });
const MONTH_YEAR = new Intl.DateTimeFormat(intlLocale(), { month: 'short', year: 'numeric' });
const MONTH = new Intl.DateTimeFormat(intlLocale(), { month: 'short' });

/** ISO string -> "14:05" (24h, local). Empty string for empty input. */
export function formatClockTime(iso: string): string {
  if (!iso) return '';
  return CLOCK.format(new Date(iso));
}

/** ISO string -> "Mon, Jan 5, 2026". Empty string for empty input. */
export function formatSessionDate(iso: string): string {
  if (!iso) return '';
  return WEEKDAY_DATE.format(new Date(iso));
}

/** ISO string -> "Jan 5, 2026 14:05". Empty string for empty input. */
export function formatDateTime(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  return (
    MEDIUM_DATE.format(d) +
    ' ' +
    formatClockTime(iso)
  );
}

/** A local Date -> "Jan 5, 2026" (the medium date every screen uses). */
export function formatMediumDay(d: Date): string {
  return MEDIUM_DATE.format(d);
}

/** ISO string -> "Jan 5, 2026"; null/empty -> em dash. */
export function formatMediumDate(iso: string | null): string {
  if (!iso) return '—';
  return MEDIUM_DATE.format(new Date(iso));
}

/** Checkpoint timestamp: "Jan 5" when at midnight, else "Jan 5 14:05". */
export function formatCheckpointDateTime(iso: string): string {
  const d = new Date(iso);
  const date = SHORT_DATE.format(d);
  const time = formatHHMM(d);
  return time !== '00:00' ? `${date} ${time}` : date;
}

/**
 * ISO string -> "10/27/2026 11:52:40 PM": the local date-time string Hand2Note prints on macOS
 * (month/day/year, 12-hour clock with seconds).
 * Empty string for empty input.
 */
export function formatFullDateTime(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  const h = d.getHours();
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()} ${h % 12 === 0 ? 12 : h % 12}:${two(d.getMinutes())}:${two(d.getSeconds())} ${h < 12 ? 'AM' : 'PM'}`;
}

/** "2026-03" -> "Mar 2026"; `short` -> "Mar". */
export function formatMonth(month: string, short = false): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1, 1);
  return (short ? MONTH : MONTH_YEAR).format(d);
}

/**
 * Two days ("2026-01-01", "2026-11-07") -> "Jan 1 – Nov 7, 2026"; years apart -> both in full;
 * one day -> that day. Null start -> null (no hands).
 */
export function formatDayRange(min: string | null, max: string | null): string | null {
  if (!min) return null;
  const a = new Date(`${min.slice(0, 10)}T00:00:00`);
  const b = new Date(`${(max ?? min).slice(0, 10)}T00:00:00`);
  if (a.getTime() === b.getTime()) return MEDIUM_DATE.format(a);
  if (a.getFullYear() !== b.getFullYear()) return `${MEDIUM_DATE.format(a)} – ${MEDIUM_DATE.format(b)}`;
  return `${SHORT_DATE.format(a)} – ${MEDIUM_DATE.format(b)}`;
}
