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
//     cannot say what it reads: its run is unbounded and always runs. So is a
//     run whose reading file names the root itself (`.`, `../` from tests/, a
//     template `../${x}`: the path is not named), and a run that imports a
//     file which reads — a read helper reads what its callers hand in (2563ac).
//     When the run itself reads, the literals of every file it imports are
//     guarded too: a list of names may stand in any of them;
//     a read whose argument names nothing (no letter in a string, and no local
//     name given a named path) makes its file unbounded; a data file the run
//     reads (.json, .txt, .yaml, …) is read for the paths it lists (2563aw);
//   * generated files — the tree carries none since 2458l; an import of one
//     resolves to the generator `pnpm generate` runs that writes it
//     (package.json), and the run guards that generator's imports and the
//     folders it reads (2563s);
//   * paths that go — a path the candidate deletes or renames away is still a
//     path a run may name: the diff is read without rename detection, and the
//     paths a run's literals are matched against are the tree plus every
//     changed path (2563p).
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

/** A specifier of `from` (repo-relative) → the repo file it loads; `null` = a package; `undefined` = not found.
 *  A file the tree does not carry but a generator writes (`generated`: target → generator) resolves to that
 *  generator: what the run loads is a function of the generator's code and what it reads. */
export function resolveImport(from, spec, files, generated = new Map()) {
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
  for (const st of stems) for (const e of EXT) if (generated.has(st + e)) return generated.get(st + e)
  return undefined
}

/** The generators `pnpm generate` runs (package.json), and the files each writes: target → generator.
 *  A target is a path its code names that the tree does not carry. Since 2458l the generated files are
 *  untracked; the bolt writes them in Phase 0, before any run. */
export function generatorsOf(root, files) {
  const out = new Map()
  let script = ''
  try {
    script = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).scripts?.generate ?? ''
  } catch {
    return out
  }
  for (const m of script.matchAll(/\b(?:tsx|node)\s+(\S+\.(?:ts|mts|mjs|js))\b/g)) {
    const gen = path.normalize(m[1])
    if (!files.has(gen)) continue
    let text
    try {
      text = readFileSync(path.join(root, gen), 'utf8')
    } catch {
      continue
    }
    const { code, inStr } = scan(text)
    for (const l of code.matchAll(LITERAL)) {
      if (inStr[l.index]) continue
      const t = path.normalize(l[2])
      if (/^(src|tests|signaling-server|daemon)\/.+\.(ts|tsx|mts|mjs|js|json)$/.test(t) && !files.has(t)) out.set(t, gen)
    }
  }
  return out
}

/** The text with its comments blanked (same length, lines kept) and, per position, whether it stands inside
 *  a string — an import named in a comment loads nothing, and neither does one a generator writes as text. */
export function scan(text) {
  const code = text.split('')
  const inStr = new Uint8Array(text.length)
  // A template's `${…}` is code again, and may hold templates of its own: a stack of the brace
  // depth at which each open `${` returns to its template.
  const stack = []
  let depth = 0
  let quote = null
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quote) {
      inStr[i] = 1
      if (c === '\\') (inStr[i + 1] = 1), (i += 1)
      else if (quote === '`' && c === '$' && text[i + 1] === '{') {
        inStr[i + 1] = 1
        i += 1
        stack.push(depth)
        depth += 1
        quote = null
      } else if (c === quote) quote = null
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') code[i++] = ' '
      i -= 1
    } else if (c === '/' && text[i + 1] === '*') {
      const e = text.indexOf('*/', i + 2)
      const end = e < 0 ? text.length : e + 2
      for (; i < end; i++) if (code[i] !== '\n') code[i] = ' '
      i -= 1
    } else if (c === "'" || c === '"' || c === '`') quote = c
    else if (c === '{') depth += 1
    else if (c === '}') {
      depth -= 1
      if (stack.length && depth === stack[stack.length - 1]) {
        stack.pop()
        inStr[i] = 1
        quote = '`'
      }
    }
  }
  return { code: code.join(''), inStr }
}

