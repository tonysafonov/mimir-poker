/**
 * Words of the "Without all-ins" second number (backend app/no_allin.py, lib/api-general.ts `NoAllinStat`).
 * Pure; tests in tests/modern-stats-clean.test.ts.
 */
import type { NoAllinStat } from '@/lib/api-general';
import { grouped, handCount } from '@/lib/format';
import { t } from '@/lib/i18n';

/** What the number left out of this stat, for its tooltip. Not checked against Hand2Note: chosen. */
export function noAllinNote(stat: NoAllinStat): string {
  const { faced_allin: faced, own_allin: own, replay_failed: failed } = stat;
  const parts = [
    faced > 0 ? t('{count} left out: the raise answered was all-in.', { count: handCount(faced, grouped) }) : '',
    own > 0 ? t("{count} no longer counted as the stat, still opportunities: the player's own raise was all-in.", { count: handCount(own, grouped) }) : '',
    faced === 0 && own === 0 ? t('No all-ins at this decision in these hands.') : '',
    failed > 0 ? t('{count} could not be read and stay as counted.', { count: handCount(failed, grouped) }) : '',
  ];
  return [...parts.filter(Boolean), t('A second number: the stat itself does not change. Mimir Poker\'s own number.')].join(' ');
}
