/**
 * Screen registry. The app has one layout (docs/specs/MODERN-UI.md; "modern" in the code): its tabs
 * (`MODERN_TABS`) under one global filter, a screen off the rail (`SPOT_REVIEW_PATH`), its frame
 * (`MODERN_SHELL`), its home (`MODERN_HOME`), and the pages without a tab (`SCREENS`: Databases,
 * Configuration and the legacy Extras), which open in the same frame. Old screen URLs (/reports,
 * /statistics, /sessions, /marked, and /opponents from before the Field) redirect to their tab
 * (`OLD_SCREEN_REDIRECTS`).
 *
 * `App.tsx` lazy-loads through these loaders and prefetching (lib/prefetch.ts) calls the same ones.
 * A tab is a layout over the shared layers: API clients, query keys, the pure models in lib/
 * (reports/steps, modern/filter, ...) and content blocks. Nothing but this file imports a tab screen
 * (`no-restricted-imports` in eslint.config.js).
 */
import type { ComponentType, ReactNode } from 'react';
import { t } from '@/lib/i18n';
import { MONEY_PATH } from '@/lib/money/paths';

export type ScreenLoader = () => Promise<{ default: ComponentType }>;

/** Chunk loaders of the pages without a tab. */
export const SCREENS = {
  databases: () => import('@/pages/DatabasesPage'),
  configuration: () => import('@/pages/ConfigurationPage'),
  stats: () => import('@/pages/StatsPage'),
  compare: () => import('@/pages/ComparePage'),
  cashDrop: () => import('@/pages/CashDropPage'),
  population: () => import('@/pages/PopulationPage'),
  players: () => import('@/pages/PlayersPage'),
} as const satisfies Record<string, ScreenLoader>;

export type ScreenId = keyof typeof SCREENS;

export const SCREEN_IDS = Object.keys(SCREENS) as ScreenId[];

// ── Modern tabs ─────────────────────────────────────────────────────────────────────────────

export const MODERN_TAB_IDS = ['home', 'focus', 'review', 'spots', 'hands', 'results', 'money', 'stats', 'opponents'] as const;
export type ModernTabId = (typeof MODERN_TAB_IDS)[number];

export interface ModernTab {
  id: ModernTabId;
  path: string;
  label: string;
  /** The rail group the tab sits under; none = a tab of its own. */
  group?: 'explore';
}

/**
 * Focus is hidden until 0.2.0 (the study features): no rail item, `/focus` and Spot Review (opened only from Focus) redirect
 * to Home, and nothing links to it. The code stays; set this to false to bring it back.
 */
export const FOCUS_HIDDEN = true;

const HIDDEN_TABS: ReadonlySet<ModernTabId> = new Set(FOCUS_HIDDEN ? ['focus'] : []);

/** Rail order. Paths sit under /explore so they never meet the old-URL redirects (/stats, /hands). */
const ALL_MODERN_TABS: readonly ModernTab[] = [
  { id: 'home', path: '/home', label: t('Home') },
  { id: 'focus', path: '/focus', label: t('Focus') },
  { id: 'review', path: '/review', label: t('Review') },
  { id: 'spots', path: '/explore/spots', label: t('Spots'), group: 'explore' },
  { id: 'hands', path: '/explore/hands', label: t('Hands'), group: 'explore' },
  { id: 'results', path: '/explore/results', label: t('Results'), group: 'explore' },
  // the hero's money (rake, rakeback, payouts): no global filter (lib/modern/scope-strip.ts)
  { id: 'money', path: MONEY_PATH, label: t('Money'), group: 'explore' },
  { id: 'stats', path: '/explore/stats', label: t('Stats'), group: 'explore' },
  // The Field (docs/specs/FIELD.md): the id stays 'opponents' (its folder, its chunk), the path is new
  { id: 'opponents', path: '/field', label: t('Field') },
];

/** The tabs the app shows: the rail, the routes and `/` read only these. */
export const MODERN_TABS: readonly ModernTab[] = ALL_MODERN_TABS.filter((tab) => !HIDDEN_TABS.has(tab.id));

/** Paths of hidden screens: they redirect to Home. */
export const HIDDEN_MODERN_PATHS: readonly string[] = FOCUS_HIDDEN ? ['/focus', '/training/*'] : [];

/** The screen a first start opens, any unknown URL lands on, and the logo's target. */
export const MODERN_HOME = '/home';

/** Focus: where Spot Review belongs and goes back to. */
export const FOCUS_PATH = '/focus';

