/** Search matrix labels, localized titles and common poker abbreviations in display order. */
import { GENERAL_CELLS, layoutStatIds } from '../h2n-layout';
import { currentLocale } from '../i18n';
import { statTitle } from '../general-titles';

/** Short names players type, as the words of the full name they stand for. */
const ALIASES: Readonly<Record<string, string>> = {
  cbet: 'continuation bet',
  cb: 'continuation bet',
  fcb: 'fold to continuation bet',
  f3b: 'fold to 3bet',
  f4b: 'fold to 4bet',
  '3b': '3bet',
  '4b': '4bet',
  '5b': '5bet',
  rfi: 'open raise',
  or: 'open raise',
  open: 'open raise',
  af: 'aggression',
  afq: 'aggression frequency',
  wtsd: 'went to showdown',
  wsd: 'won at showdown',
  w$sd: 'won at showdown',
  'w%sd': 'won at showdown',
  wwsf: 'won when saw flop',
  winrate: 'win rate',
  'bb/100': 'win rate',
  bb100: 'win rate',
  ip: 'in position',
  oop: 'out of position',
  donk: 'donk bet',
  steal: 'steal',
  iso: 'open raise',
};

/** Lower case, hyphens and dots dropped ("3-Bet" = "3Bet"), everything else not a letter or digit a space. */
function normalize(text: string): string {
  return text.toLowerCase().replaceAll('ё', 'е').replace(/[-.]/g, '').replace(/[^\p{L}0-9$%/]+/gu, ' ').trim();
}

/** The words a query asks for, short names spelled out. */
export function queryWords(query: string): string[] {
  return normalize(query)
    .split(' ')
    .filter(Boolean)
    .flatMap((w) => (ALIASES[w] ?? w).split(' '));
}

const SEATS: Record<string, string> = {
  EP: 'early position ранняя позиция', MP: 'middle position средняя позиция',
  CO: 'cutoff катофф', BTN: 'button баттон', SB: 'small blind малый блайнд', BB: 'big blind большой блайнд',
};

function haystack(id: string): string {
  const meta = GENERAL_CELLS[id];
  if (!meta) return '';
  return ` ${normalize(`${meta.name} ${statTitle(meta)} ${meta.column} ${SEATS[meta.column] ?? ''}`)} `;
}

const HAYSTACKS = new Map<string, string>();

/**
 * Cell ids matching every word of `query`, in matrix order; empty for a blank query. A word
 * matches the start of a word in the cell's names ("cont" finds Continuation Bet, "bet" does not
 * find "3Bet"... unless typed "3bet").
 */
export function findStats(query: string, ids: readonly string[] = layoutStatIds()): string[] {
  const words = queryWords(query);
  if (words.length === 0) return [];
  return ids.filter((id) => {
    const key = `${currentLocale()}.${id}`;
    let hay = HAYSTACKS.get(key);
    if (hay === undefined) {
      hay = haystack(id);
      HAYSTACKS.set(key, hay);
    }
    return words.every((w) => hay.includes(` ${w}`));
  });
}
