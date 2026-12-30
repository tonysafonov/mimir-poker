import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { renderGuide } from '../landing/docs/guide';
import { statTokens } from '../src/lib/open-stats/search';
import { STATS_URL } from '../landing/i18n';
import { statsPages } from '../landing/stats/pages';
import { tally } from '../landing/stats/tally';
import { openStats } from '../src/lib/open-stats/catalog';

const revision = '1'.repeat(40);
const source = 'https://github.com/tonysafonov/mimir-poker/tree/' + revision;
const template = readFileSync(new URL('../landing/stats.html', import.meta.url), 'utf8');
const routes = statsPages(source, '0.1.0');
const { rewrites } = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));

test('fictional tally distinguishes no chances from a chance without a hit', () => {
  assert.equal(tally(['excluded']), '—');
  assert.equal(tally(['miss', 'excluded']), '0 / 1 = 0%');
  assert.equal(tally(['case', 'miss', 'excluded']), '1 / 2 = 50%');
});

for (const lang of ['en', 'ru'] as const) {
  const prefix = STATS_URL[lang];
  const other = STATS_URL[lang === 'en' ? 'ru' : 'en'];
  const all = openStats(lang);
  const index = routes.get(prefix)!(template);
  test(lang + ' directory links every stat to a static localized page and its counterpart', () => {
    for (const path of [prefix, prefix + '/:slug']) {
      assert.equal(rewrites.find((r: { source: string }) => r.source === path)?.destination, path + '.html');
    }
    assert.equal([...index.matchAll(/data-terms=/g)].length, all.length);
    for (const stat of all) {
      const path = prefix + '/' + stat.slug;
      assert.ok(index.includes('href="' + path + '"'), stat.id);
      const html = routes.get(path)!(template);
      assert.ok(html.includes('<html lang="' + lang + '"'));
      assert.ok(html.includes('rel="canonical" href="https://mimirpoker.com' + path + '"'));
      assert.ok(html.includes('href="' + other + '/' + stat.slug + '"'));
      assert.ok(html.includes('<code>' + stat.id + '</code>'));
      assert.ok(html.includes('/blob/' + revision + '/' + stat.code));
      assert.ok(html.includes('/blob/' + revision + '/' + stat.test));
      const spec = stat.section === 'field' ? 'FIELD.md' : 'H2N-COMPATIBLE-STATS.md';
      assert.ok(html.includes('/blob/' + revision + '/docs/specs/' + spec));
      assert.ok(html.includes('/commits/' + revision + '/docs/specs/' + spec));
      assert.equal([...html.matchAll(/class="example"/g)].length, stat.examples.length);
      for (const [, link] of html.matchAll(/<a href="(\/(?:ru\/)?docs\/stats\/[^"]+)"/g)) assert.ok(routes.has(link), link);
    }
  });

  test(lang + ' search indexes common aliases with the right street or seat', () => {
    const terms = new Map([...index.matchAll(/href="([^"]+)" data-terms="([^"]+)"/g)].map(([, url, text]) => [url, text.split(' ')]));
    for (const [input, slug] of [
      ['кбет на флопе', 'cbet-flop'], ['C-Bet flop', 'cbet-flop'], ['3бет BTN', '3bet-btn'], ['ВПИП', 'vpip'],
      ['донк', 'donk-flop'], ['RFI', 'reports-raise-first-in'], ['рфи', 'reports-raise-first-in'],
    ]) {
      const query = statTokens(input, true);
      assert.ok(query.length > 0 && query.every(word => terms.get(prefix + '/' + slug)?.includes(word)), input);
    }
  });

  test(lang + ' glossary keeps old anchors and links to all c-bet columns', () => {
    const html = renderGuide(lang, source, '0.1.0');
    assert.ok(html.includes('id="stat-postflop-cbet"'));
    for (const street of ['flop', 'turn', 'river']) assert.ok(html.includes('href="' + prefix + '/cbet-' + street + '"'));
    const detail = routes.get(prefix + '/cbet-flop')!(template);
    for (const effect of ['case', 'miss', 'excluded']) assert.ok(detail.includes('data-effect="' + effect + '"'));
    assert.ok(detail.includes('id="prompt"'));
  });
}
