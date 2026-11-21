// Smoke: a Nest installs and updates only a bundle the release key signed (5138).
//
// Before 5138 a Nest's update rested on TLS alone: whoever could write
// aregoland.eu/nest/ had root on every Nest. Now installer and updater read the
// delivery's signed checksum list (SHA256SUMS + SHA256SUMS.minisig) and take a
// bundle only when its sha256 is the list's `nest/nest-bundle.tar.gz`.
//
//   1. The real thing: the live list of 21.11.2026 (tests/fixtures/
//      nest-signed-list/) verifies with TRUSTED_KEYS and names the bundle of
//      that day; one changed byte in the list → refused.
//   2. verifyMinisign with a throwaway key: "ED" and legacy "Ed" pass; a
//      changed list, an untrusted key, a changed trusted comment, garbage → no.
//   3. checkSignedBundle: a sha not in the list, a sha under another path, an
//      unreachable list, a list signed earlier than the installed one → no;
//      key rotation: the Nest trusts only the OLD key, SHA256SUMS.minisig is
//      the new key's, SHA256SUMS.old.minisig the old one's → yes.
//   4. runUpdater: an unsigned waiting version → nothing downloaded, nothing
//      stopped, state failed with the reason, no 6-h pause (no lastFailedAt),
//      nothing offered; a signed one → applied and its signing time kept.
//   5. install.sh's own check (NEST_SIGNED_CHECK_JS): good bundle → its sha and
//      signing time; a changed bundle, a foreign key → refused (exit ≠ 0).
//   6. install.sh and nest-updater.js trust the same keys, and
//      publish-nest-installer.sh refuses a bundle where they differ.
//
// Mutant (tests/mutants/tests/nest-signed-update.smoke.mjs.patch): the updater
// skips the signature check — 4 goes red.
//
// Run:  npx tsx tests/nest-signed-update.smoke.mjs

import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  TRUSTED_KEYS, SIGNATURE_SUFFIXES, checkSignedBundle, parseSums, runUpdater, verifyMinisign, SELF_FILES,
} from '../daemon/nest/nest-updater.js';
import { readStatusFile, writePolicyFile, writeStatusFile } from '../daemon/nest/nest-update.js';
import { sumsList, testSigner } from './nest-minisign.helpers.mjs';

const root = resolve(import.meta.dirname, '..');
let failed = 0;
async function check(name, fn) {
  try { await fn(); console.log(`  ok  ${name}`); }
  catch (err) { failed++; console.log(`  RED ${name}: ${err?.message ?? err}`); }
}
const roots = [];
const temp = (p) => { const d = mkdtempSync(join(tmpdir(), p)); roots.push(d); return d; };
const sha = (b) => createHash('sha256').update(b).digest('hex');
const served = (files) => async (url) => { if (!(url in files)) throw new Error('HTTP 404'); return files[url]; };

// ── 1. The real list and the real key ─────────────────────────────────────────
const FIX = join(root, 'tests/fixtures/nest-signed-list');
const LIVE_LIST = readFileSync(join(FIX, 'SHA256SUMS'), 'utf8');
const LIVE_SIG = readFileSync(join(FIX, 'SHA256SUMS.minisig'), 'utf8');
const LIVE_BUNDLE = '271391e1665cfd51b5d81989b5529033ec7d9744f8b8cf9e0fef97ff83a64c57';

await check('1 the live list verifies with the release key and names the bundle', async () => {
  const v = verifyMinisign(Buffer.from(LIVE_LIST), LIVE_SIG, TRUSTED_KEYS);
  assert.ok(v.ok, v.error);
  assert.strictEqual(v.keyId, '4F3FA8E7A6208924');
  assert.strictEqual(v.signedAt, 1795214628);
  const r = await checkSignedBundle({ sha: LIVE_BUNDLE, sumsUrl: 'L', fetchText: served({ L: LIVE_LIST, 'L.minisig': LIVE_SIG }) });
  assert.ok(r.ok, r.error);
});

