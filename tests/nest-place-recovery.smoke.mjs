// Smoke: recovery per place (5671, card 10 „Places").
//
// Driven: the REAL place handlers (`createPlaceHandler`) behind the REAL
// listener (`startByteListener`, daemon/nest/byte-server.js) — an owner place
// and one guest place, each with its own store and its own recovery vault.
// Held here:
//
//   1. GET /nest/recovery finds the guest's vault by the guest's recoveryId
//      WITHOUT `X-Nest-Place` (the recovering device may not know the tag),
//      and the owner's by the owner's
//   2. with the guest's tag the guest's mark works too
//   3. a mark no place holds is a failed sign-in (401)
//   4. the owner's account cannot read the guest's vault: its state door
//      shows only its own mark
//   5. the owner's account cannot reset the guest's vault: its PUT (replace)
//      and DELETE change only its own; the guest's stays findable
//
// Mutant (tests/mutants/tests/nest-place-recovery.smoke.mjs.patch): GET
// looks only at the place the request reached — 1 goes red.
//
// Runs as:  node tests/nest-place-recovery.smoke.mjs

import assert from 'node:assert';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFsStorage } from '../daemon/nest/fs-storage.js';
import { openNestStore } from '../daemon/nest/account-store.js';
import { createNestStorage } from '../daemon/nest/nest-storage.js';
import { createPlaceHandler, startByteListener, createAuthThrottle } from '../daemon/nest/byte-server.js';
import { deriveNestByteMaterial, encryptResponseBody } from '../daemon/nest/nest-byte-crypto.js';
import { smokePort } from '../signaling-server/test-port.mjs';

const root = mkdtempSync(join(tmpdir(), 'nest-place-recovery-'));
const guestDir = join(root, 'places', 'g1');
const GUEST_TAG = 'guest-tag-5671-aaaa';
const OWNER_MARK = 'ownerMark5671_aaaaaaaaaaaaaaaa';
const GUEST_MARK = 'guestMark5671_bbbbbbbbbbbbbbbb';
const OWNER_VAULT = 'T3duZXJWYXVsdDU2NzFvd25lclZhdWx0NTY3MW93bmVyVmF1bHQ1Njcx';
const GUEST_VAULT = 'R3Vlc3RWYXVsdDU2NzFndWVzdFZhdWx0NTY3MWd1ZXN0VmF1bHQ1Njcx';

let failures = 0;
async function check(name, fn) {
  try { await fn(); console.log(`ok   ${name}`); }
  catch (err) { failures++; console.log(`FAIL ${name}\n     ${err.message}`); }
}

const cfg = { bytePort: 0, byteHost: '127.0.0.1', byteMaxBytes: 4 * 1024 * 1024, allowedOrigins: '', dataDir: root };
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
  return { place, material, store };
}

let door = null;
try {
  cfg.bytePort = await smokePort();
  const own = makePlace(root, 'owner-secret-5671', 'Owner-Nest', { owner: true, tag: null });
  mkdirSync(guestDir, { recursive: true });
  const guest = makePlace(guestDir, 'guest-secret-5671', 'Guest-Place', { owner: false, tag: GUEST_TAG });
  places.push(own.place, guest.place);
  own.store.saveRecoveryVault({ recoveryId: OWNER_MARK, sealed: OWNER_VAULT });
  guest.store.saveRecoveryVault({ recoveryId: GUEST_MARK, sealed: GUEST_VAULT });
  door = startByteListener({
    cfg,
    places: { owner: () => places[0], byTag: (t) => (t === GUEST_TAG ? guest.place : null), all: () => places },
    throttle,
  });
  await once(door.server, 'listening');
  const url = `http://127.0.0.1:${cfg.bytePort}`;
  const call = (method, path, token, extra = {}, body = undefined) =>
    fetch(`${url}${path}`, { method, headers: { authorization: `Bearer ${token}`, ...extra }, body });

  await check('1. the vault is found by its mark across places, without a tag', async () => {
    const g = await call('GET', '/nest/recovery', GUEST_MARK);
    assert.strictEqual(g.status, 200, 'the guest mark at the owner address');
    assert.strictEqual((await g.json()).sealed, GUEST_VAULT);
    const o = await call('GET', '/nest/recovery', OWNER_MARK);
    assert.strictEqual(o.status, 200);
    assert.strictEqual((await o.json()).sealed, OWNER_VAULT);
  });

  await check('2. with the guest tag the guest mark works', async () => {
    const g = await call('GET', '/nest/recovery', GUEST_MARK, { 'x-nest-place': GUEST_TAG });
    assert.strictEqual(g.status, 200);
    assert.strictEqual((await g.json()).sealed, GUEST_VAULT);
  });

  await check('3. a mark no place holds is a failed sign-in', async () => {
    const r = await call('GET', '/nest/recovery', 'nobodysMark5671_cccccccccccccc');
    assert.strictEqual(r.status, 401);
    throttle.succeed('127.0.0.1');
    throttle.succeed('::ffff:127.0.0.1');
  });

  await check('4. the owner\'s state door shows only its own mark', async () => {
    const r = await call('GET', '/nest/recovery/state', own.material.authToken);
    assert.strictEqual(r.status, 200);
    const j = await r.json();
    assert.strictEqual(j.recoveryId, OWNER_MARK);
    assert.ok(!JSON.stringify(j).includes(GUEST_MARK), 'no guest mark in the owner\'s answer');
  });

  await check('5. the owner cannot reset the guest\'s vault', async () => {
    const NEW_MARK = 'ownerNewMark5671_dddddddddddddd';
    const NEW_VAULT = 'TmV3T3duZXJWYXVsdDU2NzFuZXdPd25lclZhdWx0NTY3MW5ld093bmVy';
    const plain = Buffer.from(JSON.stringify({ recoveryId: NEW_MARK, sealed: NEW_VAULT, replace: true }), 'utf8');
    const p = await call('PUT', '/nest/recovery', own.material.authToken, {}, encryptResponseBody(own.material.key, plain));
    assert.strictEqual(p.status, 200, 'owner PUT');
    assert.strictEqual(guest.store.loadRecoveryVault().recoveryId, GUEST_MARK, 'the guest vault after the owner\'s PUT');
    const d = await call('DELETE', '/nest/recovery', own.material.authToken);
    assert.strictEqual(d.status, 200, 'owner DELETE');
    assert.strictEqual(own.store.loadRecoveryVault(), null, 'the owner\'s own vault is gone');
    const g = await call('GET', '/nest/recovery', GUEST_MARK);
    assert.strictEqual(g.status, 200, 'the guest vault is still found');
    assert.strictEqual((await g.json()).sealed, GUEST_VAULT);
  });
} finally {
  door?.close();
  for (const p of places) p.close();
  for (const s of opened) { try { s.close(); } catch {} }
  rmSync(root, { recursive: true, force: true });
}

if (failures) { console.log(`nest-place-recovery.smoke: ${failures} RED`); process.exit(1); }
console.log('nest-place-recovery.smoke: all green');