/** Spot Review: a screen, not a tab. Focus opens it and stays lit in the rail; `/` never returns to it. */
export const SPOT_REVIEW_PATH = '/training/spot';
export const SPOT_REVIEW_SCREEN: ScreenLoader = () => import('@/views/modern/training/SpotReviewScreen');

const GROUP_LABELS: Record<NonNullable<ModernTab['group']>, string> = { explore: t('Explore') };

export interface ModernRailSection {
  /** Caption above the tabs; null = no caption. */
  label: string | null;
  tabs: readonly ModernTab[];
}

/** The rail, top to bottom: neighbouring tabs of one group under its caption, the others on their own. */
export function modernRailSections(tabs: readonly ModernTab[] = MODERN_TABS): ModernRailSection[] {
  const out: (ModernRailSection & { group?: ModernTab['group'] })[] = [];
  for (const t of tabs) {
    const last = out[out.length - 1];
    if (last && last.group === t.group) last.tabs = [...last.tabs, t];
    else out.push({ label: t.group ? GROUP_LABELS[t.group] : null, tabs: [t], group: t.group });
  }
  return out.map(({ label, tabs: list }) => ({ label, tabs: list }));
}

export const MODERN_TAB_SCREENS: Record<ModernTabId, ScreenLoader> = {
  home: () => import('@/views/modern/home/HomeScreen'),
  focus: () => import('@/views/modern/focus/FocusScreen'),
  review: () => import('@/views/modern/review/ReviewScreen'),
  spots: () => import('@/views/modern/spots/SpotsScreen'),
  hands: () => import('@/views/modern/hands/HandsScreen'),
  results: () => import('@/views/modern/results/ResultsScreen'),
  money: () => import('@/views/modern/money/MoneyScreen'),
  stats: () => import('@/views/modern/stats/StatsScreen'),
  opponents: () => import('@/views/modern/opponents/OpponentsScreen'),
};

/** The frame (rail, global filter bar) every screen opens in. */
export const MODERN_SHELL: () => Promise<{ default: ComponentType<{ children: ReactNode }> }> =
  () => import('@/views/modern/shell/ModernShell');

/** Old screen URLs (bookmarks, links from before 0.1.0): path pattern -> tab URL. */
export const OLD_SCREEN_REDIRECTS: Record<string, string> = {
  '/reports': '/explore/spots',
  '/statistics': '/explore/stats',
  '/sessions': '/review',
  '/sessions/:sessionIndex': '/review',
  '/marked': '/explore/hands?view=marked',
  // The Opponents tab before it became the Field (its query string, e.g. ?view=names, is kept)
  '/opponents': '/field',
  // Ranges was a tab of its own until a spot got its tabs: Preflop Range and Hand Strength
  '/explore/ranges': '/explore/spots',
};

/** The tab a pathname belongs to (a tab's own path, or an old URL that redirects to it), or null. */
export function modernTabFor(pathname: string): ModernTab | null {
  const clean = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  const redirected = Object.entries(OLD_SCREEN_REDIRECTS).find(([from]) => matchesPattern(clean, from))?.[1];
  const path = (redirected ?? clean).split('?')[0];
  return MODERN_TABS.find((t) => t.path === path) ?? null;
}

function matchesPattern(pathname: string, pattern: string): boolean {
  const parts = pattern.split('/');
  const have = pathname.split('/');
  return parts.length === have.length && parts.every((p, i) => p.startsWith(':') ? have[i] !== '' : p === have[i]);
}

/**
 * Tab paths that were renamed or folded into another tab (every tab path 0.1.0 had and has no more):
 * a stored last route under the old path opens the tab that took it over.
 */
const RENAMED_TAB_PATHS: Readonly<Record<string, string>> = {
  '/opponents': '/field',
  // Ranges lives inside a spot now (Preflop Range, Hand Strength)
  '/explore/ranges': '/explore/spots',
};

/** The screen `/` opens: the stored tab if it is still one (under its current path), else Home. */
export function resolveModernRoute(stored: string | null | undefined): string {
  const path = stored ? (RENAMED_TAB_PATHS[stored] ?? stored) : stored;
  return MODERN_TABS.find((t) => t.path === path)?.path ?? MODERN_HOME;
}

/** The name the header shows for a path: a tab's label, Spot Review, Data (route /databases), Settings; null for the legacy Extras. */
export function screenTitle(pathname: string): string | null {
  if (pathname === SPOT_REVIEW_PATH) return t('Spot Review');
  const tab = modernTabFor(pathname);
  if (tab) return tab.label;
  if (pathname === '/databases' || pathname.startsWith('/databases/')) return t('Data');
  if (pathname === '/configuration' || pathname.startsWith('/configuration/')) return t('Settings');
  return null;
}
