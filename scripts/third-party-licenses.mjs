// Writes THIRD-PARTY-LICENSES.txt: every package that is distributed with the app, with the license it comes
// under and the text of that license as the package gives it. Run again whenever the dependencies change:
//   node scripts/third-party-licenses.mjs

import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const own = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))

// What the main process loads as it is installed, and what of the tools is built into the interface.
const BUILT_IN = ['katex', 'mermaid', 'pdfjs-dist', 'react', 'react-dom', 'react-markdown', 'rehype-katex', 'remark-gfm', 'remark-math']
const roots = [...Object.keys(own.dependencies ?? {}), ...BUILT_IN]

// Where a package offers a choice, the license it is used under here.
const CHOSEN = {
  elkjs: 'GPL-3.0-or-later (of "EPL-2.0 OR GPL-3.0-or-later")',
  dompurify: 'Apache-2.0 (of "MPL-2.0 OR Apache-2.0")',
}

/** The folder a package is installed in, as Node finds it from `from`. */
function folderOf(name, from) {
  for (let dir = from; ; dir = dirname(dir)) {
    const found = join(dir, 'node_modules', name)
    if (existsSync(join(found, 'package.json'))) return found
    if (dirname(dir) === dir) return null
  }
}

const seen = new Map()
function take(name, from, optional) {
  const folder = folderOf(name, from)
  if (!folder) {
    // One made for another kind of computer is not installed, and not distributed.
    if (optional) return
    throw new Error(`${name} is not installed`)
  }
  const pkg = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'))
  const key = `${pkg.name}@${pkg.version}`
  if (seen.has(key)) return
  seen.set(key, { pkg, folder })
  for (const dependency of Object.keys(pkg.dependencies ?? {})) take(dependency, folder, false)
  for (const dependency of Object.keys(pkg.optionalDependencies ?? {})) take(dependency, folder, true)
}
for (const name of roots) take(name, root, false)

const declared = (pkg) =>
  typeof pkg.license === 'string' ? pkg.license : (pkg.license?.type ?? (pkg.licenses ?? []).map((l) => l.type).join(' OR ')) || null
const repository = (pkg) => (typeof pkg.repository === 'string' ? pkg.repository : (pkg.repository?.url ?? pkg.homepage ?? '')).replace(/^git\+/, '').replace(/\.git$/, '')
const texts = (folder) =>
  readdirSync(folder)
    .filter((file) => /^(licen[sc]e|copying|notice)/i.test(file))
    .sort()
    .map((file) => readFileSync(join(folder, file), 'utf8').replace(/\r\n/g, '\n').trim())

const line = '-'.repeat(78)
const out = [
  `Software of others that ${own.build?.productName ?? own.name} is distributed with`,
  '',
  'Written by scripts/third-party-licenses.mjs from the packages as they are installed.',
  '',
  'Besides the packages below:',
  '- Electron (MIT) and, within it, Chromium and Node.js with the components they bring. Their notices come with',
  '  the app in the files LICENSE.electron.txt and LICENSES.chromium.html.',
  '- The icons of the interface are drawn from Lucide (ISC), https://lucide.dev.',
  '',
]
const missing = []
for (const [key, { pkg, folder }] of [...seen].sort(([a], [b]) => a.localeCompare(b))) {
  const license = CHOSEN[pkg.name] ?? declared(pkg)
  const found = texts(folder)
  if (!license || !found.length) missing.push(`${key}${license ? '' : ' (no license named)'}${found.length ? '' : ' (no license file)'}`)
  out.push(line, key, `License: ${license ?? 'see the text below'}`)
  if (repository(pkg)) out.push(repository(pkg))
  out.push(line, '', ...(found.length ? [found.join('\n\n')] : ['(The package comes without a license file.)']), '')
}
writeFileSync(join(root, 'THIRD-PARTY-LICENSES.txt'), out.join('\n') + '\n')
console.log(`${seen.size} packages`)
if (missing.length) console.log(`to look at:\n  ${missing.join('\n  ')}`)
