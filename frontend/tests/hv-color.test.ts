/**
 * Hand-value category tokens: every key the backend can send has a
 * `--hv-<key>` variable (oklch) and a `--color-hv-<key>` theme entry in
 * src/index.css, and hvColor() falls back to the neutral "other" token.
 *
 * Run: cd frontend && npx tsx --test tests/hv-color.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ru from '../src/lib/i18n/ru';
import { HV_CATEGORY_LABELS, HV_KEYS, hvColor } from '../src/lib/hv-color';

const here = path.dirname(fileURLToPath(import.meta.url));
const css = fs.readFileSync(path.join(here, '../src/index.css'), 'utf8');
const backend = fs.readFileSync(path.join(here, '../../backend/app/hand_value.py'), 'utf8');

test('hvColor: token per key, neutral fallback', () => {
  assert.equal(hvColor('flush'), 'var(--hv-flush)');
  assert.equal(hvColor('top_pair'), 'var(--hv-top-pair)');
  assert.equal(hvColor('full_house_plus'), 'var(--hv-full-house-plus)');
  assert.equal(hvColor('other'), 'var(--hv-other)');
  assert.equal(hvColor('no_such_key'), 'var(--hv-other)');
  assert.equal(hvColor(null), 'var(--hv-other)');
});

test('every HV key has an oklch value and a theme colour in index.css', () => {
  for (const key of HV_KEYS) {
    const name = key.replaceAll('_', '-');
    assert.match(css, new RegExp(`--hv-${name}: oklch\\(`), `--hv-${name}`);
    assert.match(css, new RegExp(`--color-hv-${name}: var\\(--hv-${name}\\)`), `--color-hv-${name}`);
  }
});

test('backend keys, labels and Russian translations cover every strength row', () => {
  const rows = [...backend.matchAll(/\bCategory\("(\w+)", "([^"]+)", "#\w+", "\w+",\s+"([^"]+)"\)/g)];
  assert.deepEqual(rows.map(([, key]) => key), HV_KEYS.filter((key) => key !== 'other'));
  for (const [, key, label, description] of rows) {
    assert.equal(HV_CATEGORY_LABELS[key as keyof typeof HV_CATEGORY_LABELS], label);
    assert.ok(ru[label], label);
    assert.ok(ru[description], description);
  }
});
