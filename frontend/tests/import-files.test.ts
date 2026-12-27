import { test } from 'node:test';
import assert from 'node:assert/strict';

import { IMPORT_FILE_ACCEPT, isImportFile } from '../src/lib/import/files.ts';

test('upload sends hand histories and zips, any case; no XML (iPoker is no longer read)', () => {
  for (const name of ['hands.txt', 'all.zip', 'HH.TXT', 'ALL.ZIP']) {
    assert.equal(isImportFile(name), true, name);
  }
  for (const name of ['session.xml', 'Session.XML', 'summary.ots', 'notes.csv', 'txt', 'archive.zip.part']) {
    assert.equal(isImportFile(name), false, name);
  }
  assert.equal(IMPORT_FILE_ACCEPT, '.txt,.zip');
});
