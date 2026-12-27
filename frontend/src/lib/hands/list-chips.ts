/**
 * The Hands tab's list chips (above the list, always visible): VPIP (hide hands where the row
 * player put no money in voluntarily), Saw flop (only hands he saw the flop in), Known cards (only
 * hands where his cards are known: opponents), and Marked (the marked hands, with a tag filter;
 * `?view=marked` in the URL). The first three are Hand2Note's hand-list options ("Hide hands
 * without hero's VPIP", "Show only hands with hero went to postflop", "Show only hands with known
 * pockets"), off by default as there; Marked replaces its "Show only marked hands" / "... with
 * tags" and the old Marked view. The export ignores the chips, as Hand2Note's ignores the options.
 * Pure.
 *
 * Stored under `ohm.hands.listChips` (Marked is in the URL, not stored). Read once from the old
 * gear options (`ohm.handListOptions.reports`) when nothing is stored yet; the first change writes
 * the new key, after which the old one is never read.
 */
import type { HandListParams } from '@/lib/api';
import { t } from '@/lib/i18n';

export type ListChipId = 'vpip' | 'flop' | 'known';

export interface ListChips {
  vpip: boolean;
  flop: boolean;
  known: boolean;
}

export const NO_LIST_CHIPS: ListChips = { vpip: false, flop: false, known: false };

export const LIST_CHIPS_KEY = 'ohm.hands.listChips';
/** The gear options of the old hand table (Reports scope), read once for the migration. */
export const LEGACY_LIST_OPTIONS_KEY = 'ohm.handListOptions.reports';

/** The chips as drawn, in order (labels display-only; VPIP is a stat name). `opponent`: shown only for a picked player. */
export const LIST_CHIPS: readonly { id: ListChipId; label: string; hint: string; opponent?: boolean }[] = [
  { id: 'vpip', label: 'VPIP', hint: t('Only hands where money went in voluntarily: no folds before the flop, no free big blinds.') },
  { id: 'flop', label: t('Saw flop'), hint: t('Only hands that reached the flop for this player.') },
  { id: 'known', label: t('Known cards'), hint: t('Only hands where this player\'s cards are known.'), opponent: true },
];

function parseJson(raw: string | null): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(raw);
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Stored chips; nothing stored -> the old gear options; anything unreadable -> all off. */
export function readListChips(raw: string | null, legacyRaw: string | null): ListChips {
  const v = parseJson(raw);
  if (v) return { vpip: v.vpip === true, flop: v.flop === true, known: v.known === true };
  if (raw !== null) return NO_LIST_CHIPS;
  const old = parseJson(legacyRaw);
  if (!old) return NO_LIST_CHIPS;
  return { vpip: old.hideNonVpip === true, flop: old.postflopOnly === true, known: old.knownPocketsOnly === true };
}

/** Always written (all off too), so the old options are not read again. */
export function serializeListChips(c: ListChips): string {
  return JSON.stringify({ vpip: c.vpip, flop: c.flop, known: c.known });
}

/** Chips that narrow the list now (Known cards counts only where it is shown). */
export function activeChips(c: ListChips, opponent: boolean): ListChipId[] {
  return LIST_CHIPS.filter((x) => c[x.id] && (!x.opponent || opponent)).map((x) => x.id);
}

/**
 * The chips and the marked filter as /api/hands params. Marked with tags = hands carrying any of
 * them (the API's `tag_ids`, which implies marked); marked alone = every marked hand.
 */
export function listChipParams(c: ListChips, opponent: boolean, marked: { on: boolean; tagIds: readonly number[] }): Pick<HandListParams, 'hide_non_vpip' | 'postflop_only' | 'known_pockets_only' | 'marked' | 'tag_ids'> {
  const on = new Set(activeChips(c, opponent));
  return {
    ...(on.has('vpip') ? { hide_non_vpip: true } : {}),
    ...(on.has('flop') ? { postflop_only: true } : {}),
    ...(on.has('known') ? { known_pockets_only: true } : {}),
    ...(marked.on ? (marked.tagIds.length > 0 ? { tag_ids: [...marked.tagIds] } : { marked: true }) : {}),
  };
}
