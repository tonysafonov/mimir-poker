import { tokens } from '../statistics/search-terms';
import type { OpenStat } from './types';

// The General grid uses Open Raise as its nearest match to RFI. Open Stats
// also lists Reports P02, which really does require an unopened pot.
export function statTokens(text: string, query = false) {
  return tokens(text
    .replace(/(?<![\p{L}\d])(?:rfi|рфи|raise first in)(?![\p{L}\d])/giu, 'firstin')
    .replace(/донк(?:бет)?/giu, 'donk')
    .replace(/(?:оддсы|потоддсы|шансы банка)/giu, 'pot odds'), query);
}

export function searchTerms(s: OpenStat) {
  return statTokens([s.rowTitle, s.title, s.column, s.id, s.slug, s.slug.replaceAll('-', ' '),
    ...s.aliases, s.group].join(' '));
}

export function rankTerms(terms: string[], words: string[]) {
  if (!words.length) return 0;
  if (!words.every(word => terms.some(term => term.startsWith(word)))) return Infinity;
  return terms.findIndex(term => term.startsWith(words[0]));
}
