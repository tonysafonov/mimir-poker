import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  choiceSource, findPastImport, folderNameOf, IMPORT_TABS, isImportTab, loadPastImports, PAST_IMPORTS_KEY, PAST_IMPORTS_MAX,
  pastImportNote, pickFiles, recordPastImport, resultView, savePastImports, sourceKey, startButton, startLabel,
  type ImportChoice, type PastImport,
} from '../src/lib/import/dialog';

const f = (name: string, size = 100, webkitRelativePath = '') => ({ name, size, webkitRelativePath });

test('the supported sources, in order', () => {
  assert.deepEqual(IMPORT_TABS.map((x) => x.id), ['files', 'folder', 'h2n']);
  assert.equal(isImportTab('tracker'), false);
  assert.equal(isImportTab('h2n'), true);
  assert.equal(isImportTab('database'), false);
});

test('pickFiles keeps .txt and .zip, counts the rest, names a picked folder', () => {
  const p = pickFiles([f('a.txt', 10), f('b.ZIP', 20), f('notes.csv', 5), f('session.xml', 5)]);
  assert.equal(p.files.length, 2);
  assert.equal(p.skipped, 2);
  assert.equal(p.bytes, 30);
  assert.equal(p.folder, null);
  const d = pickFiles([f('x.txt', 1, 'Downloads/GG/x.txt'), f('y.zip', 1, 'Downloads/y.zip')]);
  assert.equal(d.folder, 'Downloads');
  assert.equal(pickFiles([]).files.length, 0);
});

test('the start button says what it imports', () => {
  assert.equal(startLabel(null), 'Import');
  assert.equal(startLabel({ kind: 'files', picked: pickFiles([f('a.txt'), f('b.txt'), f('c.zip')]) }), 'Import 3 files');
  assert.equal(startLabel({ kind: 'files', picked: pickFiles([f('a.txt')]) }), 'Import 1 file');
  assert.equal(startLabel({ kind: 'files', picked: pickFiles([f('a.txt', 1, 'Downloads/a.txt')]) }), 'Import 1 file from Downloads');
  assert.equal(startLabel({ kind: 'h2n', path: '/x/Mimir', name: 'Mimir', hands: 102535 }), 'Import Mimir (102,535 hands)');
  assert.equal(startLabel({ kind: 'h2n', path: '/x/Mimir', name: 'Mimir', hands: null }), 'Import Mimir');
});

test('the start button: busy first, then nothing picked, then the date range', () => {
  const files: ImportChoice = { kind: 'files', picked: pickFiles([f('a.txt')]) };
  const base = { busyReason: 'busy', validRange: true };
  assert.deepEqual(startButton({ ...base, tab: 'files', choice: files, busy: true }), { label: 'Import 1 file', disabled: true, reason: 'busy' });
  assert.equal(startButton({ ...base, tab: 'files', choice: null, busy: false }).reason, 'Choose or drop files first');
  assert.equal(startButton({ ...base, tab: 'folder', choice: null, busy: false }).reason, 'Choose a folder first');
  assert.equal(startButton({ ...base, tab: 'h2n', choice: null, busy: false }).reason, 'Pick a database first');
  const none: ImportChoice = { kind: 'files', picked: pickFiles([f('notes.csv', 1, 'Docs/notes.csv')]) };
  assert.equal(startButton({ ...base, tab: 'folder', choice: none, busy: false }).disabled, true);
  assert.equal(startButton({ ...base, validRange: false, tab: 'files', choice: files, busy: false }).reason, 'The start date is after the end date.');
  assert.deepEqual(startButton({ ...base, tab: 'files', choice: files, busy: false }), { label: 'Import 1 file', disabled: false, reason: null });
});

test('choiceSource gives the request the context already runs', () => {
  assert.deepEqual(choiceSource({ kind: 'h2n', path: '/p/Mimir', name: 'Mimir', hands: 3 }), { kind: 'h2n', path: '/p/Mimir', name: 'Mimir' });
  assert.equal(folderNameOf('C:\\Users\\me\\H2N\\Main\\'), 'Main');
  assert.equal(folderNameOf(' /a/b '), 'b');
});

