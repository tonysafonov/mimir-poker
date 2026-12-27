/**
 * Review tab layout (docs/specs/MODERN-UI.md › Review): from this content width (the screen right of
 * the sessions list) the session shows in two columns, the story (graph, hands) left and the figures
 * (header, stats) right, and a hand being read takes the figures' column. Narrower, one column in the
 * order header, graph, hands, stats, and the hand docks beside it. Not checked against Hand2Note:
 * chosen: two readable columns need about this much. Pure.
 */
export const REVIEW_TWO_COLUMNS_MIN_PX = 960;

export const reviewTwoColumns = (contentWidth: number) => contentWidth >= REVIEW_TWO_COLUMNS_MIN_PX;
