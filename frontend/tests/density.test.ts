/**
 * Density tokens read in JS (src/lib/density.ts) agree with src/index.css.
 * Run: cd frontend && npx tsx --test tests/density.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DENSITY_FALLBACK_PX, parsePx, readDensityPx, type DensityToken } from '../src/lib/density';

const css = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../src/index.css'), 'utf8');

function rootPx(token: string): number | null {
  const m = new RegExp(`^\\s*${token}:\\s*(\\d+(?:\\.\\d+)?)px;`, 'm').exec(css);
  return m ? Number(m[1]) : null;
}

test('fallbacks equal the :root values in index.css (one source of truth)', () => {
  for (const [token, px] of Object.entries(DENSITY_FALLBACK_PX)) {
    assert.equal(rootPx(token), px, token);
  }
});

test('density targets (DENSITY-PLAN): controls 28, tabs 28, report row 32, hand row 32, dense 26, card 16x22', () => {
  const want: Record<string, number> = {
    '--control-h': 28,
    '--tab-h': 28,
    '--row-menu': 28,
    '--row-report': 32,
    '--row-hand': 32,
    '--row-dense': 26,
    '--gutter': 16,
    '--block-gap': 12,
    '--cell-x': 12,
    '--card-tile-h': 22,
    '--card-tile-w': 16,
  };
  for (const [token, px] of Object.entries(want)) assert.equal(rootPx(token), px, token);
  // a hand row holds a card tile with room above and below
  assert.ok(rootPx('--row-hand')! >= rootPx('--card-tile-h')! + 8);
});

test('parsePx', () => {
  assert.equal(parsePx('32px', 1), 32);
  assert.equal(parsePx(' 26px ', 1), 26);
  assert.equal(parsePx('30', 1), 30);
  assert.equal(parsePx('22.5px', 1), 22.5);
  assert.equal(parsePx('', 7), 7);
  assert.equal(parsePx(null, 7), 7);
  assert.equal(parsePx('2rem', 7), 7);
  assert.equal(parsePx('0px', 7), 7);
  assert.equal(parsePx('var(--x)', 7), 7);
});

test('readDensityPx without a DOM returns the fallback', () => {
  for (const token of Object.keys(DENSITY_FALLBACK_PX) as DensityToken[]) {
    assert.equal(readDensityPx(token), DENSITY_FALLBACK_PX[token]);
  }
});
