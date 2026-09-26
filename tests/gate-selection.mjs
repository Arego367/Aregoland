#!/usr/bin/env node
// Run when touched (2563): which static runs of the bolt a candidate can
// change, derived from the runs' own source — never from a hand list (2458).
//
// A run guards what it imports and what it reads:
//   * imports — the full closure of static and literal dynamic imports,
//     resolved the way tsx resolves them (relative, `@/` = src/, `.js` → `.ts`,
//     `index.*`); packages stay outside (a package change is a lockfile
//     change, and that runs everything). Each file is read once per pass —
//     bundling the closures with esbuild cost ~40 CPU s, more than it saved;
//   * reads   — every file of that closure that touches the file system names
//     its paths as string literals; each literal that names a file of the tree
//     is guarded, a named directory is guarded whole. A file that walks the
//     tree from its root, starts a process, or imports by a computed name
//     cannot say what it reads: its run is unbounded and always runs.
//
// A run is SKIPPED only if it is `warn` in tests/gate-classes.json, not
// unbounded, and nothing the candidate changed is in what it guards. Every
// `block` run runs (2563b: every block run stays untouched), and so does any
// run this script cannot judge — no answer is a no (S10). The deploy gate on
// the build server runs every run on every state of `main`, so a skipped run
// is still measured on the trunk before anything is delivered.
//
// Usage: node tests/gate-selection.mjs <base-commit> <run>...
//   prints one line per run: `run <run>` or `skip <run>`, then one
//   `# …` line saying why everything runs when it does.
// Self-test: tests/gate-selection-selftest.mjs.

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

// A change here can move any run: the package set, compiler and runtime
// settings, this script. `package.json` counts without its `scripts` and
// `version` — no run is started through a script, and a run that reads the
// file guards it by name like any other. The gate script is not here: a new
// list entry there moves no other run, and the runs that read it (the
// coverage guard, the gate self-tests) guard it by name.
export const GLOBAL = [
  /^pnpm-lock\.yaml$/,
  /^pnpm-workspace\.yaml$/,
  /^\.npmrc$/,
  /^\.nvmrc$/,
  /^toolchain\.lock$/,
  /^tsconfig[^/]*\.json$/,
  /^tests\/gate-selection\.mjs$/,
]

/** Did `package.json` change in anything but `scripts` and `version`? */
function packageMoved(root, base, pfad) {
  const lesen = rev => {
    try {
      const j = JSON.parse(git(root, ['show', `${rev}:${pfad}`]))
      delete j.scripts
      delete j.version
      return JSON.stringify(j)
    } catch {
      return null
    }
  }
  const vorher = lesen(base)
  return vorher === null || vorher !== lesen('HEAD')
}

