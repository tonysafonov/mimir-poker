import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { renderGuide } from '../landing/docs/guide';
import { DOCS_URL, type Lang } from '../landing/i18n';

const revision = '1'.repeat(40);
const source = 'https://github.com/tonysafonov/mimir-poker/tree/' + revision;
const guide = (lang: Lang) => renderGuide(lang, source, '0.1.0');
const anchors = (html: string) => [...html.matchAll(/<section id="([^"]+)"/g)].map(match => match[1]);

test('both static guides have the same stable destinations, including the desktop connection link', () => {
  const english = guide('en');
  const russian = guide('ru');
  const ids = anchors(english);
  assert.deepEqual(anchors(russian), ids);
  assert.equal(ids.length, new Set(ids).size);
  for (const id of ['install', 'import', 'stats', 'practice', 'mcp', 'approval', 'backup']) assert.ok(ids.includes(id));
  for (const html of [english, russian]) {
    for (const [, target] of html.matchAll(/href="#([^"]+)"/g)) assert.ok(html.includes('id="' + target + '"'), target);
    for (const id of ids) assert.ok(html.includes('href="#' + id + '"'), id);
    assert.match(html, /90\/150 · 60%/);
    assert.match(html, /Claude Desktop/);
    assert.match(html, /Claude Code/);
    assert.match(html, /Mimir MCP 2\.0/);
    assert.match(html, /mcp_disabled/);
    assert.match(html, /Cursor/);
    assert.doesNotMatch(html, /approval_required|Connect and trust|Подключить и доверять/);
    assert.match(html, /data_changed/);
    assert.match(html, /session_type/);
    assert.doesNotMatch(html, /list_studies|describe_workspace|open_study|prepare_exercise|compare_stat|explain_cell/);
    assert.ok(html.includes('/blob/' + revision + '/docs/specs/STUDY-API.md'));
  }
  assert.match(english, /MCP server/);
  assert.match(russian, /Сервер MCP/);
});

test('both JSON Lines examples use the current read-only MCP tools and request format', () => {
  const tools: { name: string }[] = JSON.parse(readFileSync(new URL('../../backend/app/platform/tools.json', import.meta.url), 'utf8'));
  for (const lang of ['en', 'ru'] as const) {
    const example = guide(lang).split('id="developers"')[1].match(/<pre><code>(.*?)<\/code><\/pre>/s)?.[1];
    assert.ok(example);
    const requests = example.replaceAll('&quot;', '"').split('\n').map(line => JSON.parse(line));
    assert.deepEqual(requests.map(request => request.method).sort(), tools.map(tool => tool.name).sort());
    assert.deepEqual(requests, [
      { v: 2, id: 1, method: 'connect', params: {} },
      { v: 2, id: 2, method: 'describe', params: { table: 'hands' } },
      { v: 2, id: 3, method: 'query', params: { sql: 'SELECT hand_id, action_index FROM decisions WHERE is_hero LIMIT 1' } },
      { v: 2, id: 4, method: 'show', params: { hand_id: 'EXAMPLE', before_action: 8, mode: 'quiz' } },
    ]);
  }
});

test('Vercel serves each language from its own indexed landing entry', () => {
  const { rewrites } = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
  for (const [lang, route] of Object.entries(DOCS_URL)) {
    const entry = rewrites.find((rule: { source: string }) => rule.source === route);
    const html = readFileSync(new URL('../landing' + entry.destination, import.meta.url), 'utf8');
    assert.ok(html.includes('lang="' + lang + '"'));
    assert.ok(html.includes('rel="canonical" href="https://mimirpoker.com' + route + '"'));
    assert.ok(html.includes('<!--guide-->'));
  }
});
