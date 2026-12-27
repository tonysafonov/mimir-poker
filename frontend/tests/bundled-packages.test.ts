import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { interfaceNotices, landingFiles, packageNotice, packageRoot } from '../scripts/bundled-packages.ts'

test('bundled modules use the closest package on both platforms', () => {
  assert.equal(packageRoot('/src/main.ts'), null)
  assert.equal(packageRoot('\0/x/node_modules/@scope/name/index.js?commonjs'), '/x/node_modules/@scope/name')
  assert.equal(packageRoot('C:\\x\\node_modules\\outer\\node_modules\\inner\\file'), 'C:/x/node_modules/outer/node_modules/inner')
})

test('published files include the source revision, project, CSS, copied UI, JS and font texts', () => {
  const source = 'https://example.com/tree/' + 'a'.repeat(40)
  const packages = ['react', 'lucide-react', 'tailwindcss', 'tw-animate-css', 'react-remove-scroll-bar']
  const files = landingFiles(interfaceNotices(packages.map(name => 'node_modules/' + name)), source)
  assert.match(files['LICENSE.txt'], /GNU AFFERO GENERAL PUBLIC LICENSE/)
  assert.ok(files['NOTICE.txt'].includes(source))
  const notices = files['THIRD-PARTY-LICENSES.txt']
  for (const part of [...packages, source, 'shadcn/ui', 'Lucide Contributors', 'Feather',
    'Copyright 2024 The Geist Project Authors', '2023 Vercel', files['OFL.txt'].trim()]) {
    assert.ok(notices.includes(part), part)
  }
})

test('missing and empty license texts stop the build', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'mimir-notices-'))
  try {
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'react-remove-scroll-bar', version: '999' }))
    assert.throws(() => packageNotice(dir), /No license text/)
    writeFileSync(path.join(dir, 'LICENSE'), '')
    assert.throws(() => packageNotice(dir), /Empty notice/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
