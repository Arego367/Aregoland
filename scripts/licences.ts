/**
 * The third-party list of the web bundle, for the „Lizenzen" page (3640f;
 * Native-Umbau.md §1.5, the rule that stayed after 3496ah: Apache-2.0 §4 and
 * the MIT/BSD notices travel with what we ship).
 *
 * Written at build time as `dist/licences.json`, never typed by hand:
 *
 *   own   Aregoland itself — Apache-2.0 (the repo's `LICENSE`) and the commit
 *         this bundle was built from, for the link to exactly its source.
 *   core  every crate inside the WebAssembly core, with its licence files —
 *         from `src/app/lib/core/wasm/THIRD-PARTY.json`, which
 *         `scripts/core-wasm.sh` writes from `core/Cargo.lock` (the land gate
 *         builds without the cargo registry, so the texts travel committed).
 *   web   every npm package with code in the bundle: the modules Rollup put
 *         into the app's chunks, plus those of the service worker (built
 *         apart by the PWA plugin, so read here through esbuild's metafile),
 *         the files copied out of `node_modules` (the caller names them),
 *         the stylesheet's packages, and the fonts under `public/fonts`.
 *   texts every licence text once, by SHA-256; rows name their texts by hash.
 *
 * The build fails when a row has no licence or no licence text, or when the
 * core's two lists disagree — a page that leaves a package out would be a
 * notice we owe and do not give. A package that ships no licence file but
 * declares Apache-2.0 (alone or as one side of an OR) gets the Apache-2.0 text
 * from our own `LICENSE` (`STANDARD_TEXTS`); one that declares MIT and names
 * its author gets the MIT text under that author. Any other gap is a build
 * error naming the package.
 */
import { createHash } from 'crypto'
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'fs'
import { createRequire } from 'module'
import path from 'path'
import { brotliDecompressSync } from 'zlib'

export const LICENCES_FILE = 'licences.json'

export interface LicenceRow {
  name: string
  version: string
  license: string
  repository: string
  /** The licence files as the package ships them: file name → text hash. */
  files: { file: string; text: string }[]
  /** The author a package.json (or, for a core crate, Cargo.toml) names — only for a missing MIT text. */
  author?: string
}

export interface LicenceList {
  v: 1
  commit: string
  own: { name: string; license: string; text: string }
  core: LicenceRow[]
  web: LicenceRow[]
  texts: Record<string, string>
}

/** The MIT licence after its copyright line (opensource.org/license/mit). */
const MIT_BODY = `Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`

const LICENCE_FILE = /^(licen[cs]e|copying|unlicense|copyright|notice)([.-].*)?$/i

function hash(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

/** Package root and name of a module id inside node_modules, or null. */
export function packageOf(id: string): { root: string; name: string } | null {
  const clean = id.replace(/^\0/, '').split('?')[0]
  const at = clean.lastIndexOf('/node_modules/')
  if (at < 0) return null
  const rest = clean.slice(at + '/node_modules/'.length).split('/')
  const name = rest[0].startsWith('@') ? `${rest[0]}/${rest[1]}` : rest[0]
  if (!name || name.startsWith('.')) return null
  return { root: clean.slice(0, at + '/node_modules/'.length) + name, name }
}

function licenceOf(pkg: Record<string, unknown>): string {
  const l = pkg.license ?? pkg.licenses
  if (typeof l === 'string') return l
  if (Array.isArray(l)) return l.map((x) => (typeof x === 'string' ? x : (x as { type?: string }).type)).filter(Boolean).join(' OR ')
  if (l && typeof l === 'object' && typeof (l as { type?: unknown }).type === 'string') return (l as { type: string }).type
  return ''
}

function repositoryOf(pkg: Record<string, unknown>): string {
  const r = pkg.repository
  const raw = typeof r === 'string' ? r : r && typeof r === 'object' ? String((r as { url?: unknown }).url ?? '') : ''
  if (!raw) return typeof pkg.homepage === 'string' ? pkg.homepage : ''
  const gh = /^(?:github:)?([\w.-]+\/[\w.-]+)$/.exec(raw)
  if (gh) return `https://github.com/${gh[1]}`
  return raw.replace(/^git\+/, '').replace(/^git:\/\//, 'https://').replace(/^ssh:\/\/git@/, 'https://').replace(/\.git$/, '')
}

/** One row per npm package root (several versions of one name stay apart). */
export function webRows(roots: Iterable<string>, texts: Record<string, string>): LicenceRow[] {
  const rows = new Map<string, LicenceRow>()
  for (const root of roots) {
    const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf-8')) as Record<string, unknown>
    const name = String(pkg.name ?? path.basename(root))
    const version = String(pkg.version ?? '')
    const key = `${name}@${version}`
    if (rows.has(key)) continue
    const files = readdirSync(root)
      .filter((f) => LICENCE_FILE.test(f) && statSync(path.join(root, f)).isFile())
      .sort()
      .map((file) => {
        const text = readFileSync(path.join(root, file), 'utf-8')
        texts[hash(text)] = text
        return { file, text: hash(text) }
      })
    const a = pkg.author
    const author = typeof a === 'string' ? a : a && typeof a === 'object' ? String((a as { name?: unknown }).name ?? '') : ''
    rows.set(key, { name, version, license: licenceOf(pkg), repository: repositoryOf(pkg), files, ...(author ? { author } : {}) })
  }
  return [...rows.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version))
}

/**
 * The fonts under `public/fonts` (SIL OFL 1.1). Each row carries the font's
 * own copyright line, read from the name table inside the `.woff2` (name id
 * 0), above the licence text `public/fonts/OFL-1.1.txt` — the OFL asks for
 * both with every copy, and the bundle copies `public/` as it is.
 */
export function fontRows(projectDir: string, texts: Record<string, string>): LicenceRow[] {
  const dir = path.join(projectDir, 'public/fonts')
  const ofl = readFileSync(path.join(dir, 'OFL-1.1.txt'), 'utf-8')
  const rows = new Map<string, LicenceRow>()
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.woff2')).sort()) {
    const names = woff2Names(readFileSync(path.join(dir, file)))
    const family = names[1] ?? file
    if (rows.has(family)) continue
    const text = `${names[0] ?? ''}\n\n${ofl}`.trimStart()
    texts[hash(text)] = text
    const version = /Version ([\d.]+)/.exec(names[5] ?? '')?.[1] ?? ''
    rows.set(family, { name: family, version, license: 'OFL-1.1', repository: '', files: [{ file: 'OFL-1.1.txt', text: hash(text) }] })
  }
  return [...rows.values()]
}

