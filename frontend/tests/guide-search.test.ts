import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderGuide } from '../landing/docs/guide';
import { createSearch } from '../landing/docs/search';
import { DEFINED_STATS } from '../src/lib/statistics/definitions';
import { findStats } from '../src/lib/statistics/find';

function plain(html: string) {
  return html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

// Use the actual static pages. Both the copy and heading order can change search ranking.
function searchFor(lang: 'en' | 'ru') {
  const html = renderGuide(lang, 'https://github.com/tonysafonov/mimir-poker', '0.1.0');
  const items = [];
  for (const [, id, section] of html.matchAll(/<section id="([^"]+)"[^>]*>(.*?)<\/section>/gs)) {
    const title = plain(section.match(/<h2.*?>(.*?)<\/h2>/s)![1]);
    const body = section.split('<div class="body">')[1].split('<div class="next">')[0];
    items.push({ id, title, text: plain(body) });
    for (const [, key, stat, copy] of body.matchAll(/<div><h3 id="(stat-[^"]+)">(.*?)<\/h3>(.*?)<\/div>/gs)) {
      items.push({ id: key, title: plain(stat), text: plain(copy), parentId: id });
    }
  }
  const keys = items.filter(item => item.parentId).map(item => item.id);
  assert.deepEqual(keys.sort(), DEFINED_STATS.map(key => 'stat-' + key.replace(/[._]/g, '-')).sort());
  return createSearch(items, lang);
}

const expectations: Record<string, string[]> = {
  cbet: ['конбет', 'кбет', 'контбет', 'сбет', 'cbet', 'C-BET', 'сbet', 'c bet', 'cb', 'c‑bet',
    'continuation bet', 'продолженная ставка', 'контбт', 'конбте', 'что такое конбет на флопе', 'кбет на тёрне'],
  'stat-postflop-fold-to-cbet': ['fcb', 'fold to cbet turn', 'фолд на конбет', 'фолд на контбет на флопе'],
  'stat-postflop-vs-cbet-3bet': ['фолд на контбет в 3бет поте', 'call cbet 3bet'],
  'stat-postflop-vs-cbet-raised': ['рейз контбета', 'raise cbet'],
  'missed-cbet': ['missed c-bet', 'пропущенный конбет', 'пропуск кбета'],
  'stat-summary-vpip': ['vpip', 'впип', 'как часто я добровольно вкладываю деньги в банк'],
  'stat-summary-pfr': ['пфр', 'PFR'],
  'stat-summary-bb100': ['винрейт', 'bb/100', 'win rate'],
  'stat-preflop-three-bet': ['3бет', '3b', '3-Bet', '3 bet', 'трибет'],
  'stat-preflop-three-bet-ip': ['3bet IP'],
  'stat-preflop-fold-to-3bet': ['f3b', 'fold to 3bet'],
  'stat-preflop-squeeze': ['сквиз', 'squeeze'],
  'stat-postflop-wtsd': ['как часто я дохожу до вскрытия', 'WTSD'],
  'stat-postflop-wsd': ['победа на вскрытии', 'W$SD'],
  'stat-postflop-wwsf': ['WWSF'],
  'stat-postflop-afq': ['AFq'],
  'stat-postflop-af': ['AF'],
  study: ['как часто я сдаюсь на большом блайнде', 'защита ББ'],
  review: ['как посмотреть мою последнюю сессию', 'review last session'],
  hands: ['реплеер', 'как посмотреть раздачу'],
  mcp: ['каждый раз просит код', 'как подключить кодекс', 'Claude Desktop', 'Cursor', 'сервер MCP'],
  backup: ['как восстановить базу'],
  barrels: ['третий баррель', 'third barrel'],
  prompts: ['овербет ривер', 'NL2'],
  troubleshooting: ['access_ended'],
};

for (const lang of ['en', 'ru'] as const) {
  test('guide search links poker terms and questions to the right definition in ' + lang, () => {
    const search = searchFor(lang);
    assert.ok(search('').every(hit => !hit.id.startsWith('stat-')));
    for (const [target, queries] of Object.entries(expectations)) {
      for (const query of queries) {
        const results = search(query);
        assert.equal(results[0]?.id, target, query + ' → ' + results[0]?.id);
        assert.ok(results[0].snippet);
      }
    }
    assert.deepEqual(search('zzzzzzzzzzz'), []);
    assert.deepEqual(search('constructor'), []);
    assert.deepEqual(search('8bet'), []);
    assert.ok(search('конбет')[0].snippet.includes(lang === 'ru' ? 'префлоп' : 'preflop'));
  });
}

test('the Stats grid and guide recognise the same c-bet aliases', () => {
  const expected = findStats('cbet');
  assert.ok(expected.includes('postflop.cbet.Flop'));
  for (const query of ['конбет', 'контбет', 'кбет', 'C‑Bet']) assert.deepEqual(findStats(query), expected);
});
