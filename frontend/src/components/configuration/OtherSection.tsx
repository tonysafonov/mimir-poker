import { t, tc } from '@/lib/i18n';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  APP_SETTINGS_DEFAULTS, appSettingsQueryKey, getAppSettings, patchAppSettings, type AppSettings,
} from '@/lib/app-settings';
import { DAY_START_RANGE, MAX_BREAK_RANGE } from './other-fields';
import { ConfigError, ConfigLoading } from './ConfigState';
import { NumberField } from './NumberField';
import OptionRow from './OptionRow';

/** Settings › Day starts at, Session ends after a break of (app settings: every database). */
export default function OtherSection() {
  const queryClient = useQueryClient();
  const { data, isError, error } = useQuery({ queryKey: appSettingsQueryKey, queryFn: getAppSettings });
  const [errors, setErrors] = useState<Record<string, string | null>>({});

  const afterSave = (next: AppSettings) => {
    queryClient.setQueryData(appSettingsQueryKey, next);
    // Session boundaries and date presets (every tab) depend on these
    void queryClient.invalidateQueries();
  };
  const save = useMutation({
    mutationFn: (patch: Partial<AppSettings>) => patchAppSettings(patch),
    onSuccess: afterSave,
    onError: (e: Error) => {
      toast.error(t('Saving failed'), { description: e.message });
      void queryClient.invalidateQueries({ queryKey: appSettingsQueryKey });
    },
  });

  if (isError) return <ConfigError error={error} />;
  if (!data) return <ConfigLoading />;
  const err = (k: string) => (m: string | null) => setErrors((p) => (p[k] === m ? p : { ...p, [k]: m }));

  // Sketch order: the day start, then the session break; each with its unit after the field
  return (
    <>
      <OptionRow
        id="day-start"
        label={t('Day starts at')}
        help={t('0-23. Before this hour it is still the previous day for the date presets (Today, This Week, ...) and for sessions.')}
        changed={data.day_start_hour !== APP_SETTINGS_DEFAULTS.day_start_hour}
        error={errors.day}
      >
        <span className="flex items-center gap-2">
          <NumberField id="day-start" value={data.day_start_hour} spec={DAY_START_RANGE} onCommit={(v) => save.mutate({ day_start_hour: v })} onError={err('day')} />
          <span className="w-7 text-xs text-muted-foreground">{tc('unit', 'h')}</span>
        </span>
      </OptionRow>
      <OptionRow
        id="max-break"
        label={t('Session ends after a break of')}
        help={t("A hand that starts less than this after the current session's end (last hand start plus 3 minutes) stays in that session.")}
        changed={data.session_max_break_minutes !== APP_SETTINGS_DEFAULTS.session_max_break_minutes}
        error={errors.break}
      >
        <span className="flex items-center gap-2">
          <NumberField id="max-break" value={data.session_max_break_minutes} spec={MAX_BREAK_RANGE} onCommit={(v) => save.mutate({ session_max_break_minutes: v })} onError={err('break')} />
          <span className="w-7 text-xs text-muted-foreground">{t('min')}</span>
        </span>
      </OptionRow>
    </>
  );
}
