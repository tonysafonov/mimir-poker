/**
 * Dialogs opened by a URL hash (`#manage-tags` on any screen, `#new` / `#you` / `#import` on Data).
 * A link that opens one on the screen the user is on pushes a history entry with the hash; closing
 * the dialog then goes Back over that entry, so Back afterwards leaves the screen instead of standing
 * on a copy of it. A hash that came from somewhere else (a typed URL, a link from another screen, a
 * reload) is dropped in place: the screen stays, the history keeps no entry with the dialog.
 *
 * The opening link marks its entry with `hashDialogState` (the screen it was opened over); pure, no
 * React. Tests in tests/hash-dialog.test.ts.
 */

const OPENED_OVER = 'hashDialogOver';

export interface HashLocation {
  pathname: string;
  search: string;
  state?: unknown;
}

function plainState(state: unknown): Record<string, unknown> | null {
  return state && typeof state === 'object' && !Array.isArray(state) ? (state as Record<string, unknown>) : null;
}

/** The state for a link that opens a hash dialog from `from` (the screen now shown); keeps `state`'s other fields. */
export function hashDialogState(from: HashLocation, state: unknown = from.state): Record<string, unknown> {
  return { ...(plainState(state) ?? {}), [OPENED_OVER]: from.pathname + from.search };
}

/**
 * How to close the dialog of `at` (the location with the hash): `back` when the app pushed the hash
 * over this same screen, else the screen's own URL without the hash, in place (`state` without the mark).
 */
export function hashDialogClose(at: HashLocation): { back: true } | { back: false; to: string; state: unknown } {
  const s = plainState(at.state);
  if (s && s[OPENED_OVER] === at.pathname + at.search) return { back: true };
  if (!s || !(OPENED_OVER in s)) return { back: false, to: at.pathname + at.search, state: at.state ?? null };
  const rest = { ...s };
  delete rest[OPENED_OVER];
  return { back: false, to: at.pathname + at.search, state: Object.keys(rest).length > 0 ? rest : null };
}
