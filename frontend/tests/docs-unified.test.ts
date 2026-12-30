import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildIndex } from '../landing/docs/build-index';
import { unifiedSearch } from '../landing/docs/unified-search';
import { DOCS_URL, STATS_URL } from '../landing/i18n';
import { openStats } from '../src/lib/open-stats/catalog';

for (const lang of ['ru', 'en'] as const) {
  test('One docs index covers the guide and all calculations in ' + lang, () => {
    const index = buildIndex(lang);
    const find = unifiedSearch(index, lang);
    const docs = DOCS_URL[lang];
    assert.equal(index.guides.filter(g => !g.parentId).length, 30);
    const glossary = new Set(index.guides.map(g => g.id));
    const ids = new Set(index.stats.map(s => s.id));
    for (const stat of openStats(lang)) {
      assert.ok(ids.has(stat.slug));
      if (stat.kind !== 'reference') assert.ok(glossary.has('stat-' + stat.rowId.replace(/[._]/g, '-')));
    }
    for (const query of ['конбет', 'контбт', 'cbet', 'продолженная ставка']) {
      const results = find(query);
      assert.equal(results[0].href, docs + '#cbet');
      assert.ok(results.slice(0, 4).some(r => r.href === STATS_URL[lang] + '/cbet-flop'));
    }
    for (const [q, target] of [
      ['C01', '/stats/cbet-flop'], ['RC01', '/stats/reports-cbet-flop'], ['3бет BTN', '/stats/3bet-btn'],
      ['how is flop cbet calculated', '/stats/cbet-flop'], ['расчёт контбета на флопе', '/stats/cbet-flop'],
      ['vpip', '#stat-summary-vpip'], ['формула VPIP', '/stats/vpip'], ['рфи', '/stats/reports-raise-first-in'],
      ['как загрузить руки', '#import'], ['первая тренировка', '#practice'], ['MCP', '#mcp'],
      ['third barrel', '#barrels'], ['Open Stats', '/stats'], ['донк', '#stat-postflop-donk'],
    ]) assert.equal(find(q)[0]?.href, docs + target, q);
    assert.deepEqual(find('qzxqzxqzx'), []);
  });
}
