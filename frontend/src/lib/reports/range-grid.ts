/** 13x13 preflop range grid helpers: pairs on the diagonal, suited upper-right, offsuit lower-left. */
import { invariantString, roundHalfEvenInt } from '../format/h2n';

export const RANKS = ['A', 'K', 'Q', 'J', 'T', '9', '8', '7', '6', '5', '4', '3', '2'] as const;
export const GRID_SIZE = RANKS.length;

export interface GridPos {
  row: number;
  col: number;
}

/** Hand class at a grid position: (0,0) "AA", (0,1) "AKs", (1,0) "AKo". */
export function classAt(row: number, col: number): string {
  const r1 = RANKS[row];
  const r2 = RANKS[col];
  if (row === col) return r1 + r2;
  if (col > row) return r1 + r2 + 's';
  return r2 + r1 + 'o';
}

/** Grid position of a hand class ("AKs" -> row 0, col 1); null for anything that is not a class. */
export function posOfClass(cls: string): GridPos | null {
  const a = RANKS.indexOf(cls[0] as (typeof RANKS)[number]);
  const b = RANKS.indexOf(cls[1] as (typeof RANKS)[number]);
  if (a < 0 || b < 0) return null;
  if (a === b) return cls.length === 2 ? { row: a, col: a } : null;
  if (cls[2] === 's') return { row: Math.min(a, b), col: Math.max(a, b) };
  if (cls[2] === 'o') return { row: Math.max(a, b), col: Math.min(a, b) };
  return null;
}

/** All classes in the rectangle spanned by two corner positions (any corner order), row-major. */
export function rectClasses(a: GridPos, b: GridPos): string[] {
  const r0 = Math.min(a.row, b.row);
  const r1 = Math.max(a.row, b.row);
  const c0 = Math.min(a.col, b.col);
  const c1 = Math.max(a.col, b.col);
  const out: string[] = [];
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) out.push(classAt(r, c));
  return out;
}

/** Selection with `cls` toggled; keeps the grid's row-major order. */
export function toggleClass(selected: readonly string[], cls: string): string[] {
  return selected.includes(cls) ? selected.filter((c) => c !== cls) : sortClasses([...selected, cls]);
}

/** Union of two selections in grid order. */
export function unionClasses(a: readonly string[], b: readonly string[]): string[] {
  return sortClasses([...new Set([...a, ...b])]);
}

function sortClasses(list: string[]): string[] {
  const idx = (c: string) => {
    const p = posOfClass(c);
    return p ? p.row * GRID_SIZE + p.col : Infinity;
  };
  return list.sort((x, y) => idx(x) - idx(y));
}

/** Move a focus position by an arrow key, clamped to the grid. */
export function moveFocus(pos: GridPos, key: string): GridPos {
  const clamp = (n: number) => Math.max(0, Math.min(GRID_SIZE - 1, n));
  switch (key) {
    case 'ArrowUp':
      return { row: clamp(pos.row - 1), col: pos.col };
    case 'ArrowDown':
      return { row: clamp(pos.row + 1), col: pos.col };
    case 'ArrowLeft':
      return { row: pos.row, col: clamp(pos.col - 1) };
    case 'ArrowRight':
      return { row: pos.row, col: clamp(pos.col + 1) };
    default:
      return pos;
  }
}

/** All 169 classes in grid order (row by row). */
export const ALL_CLASSES: readonly string[] = Array.from({ length: GRID_SIZE * GRID_SIZE }, (_, i) =>
  classAt(Math.floor(i / GRID_SIZE), i % GRID_SIZE),
);

/** Invert (the grid's button): every class not selected, in grid order. */
export function invertClasses(selected: readonly string[]): string[] {
  const set = new Set(selected);
  return ALL_CLASSES.filter((c) => !set.has(c));
}

/**
 * The selection as a hole-card filter: selecting nothing or all 169 classes means "no filter",
 * so both give [] (a step over every class would also drop the hands without known cards).
 */
export function rangeFilter(selected: readonly string[]): string[] {
  const set = new Set(selected);
  return ALL_CLASSES.every((c) => set.has(c)) ? [] : [...selected];
}

/**
 * The classes the grid draws selected for a hole-card filter: `all` (the user selected every
 * class, which filters nothing) draws all 169 highlighted, as Hand2Note does after Select All;
 * otherwise the filter's own classes.
 */
export function shownRange(filter: readonly string[], all: boolean): string[] {
  return all && filter.length === 0 ? [...ALL_CLASSES] : [...filter];
}

/**
 * Drag selection (as in Hand2Note): pressing a cell that is not
 * selected starts painting, pressing a selected one starts erasing; every cell the pointer then
 * passes over (`path`, in order) is added to or removed from the selection.
 */
export type PaintMode = 'paint' | 'erase';

export function paintMode(selected: readonly string[], pressed: string): PaintMode {
  return selected.includes(pressed) ? 'erase' : 'paint';
}

export function applyPaint(selected: readonly string[], path: readonly string[], mode: PaintMode): string[] {
  if (mode === 'paint') return unionClasses(selected, path);
  const gone = new Set(path);
  return selected.filter((c) => !gone.has(c));
}

/**
 * The selection as text for the right-click "Copy" (as Hand2Note does:
 * the selected range's cell labels joined with ","). Hand2Note lists the cells in the order they
 * were selected; ours keep the grid order every selection here has (we keep no click order).
 */
