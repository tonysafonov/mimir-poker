import { LOCALE_KEY, installLocale, pickLocale, type Locale } from '.';

function storedLocale(): string | null {
  try {
    return localStorage.getItem(LOCALE_KEY);
  } catch {
    return null;
  }
}

/** Installs the language before the app loads. English has no dictionary to fetch. */
export async function loadLocale(): Promise<void> {
  const locale = pickLocale(storedLocale(), navigator.language);
  document.documentElement.lang = locale;
  if (locale === 'en') return;
  const { default: entries } = await import('./ru');
  installLocale(locale, entries);
}

/** Stores the choice and reloads: module-level texts are read once, at load. */
export function changeLocale(locale: Locale): void {
  try {
    localStorage.setItem(LOCALE_KEY, locale);
  } catch {
    // localStorage unavailable: nothing to keep across the reload
  }
  window.location.reload();
}
