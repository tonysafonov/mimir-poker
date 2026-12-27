/**
 * The Spots path as state (docs/specs/MODERN-UI.md "Spots" › "The path belongs to Spots"): local to
 * the Spots tab, never written to the global filter. Pure; the hook is
 * views/modern/spots/use-spot-path.ts; tests in tests/spots-path-state.test.ts.
 *
 * - **The URL holds it** (`?spot=`, steps, never node ids), so each history entry has its own path:
 *   Back / Forward (lib/modern/nav-history.ts) bring it back with the filter, and a link opens it.
 *   A click on a row pushes an entry, an arrow key replaces it (`pathNav`). The root is written too
 *   (`{"s":[]}`), so "All hands" chosen is told apart from no parameter at all.
 * - **Tied to its workspace**: the parameter names the workspace it was chosen in (`w`); a URL
 *   carried into another workspace (the rail's workspace switch keeps the URL) is ignored there and
 *   replaced by that workspace's own path. A link without `w` opens in any workspace.
 * - **Kept per workspace** (localStorage), so arriving at Spots without `?spot=` (the rail, a
 *   restart) opens the last path; the arrival then writes it into the URL (a replace).
 * - **Hand-offs say so**: a Stats link, a saved spot opened on Spots and the bar's spot pill open
 *   Spots with `?spot=` (the steps from the first spot, `pot` or line step on, `takeSpotPath`); the
 *   steps before it stay global. Steps the user put on the bar stay global: plain ones are the
 *   columns' base, a spot step (which the trees can't start from) gets a note on Spots that offers
 *   to move it into the columns, as one step of the user's.
 * - **"Use in other tabs"** hands a spot's steps to the global filter as one removable pill
 *   (lib/modern/filter.ts `setSpotPill`); the pill is not part of the global steps, and the Spots
 *   tab reads the filter without it.
 *
 * Not checked against Hand2Note: our own (Hand2Note's page chain lives in one window).
 */
import { restoreStrengthStep } from '@/lib/reports/strength-filter';
import { isScopeStep, isSpotStep, settleLines } from '@/lib/modern/filter';
import type { Step } from '@/lib/reports/types';
import { ROOT_PATH, readPath, type SpotBranch, type SpotPath } from '@/lib/spots/columns';
import { sameStep } from '@/lib/spots/splits';

export const SPOT_PARAM = 'spot';

export const spotPathStorageKey = (workspaceId: number) => `ohm.modern.spots.path.${workspaceId}`;

const isBranch = (v: unknown): v is SpotBranch => v === 'pot' || v === 'start';

const isStep = (s: unknown): s is Step => !!s && typeof s === 'object' && typeof (s as Step).k === 'string';

/**
 * A path in the steps' own form; the branch only when the steps don't say it (an opened branch with
 * nothing chosen); `w` the workspace it was chosen in, when given.
 */
export function serializePath(path: SpotPath, workspaceId?: number): string {
  const steps = path.steps;
  const said = readPath({ branch: null, steps }).branch;
  return JSON.stringify({
    ...(workspaceId !== undefined ? { w: workspaceId } : {}),
    ...(path.branch && path.branch !== said ? { b: path.branch } : {}),
    s: steps,
  });
}

/**
 * A stored or linked path, read leniently: a list of steps, or `{b, s}`; scope steps go (the bar
 * holds the scope), lines settle (lib/modern/filter.ts `settleLines`). Null when it can't be read.
 */
export function parsePath(raw: string | null | undefined): SpotPath | null {
  if (!raw) return null;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  const list = Array.isArray(v) ? v : v && typeof v === 'object' && Array.isArray((v as { s?: unknown }).s) ? (v as { s: unknown[] }).s : null;
  if (!list) return null;
  const steps = settleLines(list.filter(isStep).filter((s) => !isScopeStep(s)).map(restoreStrengthStep));
  const asked = !Array.isArray(v) ? (v as { b?: unknown }).b : undefined;
  const branch = readPath({ branch: null, steps }).branch ?? (isBranch(asked) ? asked : null);
  return { branch, steps };
}

export function samePath(a: SpotPath, b: SpotPath): boolean {
  return a.branch === b.branch && a.steps.length === b.steps.length && a.steps.every((s, i) => sameStep(s, b.steps[i]));
}

