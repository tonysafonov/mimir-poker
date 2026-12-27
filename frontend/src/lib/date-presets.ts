import { formatLocalDate } from './format/date';
import { getAppDayStartHour, shiftForDayStart } from './reports/steps';

/** The quick date presets of the Extras filter bar. */
export type DatePreset = 'today' | 'week' | 'month' | 'all';

/**
 * Query bounds of an Extras preset: whole local calendar days (weeks start on Monday, day start
 * hour honoured). The Extras are legacy and their endpoints take
 * plain dates, so they keep the local calendar.
 */
export function getPresetDates(preset: DatePreset, now: Date = new Date()): { date_from?: string; date_to?: string } {
  if (preset === 'all') return {};
  const n = shiftForDayStart(now, getAppDayStartHour());
  const today = new Date(n.getFullYear(), n.getMonth(), n.getDate());
  const from =
    preset === 'today' ? today
      : preset === 'week' ? new Date(today.getFullYear(), today.getMonth(), today.getDate() - ((today.getDay() + 6) % 7))
        : new Date(today.getFullYear(), today.getMonth(), 1);
  return { date_from: formatLocalDate(from), date_to: formatLocalDate(today) };
}
