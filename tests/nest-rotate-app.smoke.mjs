// Smoke: the key hand-over to the Nest after a device was removed, as the APP
// sends it (4307au; card 10 „Nest — content sealed at rest", 10.27).
//
// Tester 4307at: after a removal the app's POST /nest/rotate got 400 — the Nest
// accepted only `AC-…` issuers, while the app names itself by its 24-hex device
// id (src/app/auth/device-id.ts, 376). The Nest kept the old key and every
// remaining device was locked out. tests/nest-rotation.smoke.mjs never saw it:
// it derives its device ids with the Nest's own function (`AC-…`).
//
// Here the hand-over is built with the APP's own pieces — its device id
// (`deriveDeviceIdFromJwk`), the core's signed string (`nestPieces.signedData`,
// as nest-secret-handover.ts asks it), the app's seal to the Nest
// (`encryptStringForRecipient`), the material wire (`nestMaterialWire`) and
// `signData` — in the v2 body nest-secret-handover.ts posts, against the REAL
// byte server with its rotation door and a stand-in account registry that
// lists ids the way the devices wrote them:
//
//   1. the app's hand-over (24-hex issuer) is taken; the new token reads, the old does not;
//   2. an id from before (12 hex) and the Nest's own spelling (AC-…) still work;
//   3. a device the registry no longer lists is refused, whatever its spelling;
//   4. the brake: other devices' old-key 401s from the same address do not
//      lock out the owner's hand-over, and once it is taken that address
//      gets in with the new key at once;
//   5. the hand-over door's own failures still brake (wrong signatures).
//
// Mutant (tests/mutants/tests/nest-rotate-app.smoke.mjs.patch): the door
// takes only `AC-…` issuers again — 1 goes red.
//
// Run:  npx tsx tests/nest-rotate-app.smoke.mjs

import assert from 'node:assert';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => { mem.set(k, String(v)); },
  removeItem: (k) => { mem.delete(k); },
  key: (i) => [...mem.keys()][i] ?? null,
  get length() { return mem.size; },
};

let failures = 0;
async function check(name, fn) {
  try { await fn(); console.log(`  ok  ${name}`); }
  catch (err) { failures++; console.log(`  RED ${name}: ${err?.stack ?? err}`); }
}

const { createFsStorage } = await import('../daemon/nest/fs-storage.js');
const { openNestStore } = await import('../daemon/nest/account-store.js');
const { createNestStorage } = await import('../daemon/nest/nest-storage.js');
const { startByteServer } = await import('../daemon/nest/byte-server.js');
const { deriveDeviceIdFromJwk: nestDeviceId } = await import('../daemon/nest/account-crypto.js');
const { loadOrCreateIdentity } = await import('../daemon/identity.js');
const { smokePort } = await import('../signaling-server/test-port.mjs');

const { whenCards, queryCard, CoreCard } = await import('../src/app/lib/core/app-core.ts');
await whenCards();
const { deriveDeviceIdFromJwk: appDeviceId } = await import('../src/app/auth/device-id.ts');
const { signData } = await import('../src/app/auth/crypto.ts');
const { encryptStringForRecipient } = await import('../src/app/lib/cross-owner-crypto.ts');
const { nestMaterialWire, deriveNestByteMaterial } = await import('../src/app/lib/nest/nest-byte-crypto.ts');

const EUDI = 'e'.repeat(64);
const OLD = 'secret-4307au-before-removal';
const dir = mkdtempSync(join(tmpdir(), 'nest-rotate-app-'));

async function appDevice() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const full = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const publicKeyJwk = { kty: full.kty, crv: full.crv, x: full.x, y: full.y };
  const privateKeyJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  return { deviceId: await appDeviceId(publicKeyJwk), publicKeyJwk, privateKeyJwk };
}

// ── Stand-in registry (/identity/list) — ids as the devices wrote them ───────
let linked = [];
const registry = createServer((req, res) => {
  let b = '';
  req.on('data', (c) => { b += c; });
  req.on('end', () => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ linked_identities: linked.map((id) => ({ device_id: id, is_separated: false })) }));
  });
});
registry.listen(0, '127.0.0.1');
await once(registry, 'listening');

const nestIdentity = await loadOrCreateIdentity(dir);
const nestId = await nestDeviceId(nestIdentity.publicKeyJwk);
const store = openNestStore(dir);
store.saveAccount({ eudiHash: EUDI, accountSecret: OLD, deviceId: nestId, deviceName: 'Nest' });
const account = store.loadAccount();
const cfg = { bytePort: await smokePort(), byteHost: '127.0.0.1', byteMaxBytes: 1 << 20, allowedOrigins: '', dataDir: dir, serverUrl: `http://127.0.0.1:${registry.address().port}` };
const handle = startByteServer({ cfg, nestStorage: createNestStorage({ backend: createFsStorage(dir), store, limitBytes: null }), material: account.material, store, account, identity: nestIdentity });
await once(handle.server, 'listening');
const base = `http://127.0.0.1:${cfg.bytePort}`;

