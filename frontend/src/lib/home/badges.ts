/**
 * The badge catalogue and its reading. Facts come from the backend (./types.ts) and the tournament
 * rows; the thresholds and words are here, so a badge is one line. Every threshold is chosen: none
 * is checked against Hand2Note. Pure.
 *
 * Luck badges say they are luck, in their category and their text. And
 * nothing here prompts the player to play more: a volume badge just gets earned.
 */
import { grouped } from '@/lib/format';
import { t } from '@/lib/i18n';
import type { TournamentRow } from '@/lib/tournaments/types';
import type { CareerFacts, CareerResponse, CareerStudy } from './types';

export type BadgeCategory = 'grind' | 'study' | 'results' | 'tournaments' | 'style' | 'luck' | 'fun';

export const BADGE_CATEGORIES: readonly { id: BadgeCategory; label: string }[] = [
  { id: 'grind', label: t('Grind') },
  { id: 'study', label: t('Study') },
  { id: 'results', label: t('Results') },
  { id: 'tournaments', label: t('Tournaments') },
  { id: 'style', label: t('Style') },
  { id: 'luck', label: t('Luck') },
  { id: 'fun', label: t('Fun') },
];

/** What the badges read: both session types' figures and the study work. */
export interface BadgeFacts {
  hands: number;
  sessions: number;
  hours: number;
  rooms: number;
  best_day_hands: number;
  top_stake_bb: number;
  winning_sessions: number;
  best_session_bb: number;
  biggest_pot_bb: number;
  /** Cash EV bb/100 over `POSITIVE_EV_MIN_HANDS`; null until then. */
  cash_ev_bb100: number | null;
  cash_hands: number;
  tournaments: number;
  cashes: number;
  wins: number;
  final_tables: number;
  three_bets: number;
  steals: number;
  squeezes: number;
  five_bets: number;
  river_raise_takedowns: number;
  showdown_wins: number;
  aces_dealt: number;
  aces_cracked: number;
  aces_folded: number;
  hammer_wins: number;
  best_suckout_bb: number;
  worst_beat_bb: number;
  luck_bb: number;
  quads: number;
  straight_flushes: number;
  royal_flushes: number;
  study: CareerStudy;
}

/** Hands before a cash win rate can earn a badge (the same count Home reads a win rate from, `WIN_RATE_MIN_HANDS`). */
export const POSITIVE_EV_MIN_HANDS = 10_000;
/** Top places that count as a final table. A table size would be better: the summary doesn't say. */
export const FINAL_TABLE_PLACES = 9;

const count = (key: keyof CareerFacts, c: CareerFacts | null, tt: CareerFacts | null): number =>
  Number(c?.[key] ?? 0) + Number(tt?.[key] ?? 0);
const most = (key: keyof CareerFacts, c: CareerFacts | null, tt: CareerFacts | null): number =>
  Math.max(Number(c?.[key] ?? 0), Number(tt?.[key] ?? 0));

export function badgeFacts(career: CareerResponse, tournaments: readonly TournamentRow[], cashEvBb100: number | null): BadgeFacts {
  const { cash: c, tournament: tt, study } = career;
  const n = (key: keyof CareerFacts) => count(key, c, tt);
  const top = (key: keyof CareerFacts) => most(key, c, tt);
  return {
    hands: n('hands'),
    sessions: n('sessions'),
    hours: n('played_s') / 3600,
    rooms: top('rooms'),
    best_day_hands: top('best_day_hands'),
    top_stake_bb: c?.top_stake_bb ?? 0,
    winning_sessions: n('winning_sessions'),
    best_session_bb: top('best_session_bb'),
    biggest_pot_bb: top('biggest_pot_bb'),
    cash_ev_bb100: c && c.hands >= POSITIVE_EV_MIN_HANDS ? cashEvBb100 : null,
    cash_hands: c?.hands ?? 0,
    tournaments: tournaments.length,
    cashes: tournaments.filter((r) => r.itm === true).length,
    wins: tournaments.filter((r) => r.place === 1).length,
    final_tables: tournaments.filter((r) => r.place !== null && r.place >= 1 && r.place <= FINAL_TABLE_PLACES).length,
    three_bets: n('three_bets'),
    steals: n('steals'),
    squeezes: n('squeezes'),
    five_bets: n('five_bets'),
    river_raise_takedowns: n('river_raise_takedowns'),
    showdown_wins: n('showdown_wins'),
    aces_dealt: n('aces_dealt'),
    aces_cracked: n('aces_cracked'),
    aces_folded: n('aces_folded'),
    hammer_wins: n('hammer_wins'),
    best_suckout_bb: top('best_suckout_bb'),
    worst_beat_bb: top('worst_beat_bb'),
    luck_bb: n('luck_bb'),
    quads: n('quads'),
    straight_flushes: n('straight_flushes'),
    royal_flushes: n('royal_flushes'),
    study,
  };
}