/** The text without its comments. Strings stay. */
export function withoutComments(text) {
  return scan(text).code
}

/** Matches of `re` in `code` whose keyword (the match's first word) stands in code, not inside a string. */
function inCode(re, code, inStr) {
  return [...code.matchAll(re)].filter(m => !inStr[m.index + m[0].search(/\w/)])
}

/** The imports of one file, read from its text: repo files, or the reason it cannot be followed. */
export function importsOf(rel, text, files, generated = new Map()) {
  const out = new Set()
  const { code, inStr } = scan(text)
  for (const re of [STATIC_IMPORT, DYNAMIC_IMPORT]) {
    for (const m of inCode(re, code, inStr)) {
      if (m[1] === '`' && m[2].includes('${')) return { unbounded: `${rel} imports by a computed name` }
      const r = resolveImport(rel, m[2], files, generated)
      if (r === undefined) return { unbounded: `${rel} imports ${m[2]}, which is not in the tree` }
      if (r) out.add(r)
    }
  }
  return { files: out }
}

/** run → set of repo-relative files in its import closure, or `{ unbounded }`. Each file is read once. */
export function closures(root, runs, files, texts = new Map(), generated = new Map()) {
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
        edges.set(f, t === null ? { unbounded: `${f} not readable` } : importsOf(f, t, files, generated))
      }
      const e = edges.get(f)
      if (e.unbounded) unbounded = e.unbounded
      else for (const n of e.files) if (!seen.has(n)) (seen.add(n), todo.push(n))
    }
    out.set(r, unbounded ? { unbounded } : seen)
  }
  return out
}

/** What a file reads, as far as its text says: guarded paths, or `unbounded`.
 *  `files` is the tree AND every path the candidate changed — a path it deleted or renamed away is
 *  still a path a run may read, and must be guarded like one that stayed (2563p).
 *  A generator (`generator: true`) may name the tree's root as the base it joins its folders onto:
 *  it reads the folders it names, and those are guarded whole. */
export function reads(root, rel, files, text, { generator = false } = {}) {
  if (text == null) return { unbounded: `${rel} not readable` }
  const { code, inStr } = scan(text)
  text = code
  for (const m of inCode(BARE, text, inStr)) {
    if (m[2].startsWith('@/')) continue
    const pkg = packageOf(m[2])
    if (!PURE.has(pkg)) return { unbounded: `${rel} uses ${pkg}, which can read the tree` }
  }
  if (inCode(new RegExp(COMPUTED_IMPORT.source, 'gm'), text, inStr).length) return { unbounded: `${rel} imports by a computed name` }
  if (PROCESS.test(text)) return { unbounded: `${rel} starts a process` }
  if (!FS_CALL.test(text)) return { paths: [], fs: false }
  if (!generator) {
    const blind = unnamedRead(text, inStr)
    if (blind) return { unbounded: `${rel} reads a path its call does not name (${blind})` }
  }
  const paths = literalPaths(root, rel, files, text, { rootIsUnbounded: !generator })
  if (paths.unbounded) return paths
  if (paths.size === 0) return { unbounded: `${rel} reads files it does not name` }
  return { paths: [...paths], fs: true }
}

const FS_CALL_G = new RegExp(FS_CALL.source, 'g')
const NAMES_SOMETHING = /[A-Za-z0-9_]/
// Words of a read's argument that name no value of their own: path helpers and keywords.
const HELPERS = new Set([
  'path', 'join', 'resolve', 'dirname', 'basename', 'normalize', 'relative', 'URL', 'new', 'import', 'meta',
  'url', 'dirname', 'filename', 'fileURLToPath', 'pathname', 'utf8', 'utf', 'encoding', 'withFileTypes', 'true',
  'false', 'recursive', 'process', 'cwd', 'String', 'toString', 'const', 'let', 'var', 'await', 'fs', 'promises',
])

