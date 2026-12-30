/** Search matrix labels, localized titles and common poker abbreviations in display order. */
import { GENERAL_CELLS, layoutStatIds } from '../h2n-layout';
import { currentLocale } from '../i18n';
import { statTitle } from '../general-titles';
import { normalize, queryWords } from './terms';

export { queryWords };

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
