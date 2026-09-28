#!/usr/bin/env node
// Self-test of tests/gate-selection.mjs (2563) — run when touched.
//
// Drives the real script, as the bolt calls it, on a throwaway git tree: a
// base commit and one candidate per case, and asserts which runs it keeps.
// The direction that matters is the one that would hide a red: a run whose
// guarded file changed MUST run, a `block` run ALWAYS runs, and every run the
// script cannot bound runs. The other direction (an untouched run is skipped)
// is what the selection is for, and is asserted too — a script that runs
// everything would be safe and useless. Then the gate's own `bolt_auswahl`,
// cut from tests/core-flows-gate.sh: a missing or day-old stamp, GATE_AUSWAHL=0
// and a state that is its own base each run everything; a fresh stamp selects.
//
// Mutant: tests/mutants/tests/gate-selection-selftest.mjs.patch (`touched()`
// never sees a change → every warn run is skipped → red here).

import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const SCRIPT = path.join(HERE, 'gate-selection.mjs')
const root = mkdtempSync(path.join(tmpdir(), 'gate-selection-'))
let ok = 0
let bad = 0
const check = (what, cond, detail = '') => {
  if (cond) ok++
  else bad++
  console.log(`${cond ? '✓' : '✗'} ${what}${cond ? '' : ` — ${detail}`}`)
}
const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const put = (rel, text) => {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
  writeFileSync(path.join(root, rel), text)
}

const RUNS = {
  'tests/imp.smoke.mjs': ['warn', "import { a } from '../src/app/lib/a.ts'\nconsole.log(a)\n"],
  'tests/blk.smoke.mjs': ['block', "console.log('nothing imported')\n"],
  'tests/read.smoke.mjs': [
    'warn',
    "import { readFileSync } from 'node:fs'\nreadFileSync(new URL('../src/data.json', import.meta.url), 'utf8')\nreadFileSync(new URL('../src/keep.json', import.meta.url), 'utf8')\n",
  ],
  'tests/comp.smoke.mjs': ['warn', "const name = process.argv[2]\nawait import(name)\n"],
  'tests/proc.smoke.mjs': ['warn', "import { execSync } from 'node:child_process'\nexecSync('true')\n"],
  'tests/walk.smoke.mjs': ['warn', "import { readdirSync } from 'node:fs'\nreaddirSync(new URL('..', import.meta.url), { recursive: true })\n"],
  'tests/ts.smoke.mjs': ['warn', "import ts from 'typescript'\nconsole.log(ts.version)\n"],
  'tests/cmt.smoke.mjs': ['warn', "// import { c } from '../src/c.ts'\n/* import '../src/c.ts' */\nconsole.log('only a comment')\n"],
  'tests/js.smoke.mjs': ['warn', "import { d } from '../src/d.js'\nconsole.log(d)\n"],
  'tests/new.smoke.mjs': ['warn', "console.log('a run of its own')\n"],
  'tests/dir.smoke.mjs': ['warn', "import { readdirSync } from 'node:fs'\nreaddirSync(new URL('../src/pages', import.meta.url))\n"],
  // 2563ac — reads the tester found slipping past: a helper that reads what its caller names, a
  // walk from the root, and a path joined onto the root.
  'tests/helper.smoke.mjs': ['warn', "import { read } from './zz-helper.mjs'\nread('src/data.json')\n"],
  'tests/rootwalk.smoke.mjs': ['warn', "import { readdirSync } from 'node:fs'\nreaddirSync(new URL('../', import.meta.url), { recursive: true })\n"],
  'tests/rootjoin.smoke.mjs': ['warn', "import { readFileSync } from 'node:fs'\nimport path from 'node:path'\nconst ROOT = path.join(import.meta.dirname, '..')\nreadFileSync(path.join(ROOT, 'src/keep.json'), 'utf8')\n"],
  // 2563aw — a list of paths in a data file, a path put together from imported pieces, and
  // (counter-check) a read of a local name that is given a named path stays bounded.
  'tests/datalist.smoke.mjs': ['warn', "import { readFileSync } from 'node:fs'\nfor (const p of JSON.parse(readFileSync('tests/zzdata/list.json', 'utf8'))) readFileSync(p)\n"],
  'tests/pieces.smoke.mjs': ['warn', "import { readFileSync } from 'node:fs'\nimport { D, F } from './zz-pieces.mjs'\nreadFileSync('src/keep.json')\nreadFileSync(`${D}/${F}`)\n"],
  // 2563bc — the same pieces with an encoding and with an options object: only the path counts.
  'tests/pieces-utf8.smoke.mjs': ['warn', "import { readFileSync } from 'node:fs'\nimport { D, F } from './zz-pieces.mjs'\nreadFileSync('src/keep.json', 'utf8')\nreadFileSync(`${D}/${F}`, 'utf8')\n"],
  'tests/pieces-opts.smoke.mjs': ['warn', "import { readFileSync } from 'node:fs'\nimport { D, F } from './zz-pieces.mjs'\nreadFileSync('src/keep.json', { encoding: 'utf8' })\nreadFileSync(`${D}/${F}`, { encoding: 'utf8' })\n"],
  // 2563bj — a path only partly spelled: an imported root in front of named text, and a
  // conditional whose other branch is put together from imported pieces.
  'tests/rootprefix.smoke.mjs': ['warn', "import { readFileSync } from 'node:fs'\nimport { R } from './zz-root.mjs'\nreadFileSync('src/keep.json', 'utf8')\nreadFileSync(`${R}/src/listed.json`, 'utf8')\n"],
  'tests/conditional.smoke.mjs': ['warn', "import { readFileSync } from 'node:fs'\nimport { D, F } from './zz-pieces.mjs'\nreadFileSync(process.env.X ? 'src/keep.json' : `${D}/${F}`, 'utf8')\n"],
  // …but a hole behind a spelled folder stays bounded by that folder, even when the root before it is a local one.
  'tests/dirhole.smoke.mjs': ['warn', "import { readFileSync } from 'node:fs'\nexport const read = rel => readFileSync(new URL(`../src/${rel}`, import.meta.url), 'utf8')\n"],
  'tests/localname.smoke.mjs': ['warn', "import { readFileSync } from 'node:fs'\nconst P = new URL('../src/local.json', import.meta.url)\nreadFileSync(P)\n"],
  'tests/gen.smoke.mjs': ['warn', "import { list } from '../src/gen.generated.ts'\nconsole.log(list)\n"],
}

