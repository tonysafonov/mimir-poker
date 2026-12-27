/**
 * Whether the window is short (a 1080p monitor's browser or app window and below), where Home packs
 * tighter so the badge shelf starts above the fold: a lower chart, three records per side.
 */
import { useSyncExternalStore } from 'react';

export const SHORT_SCREEN_QUERY = '(max-height: 1100px)';

function subscribe(onChange: () => void) {
  const mql = window.matchMedia(SHORT_SCREEN_QUERY);
  mql.addEventListener('change', onChange);
  return () => mql.removeEventListener('change', onChange);
}

export function useShortScreen(): boolean {
  return useSyncExternalStore(subscribe, () => window.matchMedia(SHORT_SCREEN_QUERY).matches, () => false);
}