export function rangeText(selected: readonly string[]): string {
  return selected.join(',');
}

/** One cell of a range response, as the copy / export functions read it. */
export interface RangeCellCount {
  cls: string;
  hands: number;
  /** The cell's total Action Profit, bb. */
  ap_bb: number;
}

/**
 * Which grid the JSON export reads. Each grid has its own weight denominator.
 */
export type RangeSource = 'report' | 'heatmap';

/** Combos of a class: 6 for a pair, 4 suited, 12 offsuit (as Hand2Note weighs them). */
export function classCombos(cls: string): number {
  if (cls.length === 2) return 6;
  return cls[2] === 's' ? 4 : 12;
}

/** Suits in the order hearts, diamonds, clubs, spades (the combo order Hand2Note's copied text shows). */
const SUITS = ['h', 'd', 'c', 's'] as const;

/**
 * Every hole-card combo of a class, written high card first ("AhKh"), in Hand2Note's order:
 * a pair takes the suit pairs (i < j) and puts the
 * higher suit first ("AdAh"); suited / offsuit go high suit by low suit over h, d, c, s.
 */
export function classComboLabels(cls: string): string[] {
  const p = posOfClass(cls);
  if (!p) return [];
  const out: string[] = [];
  if (cls.length === 2) {
    const r = cls[0];
    for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) out.push(r + SUITS[j] + r + SUITS[i]);
    return out;
  }
  const suited = cls[2] === 's';
  for (const hs of SUITS) for (const ls of SUITS) if ((hs === ls) === suited) out.push(cls[0] + hs + cls[1] + ls);
  return out;
}

/** Hands per combo in twelfths, in grid order. The common factor cancels in the ratios
 * and keeps 6-, 4- and 12-combo classes on the same integer scale until division. */
function densities(cells: readonly RangeCellCount[]): { cell: RangeCellCount; index: number; density: number }[] {
  const byClass = new Map(cells.map((c) => [c.cls, c]));
  const out: { cell: RangeCellCount; index: number; density: number }[] = [];
  ALL_CLASSES.forEach((label, index) => {
    const cell = byClass.get(label);
    if (cell && cell.hands > 0) out.push({ cell, index, density: cell.hands * (12 / classCombos(label)) });
  });
  return out;
}

// Plain decimals even below 1e-6, where String() would use scientific notation.
const tinyWeight = new Intl.NumberFormat('en-US', { maximumFractionDigits: 20 });

/**
 * Both grids copy every observed combo as "AhKh: 0.5" in grid order. Divide hands per combo
 * by the maximum and round once to four decimals, half to even. Below one unit of that
 * precision, keep extra digits so a rare hand survives. This precision policy is specific
 * to Mimir Poker, not checked against Hand2Note's output.
 */
export function gtoWizardText(cells: readonly RangeCellCount[]): string {
  const ds = densities(cells);
  const max = Math.max(0, ...ds.map((d) => d.density));
  if (max <= 0) return '';
  const parts: string[] = [];
  for (const { cell, density } of ds) {
    const scaled = density * 10_000;
    const text = scaled < max
      ? tinyWeight.format(density / max)
      : invariantString(roundHalfEvenInt(scaled / max) / 10_000);
    for (const combo of classComboLabels(cell.cls)) parts.push(`${combo}: ${text}`);
  }
  return parts.join(',');
}

/**
 * One populated cell of "Export As Json...". Mimir Poker writes an explicit index for AA
 * and preserves numeric precision in Weight. Not checked against Hand2Note's output.
 */
export interface RangeExportCell {
  /** Grid position, row * 13 + col (0 = AA, suited above the diagonal). */
  CellIndex: number;
  CellAbbreviation: string;
  HandCount: number;
  /**
   * Reports tab: the class's hands / all known hands; heat map: the class's hands per combo / the
   * average hands per combo of the classes with hands.
   */
  Weight: number;
  /** The cell's total Action Profit, bb (not per hand); absent when it is 0 (32-bit float test). */
  ActionProfit?: number;
}

/** Nonempty classes in grid order. The report total counts hands with known cards. */
export function rangeExportCells(
  cells: readonly RangeCellCount[],
  total: number,
  source: RangeSource = 'report',
): RangeExportCell[] {
  const ds = densities(cells);
  const denominator = source === 'heatmap'
    ? ds.reduce((sum, d) => sum + d.density, 0)
    : total > 0 ? total : ds.reduce((sum, d) => sum + d.cell.hands, 0);
  return ds.map(({ cell, index, density }) => {
    // Dividing by mean density is equivalent to multiplying by the populated class count first.
    return {
      CellIndex: index,
      CellAbbreviation: cell.cls,
      HandCount: cell.hands,
      Weight: (source === 'report' ? cell.hands : density * ds.length) / denominator,
      ...(Math.fround(cell.ap_bb) !== 0 && { ActionProfit: cell.ap_bb }),
    };
  });
}

/**
 * The export's file name: "PreflopRange.json" on the Reports tab, "<Action> Range.json" for a heat
 * map (Hand2Note: the action's name, e.g. "Fold Range.json").
 */
export function rangeExportFileName(action?: string): string {
  if (!action) return 'PreflopRange.json';
  return `${action.charAt(0).toUpperCase()}${action.slice(1)} Range.json`;
}
