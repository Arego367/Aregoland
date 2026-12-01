// Smoke: one Nest, several places behind ONE listener (5668, card 10 „Places").
//
// Driven: the REAL place handlers (`createPlaceHandler`) behind the REAL
// listener (`startByteListener`, daemon/nest/byte-server.js) — an owner place
// and one guest place, each with its own data dir, store, storage and key.
// Held here:
//
//   1. no `X-Nest-Place` = the owner: the owner's token reads the owner's
//      settings; a guest's token without the tag is a failed sign-in
//   2. `X-Nest-Place: <guest tag>` reaches the guest place with the guest's
//      token; the owner's token there is refused
//   3. a tag no place carries = 401 (cannot be probed); the health probe and
//      the preflight stay answered, and the preflight allows the header
//   4. the sealed door needs no tag: an envelope sealed with the guest's key
//      runs on the guest place, one with the owner's key on the owner's, one
//      with a third key is a 401
//   5. only the owner's place lays the update and relay choice for the root
//      updater; the guest's data dir gets none
//
// Mutant (tests/mutants/tests/nest-places.smoke.mjs.patch): the listener
// ignores the tag and sends everything to the owner — 2 goes red.
//
// Runs as:  node tests/nest-places.smoke.mjs

import assert from 'node:assert';
import { once } from 'node:events';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFsStorage } from '../daemon/nest/fs-storage.js';
import { openNestStore } from '../daemon/nest/account-store.js';
import { createNestStorage } from '../daemon/nest/nest-storage.js';
import { createPlaceHandler, startByteListener, createAuthThrottle } from '../daemon/nest/byte-server.js';
import { deriveNestByteMaterial, sealedKey, sealEnvelope, openEnvelope } from '../daemon/nest/nest-byte-crypto.js';
import { smokePort } from '../signaling-server/test-port.mjs';

const root = mkdtempSync(join(tmpdir(), 'nest-places-'));
const ownerDir = root;
const guestDir = join(root, 'places', 'g1');
const GUEST_TAG = 'guest-tag-5668-aaaa';

let failures = 0;
async function check(name, fn) {
  try { await fn(); console.log(`ok   ${name}`); }
  catch (err) { failures++; console.log(`FAIL ${name}\n     ${err.message}`); }
}

const cfg = { bytePort: 0, byteHost: '127.0.0.1', byteMaxBytes: 4 * 1024 * 1024, allowedOrigins: '', dataDir: ownerDir };
const throttle = createAuthThrottle();
const places = [];
const opened = [];

function makePlace(dir, secret, name, { owner, tag }) {
  const store = openNestStore(dir);
  opened.push(store);
  store.set('device_name', name);
  const nestStorage = createNestStorage({ backend: createFsStorage(dir), store, limitBytes: null });
  const material = deriveNestByteMaterial(secret);
  const place = createPlaceHandler({
    cfg: { ...cfg, dataDir: dir }, nestStorage, material, store, account: { deviceId: `AC-${name}` },
    owner, tag, sealedPlaces: () => places, throttle,
  });
  return { place, material };
}

let door = null;
try {
  cfg.bytePort = await smokePort();
  const own = makePlace(ownerDir, 'owner-secret-5668', 'Owner-Nest', { owner: true, tag: null });
  const { mkdirSync } = await import('node:fs');
  mkdirSync(guestDir, { recursive: true });
  const guest = makePlace(guestDir, 'guest-secret-5668', 'Guest-Place', { owner: false, tag: GUEST_TAG });
  places.push(own.place, guest.place);
  door = startByteListener({
    cfg,
    places: { owner: () => places[0], byTag: (t) => (t === GUEST_TAG ? guest.place : null), all: () => places },
    throttle,
  });
  await once(door.server, 'listening');
  const url = `http://127.0.0.1:${cfg.bytePort}`;
  const get = (path, token, extra = {}) => fetch(`${url}${path}`, { headers: { authorization: `Bearer ${token}`, ...extra } });

  await check('1. no tag = the owner', async () => {
    const r = await get('/nest/settings', own.material.authToken);
    assert.strictEqual(r.status, 200);
    assert.strictEqual((await r.json()).deviceName, 'Owner-Nest');
    const g = await get('/nest/settings', guest.material.authToken);
    assert.strictEqual(g.status, 401, 'the guest token without its tag');
  });

  await check('2. the tag reaches the guest place', async () => {
    const r = await get('/nest/settings', guest.material.authToken, { 'x-nest-place': GUEST_TAG });
    assert.strictEqual(r.status, 200);
    assert.strictEqual((await r.json()).deviceName, 'Guest-Place');
    const o = await get('/nest/settings', own.material.authToken, { 'x-nest-place': GUEST_TAG });
    assert.strictEqual(o.status, 401, 'the owner token at the guest place');
  });

  await check('3. an unknown tag is a failed sign-in; health and preflight stay', async () => {
    const r = await get('/nest/settings', own.material.authToken, { 'x-nest-place': 'nobody-here-5668' });
    assert.strictEqual(r.status, 401);
    const h = await fetch(`${url}/nest/health`, { headers: { 'x-nest-place': 'nobody-here-5668' } });
    assert.strictEqual(h.status, 200);
    const p = await fetch(`${url}/nest/settings`, {
      method: 'OPTIONS',
      headers: { origin: 'https://app.aregoland.de', 'access-control-request-method': 'GET', 'access-control-request-headers': 'x-nest-place' },
    });
    assert.strictEqual(p.status, 204);
    assert.ok((p.headers.get('access-control-allow-headers') || '').includes('x-nest-place'), 'the preflight allows the header');
  });

  const sealedGet = async (k, token) => {
    const env = sealEnvelope(k, { v: 1, id: 'req-5668-0001', method: 'GET', path: '/nest/settings', headers: { authorization: `Bearer ${token}` } });
    const r = await fetch(`${url}/nest/sealed`, { method: 'POST', body: env });
    return { status: r.status, bytes: Buffer.from(await r.arrayBuffer()) };
  };

  await check('4. the sealed door tries every place\'s key', async () => {
    const gk = sealedKey(guest.material.authToken);
    const g = await sealedGet(gk, guest.material.authToken);
    assert.strictEqual(g.status, 200);
    const go = openEnvelope(gk, g.bytes);
    assert.strictEqual(go.head.status, 200);
    assert.strictEqual(JSON.parse(go.body.toString('utf8')).deviceName, 'Guest-Place');
    const ok = sealedKey(own.material.authToken);
    const o = await sealedGet(ok, own.material.authToken);
    const oo = openEnvelope(ok, o.bytes);
    assert.strictEqual(JSON.parse(oo.body.toString('utf8')).deviceName, 'Owner-Nest');
    const x = await sealedGet(sealedKey('a-third-token'), 'a-third-token');
    assert.strictEqual(x.status, 401);
  });

  await check('5. only the owner lays the updater\'s files', async () => {
    assert.ok(existsSync(join(ownerDir, 'update', 'policy.json')), 'owner policy');
    assert.ok(existsSync(join(ownerDir, 'update', 'relay.json')), 'owner relay');
    assert.ok(!existsSync(join(guestDir, 'update')), 'nothing in the guest dir');
  });
} finally {
  door?.close();
  for (const p of places) p.close();
  for (const s of opened) { try { s.close(); } catch {} }
  rmSync(root, { recursive: true, force: true });
}

if (failures) { console.log(`nest-places.smoke: ${failures} RED`); process.exit(1); }
console.log('nest-places.smoke: all green');