test('resultView: completed, nothing new, cancelled, failed', () => {
  const done = resultView({ imported: 1200, duplicates: 3, summary_duplicates: 1, errors: 0, error_details: [], tournament_hands: 5, summaries: 2 }, null);
  assert.equal(done.tone, 'success');
  assert.equal(done.title, 'Import completed');
  assert.deepEqual(done.rows, [
    { label: 'New hands', value: '1,200' },
    { label: 'Duplicates', value: '4' },
    { label: 'Tournament summaries', value: '2' },
  ]);
  assert.equal(done.notes.length, 1);

  const same = resultView({ imported: 0, duplicates: 500, errors: 2, error_details: [] }, null);
  assert.equal(same.title, 'No new hands');
  assert.deepEqual(same.rows.map((r) => r.label), ['New hands', 'Duplicates', 'Errors']);

  const stop = resultView({ imported: 10, duplicates: 0, errors: 0, error_details: [], cancelled: true, out_of_range: 4 }, null);
  assert.equal(stop.title, 'Import cancelled');
  assert.equal(stop.tone, 'info');
  assert.equal(stop.rows.at(-1)?.label, 'Outside the date range');
  assert.equal(stop.notes[0], 'Hands imported before the stop stay.');

  assert.deepEqual(resultView(null, 'disk full'), { tone: 'error', title: 'Import failed', rows: [], notes: ['disk full'] });
  assert.deepEqual(resultView(null, null).notes, ['Unknown error']);
});

test('earlier database imports: keyed per source and workspace, files not remembered', () => {
  assert.equal(sourceKey({ kind: 'files', files: [] }), null);
  assert.equal(sourceKey({ kind: 'h2n', path: ' /h2n/Mimir ', name: 'Mimir' }), 'h2n:/h2n/Mimir');

  const a: PastImport = { key: 'h2n:/a', workspaceId: 1, at: '2026-11-01T10:00:00Z', imported: 100 };
  const b: PastImport = { key: 'h2n:/a', workspaceId: 2, at: '2026-11-02T10:00:00Z', imported: 5 };
  let list = recordPastImport(recordPastImport([], a), b);
  assert.equal(list.length, 2);
  list = recordPastImport(list, { ...a, at: '2026-11-03T10:00:00Z' });
  assert.equal(list.length, 2);
  assert.equal(list[0].at, '2026-11-03T10:00:00Z');

  assert.equal(findPastImport(list, 'h2n:/a', 1, 10)?.at, '2026-11-03T10:00:00Z');
  assert.equal(findPastImport(list, 'h2n:/a', 1, 0), null, 'an empty workspace has nothing from it');
  assert.equal(findPastImport(list, 'h2n:/b', 1, 10), null);
  assert.equal(findPastImport(list, null, 1, 10), null);

  let many: PastImport[] = [];
  for (let i = 0; i < PAST_IMPORTS_MAX + 5; i++) many = recordPastImport(many, { ...a, key: `k${i}` });
  assert.equal(many.length, PAST_IMPORTS_MAX);
  assert.equal(many[0].key, `k${PAST_IMPORTS_MAX + 4}`);
});

test('the imported-before line says the count only when there was one', () => {
  const p: PastImport = { key: 'h2n:/a', workspaceId: 1, at: '2026-10-01T12:00:00Z', imported: 102535 };
  assert.equal(pastImportNote(p, 'My Game', 'Oct 1, 2026'), 'Imported into My Game on Oct 1, 2026: 102,535 new hands. Hands already stored are skipped as duplicates.');
  assert.equal(pastImportNote({ ...p, imported: 0 }, 'My Game', 'Oct 1, 2026'), 'Imported into My Game on Oct 1, 2026. Hands already stored are skipped as duplicates.');
});

test('earlier imports survive a reload and ignore junk', () => {
  const store = new Map<string, string>();
  const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
  const a: PastImport = { key: 'h2n:/a', workspaceId: 1, at: '2026-11-01T10:00:00Z', imported: 100 };
  const legacy = { ...a, key: 'pt4:localhost::db' };
  savePastImports(storage, [legacy]);
  savePastImports(storage, recordPastImport(loadPastImports(storage), a));
  assert.deepEqual(loadPastImports(storage), [a, legacy]);
  store.set(PAST_IMPORTS_KEY, '{"x":1}');
  assert.deepEqual(loadPastImports(storage), []);
  store.set(PAST_IMPORTS_KEY, '[{"key":1},' + JSON.stringify(a) + ']');
  assert.deepEqual(loadPastImports(storage), [a]);
  store.set(PAST_IMPORTS_KEY, 'not json');
  assert.deepEqual(loadPastImports(storage), []);
  assert.deepEqual(loadPastImports(null), []);
});