/** WOFF2 table tags by their known index (WOFF2 spec, table 5.1). */
const WOFF2_TAGS = ['cmap', 'head', 'hhea', 'hmtx', 'maxp', 'name', 'OS/2', 'post', 'cvt ', 'fpgm', 'glyf', 'loca', 'prep']

/** The Windows-platform strings of a `.woff2`'s name table: id → text. */
export function woff2Names(font: Buffer): Record<number, string> {
  const numTables = font.readUInt16BE(12)
  const compressed = font.readUInt32BE(20)
  let o = 48
  const base128 = () => {
    let v = 0
    for (let i = 0; i < 5; i++) {
      const c = font[o++]
      v = v * 128 + (c & 0x7f)
      if (!(c & 0x80)) return v
    }
    throw new Error('woff2: bad UIntBase128')
  }
  const tables: { tag: string; length: number }[] = []
  for (let i = 0; i < numTables; i++) {
    const flags = font[o++]
    let tag = WOFF2_TAGS[flags & 0x3f] ?? `#${flags & 0x3f}`
    if ((flags & 0x3f) === 63) {
      tag = font.toString('latin1', o, o + 4)
      o += 4
    }
    const version = (flags >> 6) & 3
    let length = base128()
    const transformed = tag === 'glyf' || tag === 'loca' ? version === 0 : version !== 0
    if (transformed) length = base128()
    tables.push({ tag, length })
  }
  const data = brotliDecompressSync(font.subarray(o, o + compressed))
  const out: Record<number, string> = {}
  let at = 0
  for (const t of tables) {
    if (t.tag === 'name') {
      const nt = data.subarray(at, at + t.length)
      const count = nt.readUInt16BE(2)
      const strings = nt.readUInt16BE(4)
      for (let i = 0; i < count; i++) {
        const r = 6 + i * 12
        if (nt.readUInt16BE(r) !== 3) continue
        const id = nt.readUInt16BE(r + 6)
        const s = nt.subarray(strings + nt.readUInt16BE(r + 10), strings + nt.readUInt16BE(r + 10) + nt.readUInt16BE(r + 8))
        let text = ''
        for (let k = 0; k + 1 < s.length; k += 2) text += String.fromCharCode(s.readUInt16BE(k))
        out[id] ??= text
      }
    }
    at += t.length
  }
  return out
}

/**
 * npm packages whose content lands in the bundle without a module id: the
 * stylesheet Tailwind writes (its preflight and `tw-animate-css` are copied
 * into our CSS).
 */
export function stylesheetRoots(projectDir: string): string[] {
  // From node_modules directly: `tw-animate-css` exports no `./package.json`.
  return ['tailwindcss', 'tw-animate-css'].map((name) => {
    const root = path.join(projectDir, 'node_modules', name)
    if (!existsSync(path.join(root, 'package.json'))) throw new Error(`[licences] ${name} is not installed`)
    return realpathSync(root)
  })
}

