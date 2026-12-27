/** Captions of the split reports and the hands list. */
import { t } from '@/lib/i18n';
import type { SplitType } from './types';

/** A split report or the hands list. */
export type LowerTab = 'hands' | SplitType;

export const LOWER_TAB_CAPTION: Record<LowerTab, string> = {
  hands: t('Hands'),
  results: t('Results'),
  table_size: t('Table Size'),
  next_actions: t('Next Actions'),
  faced_next: t('Faced Next'),
  hour_of_day: t('Hour of Day'),
  rooms: t('Poker Rooms'),
  day_of_week: t('Day of Week'),
  month_of_year: t('Month of Year'),
  month: t('Month'),
  year: t('Year'),
  sessions: t('Sessions'),
  preflop_category: t('Preflop Hand Category'),
  positions: t('Positions'),
  stack_sizes: t('Stack Sizes'),
  bet_sizing: t('Bet Sizing'),
  tables: t('Tables'),
  players: t('Players'),
  tournaments: t('Tournaments'),
  flop_hand: t('Flop Hand'),
  turn_hand: t('Turn Hand'),
  river_hand: t('River Hand'),
  format: t('Format'),
};