/** The argument text of the call whose `(` stands at `open`, in `code` (strings intact, comments blank). */
function callArgument(code, inStr, open) {
  let depth = 0
  for (let i = open; i < code.length; i++) {
    if (inStr[i]) continue
    if (code[i] === '(') depth += 1
    else if (code[i] === ')' && --depth === 0) return { text: code.slice(open + 1, i), from: open + 1 }
  }
  return { text: code.slice(open + 1), from: open + 1 }
}

/** The first argument of a call's argument text — the path; what follows (an encoding, options) names none (2563bc). */
function firstArgument(code, inStr, arg) {
  let depth = 0
  for (let i = 0; i < arg.text.length; i++) {
    const j = arg.from + i
    if (inStr[j]) continue
    const c = code[j]
    if (c === '(' || c === '[' || c === '{') depth += 1
    else if (c === ')' || c === ']' || c === '}') depth -= 1
    else if (c === ',' && depth === 0) return { text: arg.text.slice(0, i), from: arg.from }
  }
  return arg
}

/** The names in a stretch of code that must be given a value: not inside a string, not a
 *  property after `.`, not a path helper. */
function namesIn(code, inStr, from, text, afterDir = false) {
  return [...text.matchAll(/[A-Za-z_$][\w$]*/g)]
    .filter(w => !inStr[from + w.index] && !HELPERS.has(w[0]) && !/\.\s*$/.test(text.slice(0, w.index)))
    .filter(w => !(afterDir && behindSpelledDir(code, inStr, from + w.index)))
    .map(w => w[0])
}

/** `../src/${rel}`: the name stands in a template hole right behind spelled text, so the
 *  literal's folder bounds it (literalPaths guards `src/` whole). `${R}/src/x` is not. */
function behindSpelledDir(code, inStr, at) {
  const hole = code.lastIndexOf('${', at)
  if (hole < 0 || /[^\s\w$.]/.test(code.slice(hole + 2, at))) return false
  let i = hole - 1
  while (i >= 0 && inStr[i]) i -= 1
  return code[hole - 1] === '/' && spellsSomething(code, inStr, i + 1, hole)
}

/** Where `w` is given its value in this file (`const w = …`, `for (const w of …)`): the
 *  stretch of its value, or null when the file does not declare it (an import, a parameter). */
function declaration(code, inStr, w) {
  const decl = new RegExp(`(?:\\b(?:const|let|var)\\s+${w.replace(/\$/g, '\\$')}\\s*=|\\bfor\\s*\\(\\s*(?:const|let|var)\\s+${w.replace(/\$/g, '\\$')}\\s+of\\b)`, 'g')
  const d = [...code.matchAll(decl)].find(x => !inStr[x.index])
  if (!d) return null
  const rest = code.slice(d.index + d[0].length)
  const end = d[0].startsWith('for') ? callArgument(code, inStr, d.index + d[0].indexOf('(')).text.length : Math.min(...[rest.indexOf(';'), rest.indexOf('\n')].filter(x => x >= 0), rest.length)
  const from = d.index + d[0].length
  return { from, to: from + end }
}

/** A declaration whose value spells something, or is built only from names this file
 *  declares the same way (followed `depth` deep): the value is decided here. */
function declaredHere(code, inStr, d, depth) {
  if (spellsSomething(code, inStr, d.from, d.to)) return true
  if (depth === 0) return false
  return namesIn(code, inStr, d.from, code.slice(d.from, d.to)).every(n => {
    const e = declaration(code, inStr, n)
    return e && declaredHere(code, inStr, e, depth - 1)
  })
}

/** Does this stretch of the file spell something inside a string (a letter, a digit)? */
function spellsSomething(code, inStr, from, to) {
  for (let i = from; i < to; i++) if (inStr[i] && NAMES_SOMETHING.test(code[i])) return true
  return false
}

