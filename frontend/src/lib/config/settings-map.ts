/**
 * The Settings page's map (docs/specs/MODERN-UI.md "Settings"): one short page of rows (language,
 * interface scale, day start, session break, the regular rule and the Fish / Reg rules, room clocks,
 * updates, about), where
 * the links of earlier Settings screens lead now, and the one-line summaries of the two rows that
 * open an editor. Pure: no React, unit-tested (tests/settings-map.test.ts).
 *
 * The settings themselves (their `config.<section>` keys, endpoints and values) are unchanged; the
 * ones that left (Numbers, the numeric date format, custom player colours) are no longer read; the
 * custom colours' rules live on as the Fish and Reg rules (`player_class_rules`).
 * Not checked against Hand2Note: our own layout.
 */
import { t } from '@/lib/i18n';
import { grouped } from '@/lib/format/number';
import type { PlayerClassRules, RegRule, RoomCode, RoomsConfig } from './types';
import { shiftLabel, shiftOf } from './rooms';

export const SETTINGS_ROWS = ['language', 'scale', 'sessions', 'regulars', 'room-clocks', 'connections', 'updates', 'about'] as const;
export type SettingsRow = (typeof SETTINGS_ROWS)[number];

/** DOM id of a row: the target of `/configuration#<row>`. */
export const settingsRowId = (row: SettingsRow) => `settings-${row}`;

export const isSettingsRow = (id: string | undefined): id is SettingsRow => SETTINGS_ROWS.includes(id as SettingsRow);

/** The rows of Data that hold what Settings used to: the active database's You and Import rows, and Players › Aliases. */
export type DataAnchor = 'you' | 'import' | 'aliases';

/** The Data screen's URL for one of its rows. */
export const dataPath = (anchor: DataAnchor): string => `/databases#${anchor}`;

/** Where the hand tags are managed now: over the Hands tab (components/marked/TagManager.tsx). */
export const TAGS_PATH = '/explore/hands#manage-tags';
/** Rakeback and bonuses: the Money tab. */
export const MONEY_PATH = '/money';

/**
 * Ids of earlier Settings links (sections, groups, the one-section-per-page screen's ids) and
 * where each leads now: a row of this page, a row of Data, the tag manager, the Money tab.
 */
const OLD_LINKS: Readonly<Record<string, string>> = {
  // this page
  display: '/configuration', language: '/configuration#language', scale: '/configuration#scale',
  numbers: '/configuration', 'stat-appearance': '/configuration',
  'sessions-dates': '/configuration#sessions', other: '/configuration#sessions',
  players: '/configuration#regulars', regulars: '/configuration#regulars', 'game-types': '/configuration#regulars',
  'color-markers': '/configuration#regulars',
  clocks: '/configuration#room-clocks', 'room-clocks': '/configuration#room-clocks', 'poker-sites': '/configuration#room-clocks',
  app: '/configuration#updates', updates: '/configuration#updates', about: '/configuration#about',
  // elsewhere
  you: dataPath('you'), hero: dataPath('you'), aliases: dataPath('aliases'),
  import: dataPath('import'), 'auto-import': dataPath('import'),
  tags: TAGS_PATH,
  money: MONEY_PATH, rakeback: MONEY_PATH, bonuses: MONEY_PATH,
};

/**
 * Where `/configuration/<param>#<hash>` leads: the old id's new place (a hash naming an old section
 * wins over its group: `/configuration/import#room-clocks` → Room clocks); an unknown id → this
 * page. Null for `/configuration` itself.
 */
export function settingsRedirect(param: string | undefined, hash: string | undefined): string | null {
  if (param === undefined) return null;
  const anchor = hash?.replace(/^#/, '') ?? '';
  return OLD_LINKS[anchor] ?? OLD_LINKS[param] ?? '/configuration';
}

const range = (label: string, [from, to]: readonly [number, number]): string =>
  from > 0 ? `${label} ${grouped(from)}–${grouped(to)}` : `${label} ≤ ${grouped(to)}`;

/** The regular rule in one line: "10+ hands · VPIP ≤ 35 · PFR ≤ 30 · VPIP−PFR ≤ 10 · Limp ≤ 20 · or 20,000+ hands". */
export function regularSummary(rule: RegRule): string {
  if (rule.six_max_profile) return t('6-max cash · Fish from 10 hands, Reg from 20');
  const parts = [
    t('{n}+ hands', { n: grouped(rule.min_hands) }),
    range('VPIP', rule.vpip), range('PFR', rule.pfr), range('VPIP−PFR', rule.vpip_minus_pfr), range('Limp', rule.limp),
  ];
  if (rule.auto_reg_hands > 0) parts.push(t('or {n}+ hands', { n: grouped(rule.auto_reg_hands) }));
  return parts.join(' · ');
}

/** The Fish / Reg rules of the user's own after the regular rule's line: '' without one (FIELD.md §14.5). */
export function classRulesSummary(rules: PlayerClassRules | null | undefined): string {
  if (!rules) return '';
  if (rules.fish && rules.reg) return t('your Fish and Reg rules');
  if (rules.fish) return t('your Fish rule');
  if (rules.reg) return t('your Reg rule');
  return '';
}

/** The Regular row's line: the regular rule, then the user's own rules when he has any. */
export function regularRowSummary(rule: RegRule, rules: PlayerClassRules | null | undefined): string {
  const own = classRulesSummary(rules);
  return own ? `${regularSummary(rule)} · ${own}` : regularSummary(rule);
}

/** Room clocks in one line: "as written in the histories", or the shifted rooms ("GG Network +2 h, PokerStars -1 h") in `sites` order. */
export function clocksSummary(cfg: RoomsConfig, sites: readonly { code: string; name: string }[]): string {
  const shifted = sites
    .map((s) => ({ name: s.name, h: shiftOf(cfg, s.code as RoomCode) }))
    .filter((r) => r.h !== 0);
  if (shifted.length === 0) return t('as written in the histories');
  return shifted.map((r) => t('{room} {shift} h', { room: r.name, shift: shiftLabel(r.h) })).join(', ');
}
