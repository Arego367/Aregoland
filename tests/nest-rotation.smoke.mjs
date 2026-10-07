// Smoke: account-secret hand-over to the Nest after a rotation (2949f).
//
// The real byte server (daemon/nest/byte-server.js) with the rotation door
// (nest-rotation.js) against a stand-in registry (`/identity/list`). Checked:
//
//   1. GET /nest/rotate gives the Nest's id + public key, health says rot:1.
//   2. A hand-over from a device the registry lists is taken: the old bearer
//      gets 401 from then on, the new one 200 — without a restart.
//   3. The removed device (not in the registry) is refused, even with a valid
//      signature and envelope.
//   4. Replaying the taken hand-over (same stamp) → 409 stale.
//   5. A forged signature, an envelope for another Nest, a future stamp → refused.
//   6. Registry down → 503, nothing taken.
//   7. The stamp survives a restart (store), so the replay stays stale.
//   8. 3005q: a still-linked device posts its secret stamped minutes ahead,
//      then is removed; the owner's real rotation (stamped now, later than
//      that arrival) is taken — the future stamp does not outrank it.
//
// Mutant (tests/mutants/tests/nest-rotation.smoke.mjs.patch): the door no
// longer refuses a device the registry does not list — the removed device's
// own "rotation" is taken, and 3 goes red.
//
// Runs as:  node tests/nest-rotation.smoke.mjs

import assert from 'node:assert';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFsStorage } from '../daemon/nest/fs-storage.js';
import { openNestStore } from '../daemon/nest/account-store.js';
import { createNestStorage } from '../daemon/nest/nest-storage.js';
import { startByteServer } from '../daemon/nest/byte-server.js';
import { deriveNestByteMaterial } from '../daemon/nest/nest-byte-crypto.js';
import { deriveDeviceIdFromJwk, encryptNestHandoverForTest } from '../daemon/nest/account-crypto.js';
import { handoverSignedData } from '../daemon/nest/nest-rotation.js';
import { loadOrCreateIdentity, importPrivateKey, signWithKey } from '../daemon/identity.js';
import { smokePort } from '../signaling-server/test-port.mjs';

const dir = mkdtempSync(join(tmpdir(), 'nest-rotation-'));
const OLD = 'account-secret-before-removal';
const NEW = 'account-secret-after-removal';
const EUDI = 'eudi-hash-2949f';

let failures = 0;
async function check(name, fn) {
  try { await fn(); console.log(`ok   ${name}`); }
  catch (err) { failures++; console.log(`FAIL ${name}\n     ${err.message}`); }
}

async function newDevice() {
  const { subtle } = globalThis.crypto;
  const pair = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const full = await subtle.exportKey('jwk', pair.publicKey);
  const publicKeyJwk = { kty: full.kty, crv: full.crv, x: full.x, y: full.y };
  const privateKeyJwk = await subtle.exportKey('jwk', pair.privateKey);
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
}

// ── Stand-in registry ────────────────────────────────────────────────────────
let registryUp = true;
let linkedIds = new Set();
let nestAskedSigned = false;
const registry = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    if (!registryUp) { res.writeHead(502); res.end(); return; }
    const msg = JSON.parse(body || '{}');
    nestAskedSigned = typeof msg.signature === 'string' && msg.signature.length > 0 && msg.eudi_hash === EUDI;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ linked_identities: [...linkedIds].map((id) => ({ device_id: id, is_separated: false })) }));
  });
});

const nestIdentity = await loadOrCreateIdentity(dir);
const nestId = await deriveDeviceIdFromJwk(nestIdentity.publicKeyJwk);
const phone = await newDevice();
const removed = await newDevice();

let handle = null;
let store = null;
const cfg = { bytePort: 0, byteHost: '127.0.0.1', byteMaxBytes: 1024 * 1024, allowedOrigins: '', dataDir: dir, serverUrl: '' };

function startNest() {
  store = openNestStore(dir);
  if (!store.loadAccount()) {
    store.saveAccount({ eudiHash: EUDI, accountSecret: OLD, deviceId: nestId, deviceName: 'Nest' });
  }
  const account = store.loadAccount();
  const nest = createNestStorage({ backend: createFsStorage(dir), store, limitBytes: null });
  handle = startByteServer({ cfg, nestStorage: nest, accountSecret: account.accountSecret, store, account, identity: nestIdentity });
  return once(handle.server, 'listening');
}
function stopNest() { handle?.close(); handle = null; store?.close(); store = null; }

const base = () => `http://127.0.0.1:${cfg.bytePort}`;

