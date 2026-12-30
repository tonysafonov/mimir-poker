/**
 * How the record hands read: their names, sides and amounts (cash in money with the bb beside it,
 * tournaments and hidden money in bb, always with the unit). One hand is one row: a hand that holds
 * two records of a side shows under the first and names the other. Pure.
 */
import { stakesCurrency, signedGrouped, signedMoneyGrouped } from '@/lib/format';
import type { CareerRecord, MadeHand, RecordKind } from './types';
import { t } from '@/lib/i18n';

export interface RecordAmount {
  /** The sign and size the row's colour follows. */
  value: number;
  text: string;
  /** The smaller figure beside it, in bb with its unit; null when there is only one. */
  detail: string | null;
}

const LUCK: ReadonlySet<RecordKind> = new Set(['best_suckout', 'worst_beat']);

export function recordAmount(r: CareerRecord, hideMoney: boolean): RecordAmount {
  const luck = LUCK.has(r.kind);
  const suffix = luck ? t(' vs EV') : '';
  const bb = luck ? r.won_bb - r.ev_bb : r.won_bb;
  const money = r.won === null || (luck && r.ev === null) ? null : luck ? r.won - (r.ev as number) : r.won;
  if (money === null || hideMoney) return { value: bb, text: `${signedGrouped(bb, 1)} bb${suffix}`, detail: null };
  return { value: money, text: `${signedMoneyGrouped(money, stakesCurrency(r.stakes))}${suffix}`, detail: `${signedGrouped(bb, 1)} bb` };
}

const LABELS: Record<RecordKind, string> = {
  biggest_pot: t('Biggest pot'),
  biggest_loss: t('Biggest loss'),
  best_suckout: t('Luckiest hand'),
  worst_beat: t('Worst beat'),
  best_hand: t('Best hand'),
  biggest_bluff: t('Biggest bluff'),
  best_call: t('Best river call'),
  biggest_fold: t('Biggest river fold'),
  aces_cracked: t('Aces cracked'),
  hammer_win: t('Seven-deuce win'),
};

const MADE: Record<MadeHand, string> = {
  royal_flush: t('Royal flush'),
  straight_flush: t('Straight flush'),
  quads: t('Four of a kind'),
  full_house: t('Full house'),
  flush: t('Flush'),
  straight: t('Straight'),
};

/** The row's name; the best hand says what it was. */
export function recordLabel(r: CareerRecord): string {
  return r.kind === 'best_hand' && r.made ? MADE[r.made] : LABELS[r.kind];
}

/** What the row's tooltip adds to the name: how the record is picked. */
export const RECORD_HINTS: Record<RecordKind, string> = {
  biggest_pot: t('The most won in one hand'),
  biggest_loss: t('The most lost in one hand'),
  best_suckout: t('The most won above all-in EV: luck'),
  worst_beat: t('The most lost below all-in EV: luck'),
  best_hand: t('Best hand: the strongest you held to the river'),
  biggest_bluff: t('Won without a showdown after a river bet or raise, holding no pair of your own'),
  best_call: t('Won at the showdown after calling on the river'),
  biggest_fold: t('The most you had in a hand you folded on the river'),
  aces_cracked: t('The most lost with aces'),
  hammer_win: t('The most won with seven-deuce offsuit'),
};

export interface RecordRow {
  /** The row's record: the first of the side's order this hand holds. */
  record: CareerRecord;
  /** The hand's other records on the same side, in the side's order (named under the row). */
  also: CareerRecord[];
}

export interface RecordSide {
  id: 'highs' | 'lows';
  label: string;
  /** One row per hand. */
  rows: RecordRow[];
}

/** Highs are the hands that went well, lows the ones that hurt; luck comes last on each side. */
const SIDES: readonly { id: RecordSide['id']; label: string; kinds: readonly RecordKind[] }[] = [
  { id: 'highs', label: t('Highs'), kinds: ['biggest_pot', 'best_hand', 'biggest_bluff', 'best_call', 'hammer_win', 'best_suckout'] },
  { id: 'lows', label: t('Lows'), kinds: ['biggest_loss', 'aces_cracked', 'biggest_fold', 'worst_beat'] },
];

/**
 * The records on their two sides, in each side's order, one row per hand: the biggest pot that was
 * also a full house is one row, "Biggest pot", that names the full house. A side with no record
 * stays, empty.
 */
export function recordSides(records: readonly CareerRecord[]): RecordSide[] {
  return SIDES.map((s) => {
    const rows: RecordRow[] = [];
    for (const r of s.kinds.flatMap((k) => records.filter((x) => x.kind === k))) {
      const same = rows.find((row) => row.record.hand_id === r.hand_id && row.record.session_type === r.session_type);
      if (same) same.also.push(r);
      else rows.push({ record: r, also: [] });
    }
    return { id: s.id, label: s.label, rows };
  });
}

/** What a row adds under its name: "also Full house". Null when the hand holds one record. */
export function alsoText(row: RecordRow): string | null {
  return row.also.length ? t('also {records}', { records: row.also.map(recordLabel).join(', ') }) : null;
}
