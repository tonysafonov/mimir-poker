/**
 * Damaged hands contract (frontend ↔ backend app/api/damaged_hands.py), Databases › Damaged hands.
 *
 * GET /api/damaged-hands?workspace_id= → DamagedHands. The workspace's GG cash hands damaged by the
 * download (GG changes about one amount in one hand out of 750 per download):
 * - `refused`: hands the H2N rules refuse, left out of every number as Hand2Note leaves them
 *   (docs/specs/H2N-COMPATIBLE-STATS.md 2.1), newest first, at most 500 listed (`refused_count` is
 *   all of them). `reason`: the rule that refuses it, in the backend's words (null = unknown).
 *   `repairable`: with the `hand_repair` setting off, the repair would read it back (false while
 *   the setting is on: a refused hand is then one it could not read back).
 * - `repaired`: hands read repaired while the setting is on (`hands.text_repair`), with the note of
 *   what was read differently; empty while it is off (the next rebuild clears them).
 * - `days`: the days of the refused hands, newest first (local date): another download of those
 *   days usually brings a clean copy, which replaces the damaged one on import (`replaced`,
 *   lib/import/types.ts section 1).
 * The setting itself is config section 'hand_repair' (lib/config/types.ts HandRepairConfig); a
 * change asks for a rebuild.
 */
import { t } from '@/lib/i18n';

export interface RefusedHand {
  id: string;
  played_at: string; // ISO local time
  stakes: string;
  reason: string | null;
  repairable: boolean;
}

export interface RepairedHand {
  id: string;
  played_at: string;
  stakes: string;
  note: string;
}

export interface DamagedDay {
  date: string; // YYYY-MM-DD
  hands: number;
}

export interface DamagedHands {
  repair_enabled: boolean;
  refused_count: number;
  repairable_count: number;
  refused: RefusedHand[];
  repaired_count: number;
  repaired: RepairedHand[];
  days: DamagedDay[];
}

export async function getDamagedHands(workspaceId: number): Promise<DamagedHands> {
  const res = await fetch(`/api/damaged-hands?workspace_id=${workspaceId}`);
  if (!res.ok) throw new Error(t('Could not load the damaged hands'));
  return res.json();
}

/** What the switch would do: off -> on repairs `repairable_count`; on -> off puts `repaired_count` back. */
export function repairSwitchEffect(d: Pick<DamagedHands, 'repair_enabled' | 'repairable_count' | 'repaired_count'>): number {
  return d.repair_enabled ? d.repaired_count : d.repairable_count;
}

/** Nothing to show: no refused and no repaired hands. */
export function noDamage(d: Pick<DamagedHands, 'refused_count' | 'repaired_count'>): boolean {
  return d.refused_count === 0 && d.repaired_count === 0;
}
