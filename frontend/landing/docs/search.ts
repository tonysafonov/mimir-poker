import type { Lang } from '../i18n';
import { normalize, queryWords } from '../../src/lib/statistics/terms';

type Article = { id: string; title: string; text: string; parentId?: string };

// Local concept index. Each phrase describes a player intent or a stat in either language.
// The destination matters: a fold facing a bet has a different denominator from a missed bet.
const topics: Record<string, string> = {
  start: 'demo sample examples демо учебная база попробовать без установки',
  install: 'installation скачать установить запуск macos windows linux node npm uv',
  desktop: 'build desktop installer dmg сборка приложения',
  import: 'import upload history hand histories hh загрузить руки импорт раздач история рум pokercraft ggpoker pokerstars h2n',
  review: 'review last session filters dates разобрать последнюю сессию фильтр дата',
  stats: 'statistics denominator sample size статистика статы расчет выборка возможности знаменатель прочерк',
  hands: 'replayer replay playback раздача реплеер проиграть пересмотреть руку раздачу просмотр',
  results: 'results graph winnings profit field график результат деньги поле выигрыш теряю проигрываю убыток bb',
  spots: 'focus spot review фокус спот разбор ситуации',
  study: 'defend bb big blind fold more often защита бб большого блайнда чаще фолжу на bb',
  practice: 'practice exercise training repeat тренировка повтор упражнение потренироваться решение',
  charts: 'range chart hand matrix чарт диапазон матрица рук',
  coach: 'coach homework тренер домашнее задание',
  mcp: 'mcp codex claude desktop code cursor курсор ai connect setup server switch переключатель сервер настройка подключить ии мсп кодекс клод клауд снова просит код каждый раз подтверждение',
  approval: 'access revoke disconnect pairing permissions trust cancel отозвать доступ отключить разрешение сопряжение доверие',
  prompts: 'prompts analysis coaching progress population overbet river nl2 промпт тренер анализ поля прогресс овербет ривер блеф',
  backup: 'backup restore updates бэкап бекап резервная копия восстановить базу обновление',
  troubleshooting: 'errors troubleshooting ошибки не работает проблемы',
  privacy: 'privacy bug report конфиденциальность приватность баг',
  developers: 'developer api json sdk sql разработчик',
  cbet: 'cbet continuation bet продолженная ставка префлоп агрессор баррель ставлю после префлопа c bet flop turn river флоп терн ривер',
  'vs-cbet': 'vs cbet facing response против контбета ответ',
  'missed-cbet': 'missed cbet skip пропущенный контбет пропуск чекаю вместо ставки',
  'stat-postflop-fold-to-cbet': 'fold to cbet fcb flop turn river фолд на контбет сбрасываю против продолженной ставки',
  'stat-postflop-vs-cbet-raised': 'call raise cbet srp колл рейз контбета',
  'stat-postflop-vs-cbet-3bet': 'call raise cbet 3bet pot колл рейз контбета 3бет банк поте fold',
  'stat-postflop-missed-cbet-oop-fold': 'check fold чекфолд',
  'stat-postflop-donk': 'donk bet донк донкбет ставка первым против агрессора',
  'stat-postflop-af': 'aggression factor фактор агрессии',
  'stat-postflop-afq': 'aggression frequency частота агрессии',
  'stat-postflop-wtsd': 'went to showdown дохожу до вскрытия выход на шоудаун',
  'stat-postflop-wsd': 'won at showdown выигрываю на шоудауне победа на вскрытии',
  'stat-postflop-wwsf': 'won when saw flop выигрываю после флопа',
  'stat-summary-bb100': 'win rate винрейт бб/100 сколько выигрываю на сто рук',
  'stat-summary-vpip': 'vpip voluntary voluntarily put money in pot добровольно вкладываю деньги захожу в банк',
  'stat-summary-pfr': 'pfr preflop raise повышаю до флопа префлоп рейз',
  'stat-preflop-open-raise': 'open raise rfi iso изолейт изоляция опенрейз открытие',
  'stat-preflop-three-bet': '3bet ререйз трибет',
  'stat-preflop-three-bet-ip': '3bet ip в позиции',
  'stat-preflop-three-bet-oop': '3bet oop без позиции',
  'stat-preflop-fold-to-3bet': 'fold to 3bet фолд на трибет',
  'stat-preflop-fold-to-4bet': 'fold to 4bet фолд на 4бет',
  'stat-preflop-squeeze': 'squeeze сквиз',
  'stat-steal-steal': 'steal кража блайндов стил',
  'stat-steal-vs-steal-fold': 'fold to steal фолд на стил',
  'stat-steal-vs-steal-call': 'call steal колл стила',
  'stat-preflop-four-bet': '4bet форбет',
  'stat-preflop-five-bet': '5bet файвбет',
  'stat-preflop-limp': 'limp лимп',
  'stat-preflop-limp-fold': 'limp fold лимпфолд',
  'stat-preflop-call-open-raise': 'cold call колдколл',
};

