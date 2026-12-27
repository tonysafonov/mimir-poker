/**
 * Hands no longer read contract (frontend ↔ backend app/api/unsupported_hands.py,
 * app/unsupported_hands.py), Data › the active database's tile.
 *
 * iPoker hand histories are no longer read. A database from an older version that holds iPoker
 * hands has them moved out of every number once, at startup: each hand and everything derived from
 * it is removed, and its original text is kept apart so it can still be exported or deleted.
 *
 * GET /api/unsupported-hands?workspace_id= → UnsupportedHands: the kept hands of the workspace
 *   (`count` 0 and `rooms` [] when there are none: the tile shows nothing).
 * GET /api/unsupported-hands/export?workspace_id= → a text/plain attachment
 *   (`hands-no-longer-read.txt`): the original texts, oldest first, separated by two blank lines;
 *   404 when there are none.
 * DELETE /api/unsupported-hands?workspace_id= → { deleted }: drops them for good (no number moves:
 *   they are in none).
 * Clearing the database's hands or deleting the database drops them too.
 */
import { t } from '@/lib/i18n';

export interface UnsupportedRoom {
  site_id: number;
  /** The room's name as the app shows it ("iPoker"). */
  room: string;
  count: number;
}

export interface UnsupportedHands {
  /** Every kept hand of the workspace (the sum of `rooms`). */
  count: number;
  /** Per room, most hands first. */
  rooms: UnsupportedRoom[];
}

const url = (workspaceId: number) => `/api/unsupported-hands?workspace_id=${workspaceId}`;

export async function getUnsupportedHands(workspaceId: number): Promise<UnsupportedHands> {
  const res = await fetch(url(workspaceId));
  if (!res.ok) throw new Error(t('Could not load the hands that are no longer read'));
  return res.json();
}

export async function deleteUnsupportedHands(workspaceId: number): Promise<{ deleted: number }> {
  const res = await fetch(url(workspaceId), { method: 'DELETE' });
  if (!res.ok) throw new Error(t('Could not delete the hands'));
  return res.json();
}

export function unsupportedExportUrl(workspaceId: number): string {
  return `/api/unsupported-hands/export?workspace_id=${workspaceId}`;
}

export const UNSUPPORTED_EXPORT_FILE = 'hands-no-longer-read.txt';

/** The room names of the kept hands, most hands first ("iPoker"); empty when there are none. */
export function unsupportedRooms(d: Pick<UnsupportedHands, 'rooms'>): string {
  return d.rooms.filter((r) => r.count > 0).map((r) => r.room).join(', ');
}
