import { t } from '@/lib/i18n';
/** Validation of the Configuration › Other fields (pure; integer inputs with a range). */
export interface IntRange {
  min: number;
  max: number;
}

export const MAX_BREAK_RANGE: IntRange = { min: 1, max: 240 };
export const DAY_START_RANGE: IntRange = { min: 0, max: 23 };

/** The integer in `text`, or an error message for the inline hint. */
export function parseIntField(text: string, range: IntRange): { value: number } | { error: string } {
  const trimmed = text.trim();
  const message = t('Enter a whole number from {min} to {max}', { min: range.min, max: range.max });
  if (!/^\d+$/.test(trimmed)) return { error: message };
  const value = Number(trimmed);
  return value >= range.min && value <= range.max ? { value } : { error: message };
}
