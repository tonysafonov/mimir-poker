import { t } from '@/lib/i18n';

/** Product name (always "Mimir Poker", never bare "Mimir": other software owns that mark). */
export const APP_NAME = 'Mimir Poker';

/**
 * What the app is, under its name inside the app (welcome screen, About). Plain on purpose: the
 * landing's selling headline ("Stop paying to see your own hands.") lives on the landing and in the
 * README, not in front of someone already using the app.
 */
export const appDescription = (): string => t('Free, open-source poker tracker.');
