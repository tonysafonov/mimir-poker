/**
 * A Spots column past the map (docs/specs/MODERN-UI.md "Spots" › "Columns" › "Chains"): one split
 * report (Next Actions, Faced Next, Bet Sizing) over the path's steps before it, drawn as rows like
 * the map's columns. Pure; the block is components/spots/columns/SplitColumnBody.tsx, tests in
 * tests/spots-split-column.test.ts.
 *
 * - Rows keep the report's order (Hand2Note's lower report order); each says its name and its
 *   hands. No share: the rows are several decisions (a c-bet's "fold to raise" and "2nd barrel"
 *   follow different spots), so they don't add up to the column's hands.
 * - The selected row is the one whose step is the path's step at this column (labels ignored).
 * - A row click makes the path the column's chain plus the row's step, named (`namedStep`), so the
 *   path line and a saved spot read it.
 *
 * Not checked against Hand2Note: our own layout (Hand2Note shows these reports as lower tabs).
 */
import type { SplitRow, Step } from '@/lib/reports/types';
import type { SpotBranch, SpotPath, SplitColumn } from '@/lib/spots/columns';
import { namedStep, rowName } from '@/lib/spots/decisions';
import { sameStep } from '@/lib/spots/splits';

export interface SplitColumnRow {
  key: string;
  label: string;
  hands: number;
  /** The path when this row is picked. */
  path: SpotPath;
  selected: boolean;
}

/** The rows of a column past the map, from its report's rows. */
export function splitColumnRows(split: Pick<SplitColumn, 'chain' | 'selected'>, branch: SpotBranch | null, rows: readonly SplitRow[]): SplitColumnRow[] {
  return rows.map((row) => {
    const step: Step = namedStep(row);
    return {
      key: row.key,
      label: rowName(row),
      hands: row.values.hands ?? 0,
      path: { branch, steps: [...split.chain, step] },
      selected: split.selected !== null && sameStep(row.filter, split.selected),
    };
  });
}
