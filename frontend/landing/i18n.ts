/**
 * The landing's two languages. The page's language is fixed by its HTML entry (index.html = en,
 * ru.html = ru, served at /ru) and read once here; copy sits next to its markup as tr(en, ru).
 * Russian follows the app's glossary (src/lib/i18n/README.md): stat names, room and product
 * names stay English, decimals keep the dot, whole numbers group with a space.
 */
export type Lang = 'en' | 'ru';

export const LANG: Lang = typeof document !== 'undefined' && document.documentElement.lang === 'ru' ? 'ru' : 'en';

export const tr = <T,>(en: T, ru: T): T => (LANG === 'ru' ? ru : en);

/** The landing page in each language. */
export const PAGE_URL: Record<Lang, string> = { en: '/', ru: '/ru' };

export const STATS_URL: Record<Lang, string> = { en: '/docs/stats', ru: '/ru/docs/stats' };

export const DOCS_URL: Record<Lang, string> = { en: '/docs', ru: '/ru/docs' };
