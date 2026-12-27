/**
 * The Field tab's tournament block "Calling all-ins" (spec docs/specs/FIELD.md §13, contract
 * ./types.ts `ShovesResponse`): how often a seat calls an all-in, by stacks against the shover, by
 * the seat's own depth, bounty or not, and the first raiser facing a re-shove. Pure: row labels,
 * column captions (with the target's name, §2.8), the cell texts and the block's notes. The block
 * is components/opponents/ShoveBlock.tsx.
 *
 * Every rule here is Mimir Poker's own: Hand2Note shows no such block.
 */
import { grouped, plural, shareWithBand } from '@/lib/format';
import { t } from '@/lib/i18n';
import type { Step } from '../reports/types';
import type { Frequency, ShoveRow, ShovesResponse } from './types';

/**
 * All-ins faced below which a call share shows only as a count (§16.1).
 * Not checked against Hand2Note: chosen.
 */
export const SHOVE_MIN = 20;

/**
 * The four small tables, in screen order (§13). Two a row on a wide screen: the two short tables
 * (stacks against the shover, bounty) side by side, then the two tables by depth: each pair of
 * about the same height. Not checked against Hand2Note: chosen.
 */
export type ShoveTableKey = 'cover' | 'depth' | 'bounty' | 'reshove';
export const SHOVE_TABLES: readonly ShoveTableKey[] = ['cover', 'bounty', 'depth', 'reshove'];

/** The three columns of every table, in screen order (§13). */
export type ShoveColumnKey = 'you' | 'field' | 'vs_me';
export const SHOVE_COLUMNS: readonly ShoveColumnKey[] = ['you', 'field', 'vs_me'];

// ── Labels ─────────────────────────────────────────────────────────────────────────────────

const COVER_LABELS: Record<string, string> = {
  covers: t('Covers the shover'),
  covered: t('Covered by the shover'),
  equal: t('Equal stacks'),
};

const BOUNTY_LABELS: Record<string, string> = {
  bounty: t('Bounty'),
  no_bounty: t('No bounty'),
};

/**
 * A stack bucket's label: '0-20' -> "0–20 bb", '100+' -> "100+ bb" (an en dash: a hyphen would
 * read as a minus sign). An unknown key shows as it came.
 */
export function depthLabel(key: string): string {
  const range = /^(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)$/.exec(key);
  if (range) return `${range[1]}–${range[2]} bb`;
  const open = /^(\d+(?:\.\d+)?)\+$/.exec(key);
  if (open) return `${open[1]}+ bb`;
  return key;
}

/** A row's label in its table; the `all` row is the table's total row. */
export function shoveRowLabel(table: ShoveTableKey, key: string): string {
  if (key === 'all') return t('Total');
  if (table === 'cover') return COVER_LABELS[key] ?? key;
  if (table === 'bounty') return BOUNTY_LABELS[key] ?? key;
  return depthLabel(key);
}

export interface ShoveCaption {
  caption: string;
  hint: string;
}

/** A table's title and its hint; "your" takes the target's name when it is not the hero (§2.8). */
export function shoveTableCaption(table: ShoveTableKey, targetName: string | null): ShoveCaption {
  const name = targetName;
  switch (table) {
    case 'cover':
      return {
        caption: t('By stacks against the shover'),
        hint: t('Whether the caller covers the player who went all-in, is covered by him, or has the same stack.'),
      };
    case 'depth':
      return {
        caption: name === null ? t('By your depth') : t("By {name}'s depth", { name }),
        hint: t("Each player's own starting stack in big blinds: the stage of the tournament, roughly."),
      };
    case 'bounty':
      return {
        caption: t('Bounty or not'),
        hint: t('Whether the tournament has bounties. Bounty sizes are not read.'),
      };
    case 'reshove':
      return {
        caption: name === null ? t('Facing a re-shove by your depth') : t("Facing a re-shove by {name}'s depth", { name }),
        hint: t('The first raiser facing an all-in re-raise of his raise, by his own starting stack.'),
      };
  }
}

