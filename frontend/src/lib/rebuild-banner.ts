/** Where the "Rebuilding stats is required" bar shows (pure; unit-tested). */
import { t } from '@/lib/i18n';
const BANNER_ROOTS = ['/reports', '/statistics', '/sessions', '/configuration'];

export function showsRebuildBanner(pathname: string, required: boolean, rebuilding: boolean): boolean {
  if (!required || rebuilding) return false;
  return BANNER_ROOTS.some((r) => pathname === r || pathname.startsWith(`${r}/`));
}

export type RebuildReason = 'stats_format' | 'settings';

export interface RebuildBannerText {
  title: string;
  detail: string;
  action: string;
}

/**
 * What the bar says: a failed background rebuild (with its error), stats from an older version of
 * the calculation (the startup rebuild didn't finish), or a changed setting the stored stats use.
 */
export function rebuildBannerText(reason: RebuildReason | undefined, error: string | undefined): RebuildBannerText {
  if (error) {
    return { title: t('Rebuilding stats failed'), detail: `${error} · ${t('Stats still show the previous calculation.')}`, action: t('Try again') };
  }
  if (reason === 'stats_format') {
    return {
      title: t('Rebuilding stats is required'),
      detail: t('This version calculates stats differently. Until the rebuild, they show the previous calculation.'),
      action: t('Rebuild stats'),
    };
  }
  return {
    title: t('Rebuilding stats is required'),
    detail: t("A setting that stored stats depend on changed (for example the 'Who is regular?' rule)."),
    action: t('Rebuild stats'),
  };
}