await check('1 one changed byte in the live list → refused', () => {
  const bent = LIVE_LIST.replace(LIVE_BUNDLE, LIVE_BUNDLE.replace(/^2/, '3'));
  assert.notStrictEqual(bent, LIVE_LIST);
  assert.ok(!verifyMinisign(Buffer.from(bent), LIVE_SIG, TRUSTED_KEYS).ok);
});

// ── 2. verifyMinisign ─────────────────────────────────────────────────────────
const key = testSigner();
const other = testSigner();
const LIST = sumsList('b'.repeat(64));

await check('2 ED and legacy Ed signatures pass, with the signed time', () => {
  const v = verifyMinisign(Buffer.from(LIST), key.sign(LIST, { timestamp: 42 }), [key.keyLine]);
  assert.ok(v.ok && v.signedAt === 42 && v.keyId === key.id, JSON.stringify(v));
  assert.ok(verifyMinisign(Buffer.from(LIST), key.sign(LIST, { legacy: true }), [key.keyLine]).ok, 'legacy');
});

await check('2 changed list, untrusted key, changed trusted comment, garbage → refused', () => {
  const sig = key.sign(LIST);
  assert.ok(!verifyMinisign(Buffer.from(LIST + ' '), sig, [key.keyLine]).ok, 'changed list');
  const foreign = verifyMinisign(Buffer.from(LIST), other.sign(LIST), [key.keyLine]);
  assert.ok(!foreign.ok && /untrusted key/.test(foreign.error), foreign.error);
  const lines = sig.split('\n');
  lines[2] = 'trusted comment: timestamp:9999999999\tfile:eingabe';
  assert.ok(!verifyMinisign(Buffer.from(LIST), lines.join('\n'), [key.keyLine]).ok, 'trusted comment');
  assert.ok(!verifyMinisign(Buffer.from(LIST), 'not a signature', [key.keyLine]).ok, 'garbage');
  assert.ok(!verifyMinisign(Buffer.from(LIST), sig, ['nonsense']).ok, 'no usable key');
});

// ── 3. checkSignedBundle ──────────────────────────────────────────────────────
await check('3 sha not in the list, under another path, list unreachable, older list → refused', async () => {
  const s = 'b'.repeat(64);
  const files = { L: LIST, 'L.minisig': key.sign(LIST, { timestamp: 100 }) };
  const keys = [key.keyLine];
  assert.ok((await checkSignedBundle({ sha: s, sumsUrl: 'L', fetchText: served(files), keys })).ok, 'baseline');
  assert.ok(!(await checkSignedBundle({ sha: 'c'.repeat(64), sumsUrl: 'L', fetchText: served(files), keys })).ok, 'not listed');
  const elsewhere = sumsList(s, { path: 'bundles/other.tar.gz' });
  assert.ok(!(await checkSignedBundle({ sha: s, sumsUrl: 'L', fetchText: served({ L: elsewhere, 'L.minisig': key.sign(elsewhere) }), keys })).ok, 'other path');
  assert.ok(!(await checkSignedBundle({ sha: s, sumsUrl: 'L', fetchText: served({}), keys })).ok, 'no list');
  assert.ok(!(await checkSignedBundle({ sha: s, sumsUrl: 'L', fetchText: served({ L: LIST }), keys })).ok, 'no signature');
  const older = await checkSignedBundle({ sha: s, sumsUrl: 'L', fetchText: served(files), keys, notBefore: 101 });
  assert.ok(!older.ok && /older/.test(older.error), older.error);
  assert.ok((await checkSignedBundle({ sha: s, sumsUrl: 'L', fetchText: served(files), keys, notBefore: 100 })).ok, 'same time is fine');
});

