/**
 * Run from frontend/ on the same hands, player and filters in each checkout.
 * Equal hand counts alone cannot verify that the two selections are identical.
 *   npx tsx scripts/stats-drift.ts capture general-response.json > before.json
 *   npx tsx scripts/stats-drift.ts compare before.json after.json
 * For investigating a changed hand count only, append --allow-different-hands.
 * Capture uses GET /api/general and the checkout's default display settings.
 * Keep input and snapshots local. Only aggregate cell data enters the snapshot.
 */
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { GENERAL_CELLS, GENERAL_CELL_IDS } from '../src/lib/h2n-layout';
import { resolveCellDisplay } from '../src/lib/format/h2n';
import type { GeneralResponse } from '../src/lib/api-general';

function checkCoverage(data: Pick<GeneralResponse, 'hands' | 'cells'>) {
  if (!Number.isSafeInteger(data?.hands) || data.hands < 0 || !data.cells) {
    throw new Error('Expected a hand count and General cells');
  }
  for (const id of GENERAL_CELL_IDS) {
    const cell = data.cells[id];
    if (!cell || typeof cell !== 'object' || (!('value' in cell) && !(cell.cases != null && cell.opps != null))) {
      throw new Error('Missing or invalid General cell ' + id);
    }
  }
  if (Object.keys(data.cells).length !== GENERAL_CELL_IDS.length) {
    throw new Error('Unexpected General cells outside the current layout');
  }
}

export function capture(response: GeneralResponse) {
  checkCoverage(response);
  const cells = Object.fromEntries(Object.entries(GENERAL_CELLS).map(([id, meta]) => {
    const cell = response.cells[id] as (typeof response.cells)[string] & { row?: string | null };
    const { cases, opps, sample, value, inputs, row, vs_user } = cell;
    const { text, sampleText, opacity } = resolveCellDisplay(cell, meta.units);
    return [id, { row, cases, opps, sample, value, inputs, vs_user, shown: { text, sampleText, opacity } }] as const;
  }));
  return { hands: response.hands, cells };
}

type Snapshot = ReturnType<typeof capture>;
type Cell = Snapshot['cells'][string];

// Compare only what the grid displayed in that checkout. Older snapshots also saved vsUser: false.
function display(cell: Cell, id: string) {
  const shown = cell.shown as Cell['shown'] & { vsUser?: boolean; vsUserExtra?: unknown };
  if (typeof shown?.text !== 'string' || !Number.isFinite(shown.opacity)
      || (shown.sampleText !== null && typeof shown.sampleText !== 'string')) {
    throw new Error('Missing or invalid display for ' + id + '. Run capture first.');
  }
  return {
    text: shown.text, sampleText: shown.sampleText, opacity: shown.opacity,
    vsUser: shown.vsUser ?? false, vsUserExtra: shown.vsUserExtra,
  };
}

// The expression's sample can be the maximum of several counts. Use the actual
// terms from general_cells.evaluate_expr, including sums whose changes may cancel.
function fraction(stat: string, cell: Cell) {
  const i = cell.inputs;
  if (!i) return [cell.cases, cell.opps];
  const sum = (x: number | null, y: number | null) => x == null || y == null ? null : x + y;
  const product = (x: number | null, y: number | null) => x == null || y == null ? null : x * y;
  switch (stat) {
    case 'four_bet_range': return [product(i.open_raise_cases, i.four_bet_cases), product(i.open_raise_opps, i.four_bet_opps)];
    case 'af': return [sum(i.bet_hands, i.raise_hands), i.call_hands];
    case 'afq': return [i.bet_or_raise_hands, i.any_action_hands];
    case 'vs_missed_cbet': return [sum(i.a_cases, i.b_cases), sum(i.a_opps, i.b_opps)];
    case 'wtsd': return [i.went_to_showdown, i.saw_flop_hands ?? i.flop_action_hands];
    case 'wsd': return [i.won_at_showdown, i.went_to_showdown];
    case 'wwsf': return [i.won_hands, i.saw_flop_hands ?? i.flop_action_hands];
    default: return [];
  }
}

export function compare(before: Snapshot, after: Snapshot, allowDifferentHands = false) {
  checkCoverage(before);
  checkCoverage(after);
  const warning = before.hands === after.hands ? undefined :
    'Different hand counts (' + before.hands + ' vs ' + after.hands + '). Changes may come from the selection itself.';
  if (warning && !allowDifferentHands) throw new Error(warning + ' To investigate, pass --allow-different-hands.');

  const changes = [];
  for (const id of GENERAL_CELL_IDS) {
    const a = before.cells[id], b = after.cells[id];
    const reasons: string[] = [];
    for (const key of ['row', 'cases', 'opps', 'sample', 'inputs', 'vs_user', 'value'] as const) {
      if (!isDeepStrictEqual(a[key] ?? null, b[key] ?? null)) reasons.push(key);
    }
    const causes: string[] = [];
    if (reasons.length) {
      const stat = GENERAL_CELLS[id].stat;
      const [numA, denA] = fraction(stat, a), [numB, denB] = fraction(stat, b);
      if (!Object.is(numA ?? null, numB ?? null)) causes.push('numerator');
      if (!Object.is(denA ?? null, denB ?? null)) causes.push('denominator');
      if (reasons.includes('row')) causes.push('row');
      if (reasons.includes('vs_user')) causes.push('vs_user');
      if (!causes.length) causes.push(...reasons);
    }
    if (!isDeepStrictEqual(display(a, id), display(b, id))) {
      reasons.push('shown');
      if (!causes.length) causes.push('formatting-only');
    }
    if (reasons.length) changes.push({ id, reasons, causes, before: a, after: b });
  }
  return { hands: [before.hands, after.hands], warning, changes };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [action, first, second, flag, ...extra] = process.argv.slice(2);
  const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
  if (action === 'capture' && first && !second) {
    console.log(JSON.stringify(capture(read(first)), null, 2));
  } else if (action === 'compare' && first && second && !extra.length && (!flag || flag === '--allow-different-hands')) {
    const report = compare(read(first), read(second), Boolean(flag));
    if (report.warning) console.error('WARNING: ' + report.warning);
    console.log(JSON.stringify(report, null, 2));
  } else {
    throw new Error('Use capture <general-response.json> or compare <before.json> <after.json> [--allow-different-hands]');
  }
}
