import { loadLocale } from '@/lib/i18n/load';
import { applyUiScale, storedUiScale } from '@/lib/ui-scale';

// The interface scale before the first paint, so nothing jumps
applyUiScale(storedUiScale());

// The language comes first: app modules read their texts when they load
void loadLocale().finally(() => import('./start'));