await check('3 key rotation: a Nest trusting only the old key reads SHA256SUMS.old.minisig', async () => {
  assert.deepStrictEqual(SIGNATURE_SUFFIXES, ['.minisig', '.old.minisig']);
  const oldKey = key, newKey = other;
  const files = { L: LIST, 'L.minisig': newKey.sign(LIST), 'L.old.minisig': oldKey.sign(LIST) };
  assert.ok((await checkSignedBundle({ sha: 'b'.repeat(64), sumsUrl: 'L', fetchText: served(files), keys: [oldKey.keyLine] })).ok, 'old Nest');
  assert.ok((await checkSignedBundle({ sha: 'b'.repeat(64), sumsUrl: 'L', fetchText: served(files), keys: [oldKey.keyLine, newKey.keyLine] })).ok, 'new Nest');
  delete files['L.old.minisig'];
  assert.ok(!(await checkSignedBundle({ sha: 'b'.repeat(64), sumsUrl: 'L', fetchText: served(files), keys: [oldKey.keyLine] })).ok, 'old key gone');
});

// ── 4. One updater run ────────────────────────────────────────────────────────
const BUNDLE = Buffer.from('a signed nest bundle');
function rig({ signedList = true, bundle = BUNDLE } = {}) {
  const r = temp('nest-signed-');
  const appDir = join(r, 'app'), dataDir = join(r, 'data'), statusDir = join(r, 'status'), libDir = join(r, 'lib'), unitDir = join(r, 'units');
  for (const d of [join(appDir, 'nest'), dataDir, statusDir, libDir, unitDir]) mkdirSync(d, { recursive: true });
  writeFileSync(join(appDir, 'nest', 'version.json'), JSON.stringify({ version: '1.0' }));
  writeFileSync(join(appDir, '.bundle-sha256'), 'a'.repeat(64) + '\n');
  writePolicyFile(dataDir, { mode: 'sofort' });
  writeStatusFile(statusDir, { state: 'idle', signedAt: 50 });
  const list = sumsList(signedList ? sha(BUNDLE) : 'd'.repeat(64));
  const calls = [];
  const deps = {
    dataDir, appDir, statusDir, libDir, unitDir, keys: [key.keyLine], sumsUrl: 'L',
    now: () => new Date('2026-11-21T04:00:00'),
    fetchJson: async () => ({ version: '1.1', sha256: sha(BUNDLE) }),
    fetchText: served({ L: list, 'L.minisig': key.sign(list, { timestamp: 77 }) }),
    download: async (_u, to) => { calls.push('download'); writeFileSync(to, bundle); },
    unpack: async (_t, to) => {
      calls.push('unpack');
      mkdirSync(join(to, 'nest'), { recursive: true });
      writeFileSync(join(to, 'nest', 'version.json'), JSON.stringify({ version: '1.1' }));
      for (const f of SELF_FILES) writeFileSync(join(to, 'nest', f), `new ${f}`);
    },
    npmInstall: async () => { calls.push('npm'); },
    service: async (what) => { calls.push(what); return true; },
  };
  return { statusDir, appDir, calls, deps };
}

await check('4 a waiting version the signed list does not name → nothing done, owner sees why', async () => {
  const r = rig({ signedList: false });
  const out = await runUpdater(r.deps);
  assert.strictEqual(out.reason, 'unsigned', JSON.stringify(out));
  assert.ok(!r.calls.includes('download') && !r.calls.includes('stop'), r.calls.join(','));
  const s = readStatusFile(r.statusDir);
  assert.strictEqual(s.state, 'failed');
  assert.ok(/signature/.test(s.lastError), s.lastError);
  assert.ok(!s.lastFailedAt, 'no 6-h pause: the next run looks again');
  assert.strictEqual(s.available, null, 'nothing offered');
});

await check('4 a signed waiting version → applied, its signing time kept', async () => {
  const r = rig();
  const out = await runUpdater(r.deps);
  assert.ok(out.applied, JSON.stringify(out));
  const s = readStatusFile(r.statusDir);
  assert.strictEqual(s.state, 'idle');
  assert.strictEqual(s.signedAt, 77);
});

// ── 5. install.sh's own check ─────────────────────────────────────────────────
const INSTALL = readFileSync(join(root, 'daemon/nest/install.sh'), 'utf8');
const JS = /\nNEST_SIGNED_CHECK_JS='\n([\s\S]*?)\n'\n/.exec(INSTALL)?.[1];

