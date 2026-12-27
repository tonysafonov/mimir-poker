/**
 * Stat detail helpers: a heat-map pick as a hands selection, the hands-list filter of a selection,
 * and the cell's chain labelled with the stat's name. Pure, no React.
 */
import type { HandsFilter, HandsSelection, HeatMapAction, PopupSummary, ProfitRate, Ratio, Strength } from '../api-general';
import { weakHint } from '../ranges/hand-values';
import { formatBb100, formatRatio, shouldDim, winningsTone } from '../format';
import type { GeneralCellMeta } from '../h2n-layout';
import { statLabel } from '../general-titles';
import type { Step } from '../reports/types';
import { t } from '@/lib/i18n';

const HEAT_LABELS: Record<HeatMapAction, string> = { fold: t('Fold'), raise: t('Raise'), call: t('Call'), check: t('Check') };

/**
 * A pick on a preflop heat map (Fold / Raise / Call / Check tab): the opportunities where the
 * player took that action, in the picked classes (as Hand2Note does).
 * Null when nothing is picked (the hands page closes).
 */
export function heatMapSelection(action: HeatMapAction, cells: readonly string[]): HandsSelection | null {
  if (cells.length === 0) return null;
  return { label: `${HEAT_LABELS[action]} · ${cells.join(', ')}`, action, classes: [...cells] };
}

/** The classes picked on one heat map (empty when the selection belongs to another map or tab). */
export function heatMapCells(selection: HandsSelection | null | undefined, action: HeatMapAction): string[] {
  return selection?.action === action ? (selection.classes ?? []) : [];
}

/** The hands-list filter of a selection (its label dropped). */
export function handsFilterOf(selection: HandsSelection): HandsFilter {
  const { bucket, board, size, action, classes, next } = selection;
  return { bucket, board, size, action, classes, next };
}

/** The cell's chain with its spot step named after the stat (the backend labels it with the matcher notation). */
export function labelDetailChain(chain: readonly Step[], meta: GeneralCellMeta | undefined): Step[] {
  if (!meta) return [...chain];
  return chain.map((s) => (s.k === 'row' ? { ...s, label: statLabel(meta) } : s));
}

/** One number of the stat detail's summary with its unit, for the Stats screen's panel. */
export interface SummaryItem {
  id: 'ap' | 'ap_weak' | 'won_hand' | 'wtsd' | 'wsd';
  /** The stat's name (stays English, as in Hand2Note). */
  label: string;
  /** The value with its unit ("+0.45 bb/hand", "69%"), "--" without a sample. */
  text: string;
  /** Money colour of an Action Profit; null for the percents. */
  tone: 'pos' | 'neg' | null;
  /** A small sample (subtle text level, as the grid). */
  faint: boolean;
  /** What it counts, in words. */
  about: string;
}

const pctText = (text: string) => (/\d$/.test(text) ? `${text}%` : text);

/**
 * The summary under the stat value with units and a sentence each (H2N-COMPATIBLE-STATS.md 6.1a,
 * 6.2): Action Profit (and its weak-hands part postflop) in bb per hand, then Won Hand, WTSD and
 * W%SD as percents of the stat's own hands. Same numbers as the Hand2Note-compatible row.
 */
export function readableSummary(summary: PopupSummary, strength?: Strength | null): SummaryItem[] {
  const profit = (id: 'ap' | 'ap_weak', label: string, p: ProfitRate, about: string): SummaryItem => {
    const v = p.value;
    return {
      id, label, about,
      text: v === null ? '--' : t('{value} bb/hand', { value: `${winningsTone(v) === 'pos' ? '+' : ''}${formatBb100(v)}` }),
      tone: v === null ? null : winningsTone(v),
      faint: v === null || shouldDim(p.sample),
    };
  };
  const ratio = (id: 'won_hand' | 'wtsd' | 'wsd', label: string, r: Ratio, about: string): SummaryItem => {
    const d = formatRatio(r);
    return { id, label, about, text: pctText(d.text), tone: null, faint: d.opacity < 1 };
  };
  return [
    profit('ap', 'Action Profit', summary.ap, t('What the action won from that point on, per hand, in big blinds (all-in EV; a fold is 0).')),
    ...(summary.ap_weak ? [profit('ap_weak', 'Action Profit Weak', summary.ap_weak,
      strength ? weakHint(strength.buckets, 'profit') : t('Average Action Profit per hand in the weak groups only.'))] : []),
    ratio('won_hand', 'Won Hand', summary.won_hand, t("Hands you won, of this stat's hands.")),
    ratio('wtsd', 'WTSD', summary.wtsd, t("Hands that went to showdown, of this stat's hands.")),
    ratio('wsd', 'W%SD', summary.wsd, t("Showdowns you won, of this stat's showdowns.")),
  ];
}
