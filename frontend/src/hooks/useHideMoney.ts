/**
 * The "hide money" eye, shared by Home and Review: one stored choice,
 * so hiding it on Home hides it on Review too. Amounts then show in big blinds only.
 */
import { useCallback, useState } from 'react';

const HIDE_MONEY_KEY = 'ohm.home.hideMoney';

function readHidden(): boolean {
  try { return localStorage.getItem(HIDE_MONEY_KEY) === '1'; } catch { return false; }
}

export function useHideMoney(): [boolean, () => void] {
  const [hideMoney, setHideMoney] = useState(readHidden);
  const toggle = useCallback(() => setHideMoney((v) => {
    try { localStorage.setItem(HIDE_MONEY_KEY, v ? '0' : '1'); } catch { /* lasts until reload */ }
    return !v;
  }), []);
  return [hideMoney, toggle];
}
