/** Workspace colours are stored data (the backend keeps the hex string), so they are exempt from the colour ratchet. */
import { t } from '@/lib/i18n';
export const PRESET_COLORS: { label: string; value: string | null }[] = [
  { label: t('Gray'), value: null },
  { label: t('Blue'), value: '#3b82f6' },
  { label: t('Green'), value: '#22c55e' },
  { label: t('Purple'), value: '#a855f7' },
  { label: t('Orange'), value: '#f97316' },
  { label: t('Pink'), value: '#ec4899' },
  { label: t('Red'), value: '#ef4444' },
  { label: t('Yellow'), value: '#eab308' },
  { label: t('Cyan'), value: '#06b6d4' },
];
