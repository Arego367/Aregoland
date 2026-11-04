// Smoke: a Nest's rest secret R survives a rotation of the account secret
// (4307p; card 10 „Nest — content sealed at rest", `nest-rest-secret.ts`,
// format `core/src/formats/nest_rest.rs`).
//
// The sealed objects' keys come from R, not from the account secret, which
// rotates whenever a device is removed (685). R lies on the Nest only wrapped
// under keys from the account secret. Driven: the REAL app code
// (`nestRestKeysFor`, the piece client) against the REAL byte server on a
// temp folder:
//
//   1. the first device meets a fresh Nest: it makes R, lays the first wrap,
//      and a photo goes up sealed;
//   2. the account secret rotates: the device that knows R wraps it under the
//      new secret — the same keys, the photo still opens;
//   3. a device that joins later (only the new secret, nothing cached) opens
//      R from the Nest and reads the photo;
//   4. a device that knows neither secret nor R gets no keys — and makes no
//      second R beside the one lying there;
//   5. a device in the rotation's read grace (current secret new, the one
//      before still held) opens R by the old wrap and adds the new one;
//   6. two devices meeting a fresh Nest at once agree on one R (the Nest
//      takes `create` only while no wrap lies there);
//   7. R lies nowhere on the Nest in the clear, and no route takes a wrap away.
//
// Mutant (tests/mutants/tests/nest-rest-rotation.smoke.mjs.patch): a device
// that knows R does not wrap it under the new secret — 2 and 3 go red.
//
// Run:  npx tsx tests/nest-rest-rotation.smoke.mjs

import assert from 'node:assert';
import { once } from 'node:events';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let failed = 0;
async function check(name, fn) {
  try { await fn(); console.log(`  ok  ${name}`); }
  catch (err) { failed++; console.log(`  RED ${name}: ${err?.stack ?? err}`); }
}

// ── Browser globals ──────────────────────────────────────────────────────────
const mem = {};
globalThis.localStorage = {
  getItem: (k) => (k in mem ? mem[k] : null),
  setItem: (k, v) => { mem[k] = String(v); },
  removeItem: (k) => { delete mem[k]; },
  key: (i) => Object.keys(mem)[i] ?? null,
  get length() { return Object.keys(mem).length; },
};
globalThis.indexedDB = { open() { const r = {}; queueMicrotask(() => { r.error = new Error('no idb'); r.onerror?.(); }); return r; } };
globalThis.window = { crypto: globalThis.crypto, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => true };
globalThis.CustomEvent ??= class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true });
const S1 = 'secret-4307p-before-rotation';
const S2 = 'secret-4307p-after-rotation';
const S3 = 'secret-4307p-second-rotation';
const EUDI = 'e'.repeat(64);
mem.aregoland_eudi_hash = EUDI;
mem.aregoland_account_secret = S1;
const CACHE = 'aregoland_nest_rest_secrets';

// ── The Nest ─────────────────────────────────────────────────────────────────
const { createFsStorage } = await import('../daemon/nest/fs-storage.js');
const { openNestStore } = await import('../daemon/nest/account-store.js');
const { createNestStorage } = await import('../daemon/nest/nest-storage.js');
const { startByteServer } = await import('../daemon/nest/byte-server.js');
const { smokePort } = await import('../signaling-server/test-port.mjs');

async function nest(tag) {
  const dir = mkdtempSync(join(tmpdir(), `nest-rest-rotation-${tag}-`));
  const store = openNestStore(dir);
  const nestStorage = createNestStorage({ backend: createFsStorage(dir), store, limitBytes: null });
  const cfg = { bytePort: await smokePort(), byteHost: '127.0.0.1', byteMaxBytes: 1 << 20, allowedOrigins: '', dataDir: join(dir, 'data') };
  // The Nest's byte key and token stay those of S1 here: what changes in this
  // smoke is only the secret the wraps are under (the hand-over of the token
  // after a rotation is 10.27's and has its own smokes).
  const handle = startByteServer({ cfg, nestStorage, accountSecret: S1, store, account: { deviceId: `AC-4307-P-${tag}`, deviceName: 'Nest' } });
  await once(handle.server, 'listening');
  return { dir, store, nestStorage, handle, url: `http://127.0.0.1:${cfg.bytePort}` };
}

const { whenCards } = await import('../src/app/lib/core/app-core.ts');
await whenCards();
const { deriveNestByteMaterial } = await import('../src/app/lib/nest/nest-byte-crypto.ts');
const { nestRestKeysFor, resetNestRestSecretMemo } = await import('../src/app/lib/nest/nest-rest-secret.ts');
const { nestRestAddress, nestRestWrap } = await import('../src/app/lib/nest/nest-rest-crypto.ts');
const { uploadToNest, downloadFromNest } = await import('../src/app/lib/nest/nest-piece-client.ts');
const { sealPiece } = await import('../src/app/lib/nest/nest-byte-crypto.ts');
const { nestFetch } = await import('../src/app/lib/nest/nest-auth.ts');

const mat = await deriveNestByteMaterial(EUDI, S1);
const A = await nest('a');
const B = await nest('b');

/** A device of its own: nothing cached, nothing found yet in this process. */
function freshDevice() {
  delete mem[CACHE];
  resetNestRestSecretMemo();
}
const addrOf = async (keys) => nestRestAddress(keys, '0'.repeat(64));

const photo = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(1.5 * 1024 * 1024)]);
const HASH = createHash('sha256').update(photo).digest('hex');
let firstAddr = null;
let R = null;

