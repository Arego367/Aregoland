// 3510gc — the node program carries every library it loads. A fresh node
// (installer bundle, Docker image) installs only daemon/package.json's
// libraries as daemon/package-lock.json pins them; the daemon smokes resolve
// from the repo root's node_modules and could not see a hole there (ts-mls
// 1.6.2 imports @noble/hashes without naming it — every new node died at
// load). Measured:
//   1. every package a runtime file of the node imports (from index.js on,
//      also loaded later) is a dependency in daemon/package.json;
//   2. every ES import of every library in daemon/package-lock.json names a
//      package that lock carries too (or one of Node's own modules) — read
//      from the installed library at the lock's version;
//   3. the installer bundle carries daemon/package.json's dependencies and
//      its package-lock.json (scripts/publish-node-installer.sh, built
//      without Go).
//
// Run: `node daemon/package-deps.smoke.mjs`.

import { readFileSync, readdirSync, statSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';

let ok = 0, fail = 0;
const check = (cond, label) => { if (cond) { ok++; console.log(`✓ ${label}`); } else { fail++; console.error(`✗ ${label}`); } };
const DAEMON = dirname(fileURLToPath(import.meta.url));
const REPO = join(DAEMON, '..');
const pkg = JSON.parse(readFileSync(join(DAEMON, 'package.json'), 'utf8'));
const lock = JSON.parse(readFileSync(join(DAEMON, 'package-lock.json'), 'utf8'));
const builtin = new Set(builtinModules);
const pkgName = (spec) => (spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0]);
const isBuiltin = (spec) => spec.startsWith('node:') || builtin.has(pkgName(spec));
const bareImports = (text) => [...text.matchAll(/(?:^|[\s;])(?:import|export)\s[^'"]*?from\s*['"]([^'"./][^'"]*)['"]|import\s*\(\s*['"]([^'"./][^'"]*)['"]\s*\)|^\s*import\s+['"]([^'"./][^'"]*)['"]/gm)]
  .map((m) => m[1] ?? m[2] ?? m[3]);

console.log('1. what the node\'s own files import');
const seen = new Set();
const needed = new Set();
const walk = (rel) => {
  if (seen.has(rel)) return;
  seen.add(rel);
  const text = readFileSync(join(DAEMON, rel), 'utf8');
  for (const s of bareImports(text)) if (!isBuiltin(s)) needed.add(pkgName(s));
  for (const [, r] of text.matchAll(/(?:from|import\()\s*'(\.\.?\/[^']+\.js)'/g)) walk(join(dirname(rel), r).replace(/^\.\//, ''));
};
walk('index.js');
const deps = Object.keys(pkg.dependencies ?? {});
const missing1 = [...needed].filter((n) => !deps.includes(n));
check(seen.size > 30 && missing1.length === 0, `${seen.size} files, packages ${[...needed].sort().join(', ')} — all in daemon/package.json${missing1.length ? ` (missing: ${missing1.join(', ')})` : ''}`);

console.log('2. what the libraries import');
const locked = new Map(Object.entries(lock.packages ?? {}).filter(([k, v]) => k.startsWith('node_modules/') && !v.dev).map(([k, v]) => [k.slice('node_modules/'.length), v]));
const lockedNames = new Set([...locked.keys()].map((k) => k.split('/node_modules/').pop()));
const dirOf = (name, version) => {
  for (const base of [join(DAEMON, 'node_modules', name), join(REPO, 'node_modules', name)]) {
    try { if (JSON.parse(readFileSync(join(base, 'package.json'), 'utf8')).version === version) return base; } catch {}
  }
  return null;
};
const jsFiles = (dir, out = []) => {
  for (const f of readdirSync(dir)) {
    if (f === 'node_modules') continue;
    const p = join(dir, f);
    const st = statSync(p);
    if (st.isDirectory()) jsFiles(p, out);
    else if (/\.(m?js)$/.test(f)) out.push(p);
  }
  return out;
};
const holes = [];
const unread = [];
let scanned = 0;
for (const [key, v] of locked) {
  const name = key.split('/node_modules/').pop();
  const dir = dirOf(name, v.version);
  if (!dir) { unread.push(`${name}@${v.version}`); continue; }
  const meta = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  if (meta.type !== 'module' && !jsFiles(dir).some((f) => f.endsWith('.mjs'))) continue; // CommonJS: no ES imports to follow
  scanned++;
  const optional = new Set(Object.entries(meta.peerDependenciesMeta ?? {}).filter(([, m]) => m?.optional).map(([n]) => n));
  for (const f of jsFiles(dir)) {
    for (const s of bareImports(readFileSync(f, 'utf8'))) {
      const n = pkgName(s);
      if (isBuiltin(s) || n === name || lockedNames.has(n) || optional.has(n)) continue;
      holes.push(`${name} → ${n}`);
    }
  }
}
check(unread.length === 0, `every locked library found at its version${unread.length ? ` (not found: ${unread.join(', ')})` : ''}`);
check(scanned > 0 && holes.length === 0, `${scanned} ES libraries read, each import carried by the lock${holes.length ? ` (missing: ${[...new Set(holes)].join(', ')})` : ''}`);

console.log('3. the installer bundle');
const out = mkdtempSync(join(tmpdir(), 'pkgdeps-'));
const noGo = (process.env.PATH ?? '').split(':').filter((d) => !existsSync(join(d, 'go'))).join(':');
const built = spawnSync('bash', [join(REPO, 'scripts/publish-node-installer.sh'), out], { encoding: 'utf8', env: { ...process.env, PATH: noGo } });
const list = spawnSync('python3', ['-c', 'import sys,tarfile,json\nt=tarfile.open(sys.argv[1])\nprint(json.dumps({"names":t.getnames(),"pkg":json.loads(t.extractfile("aregoland-node/package.json").read()),"lock":t.extractfile("aregoland-node/package-lock.json").read().decode()}))', join(out, 'knoten/knoten-bundle.tar.gz')], { encoding: 'utf8' });
let bundle = null;
try { bundle = JSON.parse(list.stdout); } catch {}
check(built.status === 0 && bundle && JSON.stringify(bundle.pkg.dependencies) === JSON.stringify(pkg.dependencies), 'its package.json names daemon/package.json\'s dependencies');
check(bundle && bundle.lock === readFileSync(join(DAEMON, 'package-lock.json'), 'utf8'), 'and carries its package-lock.json');
rmSync(out, { recursive: true, force: true });

console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
