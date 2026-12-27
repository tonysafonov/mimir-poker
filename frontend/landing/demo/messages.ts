/** postMessage protocol between the landing and its live demo iframe (demo.html). Same origin. */

/** Landing -> demo: `{ type: GO_MESSAGE, path }` opens a screen. */
export const GO_MESSAGE = 'mimir-demo:go';
/** Demo -> landing: `{ type: ROUTE_MESSAGE, path }` after the app changes screen. */
export const ROUTE_MESSAGE = 'mimir-demo:route';
/** Demo -> landing: `{ type: MISS_MESSAGE, kind: 'nearest' | 'missing', path }`: a request off the
 *  recorded path, answered with the nearest recording or not at all. */
export const MISS_MESSAGE = 'mimir-demo:miss';

export interface TourStop {
  path: string;
  label: string;
  /** Still picture for phones (`public/demo/`). */
  still: string;
  /** What to try there: the one sentence under the frame. */
  hint: string;
}

/** The screens the landing's tour chips open. Every hint must stay on the recorded path. */
export const TOUR: TourStop[] = [
  {
    path: '/home',
    label: 'Home',
    still: '/demo/home.webp',
    hint: 'Your career on one screen: the player card, the curve, record hands and badges. Click a record hand to replay it.',
  },
  {
    path: '/explore/stats',
    label: 'Stats',
    still: '/demo/stats.webp',
    hint: 'Only action stats open a detail panel. Click a 3-Bet value to see the hands that counted.',
  },
  {
    path: '/explore/spots',
    label: 'Spots',
    still: '/demo/spots.webp',
    hint: 'Every spot as columns: the pot, the matchup, then your move and their answer on each street. Click a row to open the next column and its panel.',
  },
  {
    path: '/review',
    label: 'Review',
    still: '/demo/review.webp',
    hint: 'Every session with its result, the hands worth a look, its stats and graph. Click a session to open it.',
  },
];
