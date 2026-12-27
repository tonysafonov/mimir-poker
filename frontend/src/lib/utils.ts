import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"
import { roundHalfEvenInt, shortenAlways } from "./format/h2n"
import { t } from '@/lib/i18n';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/**
 * A tournament hand's stakes label: blinds in chips without a currency symbol ("125/250"). Every
 * cash parser writes its symbol ("$0.05/$0.10", "€0.05/€0.10"; backend app/reports/chain.py
 * `is_chip_stakes` is the same rule).
 */
export function isChipStakes(stakes: string): boolean {
  return /^[\d.]+\/[\d.]+$/.test(stakes);
}

/**
 * Convert a stakes string like "$0.05/$0.10" to "NL10" notation.
 * Falls back to the original string if parsing fails. Tournament blinds (chips, `isChipStakes`)
 * are not a cash limit: Hand2Note shows them without a limit name, each blind rounded to a whole
 * number and shortened ("125/250", "1.5k/3k"). Its " Ante N" suffix is left out: our stakes
 * string carries no ante.
 */
export function formatStakes(stakes: string): string {
  if (isChipStakes(stakes)) {
    const [sb, bb] = stakes.split('/').map((x) => shortenAlways(roundHalfEvenInt(parseFloat(x))));
    return `${sb}/${bb}`;
  }
  const m = stakes.match(/\$?([\d.]+)\/\$?([\d.]+)/);
  if (!m) return stakes;
  const bb = parseFloat(m[2]);
  if (isNaN(bb) || bb <= 0) return stakes;
  return `NL${Math.round(bb * 100)}`;
}

/**
 * Format an ISO date string as a relative date ("5m ago", "3h ago")
 * or short date ("Jan 15", "Dec 3 '24").
 */
export function formatRelativeDate(iso: string): string {
  const now = new Date();
  const d = new Date(iso);
  const diffMs = now.getTime() - d.getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 60) return t('{n}m ago', { n: mins });
  const hours = Math.floor(mins / 60);
  if (hours < 24) return t('{n}h ago', { n: hours });

  const months = [t('Jan'), t('Feb'), t('Mar'), t('Apr'), t('May'), t('Jun'), t('Jul'), t('Aug'), t('Sep'), t('Oct'), t('Nov'), t('Dec')];
  const sameYear = d.getFullYear() === now.getFullYear();
  if (sameYear) {
    return `${months[d.getMonth()]} ${d.getDate()}`;
  }
  return `${months[d.getMonth()]} ${d.getDate()} '${String(d.getFullYear()).slice(-2)}`;
}