/** The column captions and hints (§13, §2.8): You · Against everyone · Against your all-ins. */
export function shoveColumnCaption(column: ShoveColumnKey, targetName: string | null): ShoveCaption {
  const name = targetName;
  switch (column) {
    case 'you':
      return {
        caption: name ?? t('You'),
        hint: name === null
          ? t('Your calls facing an all-in: a call or a raise counts, a fold does not.')
          : t("{name}'s calls facing an all-in: a call or a raise counts, a fold does not.", { name }),
      };
    case 'field':
      return {
        caption: t('Against everyone'),
        hint: name === null
          ? t("Other players' calls facing an all-in by someone other than you.")
          : t("Other players' calls facing an all-in by someone other than {name}.", { name }),
      };
    case 'vs_me':
      return {
        caption: name === null ? t('Against your all-ins') : t("Against {name}'s all-ins", { name }),
        hint: name === null
          ? t("Other players' calls facing your all-in.")
          : t("Other players' calls facing {name}'s all-in.", { name }),
      };
  }
}

/** The tooltip of a row that opens the target's hands. */
export function shoveOpenHint(targetName: string | null): string {
  return targetName === null ? t('Open your hands of this row') : t("Open {name}'s hands of this row", { name: targetName });
}

// ── Cells ──────────────────────────────────────────────────────────────────────────────────

/**
 * - `none`: no all-in faced ("--");
 * - `count`: under `SHOVE_MIN` all-ins faced, the count only ("7 all-ins");
 * - `value`: the call share, its 95% interval and "calls of all-ins".
 */
export type ShoveCellLevel = 'none' | 'count' | 'value';

export interface ShoveCellView {
  level: ShoveCellLevel;
  /** "41.5%", "7 all-ins" or "--". */
  text: string;
  /** "[33–50]"; null unless `value` and the response has an interval. */
  band: string | null;
  /** "34 of 82"; null unless `value`. */
  sample: string | null;
  /** The cell's tooltip in words. */
  hint: string;
}


/** One cell's texts from its frequency (hits = calls, opps = all-ins faced). */
export function shoveCell(f: Frequency | null): ShoveCellView {
  if (f === null || f.opps <= 0) {
    return { level: 'none', text: '--', band: null, sample: null, hint: t('No all-ins faced here.') };
  }
  if (f.opps < SHOVE_MIN || f.pct === null) {
    return {
      level: 'count',
      text: `${grouped(f.opps)} ${plural(f.opps, 'all-in')}`,
      band: null,
      sample: null,
      hint: t('Too few to read a share: it shows from {min} all-ins faced.', { min: SHOVE_MIN }),
    };
  }
  // The Field's one way of writing a share and its interval: "35% [16–58]" (lib/format shareWithBand)
  const shown = shareWithBand(f.pct, f.ci);
  const band = shown.band;
  const sample = t('{hits} of {opps}', { hits: grouped(f.hits), opps: grouped(f.opps) });
  return {
    level: 'value',
    text: shown.text,
    band,
    sample,
    hint: band === null
      ? t('Called {hits} of {opps} all-ins faced.', { hits: grouped(f.hits), opps: grouped(f.opps) })
      : t('Called {hits} of {opps} all-ins faced. 95% interval: {band}.', { hits: grouped(f.hits), opps: grouped(f.opps), band }),
  };
}

// ── Tables and the block ───────────────────────────────────────────────────────────────────

/** Whether any column of a row faced an all-in. */
export function rowHasShoves(row: ShoveRow): boolean {
  return [row.you, row.field, row.vs_me].some((f) => f !== null && f.opps > 0);
}

export interface ShoveRowView {
  key: string;
  label: string;
  /** The table's total row (drawn last, under a rule). */
  total: boolean;
  cells: Record<ShoveColumnKey, ShoveCellView>;
  /** Steps that open the target's own hands of the row; null = not clickable (total, `equal`, re-shoves). */
  steps: Step[] | null;
}

