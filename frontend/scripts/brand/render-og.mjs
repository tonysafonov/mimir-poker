// Renders the landing's Open Graph cards from og-card.html with headless Chrome:
//   node frontend/scripts/brand/render-og.mjs
// Writes frontend/landing/public/og.png (English) and og-ru.png (Russian), 1200x630.
// CHROME overrides the browser path (default: Google Chrome on macOS, else google-chrome on PATH).
// With ImageMagick (`magick`) on PATH the PNGs are quantized to 256 colours (~150 KB instead of ~440 KB).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, '../../landing/public');
const mac = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const chrome = process.env.CHROME ?? (existsSync(mac) ? mac : 'google-chrome');
const card = pathToFileURL(path.join(here, 'og-card.html')).href;

for (const [lang, file, size] of [
  ['en', 'og.png', '1200,630'],
  ['ru', 'og-ru.png', '1200,630'],
  ['github', '../../../docs/brand/github-social-preview.png', '1280,640'],
]) {
  const profile = mkdtempSync(path.join(tmpdir(), 'og-chrome-'));
  try {
    execFileSync(chrome, [
      '--headless=new', '--disable-gpu', '--hide-scrollbars', '--allow-file-access-from-files',
      `--user-data-dir=${profile}`, '--force-device-scale-factor=1', `--window-size=${size}`,
      '--virtual-time-budget=3000', `--screenshot=${path.join(out, file)}`, `${card}?lang=${lang}`,
    ], { stdio: 'ignore' });
  } finally {
    rmSync(profile, { recursive: true, force: true });
  }
  const png = path.join(out, file);
  try {
    execFileSync('magick', [png, '-dither', 'FloydSteinberg', '-colors', '256', `PNG8:${png}`], { stdio: 'ignore' });
  } catch {
    console.warn('magick not found: kept the full-colour PNG');
  }
  console.log(`wrote ${path.relative(process.cwd(), path.join(out, file))}`);
}