/**
 * 2563aw — a read whose argument names nothing: no letter inside a string, and a
 * name in it that is not given a value naming something in this same file
 * (`const X = …'…'…`, `for (const X of …'…'…)`). Its path comes from elsewhere —
 * a caller, an imported value, pieces put together — so the file's literals do not
 * bound it. Returns the call's argument, or null when every read names its path.
 */
export function unnamedRead(code, inStr) {
  for (const m of code.matchAll(FS_CALL_G)) {
    if (inStr[m.index]) continue
    const open = m.index + m[0].lastIndexOf('(')
    const arg = firstArgument(code, inStr, callArgument(code, inStr, open))
    // 2563bj — spelled text around a name does not bind the name: `${R}/public/x.html`
    // with R imported reads wherever R points. With text spelled, each name must be
    // declared in this file (a local root such as `const ROOT = resolve(__dirname, '..')`
    // counts, followed back); with none spelled, its declaration must spell the path.
    const spelled = spellsSomething(code, inStr, arg.from, arg.from + arg.text.length)
    const words = namesIn(code, inStr, arg.from, arg.text, spelled)
    if (words.length === 0) {
      if (spelled) continue
      return arg.text.trim().slice(0, 60) || '(empty)'
    }
    for (const w of new Set(words)) {
      const d = declaration(code, inStr, w)
      if (!d) return arg.text.trim().slice(0, 60)
      if (spelled ? !declaredHere(code, inStr, d, 3) : !spellsSomething(code, inStr, d.from, d.to)) return arg.text.trim().slice(0, 60)
    }
  }
  return null
}

/** Every path of `files` a literal of this file names (a file, or a folder whole). A literal that
 *  names the tree's root — `.`, `./`, `../` from tests/, a template `../${x}` — is a read the file
 *  does not name: with `rootIsUnbounded` it makes the file unbounded (2563ac). */
export function literalPaths(root, rel, files, text, { rootIsUnbounded = false } = {}) {
  const dir = path.dirname(rel)
  const paths = new Set()
  for (const m of text.matchAll(LITERAL)) {
    let s = m[2]
    if (m[1] === '`') s = s.split('${')[0]
    s = s.trim()
    if (!s || s.length > 200 || /[\s*?<>|]/.test(s) || /^[a-z]+:/i.test(s)) continue
    for (const kandidat of [path.normalize(s), path.normalize(path.join(dir, s))]) {
      if (kandidat.startsWith('..') || path.isAbsolute(kandidat)) continue
      const k = kandidat.replace(/\/+$/, '') === '.' ? '' : kandidat.replace(/\/+$/, '')
      if (k === '') {
        if (rootIsUnbounded) return { unbounded: `${rel} reads from the tree's root by a path it does not name` }
        continue
      }
      if (files.has(k)) paths.add(k)
      else if (isDir(root, k, files)) paths.add(`${k}/`)
    }
    // A bare name or a tail of a path (`x.ts`, `app/x.ts` joined onto a base):
    // every file of the tree that ends with it.
    if (/[./]/.test(s) && !s.startsWith('.')) {
      const tail = `/${s.replace(/^\/+/, '').replace(/\/$/, '')}`
      for (const f of files) if (`/${f}`.endsWith(tail)) paths.add(f)
    }
  }
  return paths
}

const DATA = /\.(json|jsonl|txt|ya?ml|csv|tsv|list)$/

/**
 * 2563aw — the paths a data file lists: a run that reads a manifest reads what it
 * names. Every token that looks like a path is matched as a literal would be.
 */
export function dataPaths(root, rel, files, text) {
  const tokens = text.match(/[\w@.\-]+(?:\/[\w@.\-]+)*\/?/g) ?? []
  const quoted = tokens.filter(t => /[./]/.test(t) && t.length < 200).map(t => JSON.stringify(t)).join('\n')
  const paths = literalPaths(root, rel, files, quoted)
  return paths.unbounded ? new Set() : paths
}

