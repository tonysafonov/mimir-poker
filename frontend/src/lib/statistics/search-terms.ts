import { normalize, queryWords } from './terms';

const filler = new Set(('a the an on of how what is do my i in to with why does can where you ' +
  'и в на как что такое я мы за у по из во к где мне мой моя это ли почему с для от до часто сколько узнать найти посмотреть').split(' '));

// Fold spelling, inflections and common multi-word terms before comparing concepts.
export function tokens(text: string, query = false) {
  const phrase = normalize(text)
    .replace(/(?<!\p{L})(?:[сc]\s*[bб][eе][tт]|конт?\s+бет|contbet)(?!\p{L})/gu, 'cbet')
    .replace(/продолженн\p{L}*\s+став\p{L}*/gu, 'cbet')
    .replace(/(?:конт?бет|кбет|сбет)(?:ы|ов|а|ом|у|е)?(?!\p{L})/gu, 'cbet')
    .replace(/([345])\s+(?:bet|бет)/g, '$1bet')
    .replace(/пропущ\p{L}*|пропуска\p{L}*|пропуск(?!\p{L})/gu, 'missed')
    .replace(/флоп[аеуы]?/gu, 'flop')
    .replace(/терн[аеуы]?/gu, 'turn')
    .replace(/ривер[аеуы]?/gu, 'river')
    .replace(/сдаюсь|сбрасываю/gu, 'fold')
    .replace(/фолд\p{L}*|фолж\p{L}*/gu, 'fold')
    .replace(/(?:рейз|рэйз)\p{L}*/gu, 'raise')
    .replace(/колл\p{L}*/gu, 'call')
    .replace(/(?:больш\p{L}* блайнд\p{L}*|big blind|бб)(?![\p{L}/])/gu, 'bb');
  // Correct an alias before expanding it, otherwise "контбт" is compared only to "cbet".
  const corrected = query ? phrase.split(' ').map(word => {
    if (['контбет', 'конбет', 'кбет', 'cbet'].some(alias => near(alias, word))) return 'cbet';
    return word;
  }).join(' ') : phrase;
  const expanded = queryWords(corrected).join(' ')
    .replaceAll('continuation bet', 'cbet')
    .replaceAll('win rate', 'winrate')
    .replaceAll('went to showdown', 'wtsd')
    .replaceAll('won at showdown', 'wsd')
    .replaceAll('won when saw flop', 'wwsf')
    .replaceAll('aggression frequency', 'afq');
  return [...new Set(expanded.split(' ').filter(w => w && !filler.has(w)))];
}

// One typo or transposition, with short acronyms and numeric stakes kept distinct.
export function near(a: string, b: string) {
  if (a.length < 4 || b.length < 4 || Math.abs(a.length - b.length) > 1 || /\d/.test(a + b)) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.length !== b.length) {
    return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
  }
  return a.slice(i + 1) === b.slice(i + 1) ||
    (a[i] === b[i + 1] && b[i] === a[i + 1] && a.slice(i + 2) === b.slice(i + 2));
}
