/**
 * What the player card says, on screen and in the shared image. Pure. Money and the name are the
 * player's to show: both start on in the share dialog (money off while Home hides it), and
 * `sharedCard` drops whichever is switched off.
 */
import { fixed, grouped, signedMoneyGrouped, usdGrouped } from '@/lib/format';
import type { SessionType } from '@/lib/players/types';
import type { SpotResponse } from '@/lib/reports/types';
import type { TournamentRow } from '@/lib/tournaments/types';
import type { Level } from './level';
import { levelOf, playStyle, xpOf } from './level';
import { badgePoints, shelfOrder, unitText, type Badge } from './badges';
import type { CareerResponse } from './types';
import { moneyIn, type TournamentCurve } from './tournament-curve';
import { t } from '@/lib/i18n';

export interface CardAttribute {
  label: string;
  value: string;
}

export interface CardMoney {
  label: string;
  value: string;
  amount: number;
  /** The number may wear a money colour: a thin tournament sample doesn't (lib/tournaments/focus.ts). */
  verdict: boolean;
}

export interface PlayerCardModel {
  name: string;
  room: string | null;
  /** The whole career's: both session types' hands and the whole shelf (time on the game doesn't split by format). */
  level: Level;
  /** "TAG", or null while the sample says nothing. */
  style: string | null;
  attributes: CardAttribute[];
  /** The whole career's hands, both session types, as the level. */
  hands: number;
  badges: number;
  badgeTotal: number;
  money: CardMoney[];
  /** The usual stake of the card's game: cash, the big blind with the most hands ("NL25");
   *  tournaments, the average buy-in in the main currency ("ABI $5.50"). Null when unknown. */
  stake: string | null;
  /** The best badges earned, best first (`CARD_BADGES` at most, never a luck badge): the card's own medals. */
  topBadges: Badge[];
}

/** Medals the card wears. */
export const CARD_BADGES = 3;

/**
 * The card's medals: the best earned badges, luck left out. Luck is luck: a cooler or a
 * suckout is on the shelf, never on the card or the shared image.
 */
export function cardBadges(badges: readonly Badge[]): Badge[] {
  return shelfOrder(badges).filter((b) => b.earned > 0 && b.def.category !== 'luck').slice(0, CARD_BADGES);
}

const ATTRIBUTES: readonly { id: string; label: string }[] = [
  { id: 'vpip', label: 'VPIP' },
  { id: 'pfr', label: 'PFR' },
  { id: 'threebet', label: '3-Bet' },
  { id: 'ag', label: 'Ag.' },
  { id: 'wtsd', label: 'WTSD' },
  { id: 'wsd', label: 'W%SD' },
];

export const statOf = (spot: SpotResponse | undefined, id: string): number | null =>
  spot?.stats.find((s) => s.id === id)?.value ?? null;

const attributeText = (v: number | null): string => (v === null ? '--' : fixed(v, v < 10 ? 1 : 0));

export function playerCard(args: {
  career: CareerResponse;
  /** The game the card's stats, room, stake and money show: Home's Cash / Tournaments pick. One
   *  game, never a blend. The level, the hands and the medals are the whole career's. */
  type: SessionType;
  /** The stats of that session type. */
  spot: SpotResponse | undefined;
  cashWon: number | null;
  curves: readonly TournamentCurve[];
  /** The tournament money's sample reads `enough`. */
  tournamentVerdict: boolean;
  /** The whole career's shelf (`readBadges`). */
  badges: readonly Badge[];
  /** Tournament rows, for the average buy-in. */
  tournaments?: readonly TournamentRow[];
}): PlayerCardModel {
  const { career, type, spot, cashWon, curves, tournamentVerdict, badges, tournaments = [] } = args;
  const facts = type === 'tournament' ? career.tournament : career.cash;
  const hands = (career.cash?.hands ?? 0) + (career.tournament?.hands ?? 0);
  const earned = badges.filter((b) => b.earned > 0).length;
  const money: CardMoney[] = [];
  const main = curves.find((c) => c.points.length > 0);
  if (type === 'cash' && cashWon !== null && career.cash) money.push({ label: t('Cash'), value: signedMoneyGrouped(cashWon, spot?.currency ?? undefined), amount: cashWon, verdict: true });
  if (type === 'tournament' && main) {
    const total = main.points[main.points.length - 1].total;
    money.push({ label: t('Tournaments'), value: moneyIn(total, main.currency), amount: total, verdict: tournamentVerdict });
  }
  return {
    name: career.player?.name ?? t('Player'),
    room: facts?.main_room ?? career.player?.room ?? null,
    level: levelOf(xpOf(hands, badgePoints(badges))),
    style: playStyle(statOf(spot, 'vpip'), statOf(spot, 'pfr'), spot?.hands ?? 0),
    attributes: ATTRIBUTES.map(({ id, label }) => ({ label, value: attributeText(statOf(spot, id)) })),
    hands,
    badges: earned,
    badgeTotal: badges.length,
    money,
    stake: type === 'tournament'
      ? abiText(tournaments, main?.currency ?? tournaments[0]?.currency ?? null)
      : facts?.main_stake_bb ? unitText(facts.main_stake_bb, 'stake') : null,
    topBadges: cardBadges(badges),
  };
}

/**
 * Average buy-in: the mean price of one entry over the tournaments of `currency` that state one
 * (freerolls count at 0; re-entries don't change it). Null with none. Not checked against
 * Hand2Note: chosen.
 */
export function averageBuyIn(rows: readonly TournamentRow[], currency: string | null): number | null {
  const prices = rows.filter((r) => r.currency === currency && r.entry_cost !== null).map((r) => r.entry_cost as number);
  return prices.length ? prices.reduce((a, b) => a + b, 0) / prices.length : null;
}

function abiText(rows: readonly TournamentRow[], currency: string | null): string | null {
  const abi = averageBuyIn(rows, currency);
  if (abi === null) return null;
  return `ABI ${currency === 'USD' || currency === null ? usdGrouped(abi) : `${fixed(abi, 2)} ${currency}`}`;
}

export interface ShareOptions {
  showName: boolean;
  showMoney: boolean;
}

export const SHARE_DEFAULTS: ShareOptions = { showName: true, showMoney: true };

/** The dialog's starting options: name and money on, except money while Home hides it. */
export const shareDefaults = (hideMoney: boolean): ShareOptions => ({ ...SHARE_DEFAULTS, showMoney: !hideMoney });

/** The card for the image: the name and the money only when the options keep them. */
export function sharedCard(card: PlayerCardModel, options: ShareOptions): PlayerCardModel {
  return {
    ...card,
    name: options.showName ? card.name : t('Mimir Poker player'),
    room: options.showName ? card.room : null,
    money: options.showMoney ? card.money : [],
  };
}

export const handsText = (n: number): string => grouped(n);
