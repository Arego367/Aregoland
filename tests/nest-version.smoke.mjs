// Smoke: the Nest's version moves with its files (4225v).
//
// The app shows the Nest's version and the Nest updates itself when the
// published bundle differs. The version in daemon/nest/version.json is kept by
// hand; its `contentHash` covers every file the bundle carries
// (scripts/nest-version.mjs). This is red when a Nest file changed and the
// version was not raised — the fix is one command:
//   node scripts/nest-version.mjs bump
// Also checked: the hash really covers the bundle's files (a changed byte in
// one of them changes it).
//
// Mutant (tests/mutants/tests/nest-version.smoke.mjs.patch): the hash leaves
// out daemon/identity.js — the second check goes red.
//
// Run:  npx tsx tests/nest-version.smoke.mjs
import assert from 'node:assert';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bundleInputs, contentHash } from '../scripts/nest-version.mjs';

const repo = join(import.meta.dirname, '..');
let failed = 0;
const check = (name, fn) => {
  try { fn(); console.log(`  ok  ${name}`); } catch (err) { failed++; console.log(`  RED ${name}: ${err.message}`); }
};

check('version.json matches the Nest files', () => {
  const v = JSON.parse(readFileSync(join(repo, 'daemon/nest/version.json'), 'utf8'));
  assert.ok(/^\d+(\.\d+)+$/.test(v.version), `version ${v.version}`);
  assert.strictEqual(v.contentHash, contentHash(repo),
    `Nest files changed but the version is still ${v.version} — run: node scripts/nest-version.mjs bump`);
});

check('the hash covers the bundle files, also the shared ones', () => {
  const copy = mkdtempSync(join(tmpdir(), 'nest-version-'));
  try {
    cpSync(join(repo, 'daemon'), join(copy, 'daemon'), { recursive: true, filter: (p) => !p.includes('node_modules') });
    const before = contentHash(copy);
    const names = bundleInputs(copy).map((f) => f.slice(copy.length + 1));
    for (const must of ['daemon/nest/byte-server.js', 'daemon/nest/install.sh', 'daemon/nest/aregoland-nest-update.timer', 'daemon/identity.js']) {
      assert.ok(names.includes(must), `${must} is part of the hash`);
    }
    appendFileSync(join(copy, 'daemon/identity.js'), '\n// changed\n');
    assert.notStrictEqual(contentHash(copy), before, 'a changed shared file changes the hash');
    writeFileSync(join(copy, 'daemon/nest/version.json'), '{"version":"9.9","contentHash":"x"}');
    assert.strictEqual(contentHash(copy), contentHash(copy), 'stable');
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
});

console.log(failed ? `\nnest-version.smoke: ${failed} RED` : '\nnest-version.smoke: all green');
process.exit(failed ? 1 : 0);