async function handover(device, { rotatedAt, secret = NEW, forNest = nestId, badSig = false } = {}) {
  const sealed = await encryptNestHandoverForTest(forNest, nestIdentity.publicKeyJwk, {
    v: 1, nest: forNest, account_secret: secret, rotated_at: rotatedAt,
  });
  const key = await importPrivateKey(device.privateKeyJwk);
  let sig = await signWithKey(key, handoverSignedData(nestId, device.deviceId, rotatedAt, sealed));
  if (badSig) sig = await signWithKey(key, 'something else');
  const res = await fetch(`${base()}/nest/rotate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ v: 1, issuer: device.deviceId, issuer_jwk: device.publicKeyJwk, rotated_at: rotatedAt, sealed, sig }),
  });
  return res.status;
}

async function settingsStatus(secret) {
  const res = await fetch(`${base()}/nest/settings`, {
    headers: { Authorization: `Bearer ${deriveNestByteMaterial(secret).authToken}` },
  });
  return res.status;
}

try {
  registry.listen(0, '127.0.0.1');
  await once(registry, 'listening');
  cfg.serverUrl = `http://127.0.0.1:${registry.address().port}`;
  cfg.bytePort = await smokePort();
  await startNest();

  const R1 = new Date(Date.now() - 60_000).toISOString();

  await check('1 GET /nest/rotate gives id + key, health says rot:1', async () => {
    const info = await (await fetch(`${base()}/nest/rotate`)).json();
    assert.equal(info.deviceId, nestId);
    assert.equal(await deriveDeviceIdFromJwk(info.publicKeyJwk), nestId);
    assert.equal(info.publicKeyJwk.d, undefined, 'private part must never leave');
    assert.equal(info.rotatedAt, null);
    assert.equal((await (await fetch(`${base()}/nest/health`)).json()).rot, 1);
  });

  await check('3 the removed device is refused', async () => {
    linkedIds = new Set([nestId, phone.deviceId]);
    assert.equal(await handover(removed, { rotatedAt: R1, secret: 'chosen-by-the-removed-device' }), 403);
    assert.equal(await settingsStatus(OLD), 200, 'old secret still the one held');
  });

  await check('5 forged signature / other Nest / future stamp are refused', async () => {
    assert.equal(await handover(phone, { rotatedAt: R1, badSig: true }), 403);
    assert.equal(await handover(phone, { rotatedAt: R1, forNest: phone.deviceId }), 403);
    const future = new Date(Date.now() + 3600_000).toISOString();
    assert.equal(await handover(phone, { rotatedAt: future }), 403);
    assert.equal(await settingsStatus(OLD), 200);
  });

  await check('6 registry down → 503, nothing taken', async () => {
    registryUp = false;
    assert.equal(await handover(phone, { rotatedAt: R1 }), 503);
    registryUp = true;
    assert.equal(await settingsStatus(OLD), 200);
  });

  await check('2 a listed device hands over: old bearer 401, new 200', async () => {
    assert.equal(await handover(phone, { rotatedAt: R1 }), 200);
    assert.ok(nestAskedSigned, 'the Nest asked the registry with its own signature');
    assert.equal(await settingsStatus(OLD), 401);
    assert.equal(await settingsStatus(NEW), 200);
  });

  await check('4 replay of the taken hand-over → 409', async () => {
    assert.equal(await handover(phone, { rotatedAt: R1 }), 409);
  });

  await check('7 stamp survives a restart', async () => {
    stopNest();
    await startNest();
    // The first request after a restart may still ride a dead keep-alive
    // socket of the old server (the app retries that once, nestFetch). Wait
    // for the state — the Nest answers — not for the clock.
    for (let i = 0; ; i++) {
      try { if ((await fetch(`${base()}/nest/health`)).ok) break; } catch { /* old socket */ }
      if (i > 50) throw new Error('Nest did not come back');
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.equal(await settingsStatus(NEW), 200);
    assert.equal(await handover(phone, { rotatedAt: R1, secret: 'another' }), 409);
    const info = await (await fetch(`${base()}/nest/rotate`)).json();
    assert.equal(info.rotatedAt, R1);
  });

  await check('8 a future stamp does not outrank the owner\'s later rotation [core]', async () => {
    linkedIds = new Set([nestId, phone.deviceId, removed.deviceId]);
    const ahead = new Date(Date.now() + 5 * 60_000).toISOString();
    assert.equal(await handover(removed, { rotatedAt: ahead, secret: 'removed-device-secret' }), 200);
    const info = await (await fetch(`${base()}/nest/rotate`)).json();
    assert.ok(Date.parse(info.rotatedAt) <= Date.now(), 'the Nest keeps the arrival time, not the future stamp');
    linkedIds = new Set([nestId, phone.deviceId]);
    await new Promise((r) => setTimeout(r, 5));
    const real = new Date().toISOString();
    assert.equal(await handover(phone, { rotatedAt: real, secret: 'owner-secret-after-removal' }), 200);
    assert.equal(await settingsStatus('removed-device-secret'), 401);
    assert.equal(await settingsStatus('owner-secret-after-removal'), 200);
  });
} finally {
  stopNest();
  registry.close();
  rmSync(dir, { recursive: true, force: true });
}

if (failures) {
  console.log(`\n${failures} failed`);
  process.exit(1);
}
console.log('\nnest-rotation: all green');
