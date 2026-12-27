import { t } from '@/lib/i18n';

// Duration uses elapsed time. Only hourly rates use the two occupied slots per hand.
export const DURATION_HINT = t('Estimated duration includes breaks between hands. We count from the first hand’s start until 180 seconds after the last hand starts.');
export const HOURLY_HINT = t('Hourly rates use estimated playing time. For each hand we count the 90-second interval it starts in and the next one. Overlaps count once.');
const TABLES_HINT = t('We count distinct tables where hands started in each 90-second interval, skip empty intervals and round the average down.');

export function timeStatHint(id: string): string | undefined {
  switch (id) {
    case 'duration': return DURATION_HINT;
    case 'hands_h':
    case 'ev_h': return HOURLY_HINT;
    case 'avg_tables': return TABLES_HINT;
  }
}
