import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'path'
import { readFileSync } from 'fs'
import { bundledPackages } from './scripts/bundled-packages'

/** [chunk, module path pattern]: first match wins. */
const VENDOR_CHUNKS: [string, RegExp][] = [
  ['charts', /\/node_modules\/(recharts|d3-[^/]+|victory-vendor|@reduxjs|redux|react-redux|immer|reselect|decimal\.js-light|eventemitter3|internmap|es-toolkit)\//],
  ['tanstack-query', /\/node_modules\/@tanstack\/(query-core|react-query)\//],
  ['tanstack-grid', /\/node_modules\/@tanstack\//], // table + virtual: the data grids only
  ['dates', /\/node_modules\/(date-fns|react-day-picker|@date-fns)\//],
  // Shared with the app shell: kept out of 'charts' (Rollup would otherwise move them into it)
  // Primitives only some screens use (select, slider, scroll-area, radio-group) are left out, so Rollup
  // places them with the screens that import them instead of in the eager shell chunk. The `radix-ui`
  // umbrella package is left out too: pinned to 'ui' it would drag its re-exports of all of them along.
  ['ui', /\/node_modules\/(@radix-ui\/(?!react-(?:select|slider|scroll-area|radio-group)\/)|@floating-ui|clsx|tailwind-merge|class-variance-authority)/],
  ['react', /\/node_modules\/(react|react-dom|scheduler|react-router|react-router-dom|cookie|set-cookie-parser|use-sync-external-store)\//],
];

/**
 * Preloads the UI font. It is only referenced from the CSS, so the browser finds it after the
 * stylesheet is parsed and the first text paints in the fallback font. The hashed file name is
 * known only at build time, hence a plugin.
 */
function preloadUiFont(): Plugin {
  return {
    name: 'ohm-preload-ui-font',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(_html, ctx) {
        const font = Object.keys(ctx.bundle ?? {}).find((f) => /(^|\/)Geist-Variable-[^/]*\.woff2$/.test(f))
        if (!font) return []
        return [{
          tag: 'link',
          attrs: { rel: 'preload', as: 'font', type: 'font/woff2', crossorigin: '', href: `/${font}` },
          injectTo: 'head-prepend',
        }]
      },
    },
  }
}

const rootPkg = JSON.parse(readFileSync(path.resolve(__dirname, '../package.json'), 'utf-8'))

const worktreePort = process.env.OHM_WORKTREE_API_PORT
if (worktreePort !== undefined && !/^[1-9][0-9]{4}$/.test(worktreePort)) {
  throw new Error('Invalid worktree API port')
}

export default defineConfig({
  // Absolute base everywhere: the packaged app is served from the app://ohm/ root (Electron), and
  // relative asset paths break on nested routes (/extras/stats/vpip reloads to a blank page)
  base: '/',
  define: {
    __APP_VERSION__: JSON.stringify(rootPkg.version),
  },
  plugins: [react(), tailwindcss(), preloadUiFont(), bundledPackages()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  build: {
    rollupOptions: {
      output: {
        // Vendor groups as their own chunks (08/F11): the screens are lazy routes (App.tsx), and
        // the charting stack only loads with the first screen that draws a chart
        manualChunks(id) {
          if (!id.includes('/node_modules/')) return undefined;
          return VENDOR_CHUNKS.find(([, pattern]) => pattern.test(id))?.[0];
        },
      },
    },
  },
  server: {
    proxy: {
      '^/(api(/|$)|docs(/|$)|openapi[.]json$|redoc$)': {
        target: `http://127.0.0.1:${worktreePort ?? '4243'}`,
        // Preserve Host for the backend's same-origin check on custom preview ports.
        changeOrigin: worktreePort === undefined,
        headers: process.env.OHM_SESSION_TOKEN ? { 'X-OHM-Session': process.env.OHM_SESSION_TOKEN } : {},
      },
    },
  },
})
