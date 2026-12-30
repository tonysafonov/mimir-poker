import { createSearch, tokens } from './search';
import { rankTerms, statTokens } from '../../src/lib/open-stats/search';
import { DOCS_URL, STATS_URL, type Lang } from '../i18n';

type Page = { id: string; title: string; text: string; group: string };
export type SearchIndex = {
  guides: (Page & { parentId?: string })[];
  stats: (Page & { terms: string[]; rules: string[]; preview: string })[];
};

export function unifiedSearch({ guides, stats }: SearchIndex, lang: Lang) {
  const guideSearch = createSearch(guides, lang);
  const labels = new Map(guides.map(g => [g.id, g.group]));
  const entries = stats.map(s => ({ ...s, body: new Set(tokens(s.text)) }));
  const ru = lang === 'ru';
  const directory = { href: STATS_URL[lang], title: ru ? 'Расчёт статов' : 'Stat calculations',
    group: ru ? 'Справочник' : 'Reference', snippet: 'Mimir Open Stats' };
  return (input: string) => {
    const q = input.toLowerCase().trim().slice(0, 240);
    const detailed = /расч[её]т|счит|формул|знаменател|числител|возможност|по позици|calculate|computation|formula|denominator|numerator|opportunit/.test(q);
    const topic = q.replace(/расч[её]т[а-я]*|[а-я]*счит[а-я]*|формул[а-я]*|знаменател[а-я]*|числител[а-я]*|возможност[а-я]*|\b(?:calculated?|computation|formula|denominator|numerator|opportunities)\b/g, ' ').trim();
    const words = statTokens(topic, true).slice(0, 14);
    const articles = guideSearch(q).map(({ id, title, snippet }) => ({
      href: DOCS_URL[lang] + '#' + id, title, snippet, group: labels.get(id)!,
    }));
    if (!q) return [...articles.slice(0, 6), directory];
    if (/^(open ?stats|статы|расч[её]т статов|формулы|формула|stat calculations|formulas?)$/.test(q)) return [directory, ...articles];
    const calculations = words.length ? entries.map(s => {
      const code = s.rules.some(rule => rule.toLowerCase() === q);
      const score = rankTerms(s.terms, words);
      const slug = statTokens(s.id.replaceAll('-', ' '));
      const exact = words.length === slug.length && words.every(w => slug.includes(w));
      const rank = code || (q.includes('-') && q === s.id) ? -2 : exact ? -1 : Number.isFinite(score) ? score + (s.id.startsWith('reports-') ? 8 : 0)
        : (detailed || words.length > 1 || !articles.length) && words.every(w => s.body.has(w) || s.terms.includes(w)) ? 100 : Infinity;
      return { s, rank };
    }).filter(r => Number.isFinite(r.rank)).sort((a, b) => a.rank - b.rank) : [];
    const formulas = calculations.map(({s}) => ({
      href: STATS_URL[lang] + '/' + s.id,
      title: s.title,
      group: (ru ? 'Расчёт · ' : 'Formula · ') + s.group,
      snippet: s.preview.length > 140 ? s.preview.slice(0, 137) + '…' : s.preview,
    }));
    const specific = detailed || calculations[0]?.rank === -2 || /^(рфи|rfi|raise first in)$/.test(q) ||
      /(?:^|\s)(?:btn|ep|mp|co|sb|bb|rfi|рфи|flop|turn|river|флоп[ае]?|т[её]рн[ае]?|ривер[ае]?)(?=\s|$)/i.test(q) && words.length > 1;
    const first = specific ? formulas : articles;
    const second = specific ? articles : formulas;
    // A common word should never bury the other type of result below dozens of variants.
    return [...first.slice(0, 2), ...second.slice(0, 3), ...first.slice(2), ...second.slice(3)];
  };
}
