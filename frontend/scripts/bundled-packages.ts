import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Plugin } from 'vite'

const frontend = fileURLToPath(new URL('../', import.meta.url))
const root = path.dirname(path.resolve(frontend))
const fallback = path.join(root, 'scripts/licenses')
const ofl = path.join(frontend, 'src/assets/fonts/OFL.txt')

function read(file: string): string {
  const text = readFileSync(file, 'utf8')
  if (!text.trim()) throw new Error(`Empty notice: ${file}`)
  return text
}

/** Use the innermost installed package, including scopes and nested copies. */
export function packageRoot(id: string): string | null {
  const file = id.replace(/^\0/, '').split('?')[0].replace(/\\/g, '/')
  const at = file.lastIndexOf('/node_modules/')
  if (at < 0) return null
  const rest = file.slice(at + '/node_modules/'.length).split('/')
  return file.slice(0, at + '/node_modules/'.length) + rest.slice(0, rest[0].startsWith('@') ? 2 : 1).join('/')
}

type Notice = { name: string, version?: string, license: string, source: string, texts: [string, string][] }

export function packageNotice(dir: string): Notice {
  const { name, version, license } = JSON.parse(read(path.join(dir, 'package.json')))
  const texts: Notice['texts'] = readdirSync(dir, { withFileTypes: true })
    .filter(f => f.isFile() && /^(licen[cs]e|copying|notice|copyright(?:notice)?)([._-].*)?$/i.test(f.name))
    .map(f => f.name).sort().map(file => [file, read(path.join(dir, file))])
  if (!texts.length && name === 'react-remove-scroll-bar' && version === '2.3.8') {
    texts.push(['LICENSE', read(path.join(fallback, 'react-remove-scroll-bar.txt'))])
  }
  if (!texts.length) throw new Error(`No license text for ${name}@${version}`)
  const terms = name === 'lucide-react' ? 'ISC and MIT (Feather portions)' : license
  return { name, version, license: typeof terms === 'string' ? terms : 'see text',
    source: `https://www.npmjs.com/package/${name}/v/${version}`, texts }
}

export function interfaceNotices(packages: string[]): Notice[] {
  return [
    ...packages.map(dir => packageNotice(path.resolve(frontend, dir))),
    { name: 'shadcn/ui (adapted components and CSS)', license: 'MIT', source: 'https://github.com/shadcn-ui/ui',
      texts: [['LICENSE.md', read(path.join(fallback, 'shadcn-ui.txt'))]] },
    { name: 'Geist and Geist Mono', license: 'OFL-1.1', source: 'https://github.com/vercel/geist-font',
      texts: [['OFL.txt', read(ofl)]] },
  ]
}

export function landingFiles(entries: Notice[], source: string): Record<string, string> {
  const body = entries.map(({ name, version, source, license, texts }) => [
    '='.repeat(78), [name, version].filter(Boolean).join(' '), license, source,
    ...texts.map(([file, text]) => `\n[${file}]\n${text.trim()}\n`),
  ].join('\n'))
  return {
    'LICENSE.txt': read(path.join(root, 'LICENSE')),
    'NOTICE.txt': `Website and demo source: ${source}\n\n` + read(path.join(root, 'NOTICE')),
    'OFL.txt': read(ofl),
    'THIRD-PARTY-LICENSES.txt': ['Mimir Poker website and demo', source, ...body].join('\n\n'),
  }
}

/** Rollup sees all entries and lazy chunks together. Tailwind processes CSS imports separately. */
export function bundledPackages(landingSource?: string): Plugin {
  let files: Record<string, string> = {}
  return {
    name: 'ohm-bundled-packages',
    apply: 'build',
    generateBundle(_options, bundle) {
      const roots = new Set(['node_modules/tailwindcss', 'node_modules/tw-animate-css'])
      for (const item of Object.values(bundle)) {
        if (item.type !== 'chunk') continue
        for (const [id, mod] of Object.entries(item.modules)) {
          const dir = mod.renderedLength > 0 ? packageRoot(id) : null
          if (dir) roots.add(path.relative(frontend, dir).replace(/\\/g, '/'))
        }
      }
      if (roots.size === 2) this.error('No bundled npm modules found')
      // The guide imports Inter via CSS, outside Rollup's JavaScript module list.
      if (landingSource) roots.add('node_modules/@fontsource/inter')
      const packages = [...roots].sort()
      const entries = interfaceNotices(packages)
      if (landingSource) {
        files = landingFiles(entries, landingSource)
        for (const [fileName, source] of Object.entries(files)) {
          this.emitFile({ type: 'asset', fileName, source })
        }
      } else {
        const out = path.join(root, 'build-meta/frontend-packages.json')
        mkdirSync(path.dirname(out), { recursive: true })
        writeFileSync(out, JSON.stringify({ packages, entries }, null, 2) + '\n')
      }
    },
    writeBundle({ dir }) {
      if (!landingSource) return
      if (!dir) this.error('Landing build requires an output directory')
      for (const [name, text] of Object.entries(files)) {
        if (read(path.join(dir, name)) !== text) this.error(`Published notice differs: ${name}`)
      }
    },
  }
}