/** A folder of the tree — on disk, or named by a path of `files` (a folder the candidate emptied). */
function isDir(root, k, files) {
  try {
    if (statSync(path.join(root, k)).isDirectory()) return true
  } catch {
    /* gone from disk — look at the paths */
  }
  for (const f of files) if (f.startsWith(`${k}/`)) return true
  return false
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
    // Without rename detection: a rename is its old name deleted and its new one added, and a run
    // that reads the old name must see it change (2563p).
    changed = git(root, ['diff', '--name-only', '--no-renames', `${base}...HEAD`]).split('\n').filter(Boolean)
    changed.push(...git(root, ['status', '--porcelain', '--no-renames']).split('\n').filter(Boolean).map(z => z.slice(3)))
  } catch (e) {
    return { decisions: runs.map(r => [r, 'run', 'no base']), note: `no base to compare (${String(e.message).split('\n')[0]}) — every run runs` }
  }
  const global = changed.find(
    c => GLOBAL.some(g => g.test(c)) || (/(^|\/)package\.json$/.test(c) && packageMoved(root, base, c)),
  )
  if (global) return { decisions: runs.map(r => [r, 'run', 'global']), note: `${global} changed — every run runs` }
  const files = new Set(git(root, ['ls-files']).split('\n').filter(Boolean))
  const universe = new Set([...files, ...changed])
  const generated = generatorsOf(root, files)
  const generators = new Set(generated.values())
  const texts = new Map()
  const judged = runs.filter(r => /\.(mjs|js|ts|mts)$/.test(r) && files.has(r) && classes[r]?.gate === 'warn')
  const cl = closures(root, judged, files, texts, generated)
  const memo = new Map()
  const decide = r => {
    const c = cl.get(r)
    if (c.unbounded) return ['run', c.unbounded]
    const guard = { files: new Set(), dirs: [] }
    const add = p => (p.endsWith('/') ? guard.dirs.push(p) : guard.files.add(p))
    let runReads = false
    for (const f of c) {
      guard.files.add(f)
      if (!memo.has(f)) memo.set(f, reads(root, f, universe, texts.get(f), { generator: generators.has(f) }))
      const rd = memo.get(f)
      if (rd.unbounded) return ['run', rd.unbounded]
      // A file the run imports that reads is a read helper: the paths come from its callers,
      // so its own literals say nothing about them (2563ac). A generator is the exception —
      // it runs on its own and reads only what it names.
      if (rd.fs && f !== r && !generators.has(f)) return ['run', `${f} reads files for the run by paths its callers hand in`]
      if (f === r && rd.fs) runReads = true
      for (const p of rd.paths) add(p)
    }
    // The run reads: a path it reads may be spelled in any file it imports (a list of names),
    // so the literals of the whole closure are guarded.
    if (runReads)
      for (const f of c) {
        const t = texts.get(f)
        if (t == null || f === r) continue
        for (const p of literalPaths(root, f, universe, scan(t).code)) add(p)
      }
    // 2563aw — a data file the run reads is read for the paths it lists, and so is every
    // data file those name, until nothing new comes.
    const gelesen = new Set()
    for (let neu = true; neu; ) {
      neu = false
      for (const f of [...guard.files]) {
        if (!DATA.test(f) || gelesen.has(f) || c.has(f)) continue
        gelesen.add(f)
        let t = null
        try {
          t = readFileSync(path.join(root, f), 'utf8')
        } catch {
          continue // gone in the candidate: the path itself is guarded and changed
        }
        for (const p of dataPaths(root, f, universe, t)) {
          if (p.endsWith('/')) guard.dirs.push(p)
          else if (!guard.files.has(p)) (guard.files.add(p), (neu = true))
        }
      }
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
