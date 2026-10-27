// Smoke test: the web bundle's third-party list `licences.json` (3640f,
// scripts/licences.ts — the data of the „Lizenzen" page).
//
//   * `packageOf` finds the package of a module id in pnpm's layout, scoped or
//     not, with Rollup's `\0` and `?query`; a file outside node_modules has
//     none.
//   * On a copy of the repo's licence sources with made-up packages: a package
//     with its own licence file carries it; one declaring Apache-2.0 (or
//     „Apache-2.0 OR MIT") without a file gets our own Apache-2.0 text; one
//     declaring MIT with an author and no file gets the MIT text under that
//     author; one with no licence text at all, or no licence, FAILS the list
//     with its name — a notice we owe and would not give.
//   * The core's rows come from THIRD-PARTY.json with their texts; when it and
//     THIRD-PARTY.md disagree, the list fails. A crate without a licence file:
//     MIT under its Cargo holder, MPL-2.0 with the standard text (3901a).
//   * The fonts under public/fonts are rows with their own copyright line
//     (read out of the .woff2) above the OFL text.
//   * Every text a row names is in `texts`; identical texts are kept once.
//
// Runs as:  npx tsx tests/licences-list.smoke.mjs
// Mutant:   tests/mutants/tests/licences-list.smoke.mjs.patch (a package
//           without a licence text passes silently)

import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { buildLicenceList, packageOf } = await import(path.join(repo, 'scripts/licences.ts'));

let failed = 0;
const ok = (cond, what) => {
  console.log(`${cond ? '✓' : '✗'} ${what}`);
  if (!cond) failed++;
};
const throwsWith = (fn, needle) => {
  try {
    fn();
    return false;
  } catch (e) {
    return String(e).includes(needle);
  }
};

// ── packageOf ──
ok(packageOf('/r/node_modules/.pnpm/react@19.0.0/node_modules/react/index.js')?.name === 'react', 'packageOf: plain package in pnpm layout');
const scoped = packageOf('\0/r/node_modules/.pnpm/@noble+curves@2.0.1/node_modules/@noble/curves/esm/ed25519.js?commonjs-proxy');
ok(scoped?.name === '@noble/curves' && scoped.root === '/r/node_modules/.pnpm/@noble+curves@2.0.1/node_modules/@noble/curves', 'packageOf: scoped, with \\0 and ?query');
ok(packageOf('/r/src/app/lib/olm/index.ts') === null, 'packageOf: our own file has no package');

