/** Short names players type, as the words of the full name they stand for. */
const ALIASES: Readonly<Record<string, string>> = {
  cbet: 'continuation bet',
  cb: 'continuation bet',
  конбет: 'continuation bet',
  контбет: 'continuation bet',
  кбет: 'continuation bet',
  сбет: 'continuation bet',
  трибет: '3bet',
  '3бет': '3bet',
  '4бет': '4bet',
  '5бет': '5bet',
  сквиз: 'squeeze',
  впип: 'vpip',
  пфр: 'pfr',
  рфи: 'open raise',
  винрейт: 'win rate',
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
export function normalize(text: string): string {
  return text.toLowerCase().replaceAll('ё', 'е').replace(/[-.‐‑–—]/g, '').replace(/[^\p{L}0-9$%/]+/gu, ' ').trim();
}

/** The words a query asks for, short names spelled out. */
export function queryWords(query: string): string[] {
  return normalize(query)
    .split(' ')
    .filter(Boolean)
    .flatMap((w) => (Object.hasOwn(ALIASES, w) ? ALIASES[w] : w).split(' '));
}