const FS_CALL =
  /\b(readFileSync|readFile|readdirSync|readdir|existsSync|statSync|lstatSync|opendirSync|opendir|globSync|glob|createReadStream|accessSync|access|realpathSync)\s*\(/
const WALK = /\b(readdirSync|readdir|opendirSync|opendir|globSync|glob|walk\w*|recursive\s*:\s*true)\b/
const PROCESS = /\b(child_process|execSync|execFileSync|spawnSync|execFile|spawn|fork)\b/
const COMPUTED_IMPORT = /\b(?:import|require)\s*\(\s*(?!['"`)]|\s*$)/m
// Packages that read no file of the tree: UI, crypto, protocol and platform
// libraries, and the Node modules that touch no file. Every other package can
// read the tree behind the run's back — `typescript` builds a whole program
// from tsconfig.json, `vite` loads its config, a database opens a path — so a
// file that imports one is unbounded. `fs` is not here: its calls are read
// above, by the paths they name.
const PURE = new Set([
  'react', 'react-dom', 'lucide-react', 'clsx', 'tailwind-merge',
  '@tauri-apps/api', '@tauri-apps/plugin-dialog', '@tauri-apps/plugin-process', '@tauri-apps/plugin-updater',
  '@privacyresearch/libsignal-protocol-typescript', 'ts-mls', '@noble/curves', '@noble/hashes', 'livekit-client',
  '@emoji-mart/data', '@emoji-mart/react',
  'assert', 'buffer', 'crypto', 'events', 'os', 'path', 'url', 'util', 'timers', 'string_decoder', 'zlib',
  'perf_hooks', 'async_hooks', 'stream', 'http', 'https', 'net', 'dns', 'test', 'fs',
])
const BARE = /(?:\bfrom\s+|\bimport\s*\(\s*|\brequire\s*\(\s*|\bimport\s+)(['"])([^'"./][^'"]*)\1/g

/** The package a bare specifier names: `node:fs/promises` → `fs`, `@a/b/c` → `@a/b`. */
export function packageOf(spec) {
  const s = spec.replace(/^node:/, '')
  if (s.startsWith('@')) return s.split('/').slice(0, 2).join('/')
  return s.split('/')[0]
}

const LITERAL = /(['"`])((?:\\.|(?!\1)[^\\\n])*)\1/g

function git(root, args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'pipe'] })
}

const EXT = ['', '.ts', '.tsx', '.mts', '.mjs', '.js', '.cjs', '.json']
const STATIC_IMPORT = /(?:^|[^\w.$])(?:import|export)\s+(?:type\s+)?(?:[^'"`;]*?\s+from\s+)?(['"])([^'"\n]+)\1/g
const DYNAMIC_IMPORT = /\b(?:import|require)\s*\(\s*(['"`])([^'"`\n]+)\1\s*\)/g

/** A specifier of `from` (repo-relative) → the repo file it loads; `null` = a package; `undefined` = not found. */
export function resolveImport(from, spec, files) {
  spec = spec.split('?')[0]
  let base
  if (spec.startsWith('./') || spec.startsWith('../')) base = path.normalize(path.join(path.dirname(from), spec))
  else if (spec.startsWith('@/')) base = path.join('src', spec.slice(2))
  else return null
  const stems = [base]
  const m = /^(.*)\.(m?)js$/.exec(base)
  if (m) stems.push(m[1] + (m[2] ? '.mts' : '.ts'), m[1] + '.tsx')
  for (const st of stems) for (const e of EXT) if (files.has(st + e)) return st + e
  for (const e of EXT.slice(1)) if (files.has(`${base}/index${e}`)) return `${base}/index${e}`
  return undefined
}

/** The text without its comments — an import named in a comment loads nothing. Strings stay. */
export function withoutComments(text) {
  let out = ''
  let i = 0
  let quote = null
  while (i < text.length) {
    const c = text[i]
    if (quote) {
      out += c
      if (c === '\\') (out += text[i + 1] ?? ''), (i += 1)
      else if (c === quote) quote = null
      i += 1
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i += 1
    } else if (c === '/' && text[i + 1] === '*') {
      const e = text.indexOf('*/', i + 2)
      i = e < 0 ? text.length : e + 2
      out += ' '
    } else {
      if (c === "'" || c === '"' || c === '`') quote = c
      out += c
      i += 1
    }
  }
  return out
}

/** The imports of one file, read from its text: repo files, or the reason it cannot be followed. */
export function importsOf(rel, text, files) {
  const out = new Set()
  text = withoutComments(text)
  for (const re of [STATIC_IMPORT, DYNAMIC_IMPORT]) {
    for (const m of text.matchAll(re)) {
      if (m[1] === '`' && m[2].includes('${')) return { unbounded: `${rel} imports by a computed name` }
      const r = resolveImport(rel, m[2], files)
      if (r === undefined) return { unbounded: `${rel} imports ${m[2]}, which is not in the tree` }
      if (r) out.add(r)
    }
  }
  return { files: out }
}

/** run → set of repo-relative files in its import closure, or `{ unbounded }`. Each file is read once. */
export function closures(root, runs, files, texts = new Map()) {
  const text = rel => {
    if (!texts.has(rel)) {
      try {
        texts.set(rel, readFileSync(path.join(root, rel), 'utf8'))
      } catch {
        texts.set(rel, null)
      }
    }
    return texts.get(rel)
  }
  const edges = new Map()
  const out = new Map()
  for (const r of runs) {
    const seen = new Set([r])
    const todo = [r]
    let unbounded = null
    while (todo.length && !unbounded) {
      const f = todo.pop()
      if (!edges.has(f)) {
        const t = text(f)
        edges.set(f, t === null ? { unbounded: `${f} not readable` } : importsOf(f, t, files))
      }
      const e = edges.get(f)
      if (e.unbounded) unbounded = e.unbounded
      else for (const n of e.files) if (!seen.has(n)) (seen.add(n), todo.push(n))
    }
    out.set(r, unbounded ? { unbounded } : seen)
  }
  return out
}

/** What a file reads, as far as its text says: guarded paths, or `unbounded`. */
export function reads(root, rel, files, text) {
  if (text == null) return { unbounded: `${rel} not readable` }
  text = withoutComments(text)
  for (const m of text.matchAll(BARE)) {
    if (m[2].startsWith('@/')) continue
    const pkg = packageOf(m[2])
    if (!PURE.has(pkg)) return { unbounded: `${rel} uses ${pkg}, which can read the tree` }
  }
  if (COMPUTED_IMPORT.test(text)) return { unbounded: `${rel} imports by a computed name` }
  if (PROCESS.test(text)) return { unbounded: `${rel} starts a process` }
  if (!FS_CALL.test(text)) return { paths: [] }
  const walks = WALK.test(text)
  const dir = path.dirname(rel)
  const paths = new Set()
  for (const m of text.matchAll(LITERAL)) {
    let s = m[2]
    if (m[1] === '`') s = s.split('${')[0]
    s = s.trim()
    if (!s || s.length > 200 || /[\s*?<>|]/.test(s) || /^[a-z]+:/i.test(s)) continue
    for (const kandidat of [path.normalize(s), path.normalize(path.join(dir, s))]) {
      if (kandidat.startsWith('..') || path.isAbsolute(kandidat)) continue
      const k = kandidat === '.' ? '' : kandidat.replace(/\/$/, '')
      if (k === '') {
        if (walks) return { unbounded: `${rel} walks the tree from its root` }
        continue
      }
      if (files.has(k)) paths.add(k)
      else if (existsSync(path.join(root, k)) && statSync(path.join(root, k)).isDirectory()) paths.add(`${k}/`)
    }
    // A bare name or a tail of a path (`x.ts`, `app/x.ts` joined onto a base):
    // every file of the tree that ends with it.
    if (/[./]/.test(s) && !s.startsWith('.')) {
      const tail = `/${s.replace(/^\/+/, '').replace(/\/$/, '')}`
      for (const f of files) if (`/${f}`.endsWith(tail)) paths.add(f)
    }
  }
  if (paths.size === 0) return { unbounded: `${rel} reads files it does not name` }
  return { paths: [...paths] }
}

export function touched(guard, changed) {
  for (const c of changed) {
    if (guard.files.has(c)) return c
    for (const d of guard.dirs) if (c.startsWith(d)) return c
  }
  return null
}

export function select(root, base, runs, classes) {
  let changed
  try {
    changed = git(root, ['diff', '--name-only', `${base}...HEAD`]).split('\n').filter(Boolean)
    changed.push(...git(root, ['status', '--porcelain']).split('\n').filter(Boolean).map(z => z.slice(3)))
  } catch (e) {
    return { decisions: runs.map(r => [r, 'run', 'no base']), note: `no base to compare (${String(e.message).split('\n')[0]}) — every run runs` }
  }
  const global = changed.find(
    c => GLOBAL.some(g => g.test(c)) || (/(^|\/)package\.json$/.test(c) && packageMoved(root, base, c)),
  )
  if (global) return { decisions: runs.map(r => [r, 'run', 'global']), note: `${global} changed — every run runs` }
  const files = new Set(git(root, ['ls-files']).split('\n').filter(Boolean))
  const texts = new Map()
  const judged = runs.filter(r => /\.(mjs|js|ts|mts)$/.test(r) && files.has(r) && classes[r]?.gate === 'warn')
  const cl = closures(root, judged, files, texts)
  const memo = new Map()
  const decide = r => {
    const c = cl.get(r)
    if (c.unbounded) return ['run', c.unbounded]
    const guard = { files: new Set(), dirs: [] }
    for (const f of c) {
      guard.files.add(f)
      if (!memo.has(f)) memo.set(f, reads(root, f, files, texts.get(f)))
      const rd = memo.get(f)
      if (rd.unbounded) return ['run', rd.unbounded]
      for (const p of rd.paths) p.endsWith('/') ? guard.dirs.push(p) : guard.files.add(p)
    }
    const t = touched(guard, changed)
    return t ? ['run', `touched: ${t}`] : ['skip', `${guard.files.size} file(s), ${guard.dirs.length} dir(s) guarded, none changed`]
  }
  const decisions = runs.map(r =>
    judged.includes(r) ? [r, ...decide(r)] : [r, 'run', classes[r]?.gate === 'block' ? 'block' : 'not judged'],
  )
  return { decisions, note: null, changed }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [base, ...runs] = process.argv.slice(2)
  const root = process.cwd()
  const why = process.env.GATE_SELECTION_WHY === '1'
  try {
    let classes = {}
    try {
      classes = JSON.parse(readFileSync(path.join(root, 'tests/gate-classes.json'), 'utf8')).laeufe ?? {}
    } catch {
      /* no classes → nothing is warn → everything runs */
    }
    const { decisions, note } = select(root, base, runs, classes)
    for (const [r, d, g] of decisions) console.log(why ? `${d} ${r}\t${g}` : `${d} ${r}`)
    if (note) console.log(`# ${note}`)
  } catch (e) {
    for (const r of runs) console.log(`run ${r}`)
    console.log(`# selection failed (${String(e?.message ?? e).split('\n')[0]}) — every run runs`)
  }
}
