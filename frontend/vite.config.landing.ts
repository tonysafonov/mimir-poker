import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'path'
import { existsSync, readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { bundledPackages } from './scripts/bundled-packages'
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
  return {
    name: 'landing-pages',
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        const url = req.url ?? ''
        const pathname = url.split('?')[0]
        const page = pages.get(pathname.replace(/\/$/, ''))
        if (page) req.url = page + url.slice(pathname.length)
        next()
      })
    },
    transformIndexHtml(html, { filename }) {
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
    define: {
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
          docsRu: path.resolve(__dirname, 'landing/docs-ru.html'),
          demo: path.resolve(__dirname, 'landing/demo.html'),
        },
      },
    },
  }
})
