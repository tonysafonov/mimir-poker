// Renders the SVG mini mark to PNG sizes (favicons). Called by make_assets.py:
//   node frontend/scripts/brand/render-mark.mjs <mark.svg> <size>:<out.png> ...
import { readFileSync, writeFileSync } from 'node:fs';
import { Resvg } from '@resvg/resvg-js';

const [svgPath, ...targets] = process.argv.slice(2);
const svg = readFileSync(svgPath, 'utf8');
for (const t of targets) {
  const i = t.indexOf(':');
  const size = Number(t.slice(0, i));
  const out = t.slice(i + 1);
  const png = new Resvg(svg, { fitTo: { mode: 'width', value: size } }).render().asPng();
  writeFileSync(out, png);
}
