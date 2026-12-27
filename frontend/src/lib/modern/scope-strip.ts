/**
 * The scope strip: one line under the filter bar, on every screen that reads the filter, shown when
 * something narrows the hands. "Showing 1,369 of 102,509 hands", what narrows them, and what this
 * screen does not apply, in the same words everywhere. The player and the session type are not
 * narrowing: the total is theirs. Pure.
 */
import { st, t } from '@/lib/i18n';
import { focusBlockers } from '@/lib/focus/rank';
import { grouped, handCount, plural } from '@/lib/format';
import { plainChain } from '@/lib/modern/compare';
import { isMatrixStep, isScopeStep, matrixIgnored, pillLabel, pills, scopeStep, type ModernFilter } from '@/lib/modern/filter';
import type { SessionType } from '@/lib/players/types';
import { fieldUrlPart } from '@/lib/opponents/url';
import { ignoredScope } from '@/lib/review/scope';
import type { ReportQuery, Step } from '@/lib/reports/types';
import { SPOT_REVIEW_PATH, modernTabFor, type ModernTabId } from '@/lib/screens';

/**
 * A screen the strip speaks for. The Field tab (id 'opponents', docs/specs/FIELD.md §2.4) is two:
 * its Field part reads the filter as the Stats tab does (the matrix steps), its Names part applies
 * the whole chain.
 */
export type StripScreen = Exclude<ModernTabId, 'home' | 'money' | 'opponents'> | 'field' | 'names' | 'spot-review';

/**
 * The screen at a path (and its query string: the Field tab's `view=names` or `player=<id>` is the
 * Names part, `fieldUrlPart`, as views/modern/opponents/OpponentsScreen.tsx reads it); null where the filter means
 * nothing (Home, Money, Databases, Settings, the legacy Extras).
 */
export function stripScreen(pathname: string, search = ''): StripScreen | null {
  if (pathname === SPOT_REVIEW_PATH) return 'spot-review';
  const tab = modernTabFor(pathname)?.id ?? null;
  if (tab === 'opponents') {
    // An old /opponents URL redirects with its own query; a redirect target's query counts too
    const sp = new URLSearchParams(search);
    return fieldUrlPart(sp).part;
  }
  return tab === 'home' || tab === 'money' ? null : tab;
}

/** What narrows the hands, in the bar's order; empty = no strip. A clean view counts as filters. */
export function narrowingParts(f: ModernFilter, cleanCount: number): string[] {
  const filters = pills(f).length + cleanCount;
  return [
    ...(scopeStep(f, 'session') ? [t('1 session')] : []),
    ...(scopeStep(f, 'date') ? [t('date')] : []),
    ...(scopeStep(f, 'stakes') ? [t('stakes')] : []),
    ...(scopeStep(f, 'mode') ? [t('format')] : []),
    ...(filters > 0 ? [`${filters} ${plural(filters, 'filter')}`] : []),
  ];
}

/** The part of the (presets resolved) chain the screen's hands follow: its count is the one to show. */
export function appliedChain(screen: StripScreen, chain: readonly Step[]): Step[] {
  if (screen === 'focus') return plainChain(chain);
  if (screen === 'stats' || screen === 'field') return chain.filter(isMatrixStep);
  return [...chain];
}

function listed(names: readonly string[]): string {
  const shown = names.map((n) => st(n));
  const text = shown.length > 1 ? t('{list} and {last}', { list: shown.slice(0, -1).join(', '), last: shown[shown.length - 1] }) : shown[0];
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The short part on what this screen leaves out; null when it applies everything. */
export function notAppliedPart(screen: StripScreen, f: ModernFilter, query: ReportQuery, session: SessionType, cleanCount: number): string | null {
  const situation = t('Situation not applied here');
  if (screen === 'focus') return focusBlockers(query.chain).length > 0 ? situation : null;
  if (screen === 'stats' || screen === 'field') {
    if (matrixIgnored(f, session).length === 0) return null;
    // the matrix takes some of the situation (a seat): name what it applies, so the numbers below
    // can be told from the spot's. Not checked against Hand2Note: our own words.
    const applied = f.steps.filter((s) => isMatrixStep(s) && !isScopeStep(s));
    return applied.length > 0
      ? t('Only {list} applied here', { list: applied.map(pillLabel).join(', ') })
      : situation;
  }
  if (screen !== 'review') return null;
  const ignored = ignoredScope(query.chain, cleanCount > 0);
  return ignored.length > 0 ? t('{list} not applied here', { list: listed(ignored) }) : null;
}

/** "Showing 1,369 of 102,509 hands"; a null is a count still on its way. */
export function showingText(hands: number | null, total: number | null): string {
  const shown = hands === null ? '…' : grouped(hands);
  if (total !== null) return t('Showing {shown} of {total}', { shown, total: handCount(total, grouped) });
  return hands === null ? t('Showing …') : t('Showing {hands}', { hands: handCount(hands, grouped) });
}
