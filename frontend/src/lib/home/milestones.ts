/** Which hand-count milestones the graph can pin without their names running together. Pure. */
import type { CareerMilestone } from './types';

/** Least distance of a pin from the graph's left edge, as a share of the graph's hands. Chosen. */
export const MILESTONE_MIN_GAP = 0.09;

/**
 * Least distance between two pins, as a share of the graph's hands: a name ("25 000 раздач") is
 * about a ninth of a 1280 px window's graph, so two names closer than this run together. Chosen.
 */
export const MILESTONE_MIN_SPACING = 0.12;

/** The later milestone wins a clash: it is the bigger one, and the first hands bunch at the left. */
export function spacedMilestones(
  list: readonly CareerMilestone[], hands: number, minGap = MILESTONE_MIN_GAP, minSpacing = Math.max(minGap, MILESTONE_MIN_SPACING),
): CareerMilestone[] {
  const kept: CareerMilestone[] = [];
  for (const m of [...list].reverse()) {
    const last = kept[kept.length - 1];
    if (m.hands / hands >= minGap && (!last || (last.hands - m.hands) / hands >= minSpacing)) kept.push(m);
  }
  return kept.reverse();
}
