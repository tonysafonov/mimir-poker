// The MCP host receives a single document, with no app origin or asset server.
import { build } from 'vite';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const { output } = await build({
  configFile: false, publicDir: false,
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': resolve('src') } },
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  build: {
    write: false, cssCodeSplit: false, assetsInlineLimit: 100000,
    rollupOptions: {
      input: resolve('src/mcp/ReplayApp.tsx'),
      output: { format: 'iife', inlineDynamicImports: true },
    },
  },
});
const js = output.find(item => item.type === 'chunk').code;
const css = output.find(item => item.fileName.endsWith('.css')).source;
const html = `<!doctype html><html class="dark"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:; img-src data:">
<style>${css}</style></head><body><div id="root"></div>
<script>${js.replace(/<\/script/gi, '<\\/script')}</script></body></html>`;
await mkdir('dist', { recursive: true });
await writeFile('dist/mcp-replay.html', html);
