/**
 * The player's level, card tier and play style. Mimir Poker's own: a level measures time spent at
 * the tables and on the hands, never skill, and no number here is checked against Hand2Note: each
 * constant is chosen. Pure.
 */
import { t } from '@/lib/i18n';

/** Level n takes XP_PER_LEVEL x n² XP, so a level means more hands the higher it is. */
export const XP_PER_LEVEL = 100;
/** XP of a hand is 1; a badge point is worth this much. */
export const XP_PER_BADGE_POINT = 250;
export const MAX_LEVEL = 99;

export type CardTier = 'bronze' | 'silver' | 'gold' | 'mimir';

/** First level of each tier, lowest first. */
export const CARD_TIERS: readonly { tier: CardTier; name: string; from: number }[] = [
  { tier: 'bronze', name: t('Bronze'), from: 1 },
  { tier: 'silver', name: t('Silver'), from: 10 },
  { tier: 'gold', name: t('Gold'), from: 25 },
  { tier: 'mimir', name: 'Mimir', from: 50 },
];

export interface Level {
  level: number;
  tier: CardTier;
  tierName: string;
  xp: number;
  /** Share of the way to the next level, 0 to 1; 1 at the top. */
  progress: number;
}

export const xpOf = (hands: number, badgePoints: number): number => hands + badgePoints * XP_PER_BADGE_POINT;

const xpFor = (level: number): number => XP_PER_LEVEL * level * level;

export function levelOf(xp: number): Level {
  const reached = Math.floor(Math.sqrt(Math.max(xp, 0) / XP_PER_LEVEL));
  const level = Math.min(MAX_LEVEL, Math.max(1, reached));
  const tier = [...CARD_TIERS].reverse().find((x) => level >= x.from) ?? CARD_TIERS[0];
  const from = xpFor(level);
  const to = xpFor(level + 1);
  const progress = level >= MAX_LEVEL ? 1 : Math.min(1, Math.max(0, (xp - from) / (to - from)));
  return { level, tier: tier.tier, tierName: tier.name, xp, progress };
}

/** Hands before a style says anything. */
export const PLAY_STYLE_MIN_HANDS = 1_000;

/** The usual name for a VPIP / PFR pair; null under `PLAY_STYLE_MIN_HANDS`. */
export function playStyle(vpip: number | null, pfr: number | null, hands: number): string | null {
  if (vpip === null || pfr === null || vpip <= 0 || hands < PLAY_STYLE_MIN_HANDS) return null;
  const share = pfr / vpip;
  if (vpip >= 40) return share < 0.4 ? t('Calling Station') : t('Maniac');
  if (vpip < 15) return t('Nit');
  if (share >= 0.7) return vpip <= 28 ? 'TAG' : 'LAG';
  if (share < 0.5) return vpip <= 28 ? t('Tight Passive') : t('Loose Passive');
  return vpip <= 28 ? t('Solid') : t('Loose');
}