type Unit = 'count' | 'bb' | 'hours' | 'stake';

export interface BadgeDef {
  id: string;
  name: string;
  category: BadgeCategory;
  /** What is counted, for the tooltip: "hands played". */
  measure: string;
  /** One line of colour; luck badges say so here. */
  note?: string;
  unit?: Unit;
  /** Ascending: one threshold per metal (`METALS`), or one threshold for a badge with no levels. */
  tiers: readonly number[];
  value: (f: BadgeFacts) => number;
}

// Five levels: bronze, silver, gold, platinum, diamond. A count that grows with play is pegged to
// volume: its rate per hand (measured on a 225k-hand cash career) times 10k / 100k / 1M / 3M / 10M
// hands, so gold is about a year of a full-time regular and diamond a long career. Sizes in bb are
// bounded by the stacks and climb slower. Chosen, not checked against Hand2Note.
export const BADGES: readonly BadgeDef[] = [
  { id: 'hands', name: t('Grinder'), category: 'grind', measure: t('hands played'), tiers: [10_000, 100_000, 1_000_000, 3_000_000, 10_000_000], value: (f) => f.hands },
  { id: 'sessions', name: t('Regular'), category: 'grind', measure: t('sessions'), tiers: [25, 100, 300, 1_000, 3_000], value: (f) => f.sessions },
  { id: 'hours', name: t('Table Time'), category: 'grind', measure: t('hours played'), unit: 'hours', tiers: [50, 250, 1_500, 5_000, 15_000], value: (f) => f.hours },
  { id: 'rooms', name: t('Room Hopper'), category: 'grind', measure: t('rooms played'), tiers: [2, 3, 4, 5, 7], value: (f) => f.rooms },
  { id: 'stake', name: t('Climber'), category: 'grind', measure: t('highest stake with 1,000+ hands'), unit: 'stake', tiers: [0.1, 0.25, 1, 5, 20], value: (f) => f.top_stake_bb },
  { id: 'big_day', name: t('Factory Shift'), category: 'grind', measure: t('hands in one day'), tiers: [1_000, 3_000, 6_000, 10_000, 15_000], value: (f) => f.best_day_hands },

  { id: 'notes', name: t('Note Taker'), category: 'study', measure: t('hand notes written'), tiers: [10, 50, 200, 500, 1_000], value: (f) => f.study.notes },
  { id: 'marked', name: t('Hand Reader'), category: 'study', measure: t('hands marked'), tiers: [25, 100, 500, 2_000, 5_000], value: (f) => f.study.marked_hands },
  { id: 'spots', name: t('Spot Worker'), category: 'study', measure: t('spots saved to work on'), tiers: [1, 3, 10, 25, 50], value: (f) => f.study.saved_spots },
  { id: 'checkpoints', name: t('Line in the Sand'), category: 'study', measure: t('checkpoints set'), tiers: [1, 3, 10, 25, 50], value: (f) => f.study.checkpoints },

  { id: 'winning_sessions', name: t('Booked a Win'), category: 'results', measure: t('winning sessions'), tiers: [10, 50, 150, 500, 1_500], value: (f) => f.winning_sessions },
  { id: 'best_session', name: t('Big Night'), category: 'results', measure: t('best session'), unit: 'bb', tiers: [100, 300, 700, 1_500, 3_000], value: (f) => f.best_session_bb },
  { id: 'big_pot', name: t('Pot Taker'), category: 'results', measure: t('biggest pot won'), unit: 'bb', tiers: [100, 200, 300, 500, 1_000], value: (f) => f.biggest_pot_bb },
  { id: 'positive_ev', name: t('In the Black'), category: 'results', measure: t('cash hands with a positive EV win rate'), note: t('Rake paid, and still ahead.'), tiers: [POSITIVE_EV_MIN_HANDS, 100_000, 500_000, 1_000_000, 3_000_000], value: (f) => ((f.cash_ev_bb100 ?? 0) > 0 ? f.cash_hands : 0) },

  { id: 'tournaments', name: t('Entered'), category: 'tournaments', measure: t('tournaments played'), tiers: [10, 100, 1_000, 5_000, 20_000], value: (f) => f.tournaments },
  { id: 'cashes', name: t('In the Money'), category: 'tournaments', measure: t('tournaments cashed'), tiers: [1, 25, 250, 1_000, 3_000], value: (f) => f.cashes },
  { id: 'final_tables', name: t('Final Table'), category: 'tournaments', measure: t('top-nine finishes'), tiers: [1, 10, 50, 200, 500], value: (f) => f.final_tables },
  { id: 'wins', name: t('Champion'), category: 'tournaments', measure: t('tournaments won'), tiers: [1, 5, 25, 100, 250], value: (f) => f.wins },

  { id: 'three_bets', name: t('Three-Bettor'), category: 'style', measure: t('3-bets made'), tiers: [300, 3_000, 30_000, 100_000, 300_000], value: (f) => f.three_bets },
  { id: 'steals', name: t('Blind Thief'), category: 'style', measure: t('steal attempts'), tiers: [1_000, 10_000, 100_000, 300_000, 1_000_000], value: (f) => f.steals },
  { id: 'squeezes', name: t('Squeeze Play'), category: 'style', measure: t('squeezes'), tiers: [25, 250, 2_500, 10_000, 25_000], value: (f) => f.squeezes },
  { id: 'five_bets', name: t('Cold Blooded'), category: 'style', measure: t('5-bets made'), tiers: [1, 50, 500, 1_500, 5_000], value: (f) => f.five_bets },
  { id: 'river_raise', name: t('River Pressure'), category: 'style', measure: t('pots taken by a river raise, no showdown'), tiers: [1, 50, 500, 1_500, 5_000], value: (f) => f.river_raise_takedowns },
  { id: 'showdown_wins', name: t('Show Me'), category: 'style', measure: t('showdowns won'), tiers: [150, 1_500, 15_000, 50_000, 150_000], value: (f) => f.showdown_wins },

  { id: 'quads', name: t('Four of a Kind'), category: 'luck', measure: t('quads made'), note: t('The deck did this one.'), tiers: [1, 15, 100, 400, 1_000], value: (f) => f.quads },
  { id: 'straight_flush', name: t('Straight Flush'), category: 'luck', measure: t('straight flushes made'), note: t('The deck did this one.'), tiers: [1, 3, 15, 50, 150], value: (f) => f.straight_flushes },
  { id: 'royal', name: t('Royal Flush'), category: 'luck', measure: t('royal flushes made'), note: t('Pure luck, and worth framing.'), tiers: [1, 2, 5, 10, 25], value: (f) => f.royal_flushes },
  { id: 'suckout', name: t('Rivered Them'), category: 'luck', measure: t('most won above EV in one hand'), note: t('Luck, not skill.'), unit: 'bb', tiers: [50, 100, 200, 300, 500], value: (f) => f.best_suckout_bb },
  { id: 'bad_beat', name: t('Cooler Club'), category: 'luck', measure: t('most lost below EV in one hand'), note: t('Luck, in the other direction.'), unit: 'bb', tiers: [50, 100, 200, 300, 500], value: (f) => f.worst_beat_bb },
  { id: 'running_hot', name: t('Running Hot'), category: 'luck', measure: t('results above all-in EV'), note: t('Luck, and it evens out.'), unit: 'bb', tiers: [100, 500, 1_000, 2_500, 5_000], value: (f) => f.luck_bb },
  { id: 'aces_cracked', name: t('Cracked'), category: 'luck', measure: t('pocket aces lost'), note: t('It happens to everyone.'), tiers: [5, 50, 400, 1_200, 4_000], value: (f) => f.aces_cracked },

  { id: 'aces', name: t('Bullets'), category: 'fun', measure: t('pocket aces dealt'), tiers: [50, 500, 5_000, 15_000, 50_000], value: (f) => f.aces_dealt },
  { id: 'hammer', name: t('The Hammer'), category: 'fun', measure: t('pots won with seven-deuce offsuit'), tiers: [1, 10, 50, 200, 500], value: (f) => f.hammer_wins },
  { id: 'aces_folded', name: t('Misclick?'), category: 'fun', measure: t('pocket aces folded before putting money in'), note: t('We have questions.'), tiers: [1], value: (f) => f.aces_folded },
];