/** The npm package roots of every module the service worker is built from. */
export async function serviceWorkerRoots(projectDir: string): Promise<string[]> {
  // esbuild is Vite's own dependency, not ours (pnpm keeps it out of reach of
  // a plain import): taken from where Vite itself loads it.
  const fromVite = createRequire(createRequire(path.join(projectDir, 'package.json')).resolve('vite'))
  const { build } = fromVite('esbuild') as {
    build(options: Record<string, unknown>): Promise<{ metafile?: { inputs: Record<string, unknown> } }>
  }
  const result = await build({
    entryPoints: [path.join(projectDir, 'src/sw.ts')],
    bundle: true,
    write: false,
    metafile: true,
    logLevel: 'silent',
    format: 'esm',
    platform: 'browser',
    alias: { '@': path.join(projectDir, 'src') },
    loader: { '.json': 'json' },
  })
  const roots = new Set<string>()
  for (const input of Object.keys(result.metafile!.inputs)) {
    const p = packageOf(path.resolve(projectDir, input))
    if (p) roots.add(p.root)
  }
  return [...roots]
}

/**
 * Builds the whole list. Throws with every gap named — the caller lets the
 * build fail on it.
 */
export function buildLicenceList(args: { projectDir: string; commit: string; webRoots: Iterable<string> }): LicenceList {
  const { projectDir, commit } = args
  const texts: Record<string, string> = {}
  const own = readFileSync(path.join(projectDir, 'LICENSE'), 'utf-8')
  texts[hash(own)] = own
  const STANDARD_TEXTS: Record<string, string> = { 'Apache-2.0': hash(own) }
  // 3901a: MPL-2.0 names no holder — its standard text is the notice (hpke-rs,
  // under openmls, ships no licence file). The standard text, as lightningcss ships it.
  const mpl = readFileSync(path.join(projectDir, 'scripts/licence-texts/MPL-2.0.txt'), 'utf-8')
  texts[hash(mpl)] = mpl
  STANDARD_TEXTS['MPL-2.0'] = hash(mpl)

  const coreFile = path.join(projectDir, 'src/app/lib/core/wasm/THIRD-PARTY.json')
  const problems: string[] = []
  if (!existsSync(coreFile)) throw new Error(`[licences] ${coreFile} missing — run pnpm core:wasm`)
  const coreJson = JSON.parse(readFileSync(coreFile, 'utf-8')) as { crates: LicenceRow[]; texts: Record<string, string> }
  Object.assign(texts, coreJson.texts)
  const core = coreJson.crates
  const md = readFileSync(path.join(projectDir, 'src/app/lib/core/wasm/THIRD-PARTY.md'), 'utf-8')
  const mdRows = md.split('\n').filter((l) => /^\| [^-C]/.test(l)).map((l) => l.split('|')[1].trim() + '@' + l.split('|')[2].trim())
  const jsonRows = core.map((c) => `${c.name}@${c.version}`)
  if (mdRows.join() !== jsonRows.join()) problems.push('core: THIRD-PARTY.json and THIRD-PARTY.md list different crates — run pnpm core:wasm')

  const web = [...webRows(args.webRoots, texts), ...fontRows(projectDir, texts)].sort(
    (a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) || a.version.localeCompare(b.version),
  )
  for (const [group, rows] of [['core', core], ['web', web]] as const) {
    for (const row of rows) {
      if (!row.license) problems.push(`${group}: ${row.name}@${row.version} declares no licence`)
      if (row.files.length) continue
      // A choice („Apache-2.0 OR MIT“) is met by any one of its licences.
      const choices = row.license.replace(/[()]/g, '').split(/\s+OR\s+/i).map((x) => x.trim())
      const standard = choices.map((c) => STANDARD_TEXTS[c]).find(Boolean)
      if (standard) row.files = [{ file: 'LICENSE (standard text)', text: standard }]
      else if (choices.includes('MIT') && row.author) {
        // MIT without a file: the standard MIT text under the author the
        // package names — the notice MIT asks for, with the holder it gives.
        const text = `MIT License\n\nCopyright (c) ${row.author}\n\n${MIT_BODY}`
        texts[hash(text)] = text
        row.files = [{ file: 'LICENSE (standard text, holder from package.json)', text: hash(text) }]
      } else problems.push(`${group}: ${row.name}@${row.version} (${row.license}) ships no licence text`)
    }
  }
  if (problems.length) throw new Error(`[licences] the third-party list is incomplete:\n  ${problems.join('\n  ')}`)
  for (const row of [...core, ...web]) delete row.author
  return { v: 1, commit, own: { name: 'Aregoland', license: 'Apache-2.0', text: hash(own) }, core, web, texts }
}
