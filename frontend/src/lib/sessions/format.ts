/**
 * Session list captions. Times are local naive ISO strings (the backend has already
 * converted every room's times to the computer's clock), never run through Date's timezone logic.
 */
import { t, tc } from '../i18n';

const MONTHS = [
  tc('month', 'January'), tc('month', 'February'), tc('month', 'March'), tc('month', 'April'), tc('month', 'May'), tc('month', 'June'),
  tc('month', 'July'), tc('month', 'August'), tc('month', 'September'), tc('month', 'October'), tc('month', 'November'), tc('month', 'December'),
];
const WEEKDAYS = [
  tc('weekday', 'Sunday'), tc('weekday', 'Monday'), tc('weekday', 'Tuesday'), tc('weekday', 'Wednesday'),
  tc('weekday', 'Thursday'), tc('weekday', 'Friday'), tc('weekday', 'Saturday'),
];

const ISO = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/;

export interface LocalStamp {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number;
  minute: number;
}

export function parseLocal(iso: string): LocalStamp | null {
  const m = ISO.exec(iso);
  if (!m) return null;
  return { year: +m[1], month: +m[2], day: +m[3], hour: +m[4], minute: +m[5] };
}

const two = (n: number) => String(n).padStart(2, '0');

/** "20:10" */
export function clockHHMM(iso: string): string {
  const s = parseLocal(iso);
  return s ? `${two(s.hour)}:${two(s.minute)}` : '';
}

/**
 * Row / page-header caption: "October 17, Friday 20:10" (year prefixed when it is not `currentYear`),
 * or "17-10-2026, 20:10" in the numeric format.
 */
export function sessionCaption(iso: string, opts: { numeric: boolean; currentYear: number }): string {
  const s = parseLocal(iso);
  if (!s) return '';
  const clock = `${two(s.hour)}:${two(s.minute)}`;
  if (opts.numeric) return `${two(s.day)}-${two(s.month)}-${s.year}, ${clock}`;
  const weekday = WEEKDAYS[new Date(s.year, s.month - 1, s.day).getDay()];
  const year = s.year === opts.currentYear ? '' : `${s.year} `;
  return t('{year}{month} {day}, {weekday} {clock}', { year, month: MONTHS[s.month - 1], day: s.day, weekday, clock });
}

/** Live row text: "Live 14:05 - ..." */
export function liveCaption(iso: string): string {
  return t('Live {clock} - ...', { clock: clockHHMM(iso) });
}

/** Page-0 header text next to the LIVE pill: "14:05 - ..." */
export function liveClock(iso: string): string {
  return `${clockHHMM(iso)} - ...`;
}

/**
 * The Won column of a session list: money for cash. For tournaments Hand2Note's column is
 * Tournament Net Won (prizes minus buy-ins, money), which needs tournament summaries (not
 * imported yet); ours sums the hands' chips, so it gets its own caption rather than Hand2Note's.
 */
export function wonColumnCaption(tournament: boolean): { header: string; title?: string } {
  return tournament
    ? { header: t('Chips Won'), title: t("Chips won in the session's hands (not Net Won: tournament prizes and buy-ins are not imported)") }
    : { header: 'Won' };
}
