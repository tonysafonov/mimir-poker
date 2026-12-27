/**
 * Interface scale: one zoom for the whole window (Settings › Display › Interface scale), kept in
 * localStorage and applied before the app renders (main.tsx). It is CSS `zoom` on the root, so it
 * works the same in a browser and in Electron; heights read from the viewport go through
 * `--app-h` (index.css), the window's height divided by the scale, or they would grow with it.
 * The steps are a product choice.
 */

/** localStorage key; absent or unknown = 100 %. */
export const UI_SCALE_KEY = 'ohm.uiScale';

/** The scales offered, smallest first. */
export const UI_SCALES = [0.8, 0.9, 1, 1.1, 1.25, 1.5] as const;

export const DEFAULT_UI_SCALE = 1;

/** A stored value as one of the offered scales; anything else is the default. */
export function parseUiScale(raw: string | null | undefined): number {
  const v = Number(raw);
  return UI_SCALES.find((s) => s === v) ?? DEFAULT_UI_SCALE;
}

/** The next offered scale up (+1) or down (-1); stays at the ends. */
export function stepUiScale(current: number, direction: 1 | -1): number {
  const i = UI_SCALES.findIndex((s) => s === current);
  const at = i < 0 ? UI_SCALES.indexOf(DEFAULT_UI_SCALE) : i;
  return UI_SCALES[Math.min(UI_SCALES.length - 1, Math.max(0, at + direction))];
}

/** "125%". */
export function uiScaleLabel(scale: number): string {
  return `${Math.round(scale * 100)}%`;
}

export function storedUiScale(): number {
  try {
    return parseUiScale(localStorage.getItem(UI_SCALE_KEY));
  } catch {
    return DEFAULT_UI_SCALE;
  }
}

/** Zooms the window and tells `--app-h` the scale. */
export function applyUiScale(scale: number): void {
  const root = document.documentElement;
  root.style.setProperty('--ui-scale', String(scale));
  root.style.zoom = scale === DEFAULT_UI_SCALE ? '' : String(scale);
}

/** Applies and keeps a new scale. */
export function setUiScale(scale: number): void {
  const value = parseUiScale(String(scale));
  applyUiScale(value);
  try {
    if (value === DEFAULT_UI_SCALE) localStorage.removeItem(UI_SCALE_KEY);
    else localStorage.setItem(UI_SCALE_KEY, String(value));
  } catch {
    // localStorage unavailable: the scale lasts for this run
  }
}