export type Metal = 'bronze' | 'silver' | 'gold' | 'platinum' | 'diamond';
/** The levels of a badge, lowest first. */
export const METALS: readonly Metal[] = ['bronze', 'silver', 'gold', 'platinum', 'diamond'];
/** Points of each level of a badge: a harder level weighs more. A one-level badge is worth gold. */
export const TIER_POINTS = [1, 3, 8, 20, 50] as const;

export interface Badge {
  def: BadgeDef;
  value: number;
  /** Levels earned: 0 = locked. */
  earned: number;
  /** The next threshold; null at the top. */
  next: number | null;
  /** Share of the way to `next`, from the last level; 1 at the top. */
  progress: number;
  /** The level's metal (`METALS`); a one-level badge reads gold. */
  metal: Metal | null;
}

export function readBadge(def: BadgeDef, facts: BadgeFacts): Badge {
  const value = def.value(facts);
  const earned = def.tiers.filter((tt) => value >= tt).length;
  const next = def.tiers[earned] ?? null;
  const from = earned > 0 ? def.tiers[earned - 1] : 0;
  const progress = next === null ? 1 : Math.min(1, Math.max(0, (value - from) / (next - from)));
  const single = def.tiers.length === 1;
  const metal = earned === 0 ? null : single ? 'gold' : METALS[earned - 1];
  return { def, value, earned, next, progress, metal };
}

