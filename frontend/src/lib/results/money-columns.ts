/**
 * The rake columns of "Where it comes from" (docs/specs/MODERN-UI.md "Results"): Rake and Rake bb/100
 * on every cash breakdown, and the Total line. Rake is the rake alone (the jackpot fee apart, the
 * split rows' `money`), a cost: never a money colour. The player's rakeback is the Money tab's
 * (lib/money/). Pure, unit-tested (tests/results-money-columns.test.ts).
 */
import type { GraphResponse } from '@/lib/api';
import { fixed, moneyGrouped } from '@/lib/format';
import { t } from '@/lib/i18n';
import type { SplitRow } from '@/lib/reports/types';
import type { RowUnit } from './breakdown';

export interface RakeCells {
  /** Rake alone, unsigned. */
  rake: string;
  rakeBb100: string;
}

const NONE = '--';

export function rakeCells(row: Pick<SplitRow, 'values' | 'money'>, unit: RowUnit): RakeCells {
  const m = row.money;
  const hands = row.values.hands ?? 0;
  if (!m || !hands) return { rake: NONE, rakeBb100: NONE };
  return {
    rake: unit !== 'bb' && m.rake !== null ? moneyGrouped(m.rake, unit.toUpperCase()) : t('{bb} bb', { bb: fixed(m.rake_bb, 1) }),
    rakeBb100: fixed((m.rake_bb * 100) / hands, 2),
  };
}

/** The Total line's row key. */
export const TOTAL_KEY = '__total__';

/**
 * The Total line as a split row, from the graph of the breakdown's own query: the same hands as the
 * answer when no row of the breakdown is picked, so its Won is the Result. Null without hands.
 */
export function totalRow(graph: Pick<GraphResponse, 'points' | 'variance' | 'hands'> | undefined): SplitRow | null {
  const last = graph?.points.length ? graph.points[graph.points.length - 1] : null;
  const n = graph?.hands ?? 0;
  if (!last || n <= 0) return null;
  return {
    key: TOTAL_KEY,
    caption: t('Total'),
    filter: { k: 'date' },
    values: {
      hands: n,
      bb100: (last.cumulative_bb * 100) / n,
      won: last.cumulative_usd,
      ev_bb100: (last.cumulative_ev_bb * 100) / n,
    },
    ...(graph?.variance ? { variance: graph.variance } : {}),
    money: {
      rake: last.cumulative_rake_usd,
      rake_bb: last.cumulative_rake_bb,
      jackpot: last.cumulative_jackpot_usd,
      jackpot_bb: last.cumulative_jackpot_bb,
    },
  };
}
