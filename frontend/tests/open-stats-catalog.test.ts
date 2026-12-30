import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { GENERAL_CELL_IDS } from '../src/lib/h2n-layout';
import { openStat, openStats } from '../src/lib/open-stats/catalog';
import registry from '../src/lib/open-stats/registry.json';

test('Open Stats covers registered measurements in both languages and links to working sources', () => {
  const english = openStats('en');
  const russian = openStats('ru');
  assert.deepEqual(english.map(s => [s.id, s.slug, s.auditId]), russian.map(s => [s.id, s.slug, s.auditId]));
  const ids = new Set(english.map(s => s.id));
  assert.equal(ids.size, english.length);
  assert.equal(new Set(english.map(s => s.slug)).size, english.length);
  assert.deepEqual(new Set(Object.keys(registry.cells)), new Set(GENERAL_CELL_IDS));
  for (const group of ['reports', 'next', 'faced'] as const) {
    for (const key of Object.keys(registry[group])) assert.ok(ids.has(group + '.' + key), key);
  }
  const live = new Set([...GENERAL_CELL_IDS, ...Object.keys(registry.quick)]);
  for (const id of live) assert.equal(openStat(id, 'en').auditId, id);
  for (const stat of [...english, ...russian]) {
    if (stat.auditId) assert.ok(live.has(stat.auditId));
    assert.ok(stat.title && stat.sample && stat.description && stat.formula && stat.examples.length, stat.id);
    assert.ok(stat.prompt.includes('describe') && stat.prompt.includes('query'), stat.id);
    for (const target of stat.related) assert.ok(target !== stat.id && ids.has(target), target);
    for (const path of [stat.code, stat.test]) assert.ok(existsSync(new URL('../../' + path, import.meta.url)), path);
    assert.equal(stat.version, registry.version);
    assert.match(stat.slug, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
  }
});

test('binary decisions expose verified hands in case, missed opportunity and exclusion order', () => {
  for (const [id, source] of Object.entries({ ...registry.cells, ...registry.quick })) {
    if (!('examples' in source)) continue;
    for (const lang of ['ru', 'en'] as const) {
      const row = openStat(id, lang);
      assert.deepEqual(row.rules, source.rules);
      assert.deepEqual(row.examples.map(ex => ex.effect), ['case', 'miss', 'excluded']);
      assert.ok(row.numerator && row.denominator, id);
      assert.ok(row.examples.every(ex => ex.steps.length > 1 && ex.explanation), id);
    }
  }
});

test('a flop C-Bet and report C-Bet keep separate denominators and link to each other', () => {
  const cell = openStat('postflop.cbet.Flop', 'ru');
  const report = openStat('reports.cbet_flop', 'ru');
  assert.equal(cell.slug, 'cbet-flop');
  assert.deepEqual(cell.rules, ['C01']);
  assert.deepEqual(report.rules, ['RC01']);
  assert.equal(cell.compareId, report.id);
  assert.equal(report.compareId, cell.id);
  assert.ok(cell.related.includes(report.id) && report.related.includes(cell.id));
  assert.match(cell.examples[2].explanation, /поставил первым/);
  assert.ok(report.examples[0].steps.some(step => step.includes('рейз до 9')));
  assert.match(openStat('preflop.three_bet.BTN', 'en').numerator, /Direct/);
  assert.match(openStat('preflop.three_bet.Total', 'en').numerator, /squeezes/);
  assert.match(openStat('reports.rake', 'en').description, /jackpot/);
  assert.equal(openStat('field.pooled_rate', 'ru').auditId, undefined);
});
