#!/usr/bin/env tsx
/**
 * Interface language check (src/lib/i18n/README.md).
 *
 *   tsx scripts/check-i18n.ts            missing entries, broken placeholders, raw JSX text ratchet
 *   tsx scripts/check-i18n.ts --update   lower the raw JSX text baseline
 *   tsx scripts/check-i18n.ts --area shell   only the entries a set of files is missing (agents, debugging)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ru from '../src/lib/i18n/ru';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'src');
const BASELINE = path.join(ROOT, 'scripts', 'i18n-baseline.json');

/** Not translated: see the README. */
export const SKIP = [
  'lib/i18n/', 'pages/design/', 'pages/DesignPage.tsx', 'pages/GraphPage.tsx', 'pages/StatsPage.tsx', 'pages/ComparePage.tsx',
  'pages/CashDropPage.tsx', 'pages/PopulationPage.tsx', 'pages/PlayersPage.tsx', 'pages/PlayerProfilePage.tsx',
  'pages/IdentityDetailPage.tsx', 'components/stats/', 'components/population/', 'components/DriftPanel.tsx',
  'components/LeakSummaryPanel.tsx',
];

export function sourceFiles(dir = SRC): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...sourceFiles(p));
    else if (/\.tsx?$/.test(e.name) && !e.name.endsWith('.d.ts')) out.push(p);
  }
  return out;
}

const rel = (p: string) => path.relative(SRC, p).split(path.sep).join('/');
const skipped = (p: string) => SKIP.some((s) => rel(p).startsWith(s));

const STRING = String.raw`(['"\`])((?:\\.|(?!\1)[^\\])*)\1`;
const T_CALL = new RegExp(String.raw`(?<![.\w])(?:t|tx)\(\s*${STRING}`, 'g');
const TC_CALL = new RegExp(String.raw`(?<![.\w])tc\(\s*(['"\`])((?:\\.|(?!\1)[^\\])*)\1\s*,\s*(['"\`])((?:\\.|(?!\3)[^\\])*)\3`, 'g');
const PLURAL_CALL = new RegExp(String.raw`(?<![.\w])plural\([^,()]*(?:\([^()]*\))?[^,()]*,\s*${STRING}`, 'g');

const unescape = (s: string) => s.replace(/\\(['"`\\])/g, '$1').replace(/\\n/g, '\n');

export interface Usage { key: string; file: string; dynamic: boolean }

export function usages(files: string[]): Usage[] {
  const out: Usage[] = [];
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    const file = rel(f);
    for (const m of src.matchAll(T_CALL)) out.push({ key: unescape(m[2]), file, dynamic: m[1] === '`' && m[2].includes('${') });
    for (const m of src.matchAll(TC_CALL)) out.push({ key: `${unescape(m[2])}|${unescape(m[4])}`, file, dynamic: m[4].includes('${') });
    for (const m of src.matchAll(PLURAL_CALL)) out.push({ key: `#${unescape(m[2])}`, file, dynamic: false });
  }
  return out;
}

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);

/** A translation may leave a placeholder out ("Раздач: {n}" needs no noun), never add one. */
const unknownPlaceholder = (key: string, value: string) => {
  const known = placeholders(key);
  return placeholders(value).some((p) => !known.includes(p));
};

/** A dictionary key's English text: `context|text` without its context. */
const english = (key: string) => key.slice(key.indexOf('|') + 1);

export function dictionaryProblems(): string[] {
  const problems: string[] = [];
  for (const [key, value] of Object.entries(ru)) {
    if (key.startsWith('#')) {
      if (!Array.isArray(value) || value.length !== 3) problems.push(`${key}: needs three forms`);
    } else if (typeof value !== 'string') {
      problems.push(`${key}: a text entry can't have forms`);
    } else if (unknownPlaceholder(english(key), value)) {
      problems.push(`${key}: "${value}" has a placeholder the English doesn't`);
    }
  }
  return problems;
}

export function missingEntries(files: string[]): Usage[] {
  return usages(files).filter((u) => {
    if (u.dynamic) return true;
    if (u.key in ru) return false;
    return !(u.key.includes('|') && english(u.key) in ru);
  });
}

/** JSX text of two or more letters: a text a person reads, not yet in `t`. */
const RAW_JSX = />\s*([A-Za-z][a-z]+[^<>{}=;]*)\s*</g;

export function rawTextCounts(files: string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const f of files.filter((p) => p.endsWith('.tsx'))) {
    const n = [...fs.readFileSync(f, 'utf8').matchAll(RAW_JSX)].length;
    if (n) counts[rel(f)] = n;
  }
  return counts;
}

function main() {
  const files = sourceFiles().filter((p) => !skipped(p));
  const args = process.argv.slice(2);
  const area = args.includes('--area') ? args[args.indexOf('--area') + 1] : null;
  const missing = missingEntries(area ? files.filter((f) => rel(f).includes(area)) : files);
  for (const u of missing) console.log(`${u.file}: ${u.dynamic ? 'not a literal' : 'no entry'}: ${u.key}`);
  const bad = dictionaryProblems();
  for (const p of bad) console.log(p);

  const counts = rawTextCounts(files);
  const base: Record<string, number> = fs.existsSync(BASELINE) ? JSON.parse(fs.readFileSync(BASELINE, 'utf8')) : {};
  if (args.includes('--update')) {
    fs.writeFileSync(BASELINE, `${JSON.stringify(Object.fromEntries(Object.entries(counts).sort()), null, 2)}\n`);
    console.log(`baseline: ${Object.values(counts).reduce((a, b) => a + b, 0)} raw texts`);
    return;
  }
  const grown = Object.entries(counts).filter(([f, n]) => n > (base[f] ?? 0));
  for (const [f, n] of grown) console.log(`${f}: ${n} raw JSX texts (baseline ${base[f] ?? 0}): use t()`);
  if (area) return;
  if (missing.length || bad.length || grown.length) process.exit(1);
  console.log(`i18n ok: ${Object.keys(ru).length} entries`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