function base() {
  git('init', '-q', '-b', 'main')
  git('config', 'user.email', 'selftest@example.invalid')
  git('config', 'user.name', 'selftest')
  put('package.json', JSON.stringify({ name: 't', version: '1.0.0', scripts: { a: 'x', generate: 'tsx scripts/gen.ts' }, dependencies: { react: '18' } }, null, 2))
  put('pnpm-lock.yaml', 'lockfileVersion: 9\n')
  put('src/app/lib/a.ts', "import { b } from '@/app/lib/b'\nexport const a = b + 1\n")
  put('src/app/lib/b.ts', 'export const b = 1\n')
  put('src/c.ts', 'export const c = 1\n')
  put('src/d.ts', 'export const d = 1\n')
  put('src/data.json', '{"x": 1}\n')
  put('src/keep.json', '{"k": 1}\n')
  put('tests/zzdata/list.json', '["src/listed.json", "src/keep.json"]\n')
  put('src/listed.json', '{}\n')
  put('src/local.json', '{}\n')
  put('tests/zz-root.mjs', "import path from 'node:path'\nexport const R = path.resolve(import.meta.dirname, '..')\n")
  put('tests/zz-pieces.mjs', "export const D = 'sr' + 'c'\nexport const F = ['lis', 'ted.json'].join('')\n")
  put('tests/zz-helper.mjs', "import { readFileSync } from 'node:fs'\nexport const read = rel => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8')\n")
  put('src/other.ts', 'export const other = 1\n')
  put('src/pages/a.md', 'a\n')
  put('src/pages/b.md', 'b\n')
  put('src/inputs/de.json', '{}\n')
  put('src/inputs/helper.ts', 'export const h = 1\n')
  // A generator as `pnpm generate` runs it: joins its folder onto the root, walks it, and writes a
  // file the tree does not carry — with an import inside a template inside a template (text, not code).
  put(
    'scripts/gen.ts',
    [
      "import { readdirSync, writeFileSync } from 'node:fs'",
      "import path from 'node:path'",
      "import { h } from '../src/inputs/helper.ts'",
      "const ROOT = path.resolve(import.meta.dirname, '..')",
      "export const OUT_REL = 'src/gen.generated.ts'",
      "const xs = readdirSync(path.join(ROOT, 'src/inputs'))",
      "const code = `${xs.map(x => `export const x${h} = () => import('./inputs/${x}')`).join('\\n')}`",
      'writeFileSync(path.join(ROOT, OUT_REL), code)',
      '',
    ].join('\n'),
  )
  put('tests/gate-selection.mjs', readFileSync(SCRIPT, 'utf8'))
  const classes = {}
  for (const [r, [gate, text]] of Object.entries(RUNS)) {
    put(r, text)
    classes[r] = { gate, needs: 'none' }
  }
  put('tests/gate-classes.json', JSON.stringify({ art: 'aregoland-gate-classes', fassung: 1, laeufe: classes }))
  git('add', '-A')
  git('commit', '-q', '-m', 'base')
  return git('rev-parse', 'HEAD')
}

