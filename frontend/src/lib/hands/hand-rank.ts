/** Poker hand category of the best five cards out of five to seven ("Ah", "Td", "10d"), for the replayer's showdown. */

export type HandCategory =
  | 'Royal flush'
  | 'Straight flush'
  | 'Four of a kind'
  | 'Full house'
  | 'Flush'
  | 'Straight'
  | 'Three of a kind'
  | 'Two pair'
  | 'Pair'
  | 'High card';

const RANKS = '23456789TJQKA';

function parse(card: string): { rank: number; suit: string } | null {
  if (!card || card.length < 2) return null;
  let r = card.slice(0, -1).toUpperCase();
  if (r === '10') r = 'T';
  const rank = RANKS.indexOf(r);
  const suit = card.slice(-1).toLowerCase();
  return rank < 0 || !'shdc'.includes(suit) ? null : { rank: rank + 2, suit };
}

/** Highest straight in a set of ranks (2..14, ace also low), or 0. */
function straightHigh(ranks: Set<number>): number {
  const has = (r: number) => ranks.has(r) || (r === 1 && ranks.has(14));
  for (let high = 14; high >= 5; high--) {
    let ok = true;
    for (let r = high; r > high - 5; r--) if (!has(r)) { ok = false; break; }
    if (ok) return high;
  }
  return 0;
}

/** Category of the best hand, or null with fewer than five valid cards. */
export function handCategory(cards: readonly (string | null | undefined)[]): HandCategory | null {
  const parsed = cards.map((c) => (c ? parse(c) : null)).filter((c): c is { rank: number; suit: string } => c !== null);
  if (parsed.length < 5) return null;

  const bySuit = new Map<string, Set<number>>();
  const counts = new Map<number, number>();
  for (const { rank, suit } of parsed) {
    if (!bySuit.has(suit)) bySuit.set(suit, new Set());
    bySuit.get(suit)!.add(rank);
    counts.set(rank, (counts.get(rank) ?? 0) + 1);
  }

  const flushRanks = [...bySuit.values()].find((s) => s.size >= 5);
  if (flushRanks) {
    const sf = straightHigh(flushRanks);
    if (sf === 14) return 'Royal flush';
    if (sf) return 'Straight flush';
  }

  const groups = [...counts.values()].sort((a, b) => b - a);
  if (groups[0] >= 4) return 'Four of a kind';
  if (groups[0] === 3 && groups[1] >= 2) return 'Full house';
  if (flushRanks) return 'Flush';
  if (straightHigh(new Set(counts.keys()))) return 'Straight';
  if (groups[0] === 3) return 'Three of a kind';
  if (groups[0] === 2 && groups[1] === 2) return 'Two pair';
  if (groups[0] === 2) return 'Pair';
  return 'High card';
}