/** The hand-over as nest-secret-handover.ts builds and posts it (v2). */
let clock = Date.parse('2026-11-06T06:00:00.000Z');
async function appHandover(device, secret, { issuer = device.deviceId, badSig = false } = {}) {
  const info = await (await fetch(`${base}/nest/rotate`)).json();
  const stamp = new Date((clock += 60_000)).toISOString();
  const sealed = await encryptStringForRecipient(info.deviceId, info.publicKeyJwk, JSON.stringify(
    { v: 2, nest: info.deviceId, ...(await nestMaterialWire(EUDI, secret)), rotated_at: stamp },
  ));
  const signed = queryCard(CoreCard.Cloud, { nestPieces: { q: 'signedData', nestId: info.deviceId, issuer, rotatedAt: stamp, sealed } });
  const sig = await signData({ keyType: 'jwk', privateKeyJwk: device.privateKeyJwk }, badSig ? 'something else' : signed);
  const res = await fetch(`${base}/nest/rotate`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ v: 2, issuer, issuer_jwk: device.publicKeyJwk, rotated_at: stamp, sealed, sig }),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}
const settings = async (secret) => (await fetch(`${base}/nest/settings`, {
  headers: { Authorization: `Bearer ${(await deriveNestByteMaterial(EUDI, secret)).authToken}` },
})).status;

try {
  const owner = await appDevice();
  const removed = await appDevice();

  await check('1 the app\'s hand-over (24-hex issuer) is taken; the new token reads, the old does not', async () => {
    assert.match(owner.deviceId, /^[0-9a-f]{24}$/, 'the app\'s id form');
    linked = [nestId, owner.deviceId];
    const r = await appHandover(owner, 'secret-4307au-after-1');
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.strictEqual(await settings('secret-4307au-after-1'), 200);
    assert.strictEqual(await settings(OLD), 401);
  });

  await check('2 an id from before (12 hex) and the Nest\'s spelling (AC-…) still work', async () => {
    const short = owner.deviceId.slice(0, 12);
    linked = [nestId, short];
    assert.strictEqual((await appHandover(owner, 'secret-4307au-after-2', { issuer: short })).status, 200);
    const ac = await nestDeviceId(owner.publicKeyJwk);
    assert.match(ac, /^AC-/);
    linked = [nestId, owner.deviceId];
    assert.strictEqual((await appHandover(owner, 'secret-4307au-after-3', { issuer: ac })).status, 200);
    assert.strictEqual(await settings('secret-4307au-after-3'), 200);
  });

  await check('3 a device the registry no longer lists is refused, in either spelling', async () => {
    linked = [nestId, owner.deviceId];
    assert.strictEqual((await appHandover(removed, 'secret-4307au-removed')).status, 403);
    assert.strictEqual((await appHandover(removed, 'secret-4307au-removed', { issuer: await nestDeviceId(removed.publicKeyJwk) })).status, 403);
    assert.strictEqual(await settings('secret-4307au-after-3'), 200, 'the owner\'s key stays');
    // Another device's key under the owner's id: the id does not follow from the key.
    assert.strictEqual((await appHandover(removed, 'x', { issuer: owner.deviceId })).status, 403);
  });

  await check('4 other devices\' old-key 401s do not lock out the hand-over; after it the address gets in', async () => {
    for (let i = 0; i < 14; i++) await settings('secret-4307au-after-2'); // the remaining devices, still on the old key
    assert.strictEqual(await settings('secret-4307au-after-3'), 429, 'the sign-in brake holds the address');
    const r = await appHandover(owner, 'secret-4307au-after-4');
    assert.strictEqual(r.status, 200, `the hand-over is not braked: ${JSON.stringify(r.body)}`);
    assert.strictEqual(await settings('secret-4307au-after-4'), 200, 'the address gets in with the new key at once');
  });

  await check('5 the door\'s own failures still brake (wrong signatures)', async () => {
    let last = 0;
    for (let i = 0; i < 12; i++) last = (await appHandover(owner, 'secret-4307au-bad', { badSig: true })).status;
    assert.strictEqual(last, 429, 'too many wrong hand-overs from one address → 429');
    assert.strictEqual(await settings('secret-4307au-after-4'), 200, 'the sign-in of the address is not touched by it');
  });
} finally {
  handle.close?.();
  handle.server?.close();
  registry.close();
  store.close();
  rmSync(dir, { recursive: true, force: true });
}

if (failures) { console.log(`\nnest-rotate-app.smoke: ${failures} RED`); process.exit(1); }
console.log('\nnest-rotate-app.smoke: all green');
process.exit(0);