const filler = new Set(('a the an on of how what is do my i in to with why does can where you ' +
  'и в на как что такое я мы за у по из во к где мне мой моя это ли почему с для от до часто сколько узнать найти посмотреть').split(' '));

// Fold spelling, inflections and common multi-word terms before comparing concepts.
function tokens(text: string, query = false) {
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
function near(a: string, b: string) {
  if (a.length < 4 || b.length < 4 || Math.abs(a.length - b.length) > 1 || /\d/.test(a + b)) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.length !== b.length) {
    return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
  }
  return a.slice(i + 1) === b.slice(i + 1) ||
    (a[i] === b[i + 1] && b[i] === a[i + 1] && a.slice(i + 2) === b.slice(i + 2));
}

function match(term: string, words: string[]) {
  if (words.includes(term)) return 1;
  if (term.length >= 3 && words.some(word => word.startsWith(term))) return .75;
  return words.some(word => near(term, word)) ? .55 : 0;
}

function excerpt(article: Article, lang: Lang, query: string[]) {
  const clean = article.text.replace(/\s+/g, ' ').trim();
  const text = clean.startsWith(article.title) ? clean.slice(article.title.length).trim() : clean;
  const sentences = text.replace(/^\.\s+/, '').split(/(?<=[.?!])\s+/);
  const line = sentences.find(sentence => {
    if (sentence.length < 35) return false;
    const words = tokens(sentence);
    return query.some(word => words.includes(word));
  }) || sentences[0];
  const prefix = article.parentId ? (lang === 'ru' ? 'Стат · ' : 'Stat · ') : '';
  return prefix + (line.length > 145 ? line.slice(0, 142).replace(/\s+\S*$/, '') + '…' : line);
}

export function createSearch(items: Article[], lang: Lang) {
  const index = items.map(article => ({
    article, heading: tokens(article.title), concepts: tokens(topics[article.id] ?? ''), body: new Set(tokens(article.text)),
  }));
  return (query: string) => {
    if (!query.trim()) return items.filter(item => !item.parentId).map(({ id, title }) => ({ id, title, snippet: '' }));
    const words = tokens(query.slice(0, 240), true).slice(0, 14);
    if (!words.length) return [];
    const ranked = index.map(({ article, heading, concepts, body }) => {
      let score = 0, found = 0;
      for (const word of words) {
        const weight = Math.max(7 * match(word, heading), 9 * match(word, concepts), body.has(word) ? 2 : 0);
        if (weight) found++;
        score += weight;
      }
      // An exact stat name beats passing mentions. Allow extra context in natural questions.
      if (found < Math.ceil(words.length * .6)) score = 0;
      else if (heading.length === words.length && words.every(w => heading.includes(w))) score += 5;
      return { article, score };
    }).filter(hit => hit.score > 0).sort((a, b) => b.score - a.score);
    // Keep the best anchor per article, so e.g. nine variations of Missed C-Bet
    // don't crowd the other relevant topics out of the first screen.
    const seen = new Set<string>();
    const hits = [];
    for (const { article } of ranked) {
      const group = article.parentId ?? article.id;
      if (seen.has(group)) continue;
      seen.add(group);
      hits.push({ id: article.id, title: article.title, snippet: excerpt(article, lang, words) });
    }
    return hits;
  };
}