// ── a copy of the licence sources with made-up packages ──
const dir = mkdtempSync(path.join(tmpdir(), 'licences-'));
try {
  for (const f of ['LICENSE', 'scripts/licence-texts/MPL-2.0.txt', 'src/app/lib/core/wasm/THIRD-PARTY.json', 'src/app/lib/core/wasm/THIRD-PARTY.md']) {
    mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    cpSync(path.join(repo, f), path.join(dir, f));
  }
  cpSync(path.join(repo, 'public/fonts'), path.join(dir, 'public/fonts'), { recursive: true });
  const pkg = (name, json, files = {}) => {
    const root = path.join(dir, 'node_modules/.pnpm', `${name.replace('/', '+')}@1.0.0`, 'node_modules', name);
    mkdirSync(root, { recursive: true });
    writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name, version: '1.0.0', ...json }));
    for (const [f, t] of Object.entries(files)) writeFileSync(path.join(root, f), t);
    return root;
  };
  const own = pkg('own-file', { license: 'MIT', repository: 'git+https://example.org/own.git' }, { LICENSE: 'MIT License\n\nCopyright (c) Own Author\n' });
  const apache = pkg('@x/apache-only', { license: 'Apache-2.0 OR MIT' });
  const mit = pkg('mit-author', { license: 'MIT', author: { name: 'Ada Example' } });
  const bare = pkg('no-text', { license: 'BSD-3-Clause' });
  const none = pkg('no-licence', {}, { LICENSE: 'something' });

  const list = buildLicenceList({ projectDir: dir, commit: 'c0ffee', webRoots: [own, apache, mit] });
  const row = (n) => list.web.find((r) => r.name === n);
  ok(list.commit === 'c0ffee' && list.own.license === 'Apache-2.0', 'own row: Apache-2.0 and the commit');
  ok(list.texts[list.own.text] === readFileSync(path.join(repo, 'LICENSE'), 'utf-8'), 'own row: the repo LICENSE text');
  ok(list.texts[row('own-file').files[0].text].includes('Own Author'), 'a shipped licence file is carried');
  ok(row('own-file').repository === 'https://example.org/own', 'repository URL normalised');
  ok(row('@x/apache-only').files[0].text === list.own.text, 'Apache-2.0 OR MIT without a file: our Apache-2.0 text');
  const mitText = list.texts[row('mit-author').files[0].text];
  ok(mitText.startsWith('MIT License\n\nCopyright (c) Ada Example') && mitText.includes('Permission is hereby granted'), 'MIT with an author: the MIT text under that author');
  ok(!('author' in row('mit-author')), 'the author field does not go into the list');
  ok(list.core.length > 50 && list.core.every((c) => c.files.every((f) => typeof list.texts[f.text] === 'string')), 'core rows from THIRD-PARTY.json, every text present');
  ok(list.core.find((c) => c.name === 'vodozemac')?.license === 'Apache-2.0', 'core: vodozemac with its licence');
  ok(list.core.find((c) => c.name === 'matrix-pickle')?.files[0]?.file === 'LICENSE (standard text)', 'core: a crate without a file gets the standard Apache text');
  // 3901a: crates that ship no licence file — MIT under the holder Cargo.toml
  // names (openmls), MPL-2.0 with its standard text (hpke-rs).
  const oml = list.core.find((c) => c.name === 'openmls');
  ok(oml?.files[0]?.file === 'LICENSE (standard text, holder from package.json)' && list.texts[oml.files[0].text].startsWith('MIT License\n\nCopyright (c) OpenMLS Authors\n'), 'core: an MIT crate without a file gets the MIT text under its Cargo holder');
  const hpke = list.core.find((c) => c.name === 'hpke-rs');
  ok(hpke?.license === 'MPL-2.0' && list.texts[hpke.files[0]?.text]?.trimStart().startsWith('Mozilla Public License Version 2.0'), 'core: an MPL-2.0 crate without a file gets the MPL text');
  ok(list.core.every((c) => !('author' in c)), 'core: the holder field does not reach the list');
  const atk = row('Atkinson Hyperlegible');
  ok(atk?.license === 'OFL-1.1' && list.texts[atk.files[0].text].startsWith('Copyright 2020 Braille Institute of America, Inc.\n\nSIL OPEN FONT LICENSE'), 'font: its copyright line above the OFL text');
  ok(row('OpenDyslexic')?.license === 'OFL-1.1', 'font: OpenDyslexic listed');
  ok(list.web.every((r) => r.files.length && r.files.every((f) => typeof list.texts[f.text] === 'string')), 'every web row names texts that are there');
  const used = new Set([list.own.text, ...list.core.flatMap((c) => c.files.map((f) => f.text))]);
  ok(Object.keys(list.texts).length < list.core.length + list.web.length + 1 && used.size <= Object.keys(list.texts).length, 'identical texts kept once');

  ok(throwsWith(() => buildLicenceList({ projectDir: dir, commit: 'c', webRoots: [own, bare] }), 'no-text@1.0.0 (BSD-3-Clause) ships no licence text'), 'a package without a licence text fails the list, named');
  ok(throwsWith(() => buildLicenceList({ projectDir: dir, commit: 'c', webRoots: [none] }), 'no-licence@1.0.0 declares no licence'), 'a package without a licence fails the list, named');

  const md = path.join(dir, 'src/app/lib/core/wasm/THIRD-PARTY.md');
  writeFileSync(md, readFileSync(md, 'utf-8').replace('| vodozemac | 0.11.1 |', '| vodozemac | 9.9.9 |'));
  ok(throwsWith(() => buildLicenceList({ projectDir: dir, commit: 'c', webRoots: [own] }), 'THIRD-PARTY.json and THIRD-PARTY.md list different crates'), 'core lists that disagree fail the list');
  rmSync(path.join(dir, 'src/app/lib/core/wasm/THIRD-PARTY.json'));
  ok(throwsWith(() => buildLicenceList({ projectDir: dir, commit: 'c', webRoots: [own] }), 'missing'), 'a missing core list fails');
} finally {
  rmSync(dir, { recursive: true, force: true });
}

console.log(failed ? `\n${failed} check(s) red` : '\nall checks passed');
process.exit(failed ? 1 : 0);