/**
 * The shelf: the whole catalogue over the whole career. Time on the game doesn't split by format,
 * so Home's Cash / Tournaments switch never changes it: `badgeFacts` adds both session types up.
 */
export const readBadges = (facts: BadgeFacts): Badge[] => BADGES.map((d) => readBadge(d, facts));

export function badgePoints(badges: readonly Badge[]): number {
  return badges.reduce((sum, b) => {
    if (b.earned === 0) return sum;
    if (b.def.tiers.length === 1) return sum + TIER_POINTS[2];
    return sum + TIER_POINTS.slice(0, b.earned).reduce((a, p) => a + p, 0);
  }, 0);
}

/** One figure in a badge's unit: "1,200", "150 bb", "12 h", "NL50". */
export function unitText(value: number, unit: Unit = 'count'): string {
  const whole = grouped(Math.floor(value));
  if (unit === 'bb') return `${whole} bb`;
  if (unit === 'hours') return t('{count} h', { count: whole });
  if (unit === 'stake') return value > 0 ? `NL${grouped(Math.round(value * 100))}` : t('none yet');
  return whole;
}

export interface BadgeLines {
  /** "Pocket aces lost: 42". */
  have: string;
  /** "Silver at 50"; null at the top. */
  goal: string | null;
}

export function badgeLines(b: Badge): BadgeLines {
  const metals = [t('Bronze'), t('Silver'), t('Gold'), t('Platinum'), t('Diamond')];
  const yesNo = b.def.tiers.length === 1 && b.def.tiers[0] === 1 && b.def.id === 'positive_ev';
  const have = yesNo ? b.def.measure : t('{measure}: {value}', { measure: b.def.measure, value: unitText(b.value, b.def.unit) });
  const label = have.charAt(0).toUpperCase() + have.slice(1);
  if (b.next === null) return { have: label, goal: null };
  const metal = b.def.tiers.length === 1 ? t('Earned') : metals[b.earned];
  return { have: label, goal: t('{metal} at {value}', { metal, value: unitText(b.next, b.def.unit) }) };
}

/** Earned first, best metal first, the catalogue's order within. */
export function shelfOrder(badges: readonly Badge[]): Badge[] {
  const rank = (b: Badge) => (b.metal === null ? METALS.length : METALS.length - 1 - METALS.indexOf(b.metal));
  return [...badges].map((b, i) => ({ b, i })).sort((x, y) => rank(x.b) - rank(y.b) || x.i - y.i).map(({ b }) => b);
}