export interface ShoveTableView {
  key: ShoveTableKey;
  caption: ShoveCaption;
  /** Body rows in the response's order, then the total row. */
  rows: ShoveRowView[];
}

function rowView(table: ShoveTableKey, row: ShoveRow, total: boolean): ShoveRowView {
  return {
    key: total ? 'all' : row.key,
    label: total ? t('Total') : shoveRowLabel(table, row.key),
    total,
    cells: { you: shoveCell(row.you), field: shoveCell(row.field), vs_me: shoveCell(row.vs_me) },
    steps: !total && row.steps && row.steps.length > 0 ? row.steps : null,
  };
}

function tableView(table: ShoveTableKey, rows: ShoveRow[], total: ShoveRow, targetName: string | null): ShoveTableView {
  return {
    key: table,
    caption: shoveTableCaption(table, targetName),
    // A row where no column faced an all-in (equal stacks, often) is all dashes: left out
    rows: [...rows.filter(rowHasShoves).map((r) => rowView(table, r, false)), rowView(table, total, true)],
  };
}

export interface ShoveBlockView {
  /** The tables to draw, in screen order; hidden ones left out. */
  tables: ShoveTableView[];
  /** No all-in faced at all, open or re-shove: only the empty line shows. */
  empty: boolean;
  /** Lines under the tables, in order. */
  notes: string[];
}

/** The note every tournament block carries (§13). */
export const SHOVE_NOTE = t("The field is not split by type in tournaments; depth is each player's own starting stack.");

/**
 * What the block draws from a response (§13, §2.7):
 * - the three open-shove tables when an open all-in was faced (the bounty table only when
 *   `by_bounty` has rows), the re-shove table when a re-shove was faced;
 * - no all-in faced at all: "No all-ins faced in these hands." and no table;
 * - re-shoves but no open all-in: the re-shove table and a line that says no open all-in was
 *   faced (Not checked against Hand2Note: chosen: the open tables would be all dashes);
 * - `unstored > 0`: the bet-facts line (the re-shove rows read the stored bet facts, §6.6);
 * - always the note on types and depth.
 */
export function shoveBlockView(r: ShovesResponse, targetName: string | null): ShoveBlockView {
  const open = rowHasShoves(r.total);
  const reshove = rowHasShoves(r.reshove_total);
  const tables: ShoveTableView[] = [];
  if (open) {
    tables.push(tableView('cover', r.by_cover, r.total, targetName));
    if (r.by_bounty.length > 0) tables.push(tableView('bounty', r.by_bounty, r.total, targetName));
    tables.push(tableView('depth', r.by_depth, r.total, targetName));
  }
  if (reshove) tables.push(tableView('reshove', r.reshove_by_depth, r.reshove_total, targetName));

  const notes: string[] = [];
  if (!open && !reshove) notes.push(t('No all-ins faced in these hands.'));
  else if (!open) notes.push(t('No open all-ins faced in these hands.'));
  if (r.unstored > 0) notes.push(unstoredLine(r.unstored, targetName));
  notes.push(SHOVE_NOTE);
  return { tables, empty: !open && !reshove, notes };
}

/** §2.7's bet-facts line: the counted numbers show while the rest is filled in. */
export function unstoredLine(unstored: number, targetName: string | null): string {
  return targetName === null
    ? t('Bet numbers are being filled in: {n} of your hands are not counted yet.', { n: grouped(unstored) })
    : t("Bet numbers are being filled in: {n} of {name}'s hands are not counted yet.", { n: grouped(unstored), name: targetName });
}

/** Whether a row opens anything: it has steps and the filter can take them (§2.6). */
export function rowOpens(row: Pick<ShoveRowView, 'steps'>, canOpen: (steps: Step[]) => boolean): boolean {
  return row.steps !== null && canOpen(row.steps);
}