try {
  await check('1 the first device makes R on a fresh Nest; a photo goes up sealed', async () => {
    freshDevice();
    assert.strictEqual(A.store.listRestWraps().length, 0);
    const keys = await nestRestKeysFor(A.url, mat, S1);
    assert.ok(keys, 'keys found');
    firstAddr = await addrOf(keys);
    assert.strictEqual(A.store.listRestWraps().length, 1, 'one wrap laid');
    R = JSON.parse(mem[CACHE])[new URL(A.url).origin];
    assert.match(R, /^[0-9a-f]{64}$/, 'R cached on the device');
    const up = await uploadToNest(A.url, { ...mat, rest: keys }, { hash: HASH, area: 'photos', name: 'Foto-4307p.jpg', mime: 'image/jpeg', blob: new Blob([photo]) });
    assert.strictEqual(up.kind, 'ok', JSON.stringify(up));
  });

  await check('2 rotation: the device that knows R wraps it under the new secret — same keys, the photo opens', async () => {
    resetNestRestSecretMemo(); // the cache stays: this is the device that rotated
    const keys = await nestRestKeysFor(A.url, mat, S2, S1);
    assert.ok(keys);
    assert.strictEqual(await addrOf(keys), firstAddr, 'the same keys after the rotation');
    assert.strictEqual(A.store.listRestWraps().length, 2, 'the wrap of the new secret added, the old one kept');
    const back = await downloadFromNest(A.url, { ...mat, rest: keys }, HASH);
    assert.ok(back && Buffer.from(await back.arrayBuffer()).equals(photo), 'the photo opens');
  });

  await check('3 a device that joins later opens R from the Nest with the new secret only', async () => {
    freshDevice();
    const keys = await nestRestKeysFor(A.url, mat, S2);
    assert.ok(keys, 'R opened from the wrap');
    assert.strictEqual(await addrOf(keys), firstAddr);
    const back = await downloadFromNest(A.url, { ...mat, rest: keys }, HASH);
    assert.ok(back && Buffer.from(await back.arrayBuffer()).equals(photo), 'it reads the photo');
    assert.strictEqual(A.store.listRestWraps().length, 2, 'nothing new laid');
  });

  await check('4 a device knowing neither the secret nor R gets no keys and makes no second R', async () => {
    freshDevice();
    const before = A.store.listRestWraps();
    const keys = await nestRestKeysFor(A.url, mat, 'secret-4307p-unknown');
    assert.strictEqual(keys, null, 'no keys');
    assert.deepStrictEqual(A.store.listRestWraps(), before, 'the wraps are as they were');
    assert.ok(!mem[CACHE] || !JSON.parse(mem[CACHE])[new URL(A.url).origin], 'nothing cached');
  });

  await check('5 the read grace: a device on the next secret opens R by the old wrap and adds the new one', async () => {
    freshDevice();
    const keys = await nestRestKeysFor(A.url, mat, S3, S2);
    assert.ok(keys);
    assert.strictEqual(await addrOf(keys), firstAddr);
    assert.strictEqual(A.store.listRestWraps().length, 3, 'the wrap of S3 added');
    freshDevice();
    assert.strictEqual(await addrOf(await nestRestKeysFor(A.url, mat, S3)), firstAddr, 'S3 alone opens it now');
  });

  await check('6 two devices meeting a fresh Nest at once agree on one R', async () => {
    freshDevice();
    // The other device was a moment faster: its wrap lies there.
    const other = await nestRestWrap(S1, 'ab'.repeat(32));
    const body = await sealPiece(mat.key, new TextEncoder().encode(JSON.stringify({ ...other, create: true })));
    const res = await nestFetch(`${B.url}/nest/rest-wrap`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body }, mat.authToken);
    assert.strictEqual(res.status, 200);
    // A second `create` is refused …
    const again = await sealPiece(mat.key, new TextEncoder().encode(JSON.stringify({ ...(await nestRestWrap(S1, 'cd'.repeat(32))), create: true })));
    const res2 = await nestFetch(`${B.url}/nest/rest-wrap`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: again }, mat.authToken);
    assert.strictEqual(res2.status, 409);
    // … and this device takes the R lying there.
    const keys = await nestRestKeysFor(B.url, mat, S1);
    const theirs = (await import('../src/app/lib/nest/nest-rest-crypto.ts')).nestRestKeys('ab'.repeat(32));
    assert.strictEqual(await addrOf(keys), await addrOf(await theirs));
    assert.strictEqual(B.store.listRestWraps().length, 1);
  });

  await check('7 R lies nowhere on the Nest in the clear; no route takes a wrap away', async () => {
    const files = [];
    const walk = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else files.push({ p, b: readFileSync(p) }); } };
    walk(A.dir);
    for (const needle of [Buffer.from(R), Buffer.from(R, 'hex'), Buffer.from(R.toUpperCase())]) {
      const hit = files.find((f) => f.b.includes(needle));
      assert.ok(!hit, `R lies in ${hit?.p}`);
    }
    const del = await nestFetch(`${A.url}/nest/rest-wraps`, { method: 'DELETE' }, mat.authToken);
    assert.strictEqual(del.status, 405);
    assert.strictEqual(A.store.listRestWraps().length, 3);
  });
} finally {
  A.handle.server.close();
  B.handle.server.close();
  rmSync(A.dir, { recursive: true, force: true });
  rmSync(B.dir, { recursive: true, force: true });
}

if (failed) { console.log(`\nnest-rest-rotation.smoke: ${failed} RED`); process.exit(1); }
console.log('\nnest-rest-rotation.smoke: all green');
process.exit(0);
