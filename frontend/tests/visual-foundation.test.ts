import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8');
const foundation = read('../src/foundation.css');
const app = read('../src/index.css');
const guide = read('../landing/docs/guide.css');

test('the app and offline guide resolve the same local typeface and shared tokens', () => {
  const defined = new Set([...foundation.matchAll(/(--mimir-[\w-]+):/g)].map(m => m[1]));
  for (const sheet of [app, guide]) {
    assert.match(sheet, /@import ['"][^'"]*foundation\.css['"]/);
    assert.match(sheet, /var\(--mimir-sans\)/);
    for (const [, token] of sheet.matchAll(/var\((--mimir-[\w-]+)/g)) {
      assert.ok(defined.has(token), token);
    }
  }
  assert.match(foundation, /Geist-Variable\.woff2/);
  assert.doesNotMatch(foundation, /https?:/);
});

test('the session label and result fit the existing 16 and 28 pixel line boxes', () => {
  assert.match(foundation, /--mimir-caption: 400 \.75rem\/1rem /);
  assert.match(foundation, /--mimir-result: 600 1\.25rem\/1\.75rem /);
  assert.match(foundation, /--mimir-row: 400 var\(--mimir-small\)\/1\.125rem /);
});
