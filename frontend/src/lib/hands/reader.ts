/**
 * The Hands tab's reader (docs/specs/MODERN-UI.md "Hands"): a narrow list of hands on the left,
 * the selected hand always open on the right. What a list row shows, the sort orders, the layout
 * by width and the keys. Our own screen, not checked against Hand2Note. Pure.
 */
import type { HandListParams, HandSummary } from '@/lib/api';
import { t } from '@/lib/i18n';
import { listTokens, type ActionStreet, type ActionToken } from './action-words';
import { STREETS, streetVisible } from './street-cells';

/** A row's key: a hand can be listed once per player (marked hands of an alias list each). */
export const rowKey = (h: Pick<HandSummary, 'id' | 'player_id'>): string => (h.player_id ? `${h.id}:${h.player_id}` : h.id);

/** Rows fetched per request: the list scrolls on, there are no pages to pick (the API's cap is 200). */
export const READER_PAGE_SIZE = 100;
/** Start the next request this many rows before the end of what is loaded. */
export const READER_PREFETCH_ROWS = 30;
/**
 * Below this width of the screen the list folds into a picker ("‹ 3 of 224,620 ›") above the hand:
 * a window under ~1100 px with the rail open (the screen is the window less ~250 px; at a 1280 px
 * window it is ~1030 px, list 360 px). Chosen, not checked against Hand2Note.
 */
export const READER_SPLIT_MIN_WIDTH = 860;

export type ReaderLayout = 'split' | 'picker';

/** The layout for the screen's width; unmeasured = split (the first paint on a wide window). */
export function readerLayout(width: number | null): ReaderLayout {
  return width !== null && width < READER_SPLIT_MIN_WIDTH ? 'picker' : 'split';
}

/** The sort orders the reader offers (the API's sort keys); labels display-only. */
export const READER_SORTS = [
  { id: 'newest', label: t('Newest first'), sort: 'played_at', order: 'desc' },
  { id: 'oldest', label: t('Oldest first'), sort: 'played_at', order: 'asc' },
  { id: 'lost', label: t('Biggest losses'), sort: 'won_bb', order: 'asc' },
  { id: 'won', label: t('Biggest wins'), sort: 'won_bb', order: 'desc' },
  { id: 'cards', label: t('Unluckiest all-ins'), sort: 'ev_diff', order: 'asc' },
  { id: 'hand', label: t('Best starting hands'), sort: 'preflop', order: 'asc' },
] as const;

export type ReaderSortId = (typeof READER_SORTS)[number]['id'];
export const READER_SORT_KEY = 'ohm.hands.sort';

export function parseReaderSort(raw: string | null): ReaderSortId {
  return READER_SORTS.find((s) => s.id === raw)?.id ?? 'newest';
}

export function sortParams(id: ReaderSortId): Pick<HandListParams, 'sort' | 'order'> {
  const s = READER_SORTS.find((x) => x.id === id) ?? READER_SORTS[0];
  return { sort: s.sort, order: s.order };
}

/** One street of a row's line: the tokens of the streets the row player saw (a folded player's later streets are left out). */
export interface LineSegment {
  street: ActionStreet;
  tokens: ActionToken[];
}

export function rowLine(h: Pick<HandSummary, 'preflop_actions' | 'flop_actions' | 'turn_actions' | 'river_actions'>): LineSegment[] {
  return STREETS.filter((s) => streetVisible(h, s))
    .map((street) => ({ street, tokens: listTokens(h[`${street}_actions`] ?? [], street) }))
    .filter((seg) => seg.tokens.length > 0);
}

/** The board as far as the row player saw it (none after a preflop fold). */
export function rowBoard(h: Pick<HandSummary, 'flop_cards' | 'turn_card' | 'river_card' | 'preflop_actions' | 'flop_actions' | 'turn_actions' | 'river_actions'>): string[] {
  const cards: string[] = [];
  if (streetVisible(h, 'flop')) cards.push(...h.flop_cards);
  if (h.turn_card && streetVisible(h, 'turn')) cards.push(h.turn_card);
  if (h.river_card && streetVisible(h, 'river')) cards.push(h.river_card);
  return cards;
}

/**
 * A quiet row: the row player's only action was a fold before the flop (most of a list; what he
 * lost is his forced blind and ante). It is drawn as one short muted line, so the hands that were
 * played stand out.
 */
export function isQuietRow(h: Pick<HandSummary, 'preflop_actions'>): boolean {
  const own = (h.preflop_actions ?? []).filter((a) => a.h);
  return own.length === 1 && own[0].a === 'F';
}

export type ReaderCommand = 'next' | 'prev' | 'mark' | 'table' | 'text' | 'top';

/** What `readerCommand` needs of the target element (structural, so tests need no DOM). */
export interface KeyTarget {
  tagName: string;
  isContentEditable?: boolean;
  closest: (selector: string) => unknown;
}

/** Keys that belong to what has focus: fields, menus, dialogs, popovers, selects. */
const OWN_KEYS = 'input, textarea, select, [contenteditable="true"], [role="menu"], [role="listbox"], [role="dialog"], [role="slider"], [data-slot="popover-content"]';

/**
 * The reader's keys: ↑ / ↓ (and k / j) move in the list, M opens the mark panel, T switches
 * between the text and the table, Escape goes back to the text. ← / → belong to the replayer.
 * Nothing while typing, in a menu, a dialog or a popover, or with a modifier.
 */
export function readerCommand(e: { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean }, target: KeyTarget | null): ReaderCommand | null {
  if (e.metaKey || e.ctrlKey || e.altKey) return null;
  if (target && (target.isContentEditable || target.closest(OWN_KEYS))) return null;
  switch (e.key) {
    case 'ArrowDown':
    case 'j':
      return 'next';
    case 'ArrowUp':
    case 'k':
      return 'prev';
    case 'm':
    case 'M':
      return 'mark';
    case 't':
    case 'T':
      return 'table';
    case 'Escape':
      return 'text';
    default:
      return null;
  }
}
