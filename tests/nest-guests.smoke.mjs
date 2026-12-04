// Smoke: the guest places' registry and the space split (5669, card 10 „Guest places — registry and space").
//
// Driven: the REAL registry (`openPlaceRegistry`, daemon/nest/places.js) in a
// real owner nest.db, the REAL storage (`createNestStorage` with its room) and
// the REAL place handlers behind the REAL listener (daemon/nest/byte-server.js).
// Held here:
//
//   1. guestsMax: default 3, the owner sets 0..5, 6 and −1 are refused
//   2. the share at the invitation = limit / (guests + 1); the shares never pass
//      the limit; at guestsMax no place more
//   3. the owner fills only its room (limit − shares); a guest only its share,
//      and its usage counts only its own store
//   4. GET /nest/guests on the owner's door: name, space, online, nothing more (no
//      „zuletzt", 5354s) — a child's
//      place shows its share only; online after the guest's signed-in request,
//      and nothing of it lies in the owner's nest.db
//   5. PUT /nest/guests sets guestsMax (enc); 6 = 400; a guest place has no such
//      door (403); a guest cannot set its own limit (403); the owner cannot set
//      a limit under the shares (409)
//
// Mutant (tests/mutants/tests/nest-guests.smoke.mjs.patch): the owner's room
// ignores the shares — 3 goes red.
//
// Runs as:  node tests/nest-guests.smoke.mjs

import assert from 'node:assert';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFsStorage } from '../daemon/nest/fs-storage.js';
import { openNestStore } from '../daemon/nest/account-store.js';
import { createNestStorage } from '../daemon/nest/nest-storage.js';
import { openPlaceRegistry, GUESTS_CEILING } from '../daemon/nest/places.js';
import { createPlaceHandler, startByteListener, createAuthThrottle } from '../daemon/nest/byte-server.js';
import { deriveNestByteMaterial, encryptResponseBody } from '../daemon/nest/nest-byte-crypto.js';
import { smokePort } from '../signaling-server/test-port.mjs';

const root = mkdtempSync(join(tmpdir(), 'nest-guests-'));
const ownerDir = root;
let failures = 0;
async function check(name, fn) {
  try { await fn(); console.log(`ok   ${name}`); }
  catch (err) { failures++; console.log(`FAIL ${name}\n     ${err.message}`); }
}

const LIMIT = 1200;
const cfg = { bytePort: 0, byteHost: '127.0.0.1', byteMaxBytes: 4 * 1024 * 1024, allowedOrigins: '', dataDir: ownerDir };
const throttle = createAuthThrottle();
const opened = [];
const places = [];
let door = null;

