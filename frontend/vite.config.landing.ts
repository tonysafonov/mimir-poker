import { defineConfig, type Connect, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'path'
import { existsSync, readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { bundledPackages } from './scripts/bundled-packages'
import { buildIndex } from './landing/docs/build-index'
import { statsPages } from './landing/stats/pages'
import { renderGuide } from './landing/docs/guide'
import { REPO_URL } from './src/lib/electron'

const rootPkg = JSON.parse(readFileSync(path.resolve(__dirname, '../package.json'), 'utf-8'))

function sourceUrl() {
  let revision = process.env.VERCEL_GIT_COMMIT_SHA
  // Archives can be unpacked inside an unrelated repository. Never use its HEAD.
  if (!revision && existsSync(path.resolve(__dirname, '../.git'))) {
    const git = spawnSync('git', ['rev-parse', '--verify', 'HEAD'], { cwd: __dirname, encoding: 'utf8' })
    if (git.status === 0) revision = git.stdout.trim()
  }
  if (!revision && !process.env.VERCEL && !process.env.VERCEL_ENV) {
    console.warn(`Local preview only. Unknown source revision. Links point to ${REPO_URL}. Do not deploy this build.`)
    return REPO_URL
  }
  if (!revision || !/^[0-9a-f]{40}$/i.test(revision)) throw new Error('Missing or invalid landing source revision')
  return `${REPO_URL}/tree/${revision}`
}

// Keep local routes identical to Vercel. Render the entire guide into each HTML
// entry so anchors, browser search and the instructions work without JavaScript.
const pages = new Map([['/ru', '/ru.html'], ['/docs', '/docs.html'], ['/ru/docs', '/docs-ru.html']])

function landingPages(source: string): Plugin {
  const stats = statsPages(source, rootPkg.version)
  const indexes = new Map([['/docs/search-index.json', JSON.stringify(buildIndex('en'))],
    ['/ru/docs/search-index.json', JSON.stringify(buildIndex('ru'))]])
  const route = (preview: boolean): Connect.NextHandleFunction => (req, res, next) => {
    const url = req.url ?? ''
    const pathname = url.split('?')[0]
    const key = pathname.replace(/\/$/, '')
    const index = indexes.get(key)
    if (index && !preview) {
      res.setHeader('Content-Type', 'application/json; charset=utf-8')
      res.end(index)
      return
    }
    const old = key.match(/^\/(ru\/)?stats(?:\/([a-z0-9-]+))?$/)
    if (old) {
      res.writeHead(308, { Location: '/' + (old[1] ?? '') + 'docs/stats' + (old[2] ? '/' + old[2] : '') + url.slice(pathname.length) })
      res.end()
      return
    }
    const page = pages.get(key)
    if (page) req.url = page + url.slice(pathname.length)
    else if (stats.has(key)) req.url = (preview ? key + '.html' : '/stats.html') + url.slice(pathname.length)
    else if (/^\/(?:ru\/)?docs\/stats\/[^.]+$/.test(key)) {
      res.statusCode = 404
      res.end('Not found')
      return
    }
    next()
  }
  return {
    name: 'landing-pages',
    configureServer(server) {
      server.middlewares.use(route(false))
    },
    configurePreviewServer(server) {
      server.middlewares.use(route(true))
    },
    // Bundle styles and scripts once, then reuse their hashed paths on every static page.
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        const entry = bundle['stats.html']
        if (entry?.type !== 'asset' || typeof entry.source !== 'string') this.error('Missing stats template')
        const template = entry.source
        for (const [route, data] of indexes) {
          this.emitFile({ type: 'asset', fileName: route.slice(1), source: data })
        }
        for (const [route, render] of stats) {
          this.emitFile({ type: 'asset', fileName: route.slice(1) + '.html', source: render(template) })
        }
        delete bundle['stats.html']
      },
    },
    transformIndexHtml(html, { filename, server, originalUrl }) {
      if (server && html.includes('<!--stats-body-->')) {
        const key = originalUrl?.split('?')[0].replace(/\/$/, '') ?? ''
        return (stats.get(key) ?? stats.get('/docs/stats')!)(html)
      }
      if (!html.includes('<!--guide-->')) return
      const lang = filename.endsWith('docs-ru.html') ? 'ru' : 'en'
      return html.replace('<!--guide-->', () => renderGuide(lang, source, rootPkg.version))
    },
  }
}

export default defineConfig(({ command }) => {
  const source = command === 'build' ? sourceUrl() : REPO_URL
  return {
    root: path.resolve(__dirname, 'landing'),
    base: '/',
    server: { proxy: process.env.MIMIR_DEMO_TARGET ? { '/api/demo': process.env.MIMIR_DEMO_TARGET } : undefined },
    define: {
      __DEMO_API__: Boolean(process.env.MIMIR_DEMO_TARGET || process.env.MIMIR_LIVE_DEMO === '1'),
      __APP_VERSION__: JSON.stringify(rootPkg.version),
      __LANDING_SOURCE__: JSON.stringify(source),
    },
    plugins: [landingPages(source), react(), tailwindcss(), bundledPackages(source)],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
      },
    },
    build: {
      outDir: path.resolve(__dirname, 'dist-landing'),
      emptyOutDir: true,
      rollupOptions: {
        // The landing in English and Russian, and the live demo it embeds (the real app on recorded responses)
        input: {
          main: path.resolve(__dirname, 'landing/index.html'),
          ru: path.resolve(__dirname, 'landing/ru.html'),
          docs: path.resolve(__dirname, 'landing/docs.html'),
          stats: path.resolve(__dirname, 'landing/stats.html'),
          docsRu: path.resolve(__dirname, 'landing/docs-ru.html'),
          demo: path.resolve(__dirname, 'landing/demo.html'),
        },
      },
    },
  }
})