/** One candidate: `change` edits the tree; committed unless `loose`. → { run: Set, skip: Set, note } */
function candidate(b, name, change, { loose = false, baseArg = b } = {}) {
  git('checkout', '-q', '-f', b)
  git('clean', '-qfd')
  git('checkout', '-q', '-B', `c-${name}`)
  change()
  if (!loose) {
    git('add', '-A')
    git('commit', '-q', '-m', name)
  }
  const out = execFileSync('node', [SCRIPT, baseArg, ...Object.keys(RUNS)], { cwd: root, encoding: 'utf8' })
  const run = new Set()
  const skip = new Set()
  let note = ''
  for (const l of out.split('\n')) {
    if (l.startsWith('run ')) run.add(l.slice(4))
    else if (l.startsWith('skip ')) skip.add(l.slice(5))
    else if (l.startsWith('# ')) note = l.slice(2)
  }
  check(`${name}: every run answered once`, run.size + skip.size === Object.keys(RUNS).length, out)
  return { run, skip, note }
}

const ALWAYS = ['tests/rootprefix.smoke.mjs', 'tests/conditional.smoke.mjs', 'tests/pieces-utf8.smoke.mjs', 'tests/pieces-opts.smoke.mjs', 'tests/pieces.smoke.mjs', 'tests/helper.smoke.mjs', 'tests/rootwalk.smoke.mjs', 'tests/rootjoin.smoke.mjs', 'tests/blk.smoke.mjs', 'tests/comp.smoke.mjs', 'tests/proc.smoke.mjs', 'tests/walk.smoke.mjs', 'tests/ts.smoke.mjs']