try {
  const ownStore = openNestStore(ownerDir);
  opened.push(ownStore);
  const registry = openPlaceRegistry({ store: ownStore });

  await check('1. guestsMax 0..5, default 3', async () => {
    assert.strictEqual(GUESTS_CEILING, 5);
    assert.strictEqual(registry.guestsMax(), 3);
    for (const bad of [6, -1, 2.5, '4']) assert.strictEqual(registry.setGuestsMax(bad), false, `refused ${bad}`);
    assert.ok(registry.setGuestsMax(0));
    assert.strictEqual(registry.guestsMax(), 0);
    assert.deepStrictEqual(registry.add({ id: 'g0', name: 'x', limit: LIMIT }), { ok: false, error: 'full' });
    assert.ok(registry.setGuestsMax(3));
  });

  await check('2. shares at the invitation, never past the limit', async () => {
    const a = registry.add({ id: 'ga', name: 'Anna', limit: LIMIT });
    assert.ok(a.ok);
    assert.strictEqual(a.place.share, LIMIT / 2, 'one guest: limit / 2');
    assert.strictEqual(a.place.state, 'invited');
    const k = registry.add({ id: 'gk', name: 'Kind', child: true, limit: LIMIT });
    assert.strictEqual(k.place.share, LIMIT / 3, 'two guests: limit / 3');
    assert.strictEqual(registry.add({ id: 'gx', name: 'Zu viel', share: LIMIT, limit: LIMIT }).error, 'over_limit');
    assert.strictEqual(registry.add({ id: 'gy', name: 'Ohne', limit: null }).error, 'no_limit');
    assert.ok(registry.add({ id: 'gz', name: 'Dritte', share: 100, limit: LIMIT }).ok);
    assert.strictEqual(registry.add({ id: 'gw', name: 'Vierte', share: 1, limit: LIMIT }).error, 'full');
    assert.ok(registry.remove('gz'));
    assert.strictEqual(registry.sharesSum(), 600 + 400);
    assert.strictEqual(registry.ownerRoom(LIMIT), 200);
    assert.strictEqual(registry.setShare('ga', 801, LIMIT).error, 'over_limit');
    assert.ok(registry.activate('ga'));
    assert.strictEqual(registry.get('ga').state, 'active');
  });

  const ownStorage = createNestStorage({ backend: createFsStorage(ownerDir), store: ownStore, limitBytes: LIMIT });
  ownStorage.setRoom(() => (registry.sharesSum() > 0 ? registry.ownerRoom(ownStorage.limitBytes) : null));
  const guestDir = join(root, 'places', 'ga');
  mkdirSync(guestDir, { recursive: true });
  const gStore = openNestStore(guestDir);
  opened.push(gStore);
  const gStorage = createNestStorage({ backend: createFsStorage(guestDir), store: gStore, limitBytes: null });
  gStorage.setRoom(() => registry.get('ga')?.share ?? 0);

  await check('3. the owner fills its room, a guest its share', async () => {
    assert.strictEqual(ownStorage.ceilingBytes, 200);
    assert.strictEqual((await ownStorage.accept('o1', 'documents', Buffer.alloc(150, 1))).ok, true);
    const over = await ownStorage.accept('o2', 'documents', Buffer.alloc(100, 2));
    assert.strictEqual(over.reason, 'quota_exceeded', 'past the room (still under the limit)');
    assert.strictEqual((await ownStorage.spaceFor(100)).ok, false);
    assert.strictEqual(gStorage.ceilingBytes, 600);
    assert.strictEqual(gStorage.usage(), 0, 'the owner\'s bytes are not the guest\'s');
    assert.strictEqual((await gStorage.accept('g1', 'documents', Buffer.alloc(550, 3))).ok, true);
    assert.strictEqual((await gStorage.accept('g2', 'documents', Buffer.alloc(100, 4))).reason, 'quota_exceeded');
    assert.strictEqual(ownStorage.usage(), 150, 'the guest\'s bytes are not the owner\'s');
  });

  // The door: the owner's place with the registry, the guest place marking itself online.
  cfg.bytePort = await smokePort();
  const ownMat = deriveNestByteMaterial('owner-secret-5669');
  const gMat = deriveNestByteMaterial('guest-secret-5669');
  const GUEST_TAG = 'guest-tag-5669-aaaa';
  const usage = { ga: () => gStorage.usage() };
  const ownPlace = createPlaceHandler({
    cfg, nestStorage: ownStorage, material: ownMat, store: ownStore, account: { deviceId: 'AC-owner' }, owner: true, tag: null,
    sealedPlaces: () => places, throttle,
    guests: { registry, usedOf: (id) => usage[id]?.() ?? null, splitLimit: async () => ownStorage.limitBytes },
  });
  const gPlace = createPlaceHandler({
    cfg: { ...cfg, dataDir: guestDir }, nestStorage: gStorage, material: gMat, store: gStore, account: { deviceId: 'AC-guest' }, owner: false, tag: GUEST_TAG,
    sealedPlaces: () => places, throttle, onAuthed: () => registry.touch('ga'),
  });
  places.push(ownPlace, gPlace);
  door = startByteListener({ cfg, places: { owner: () => ownPlace, byTag: (t) => (t === GUEST_TAG ? gPlace : null), all: () => places }, throttle });
  await once(door.server, 'listening');
  const url = `http://127.0.0.1:${cfg.bytePort}`;
  const call = (method, path, token, { tag = null, body = null, key = null } = {}) => fetch(`${url}${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(tag ? { 'x-nest-place': tag } : {}) },
    body: body == null ? undefined : encryptResponseBody(key, Buffer.from(JSON.stringify(body))),
  });

  await check('4. the owner\'s list: name, space, online — a child share only', async () => {
    let r = await call('GET', '/nest/guests', ownMat.authToken);
    assert.strictEqual(r.status, 200);
    let j = await r.json();
    assert.strictEqual(j.guestsMax, 3);
    assert.strictEqual(j.ownRoom, 200);
    const anna = j.guests.find((g) => g.id === 'ga');
    const kind = j.guests.find((g) => g.id === 'gk');
    assert.deepStrictEqual(anna.space, { share: 600, used: 550 });
    assert.strictEqual(anna.online, false);
    assert.ok(!('seenAt' in anna), '5354s: the owner never learns when a guest was last there');
    assert.ok(Number.isSafeInteger(j.defaultShare) && j.defaultShare >= 0, '5354g: the form starts at the default share');
    assert.deepStrictEqual(kind.space, { share: 400 }, 'a child: no used figure');
    assert.deepStrictEqual(Object.keys(kind).sort(), ['child', 'id', 'leavingUntil', 'name', 'online', 'space', 'state']);
    const g = await call('GET', '/nest/settings', gMat.authToken, { tag: GUEST_TAG });
    assert.strictEqual(g.status, 200);
    j = await (await call('GET', '/nest/guests', ownMat.authToken)).json();
    assert.strictEqual(j.guests.find((x) => x.id === 'ga').online, true, 'online after its signed-in request');
    assert.deepStrictEqual(Object.keys(j.guests.find((x) => x.id === 'ga')).sort(), ['child', 'id', 'leavingUntil', 'name', 'online', 'space', 'state'], '5354s: name, space, online — nothing more');
    const cols = ownStore.db.prepare(`PRAGMA table_info(places)`).all().map((c) => c.name).sort();
    assert.deepStrictEqual(cols, ['child', 'created', 'id', 'name', 'share', 'state'], 'online never on disk');
    const keys = ownStore.db.prepare(`SELECT key FROM account`).all().map((x) => x.key);
    assert.ok(!keys.some((k) => /seen|online/.test(k)), 'online never on disk');
  });

  await check('5. guestsMax over the door; guest and limit guarded', async () => {
    let r = await call('PUT', '/nest/guests', ownMat.authToken, { body: { guestsMax: 5 }, key: ownMat.key });
    assert.strictEqual(r.status, 200);
    assert.strictEqual((await r.json()).guestsMax, 5);
    r = await call('PUT', '/nest/guests', ownMat.authToken, { body: { guestsMax: 6 }, key: ownMat.key });
    assert.strictEqual(r.status, 400);
    r = await call('GET', '/nest/guests', gMat.authToken, { tag: GUEST_TAG });
    assert.strictEqual(r.status, 403, 'no guest list at a guest place');
    r = await call('PUT', '/nest/settings', gMat.authToken, { tag: GUEST_TAG, body: { storageLimitRaw: '5 TB' }, key: gMat.key });
    assert.strictEqual(r.status, 403, 'a guest sets no limit of its own');
    r = await call('PUT', '/nest/settings', ownMat.authToken, { body: { storageLimitRaw: '900 B' }, key: ownMat.key });
    assert.strictEqual(r.status, 409, 'no limit under the shares');
    assert.strictEqual(ownStorage.limitBytes, LIMIT);
  });
} finally {
  door?.close();
  for (const p of places) p.close();
  for (const s of opened) { try { s.close(); } catch {} }
  rmSync(root, { recursive: true, force: true });
}

if (failures) { console.log(`nest-guests.smoke: ${failures} RED`); process.exit(1); }
console.log('nest-guests.smoke: all green');