await check('5 install.sh: a signed bundle passes, a changed one and a foreign key do not', () => {
  assert.ok(JS, 'NEST_SIGNED_CHECK_JS found in install.sh');
  const d = temp('nest-install-check-');
  const list = sumsList(sha(BUNDLE));
  writeFileSync(join(d, 'SHA256SUMS'), list);
  writeFileSync(join(d, 'SHA256SUMS.minisig'), key.sign(list, { timestamp: 123 }));
  writeFileSync(join(d, 'good.tgz'), BUNDLE);
  writeFileSync(join(d, 'bad.tgz'), Buffer.concat([BUNDLE, Buffer.from('x')]));
  const run = (tar, keys) => spawnSync('node', ['-e', JS, join(d, 'SHA256SUMS'), join(d, tar), join(d, 'SHA256SUMS.minisig')],
    { encoding: 'utf8', env: { ...process.env, NEST_TRUSTED_KEYS: keys } });
  const good = run('good.tgz', key.keyLine);
  assert.strictEqual(good.status, 0, good.stderr);
  assert.strictEqual(good.stdout.trim(), `${sha(BUNDLE)} 123`);
  assert.notStrictEqual(run('bad.tgz', key.keyLine).status, 0, 'changed bundle');
  assert.notStrictEqual(run('good.tgz', other.keyLine).status, 0, 'foreign key');
  // And the real files: the live list with the keys install.sh carries.
  const live = spawnSync('node', ['-e', JS, join(FIX, 'SHA256SUMS'), join(d, 'good.tgz'), join(FIX, 'SHA256SUMS.minisig')],
    { encoding: 'utf8', env: { ...process.env, NEST_TRUSTED_KEYS: TRUSTED_KEYS.join(' ') } });
  assert.ok(/erwartet 271391e1/.test(live.stderr), `live list read, signature good, bundle differs: ${live.stderr}`);
});

// ── 6. The same keys on both sides ────────────────────────────────────────────
await check('6 install.sh and nest-updater.js trust the same keys; publish refuses a difference', () => {
  const inst = /^NEST_TRUSTED_KEYS="([^"]*)"$/m.exec(INSTALL)?.[1]?.split(/\s+/).filter(Boolean) ?? [];
  assert.deepStrictEqual([...inst].sort(), [...TRUSTED_KEYS].sort());
  const fake = temp('nest-keys-');
  mkdirSync(join(fake, 'scripts'));
  mkdirSync(join(fake, 'daemon'));
  copyFileSync(join(root, 'scripts/publish-nest-installer.sh'), join(fake, 'scripts/publish-nest-installer.sh'));
  for (const f of ['identity.js', 'websocket-client.js', 's3-client.js', 'wishes-crypto.js']) symlinkSync(join(root, 'daemon', f), join(fake, 'daemon', f));
  spawnSync('cp', ['-r', join(root, 'daemon/nest'), join(fake, 'daemon/nest')]);
  const path = join(fake, 'daemon/nest/install.sh');
  writeFileSync(path, readFileSync(path, 'utf8').replace(/^NEST_TRUSTED_KEYS="[^"]*"$/m, `NEST_TRUSTED_KEYS="${other.keyLine}"`));
  const out = join(fake, 'out');
  mkdirSync(out);
  const r = spawnSync('bash', [join(fake, 'scripts/publish-nest-installer.sh'), out], { encoding: 'utf8' });
  assert.notStrictEqual(r.status, 0, 'publish refused');
  assert.ok(/denselben Schlüsseln/.test(r.stderr), r.stderr.slice(-300));
  assert.ok(!existsSync(join(out, 'nest')), 'nothing published');
});

for (const d of roots) rmSync(d, { recursive: true, force: true });
assert.ok(parseSums(LIVE_LIST).size > 10);
console.log(failed ? `nest-signed-update: ${failed} RED` : 'nest-signed-update: all ok');
process.exit(failed ? 1 : 0);
