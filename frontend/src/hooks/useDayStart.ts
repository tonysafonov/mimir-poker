import { useQuery } from '@tanstack/react-query';
import { APP_SETTINGS_DEFAULTS, appSettingsQueryKey, getAppSettings } from '@/lib/app-settings';
import { setAppDayStartHour } from '@/lib/reports/steps';

/** The "Day starts at (hour)" setting; also syncs the preset default used by `sessionPresets`. */
export function useDayStartHour(): number {
  const { data } = useQuery({ queryKey: appSettingsQueryKey, queryFn: getAppSettings, staleTime: 60_000 });
  const hour = data?.day_start_hour ?? APP_SETTINGS_DEFAULTS.day_start_hour;
  // During render on purpose: children computing presets in this same render must see the new hour
  setAppDayStartHour(hour);
  return hour;
}

