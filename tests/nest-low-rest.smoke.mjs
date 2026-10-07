// Smoke: the small Nest repairs of 2949an against the real byte server.
//
//   1. A signed CHANGING request cannot be sent twice: the same `Nest-Sig` on a
//      second PUT /nest/settings → 401 `replayed`; the same signature on a GET
//      still reads.
//   2. A file whose bytes were lost on disk is no longer vouched for
//      (`GET /nest/held` → held:false), and the next upload of the same content
//      writes it anew instead of reporting it as already there.
//   3. The sync store's rows count against the limit (`setExtraUsage`).
//
// Mutant (tests/mutants/tests/nest-low-rest.smoke.mjs.patch): the dedupe
// trusts the index again — 2 goes red.
//
// Runs as:  node tests/nest-low-rest.smoke.mjs

import assert from 'node:assert';
import { once } from 'node:events';
import { createHash, createHmac, createCipheriv, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, existsSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFsStorage } from '../daemon/nest/fs-storage.js';
import { openNestStore } from '../daemon/nest/account-store.js';
import { createNestStorage } from '../daemon/nest/nest-storage.js';
import { openSyncStore } from '../daemon/nest/sync-store.js';
import { startByteServer } from '../daemon/nest/byte-server.js';
import { deriveNestByteMaterial } from '../daemon/nest/nest-byte-crypto.js';
import { smokePort } from '../signaling-server/test-port.mjs';

const dir = mkdtempSync(join(tmpdir(), 'nest-low-rest-'));
const SECRET = 'account-secret-test-2949an';
const { key, authToken } = deriveNestByteMaterial(SECRET);
const cfg = { bytePort: 0, byteHost: '127.0.0.1', byteMaxBytes: 1024 * 1024, allowedOrigins: '', dataDir: dir };

let failures = 0;
async function check(name, fn) {
  try { await fn(); console.log(`ok   ${name}`); }
  catch (err) { failures++; console.log(`FAIL ${name}\n     ${err.message}`); }
}

const sig = (method, path, t = String(Date.now())) =>
  `Nest-Sig t=${t},s=${createHmac('sha256', authToken).update(`${method}\n${path}\n${t}`).digest('hex')}`;
function seal(plain) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([iv, ct, c.getAuthTag()]);
}

function allFiles(root) {
  const out = [];
  for (const name of readdirSync(root)) {
    const p = join(root, name);
    if (statSync(p).isDirectory()) out.push(...allFiles(p));
    else out.push(p);
  }
  return out;
}

let handle = null;
let store = null;
try {
  cfg.bytePort = await smokePort();
  store = openNestStore(dir);
  const backend = createFsStorage(dir);
  const nest = createNestStorage({ backend, store, limitBytes: null });
  handle = startByteServer({ cfg, nestStorage: nest, accountSecret: SECRET, store, account: { deviceId: 'AC-2949-A000-0000-0000-0000-0000' } });
  await once(handle.server, 'listening');
  const base = `http://127.0.0.1:${cfg.bytePort}`;

  await check('1 a signed PUT cannot be sent twice, a GET can', async () => {
    const auth = sig('PUT', '/nest/settings');
    const body = seal(Buffer.from(JSON.stringify({ deviceName: 'Nest A' })));
    const first = await fetch(`${base}/nest/settings`, { method: 'PUT', headers: { Authorization: auth }, body });
    assert.equal(first.status, 200);
    const again = await fetch(`${base}/nest/settings`, { method: 'PUT', headers: { Authorization: auth }, body });
    assert.equal(again.status, 401);
    assert.equal((await again.json()).error, 'replayed');
    const g = sig('GET', '/nest/settings');
    assert.equal((await fetch(`${base}/nest/settings`, { headers: { Authorization: g } })).status, 200);
    assert.equal((await fetch(`${base}/nest/settings`, { headers: { Authorization: g } })).status, 200);
  });

  await check('2 a lost file is not vouched for and is written anew', async () => {
    const bytes = randomBytes(2048);
    const hash = createHash('sha256').update(bytes).digest('hex');
    assert.ok((await nest.accept(hash, 'documents', bytes)).ok);
    const n = 'a'.repeat(32);
    const held = async () => (await (await fetch(`${base}/nest/held/${hash}?n=${n}`, { headers: { Authorization: sig('GET', `/nest/held/${hash}?n=${n}`) } })).json()).held;
    assert.equal(await held(), true);
    for (const f of allFiles(join(dir, 'objects'))) rmSync(f);
    assert.equal(await held(), false, 'a lost file must not be vouched for');
    const again = await nest.accept(hash, 'documents', bytes);
    assert.ok(again.ok);
    assert.ok(!again.deduped, 'must write anew, not dedupe against a lost file');
    assert.equal(await held(), true);
    assert.ok(existsSync(join(dir, 'objects')));
  });

  await check('3 sync rows count against the limit', async () => {
    const sync = openSyncStore(store.db);
    nest.setExtraUsage(() => sync.bytesUsed());
    const before = nest.usage();
    sync.applyChanges([{ pot: 'task', id: 't1', op: 'upsert', updatedAt: new Date().toISOString(), item: { text: 'x'.repeat(5000) } }]);
    assert.ok(nest.usage() >= before + 5000, `usage ${before} → ${nest.usage()}`);
  });
} finally {
  handle?.close();
  store?.close();
  rmSync(dir, { recursive: true, force: true });
}

if (failures) {
  console.log(`\n${failures} failed`);
  process.exit(1);
}
console.log('\nnest-low-rest: all green');
