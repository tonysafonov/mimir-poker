/**
 * Hands marked on a results graph (Review: the session's hands to look at). A hand list row knows
 * its start time, a graph point its hand number and start time; a hand sits on the graph point of
 * its time. Several hands can start in one second on several tables: the point whose step matches
 * the hand's result in bb wins, else the first of them. A graph of more than ~1,000 hands has fewer
 * points (lib/api.ts GraphResponse): the hand goes to the first point at or after its time. Pure.
 */
import type { GraphPoint } from '@/lib/api';

/** Two kinds, drawn apart: a hand to read again, and an all-in the cards decided. */
export type GraphMarkKind = 'read' | 'cards';

export interface GraphMarkInput {
  key: string;
  played_at: string;
  won_bb: number;
  kind: GraphMarkKind;
  /** Hover text and accessible name. */
  label: string;
}

export interface GraphMark extends GraphMarkInput {
  /** The graph point's hand number (the chart's x). */
  x: number;
}

type Point = Pick<GraphPoint, 'hand_number' | 'played_at' | 'cumulative_bb'>;

/** The point a hand sits on; null when the graph has none at or after its time. */
export function pointOf(points: readonly Point[], hand: { played_at: string; won_bb: number }): Point | null {
  let first: Point | null = null;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (p.played_at < hand.played_at) continue;
    if (p.played_at > hand.played_at) return first ?? p;
    first ??= p;
    const step = p.cumulative_bb - (i > 0 ? points[i - 1].cumulative_bb : 0);
    if (Math.abs(step - hand.won_bb) < 0.05) return p;
  }
  return first;
}

/** One mark per hand the graph reaches, in the inputs' order. */
export function placeMarks(points: readonly Point[], marks: readonly GraphMarkInput[]): GraphMark[] {
  return marks.flatMap((m) => {
    const p = pointOf(points, m);
    return p ? [{ ...m, x: p.hand_number }] : [];
  });
}
