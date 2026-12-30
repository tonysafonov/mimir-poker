import { renderToStaticMarkup } from 'react-dom/server';
import type { Lang } from '../i18n';
import { guideOptions } from './guide';
import { openStats } from '../../src/lib/open-stats/catalog';
import { searchTerms } from '../../src/lib/open-stats/search';
import type { SearchIndex } from './unified-search';

function plain(markup: string) {
  return markup.replace(/<[^>]*>/g, ' ').replaceAll('&#x27;', "'").replaceAll('&quot;', '"')
    .replaceAll('&amp;', '&').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replace(/\s+/g, ' ').trim();
}

// Generate one public data file per locale. Search never sends the query to the server.
export function buildIndex(lang: Lang): SearchIndex {
  const { topics } = guideOptions(lang, '');
  const guides = topics.flatMap(({ id, title, body, group }) => {
    const html = renderToStaticMarkup(body);
    const terms = Array.from(html.matchAll(/<div><h3 id="(stat-[^"]+)">(.*?)<\/h3>(.*?)<\/div>/gs), match => ({
      id: match[1], title: plain(match[2]), text: plain(match[3]), parentId: id, group,
    }));
    return [{ id, title, text: plain(html), group }, ...terms];
  });
  const stats = openStats(lang).map(s => ({
    id: s.slug, title: s.title, group: s.group, terms: searchTerms(s), rules: s.rules,
    text: [s.description, s.formula, s.numerator, s.denominator, s.sample, ...s.notes].join(' '),
    preview: s.denominator && s.numerator ? s.numerator + ' / ' + s.denominator : s.description,
  }));
  return { guides, stats };
}
