/**
 * Replayer geometry on a fixed stage: every seat, card, bet and the board have
 * fixed coordinates on a STAGE.w x STAGE.h stage, and the table scales that stage to its width. Nothing can
 * collide at a small width because nothing is laid out at a small width. tests/replayer-layout.test.ts checks
 * that no two pieces overlap for 2 to 10 players, with one board and with a run-it-twice board.
 */

export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const STAGE = { w: 680, h: 400 } as const;

/** Largest scale the table draws the stage at (wider containers centre it). */
export const MAX_SCALE = 1.3;

/** Felt ellipse (the rim is drawn outside it). */
export const FELT: Rect = { x: 98, y: 76, w: 484, h: 252 };

export const SEAT = { w: 120, h: 44 } as const;

/** Hole cards sit above the seat plaque, tucked `tuck` px behind its top edge. */
export const HOLE = {
  hero: { w: 34, h: 46 },
  villain: { w: 30, h: 40 },
  gap: 2,
  tuck: 12,
} as const;

export const BET = { w: 58, h: 20 } as const;

/** Board card sizes: one board, or smaller cards for run it twice (two rows). */
export const BOARD = {
  single: { w: 44, h: 60 },
  multi: { w: 33, h: 45 },
  gap: 4,
} as const;

const CENTER: Point = { x: STAGE.w / 2, y: STAGE.h / 2 };
/** Seat ring: seats sit on this ellipse, a little below the stage centre so the top seat's cards fit. */
const RING = { rx: 262, ry: 152, cy: 206 } as const;
/** Space between a seat (with its cards) and its bet. */
const BET_GAP = 6;

export interface SeatGeometry {
  /** Centre of the seat plaque. */
  seat: Point;
  /** Seat plaque. */
  box: Rect;
  /** Both hole cards together. */
  cards: Rect;
  /** Centre of the bet (and of the collected amount at the result). */
  bet: Point;
}

/** Distance from a rect's centre to its edge along the unit direction (ux, uy). */
function exitDistance(ux: number, uy: number, halfW: number, halfH: number): number {
  const dx = ux === 0 ? Infinity : halfW / Math.abs(ux);
  const dy = uy === 0 ? Infinity : halfH / Math.abs(uy);
  return Math.min(dx, dy);
}

/**
 * Geometry for each seat, index 0 = the row's player at bottom centre, the rest clockwise.
 * The bet goes from the seat towards the centre, just past the seat and its cards.
 */
export function seatGeometry(playerCount: number): SeatGeometry[] {
  const out: SeatGeometry[] = [];
  for (let i = 0; i < playerCount; i++) {
    const angle = Math.PI / 2 - (2 * Math.PI * i) / playerCount;
    const x = CENTER.x - RING.rx * Math.cos(angle);
    const y = RING.cy + RING.ry * Math.sin(angle);
    const hole = i === 0 ? HOLE.hero : HOLE.villain;
    const cardsW = hole.w * 2 + HOLE.gap;
    const box: Rect = { x: x - SEAT.w / 2, y: y - SEAT.h / 2, w: SEAT.w, h: SEAT.h };
    const cards: Rect = { x: x - cardsW / 2, y: box.y - hole.h + HOLE.tuck, w: cardsW, h: hole.h };

    // The seat's footprint is the plaque plus the cards above it
    const top = cards.y;
    const bottom = box.y + box.h;
    const footY = (top + bottom) / 2;
    const dx = CENTER.x - x;
    const dy = CENTER.y - footY;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    const d = exitDistance(ux, uy, SEAT.w / 2, (bottom - top) / 2) + BET_GAP + exitDistance(ux, uy, BET.w / 2, BET.h / 2);

    out.push({
      seat: { x, y },
      box,
      cards,
      bet: { x: x + ux * d, y: footY + uy * d },
    });
  }
  return out;
}

/** The board block (all rows) and the pot pill above it. */
export function boardGeometry(boardCount: number): { board: Rect; pot: Rect } {
  const multi = boardCount > 1;
  const card = multi ? BOARD.multi : BOARD.single;
  const w = card.w * 5 + BOARD.gap * 4;
  const h = card.h * boardCount + BOARD.gap * (boardCount - 1);
  const top = multi ? CENTER.y - 56 : CENTER.y - 36;
  const board: Rect = { x: CENTER.x - w / 2, y: top, w, h };
  const pot: Rect = { x: CENTER.x - 55, y: top - 24, w: 110, h: 20 };
  return { board, pot };
}

/** Scale that fits the stage into a container width. */
export function stageScale(containerWidth: number): number {
  return Math.max(0, Math.min(MAX_SCALE, containerWidth / STAGE.w));
}
