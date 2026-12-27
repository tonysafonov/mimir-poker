/** Run: cd frontend && npx tsx --test tests/statistics-export.test.ts */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exportFileName, exportScopeFields, statExportFileName, statExportPayload, type ExportScope } from '../src/lib/statistics/export.ts';
import type { CellDetail } from '../src/lib/api-general.ts';
import type { Step } from '../src/lib/reports/types.ts';

const filters = [
  { k: 'date', from: '2026-01-01', to: '2026-01-31', label: 'January' },
  { k: 'stakes', v: ['NL10'], label: 'NL10' },
] as unknown as Step[];

const scope: ExportScope = { name: 'Stats', player: { id: 7, name: 'Hero', site: 'GGPoker' }, filters };

test('a stat export carries the scope, the cell id and the stat detail', () => {
  const stat = { cell_id: 'preflop.open_raise.Total', cases: 5, opps: 6 } as unknown as CellDetail;
  const p = statExportPayload(scope, 'preflop.open_raise.Total', stat);
  assert.deepEqual(Object.keys(p), ['dashboard', 'player', 'date_range', 'filters', 'cell_id', 'stat']);
  assert.equal(p.dashboard, 'Stats');
  assert.deepEqual(p.player, { id: 7, name: 'Hero', site: 'GGPoker' });
  assert.deepEqual(p.date_range, { from: '2026-01-01', to: '2026-01-31' });
  assert.equal(p.filters.length, 2);
  assert.equal(p.stat, stat);
  assert.deepEqual(exportScopeFields({ ...scope, filters: [] }).date_range, { from: null, to: null });
});

test('stat export file name: name, stat, player; illegal characters dropped', () => {
  const name = statExportFileName({ ...scope, name: 'My/Dash' }, 'preflop.open_raise.Total');
  assert.match(name, /^MyDash, .+, Hero\.json$/);
  assert.equal(statExportFileName({ ...scope, player: { id: null, name: null, site: null } }, 'nope'), 'Stats, nope.json');
});

test('export file name', () => {
  assert.equal(exportFileName('Cash: all/time', 'Hero'), 'Cash alltime, Hero.json');
  assert.equal(exportFileName('Me', null), 'Me.json');
  assert.equal(exportFileName('???', ''), 'dashboard.json');
});