try {
  const b = base()

  let r = candidate(b, 'transitive', () => put('src/app/lib/b.ts', 'export const b = 2\n'))
  check('a file imported through @/ two steps down → the run runs', r.run.has('tests/imp.smoke.mjs'))
  for (const a of ALWAYS) check(`transitive: ${a} runs (block or unbounded)`, r.run.has(a))
  check('transitive: a run that reads another file is skipped', r.skip.has('tests/read.smoke.mjs'))
  check('transitive: a run that imports another file is skipped', r.skip.has('tests/js.smoke.mjs'))

  r = candidate(b, 'read', () => put('src/data.json', '{"x": 2}\n'))
  check('a file a run reads by a named path → the run runs', r.run.has('tests/read.smoke.mjs'))
  check('read: the importing run does not guard it → skipped', r.skip.has('tests/imp.smoke.mjs'))

  r = candidate(b, 'comment', () => put('src/c.ts', 'export const c = 2\n'))
  check('an import that stands only in a comment loads nothing → skipped', r.skip.has('tests/cmt.smoke.mjs'))

  r = candidate(b, 'js-to-ts', () => put('src/d.ts', 'export const d = 2\n'))
  check("`./d.js` resolves to d.ts as tsx does → the run runs", r.run.has('tests/js.smoke.mjs'))

  r = candidate(b, 'own-file', () => put('tests/new.smoke.mjs', "console.log('changed')\n"))
  check('a run whose own file changed runs', r.run.has('tests/new.smoke.mjs'))
  check('own-file: an untouched run is skipped', r.skip.has('tests/imp.smoke.mjs'))

  r = candidate(b, 'delete', () => git('rm', '-q', 'src/data.json'))
  check('a file a run reads, deleted → the run runs (2563p)', r.run.has('tests/read.smoke.mjs'), [...r.skip].join(' '))

  r = candidate(b, 'rename', () => git('mv', 'src/data.json', 'src/data2.json'))
  check('a file a run reads, renamed away → the run runs (2563p)', r.run.has('tests/read.smoke.mjs'), [...r.skip].join(' '))

  r = candidate(b, 'emptied-dir', () => git('rm', '-q', '-r', 'src/pages'))
  check('a folder a run walks, emptied → the run runs', r.run.has('tests/dir.smoke.mjs'))

  r = candidate(b, 'dir-file', () => put('src/pages/c.md', 'c\n'))
  check('a new file in a folder a run walks → the run runs', r.run.has('tests/dir.smoke.mjs'))

  r = candidate(b, 'gen-input', () => put('src/inputs/de.json', '{"a":1}\n'))
  check('an input of a generator whose output a run imports → the run runs (2563s)', r.run.has('tests/gen.smoke.mjs'))

  r = candidate(b, 'gen-code', () => put('src/inputs/helper.ts', 'export const h = 2\n'))
  check('a file the generator imports → the run runs', r.run.has('tests/gen.smoke.mjs'))

  r = candidate(b, 'gen-self', () => put('scripts/gen.ts', readFileSync(path.join(root, 'scripts/gen.ts'), 'utf8') + '// changed\n'))
  check('the generator itself changed → the run runs', r.run.has('tests/gen.smoke.mjs'))

  r = candidate(b, 'root-reads', () => put('src/zz.orig', 'x\n'))
  check('a read helper whose paths its caller hands in → the run always runs (2563ac)', r.run.has('tests/helper.smoke.mjs'))
  check('a walk from the root → the run always runs (2563ac)', r.run.has('tests/rootwalk.smoke.mjs'))
  check('a path joined onto the root → the run always runs (2563ac)', r.run.has('tests/rootjoin.smoke.mjs'))

  r = candidate(b, 'listed', () => git('rm', '-q', 'src/listed.json'))
  check('a path listed in a data file the run reads → the run runs (2563aw)', r.run.has('tests/datalist.smoke.mjs'), [...r.skip].join(' '))
  check('a read of a path put together from imported pieces → the run always runs (2563aw)', r.run.has('tests/pieces.smoke.mjs'))

  r = candidate(b, 'local-name', () => put('src/local.json', '{"x":1}\n'))
  check('a read of a local name given a named path → guarded, runs when it changes', r.run.has('tests/localname.smoke.mjs'))

  check('a hole behind a spelled folder → bounded by the folder, runs when a file in it changes (2563bj)', r.run.has('tests/dirhole.smoke.mjs'))
  r = candidate(b, 'outside-folder', () => put('docs/zz.md', 'x\n'))
  check('a hole behind a spelled folder → skipped when nothing in the folder changed (2563bj)', r.skip.has('tests/dirhole.smoke.mjs'), [...r.run].join(' '))

  r = candidate(b, 'unrelated', () => put('src/other.ts', 'export const other = 2\n'))
  check('a change nobody guards skips every bounded warn run', ['tests/imp.smoke.mjs', 'tests/read.smoke.mjs', 'tests/js.smoke.mjs', 'tests/cmt.smoke.mjs', 'tests/new.smoke.mjs', 'tests/dir.smoke.mjs', 'tests/gen.smoke.mjs', 'tests/datalist.smoke.mjs', 'tests/localname.smoke.mjs'].every(x => r.skip.has(x)), [...r.run].join(' '))
  for (const a of ALWAYS) check(`unrelated: ${a} still runs`, r.run.has(a))

  r = candidate(b, 'lockfile', () => put('pnpm-lock.yaml', 'lockfileVersion: 9\n# moved\n'))
  check('a lockfile change runs every run', r.skip.size === 0)
  check('lockfile: and says why', /pnpm-lock\.yaml changed/.test(r.note), r.note)

  r = candidate(b, 'scripts-only', () =>
    put('package.json', JSON.stringify({ name: 't', version: '1.0.1', scripts: { a: 'y', generate: 'tsx scripts/gen.ts' }, dependencies: { react: '18' } }, null, 2)),
  )
  check('package.json with only scripts/version changed → selection goes on', r.skip.has('tests/imp.smoke.mjs'))

  r = candidate(b, 'dependency', () =>
    put('package.json', JSON.stringify({ name: 't', version: '1.0.0', scripts: { a: 'x', generate: 'tsx scripts/gen.ts' }, dependencies: { react: '19' } }, null, 2)),
  )
  check('a dependency change in package.json runs every run', r.skip.size === 0)

  r = candidate(b, 'loose', () => put('src/app/lib/b.ts', 'export const b = 3\n'), { loose: true })
  check('an uncommitted change counts too', r.run.has('tests/imp.smoke.mjs'))

  r = candidate(b, 'no-base', () => put('src/other.ts', 'export const other = 3\n'), { baseArg: 'f'.repeat(40) })
  check('a base git does not know → every run runs', r.skip.size === 0)
  check('no-base: and says why', /every run runs/.test(r.note), r.note)

  // The gate's own `bolt_auswahl`, cut from tests/core-flows-gate.sh as it
  // stands, driven in the throwaway tree: what it keeps, and when it keeps all.
  const gate = readFileSync(path.join(HERE, 'core-flows-gate.sh'), 'utf8')
  const m = /^bolt_auswahl\(\) \{\n[\s\S]*?\n\}\n/m.exec(gate)
  const e = /^bolt_stempel_erneuern\(\) \{\n[\s\S]*?\n\}\n/m.exec(gate)
  check('the gate defines bolt_auswahl and bolt_stempel_erneuern', Boolean(m && e))
  put('zz-auswahl.bash', `${m?.[0] ?? ''}\n${e?.[0] ?? ''}\nlaeufe=(${Object.keys(RUNS).join(' ')})\narten=(); phasen=(); for l in "\${laeufe[@]}"; do arten+=(tsx); phasen+=(1); done\nbolt_auswahl\nprintf 'KEPT %s\\n' "\${laeufe[@]}"\n[ "\${ZZ_ENDE:-}" = 1 ] && bolt_stempel_erneuern\ntrue\n`)
  const auswahl = (env, head = 'c-unrelated') => {
    git('checkout', '-q', '-f', head)
    const out = execFileSync('bash', ['zz-auswahl.bash'], { cwd: root, encoding: 'utf8', env: { ...process.env, GATE_AUSWAHL_BASIS: b, ...env } })
    return { out, kept: out.split('\n').filter(l => l.startsWith('KEPT ')).length }
  }
  const total = Object.keys(RUNS).length
  const stempel = path.join(root, 'stamp', 'bolt-full-run')
  let a = auswahl({ GATE_AUSWAHL_STEMPEL: stempel })
  check('bolt: no stamp yet → a full pass', a.kept === total, a.out)
  check('bolt: a full pass that did not end sets no stamp (2563p)', !existsSync(stempel))
  a = auswahl({ GATE_AUSWAHL_STEMPEL: stempel, ZZ_ENDE: '1' })
  check('bolt: the full pass ended → the stamp is set', a.kept === total && existsSync(stempel), a.out)
  a = auswahl({ GATE_AUSWAHL_STEMPEL: stempel })
  check('bolt: fresh stamp → untouched warn runs are skipped', a.kept < total && /skipped/.test(a.out), a.out)
  const alt = Date.now() / 1000 - 25 * 3600
  utimesSync(stempel, alt, alt)
  a = auswahl({ GATE_AUSWAHL_STEMPEL: stempel })
  check('bolt: stamp older than 24 h → a full pass again', a.kept === total, a.out)
  a = auswahl({ GATE_AUSWAHL: '0' })
  check('bolt: GATE_AUSWAHL=0 → a full pass', a.kept === total, a.out)
  a = auswahl({ GATE_AUSWAHL_BASIS: '' }, b)
  check('bolt: the state is the base itself → a full pass', a.kept === total, a.out)
} catch (e) {
  bad++
  console.log(`✗ the self-test itself broke: ${e?.stack ?? e}`)
} finally {
  rmSync(root, { recursive: true, force: true })
}

console.log(`\n${bad === 0 ? 'OK' : 'RED'}: ${ok} passed, ${bad} failed · gate-selection self-test`)
process.exit(bad === 0 ? 0 : 1)
