/**
 * Interface language. The English text in the code is the key: `t('Hands')` returns the active
 * dictionary's entry, or the English text when it has none, so an untranslated string shows in
 * English and English needs no dictionary at all. Conventions and the glossary: ./README.md.
 *
 * The language is fixed before any app module runs (src/main.tsx loads it, then the app), and
 * changing it reloads the window. So `t()` is safe in module-level constants and pure models.
 * Modules that never call `installLocale` (the landing, the demo, tests) stay in English.
 */

export type Locale = 'en' | 'ru';

export const LOCALES: readonly Locale[] = ['en', 'ru'];

/** Names shown in the language picker, each in its own language. */
export const LOCALE_NAMES: Record<Locale, string> = { en: 'English', ru: 'Русский' };

/** localStorage key of the chosen language. No stored choice = the system's. */
export const LOCALE_KEY = 'ohm.locale';

/** A Russian noun's forms for 1, 2 and 5: ['раздача', 'раздачи', 'раздач']. */
export type PluralForms = readonly [string, string, string];

/** English text (or `context|English text`, or `#noun` for plural forms) -> translation. */
export type Dictionary = Record<string, string | PluralForms>;

export type Vars = Record<string, string | number>;

const INTL_LOCALES: Record<Locale, string> = { en: 'en-US', ru: 'ru-RU' };

let active: Locale = 'en';
let dictionary: Dictionary = {};
let pluralRules: Intl.PluralRules | null = null;

/** The stored choice, else the system language, else English. */
export function pickLocale(stored: string | null | undefined, systemLanguage: string | null | undefined): Locale {
  if (stored === 'en' || stored === 'ru') return stored;
  return systemLanguage?.toLowerCase().startsWith('ru') ? 'ru' : 'en';
}

export function installLocale(locale: Locale, entries: Dictionary): void {
  active = locale;
  dictionary = entries;
  pluralRules = locale === 'en' ? null : new Intl.PluralRules(INTL_LOCALES[locale]);
}

export function currentLocale(): Locale {
  return active;
}

/** The BCP 47 tag for `Intl` date and integer formatters. */
export function intlLocale(): string {
  return INTL_LOCALES[active];
}

function fill(text: string, vars?: Vars): string {
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => (name in vars ? String(vars[name]) : whole));
}

function lookup(key: string): string | null {
  const entry = dictionary[key];
  return typeof entry === 'string' ? entry : null;
}

/** Translates a literal English text; `{name}` placeholders are filled from `vars`. */
export function t(text: string, vars?: Vars): string {
  return fill(lookup(text) ?? text, vars);
}

/** `t` for a text that needs a different translation in one place: dictionary key `context|text`. */
export function tc(context: string, text: string, vars?: Vars): string {
  return fill(lookup(`${context}|${text}`) ?? lookup(text) ?? text, vars);
}

/** Separators of composed labels ("Open Raise · Small Blind · vs Cutoff"), kept as they are. */
const LABEL_SEPARATORS = /( · | › | - |, )/;

/**
 * Translates a label that comes from the backend (the API stays English): the whole label if the
 * dictionary has it, else each part of a composed label. Stat names and anything unknown stay.
 */
export function st(label: string): string {
  if (active === 'en' || !label) return label;
  const whole = lookup(label);
  if (whole !== null) return whole;
  return label.split(LABEL_SEPARATORS).map((part) => lookup(part) ?? part).join('');
}

/** The noun for `n`: `one` / `many` in English, the dictionary's `#one` forms otherwise. */
export function pluralWord(n: number, one: string, many: string): string {
  const forms = dictionary[`#${one}`];
  if (pluralRules && Array.isArray(forms)) {
    const rule = pluralRules.select(n);
    return forms[rule === 'one' ? 0 : rule === 'many' ? 2 : 1];
  }
  return n === 1 ? one : many;
}