/** The workspace a stored or linked path names (`w`); null when it names none. */
function pathWorkspace(raw: string | null): number | null {
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(raw);
    const w = v && typeof v === 'object' && !Array.isArray(v) ? (v as { w?: unknown }).w : undefined;
    return typeof w === 'number' ? w : null;
  } catch {
    return null;
  }
}

/**
 * The URL's path for a workspace: null when there is none, it can't be read or it was chosen in
 * another workspace (`foreign`: the parameter is there, but not this workspace's).
 */
export function readSpotParam(search: string, workspaceId?: number): { path: SpotPath | null; foreign: boolean } {
  const raw = new URLSearchParams(search).get(SPOT_PARAM);
  const w = pathWorkspace(raw);
  if (raw !== null && w !== null && workspaceId !== undefined && w !== workspaceId) return { path: null, foreign: true };
  return { path: parsePath(raw), foreign: false };
}

/** The path in a URL's search; null when there is none (or it can't be read, or is another workspace's). */
export function pathFromSearch(search: string, workspaceId?: number): SpotPath | null {
  return readSpotParam(search, workspaceId).path;
}

/** The URL search with the path set (the root too: `{"s":[]}`). Other parameters stay; `tab` (gone with the tabs) leaves. */
export function searchWithPath(search: string, path: SpotPath, workspaceId?: number): string {
  const params = new URLSearchParams(search);
  params.delete('tab');
  params.set(SPOT_PARAM, serializePath(path, workspaceId));
  const out = params.toString();
  return out ? `?${out}` : '';
}

/** What a path change does to the history: a row click pushes an entry, an arrow key replaces it. */
export function pathNav(prev: SpotPath, next: SpotPath, kind: 'click' | 'move'): 'push' | 'replace' | 'none' {
  if (samePath(prev, next)) return 'none';
  return kind === 'click' ? 'push' : 'replace';
}

/** A step that starts a spot: a spot step, a `pot` step or a line. */
const isPathStep = (s: Step) => isSpotStep(s) || s.k === 'pot' || s.k === 'sline';

/**
 * A chain handed to Spots split into the Spots path (`moved`) and the steps that stay global
 * (`kept`): everything from the first spot, `pot` or line step on, the scope aside. The steps
 * before it (a seat picked on the Stats tab) stay global. Null when the chain has none. Read only
 * for a hand-off (a Stats link, a saved spot opened on Spots, the note's "Open in the columns"),
 * never on a plain visit.
 */
export function takeSpotPath(steps: readonly Step[]): { moved: SpotPath; kept: Step[] } | null {
  const from = steps.findIndex(isPathStep);
  if (from < 0) return null;
  const moved = steps.filter((s, i) => i >= from && !isScopeStep(s));
  const kept = steps.filter((s, i) => i < from || isScopeStep(s));
  return { moved: { branch: readPath({ branch: null, steps: moved }).branch, steps: moved }, kept };
}

/** Where the Spots path comes from on arrival: the URL's, the stored one, or the root. */
export type PathSource = 'url' | 'stored' | 'root';

/**
 * The path the Spots tab shows: the URL's (a row chosen, Back / Forward, a link; the root too), else
 * the workspace's stored one, else the root. `foreign`: the URL holds another workspace's path,
 * which is ignored. `write`: the URL doesn't hold the path shown: replace the entry's URL with it.
 */
export function arrivalPath(arrival: { url: SpotPath | null; foreign?: boolean; stored: SpotPath | null }): {
  path: SpotPath;
  source: PathSource;
  write: boolean;
} {
  const { url, foreign = false, stored } = arrival;
  if (url) return { path: url, source: 'url', write: false };
  if (stored && (stored.branch !== null || stored.steps.length > 0)) return { path: stored, source: 'stored', write: true };
  return { path: ROOT_PATH, source: 'root', write: foreign };
}

export function readStoredPath(workspaceId: number): SpotPath | null {
  try {
    return parsePath(localStorage.getItem(spotPathStorageKey(workspaceId)));
  } catch {
    return null;
  }
}

export function storePath(workspaceId: number, path: SpotPath): void {
  try {
    localStorage.setItem(spotPathStorageKey(workspaceId), serializePath(path));
  } catch {
    // localStorage unavailable: the path lives in the URL until a restart
  }
}
