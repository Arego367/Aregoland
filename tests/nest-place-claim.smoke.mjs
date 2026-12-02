// Smoke: opening and claiming a guest place (5670, card 10 „Guest places — open and claim").
//
// Driven: the REAL doors (`createPlaceDoors`, daemon/nest/place-claim.js) on a
// REAL owner registry (places.js), behind the REAL owner place handler and the
// REAL listener (daemon/nest/byte-server.js). Only our server's storage link
// is a stand-in (`link`), which records what it was asked.
// Held here:
//
//   1. the owner opens a place (POST /nest/places, answer sealed): its own
//      identity (not the owner's), a tag, a claim, the key half; the row is
//      `invited`; the claim itself lies nowhere on the disk
//   2. a claim that does not open with the claim's key is a failed sign-in
//      (401); an unknown tag too; a claim without the guest's voucher is 400
//   3. the server refusing the link leaves the claim good for another try
//   4. the claim: the place links ITS OWN id under the GUEST's hash with the
//      guest's voucher, keeps the guest's material (never a secret), is
//      `active` and started; the claim is single use
//   5. the owner withdraws an invitation (folder and row gone); withdrawing
//      an active place is refused (`active` — it leaves through the removal,
//      5675, tests/nest-place-leave.smoke.mjs); a guest has no such door
//   6. an invitation past its time is refused (410) and swept with its folder
//   7. the owner sets a place's share (PUT /nest/places/<id>), never past the limit
//   8. the claimed place's settings show none of the owner's machine (update,
//      host, relay) and take no update choice; a guest opens no place
//
// Mutant (tests/mutants/tests/nest-place-claim.smoke.mjs.patch): the claim is
// not single use — 4 goes red.
//
// Runs as:  node tests/nest-place-claim.smoke.mjs

import assert from 'node:assert';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFsStorage } from '../daemon/nest/fs-storage.js';
import { openNestStore } from '../daemon/nest/account-store.js';
import { createNestStorage } from '../daemon/nest/nest-storage.js';
import { openPlaceRegistry } from '../daemon/nest/places.js';
import { createPlaceDoors, CLAIM_TTL_MS } from '../daemon/nest/place-claim.js';
import { createPlaceHandler, startByteListener, createAuthThrottle } from '../daemon/nest/byte-server.js';
import { deriveNestByteMaterial, encryptResponseBody, decryptUploadBody, materialToWire } from '../daemon/nest/nest-byte-crypto.js';
import { loadOrCreateIdentity } from '../daemon/identity.js';
import { deriveDeviceIdFromJwk, nestKeyHalf } from '../daemon/nest/account-crypto.js';
import { smokePort } from '../signaling-server/test-port.mjs';

const root = mkdtempSync(join(tmpdir(), 'nest-place-claim-'));
let failures = 0;
async function check(name, fn) {
  try { await fn(); console.log(`ok   ${name}`); }
  catch (err) { failures++; console.log(`FAIL ${name}\n     ${err.stack?.split('\n').slice(0, 3).join('\n     ') ?? err.message}`); }
}

const LIMIT = 1200;
const cfg = { bytePort: await smokePort(), byteHost: '127.0.0.1', byteMaxBytes: 4 * 1024 * 1024, allowedOrigins: '', dataDir: root };
const throttle = createAuthThrottle();
let clock = Date.now();
const links = [];
let refuseLink = false;
const claimed = [];
let door = null;
let ownPlace = null;
let guestPlace = null;
const byTag = new Map();
let doors = null;
const ownStore = openNestStore(root);

try {
  const ownerIdentity = await loadOrCreateIdentity(root);
  const registry = openPlaceRegistry({ store: ownStore });
  const ownStorage = createNestStorage({ backend: createFsStorage(root), store: ownStore, limitBytes: LIMIT });
  doors = createPlaceDoors({
    dataDir: root, registry, serverUrl: 'http://server.invalid', deviceName: 'Nest (host)',
    splitLimit: async () => LIMIT,
    now: () => clock,
    link: async (args) => { if (refuseLink) throw new Error('identity/link fehlgeschlagen (HTTP 403): storage_proof_required'); links.push(args); },
    onClaimed: async (p) => { claimed.push(p); },
  });
  const ownMat = deriveNestByteMaterial('owner-secret-5670');
  ownPlace = createPlaceHandler({
    cfg, nestStorage: ownStorage, material: ownMat, store: ownStore, account: { deviceId: 'AC-owner' }, owner: true, tag: null,
    throttle, guests: { registry, usedOf: () => null, splitLimit: async () => LIMIT, doors },
  });
  door = startByteListener({ cfg, places: { owner: () => ownPlace, byTag: (t) => byTag.get(t) ?? null, all: () => [ownPlace], claims: doors }, throttle });
  await once(door.server, 'listening');
  const url = `http://127.0.0.1:${cfg.bytePort}`;
  const call = (method, path, { token = ownMat.authToken, tag = null, body = null, key = ownMat.key } = {}) => fetch(`${url}${path}`, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(tag ? { 'x-nest-place': tag } : {}) },
    body: body == null ? undefined : encryptResponseBody(key, Buffer.from(JSON.stringify(body))),
  });
  const opened = async (r, key = ownMat.key) => JSON.parse(decryptUploadBody(key, Buffer.from(await r.arrayBuffer())).toString('utf8'));

  const guestMat = deriveNestByteMaterial('guest-account-secret-5670');
  const GUEST_HASH = 'eudi-hash-guest-5670';
  const voucher = { device_id: 'AC-GUEST-PHONE', public_key_jwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' }, signature: 'c2lnbmF0dXJl', timestamp: new Date().toISOString() };
  const claimBody = (extra = {}) => ({ ...materialToWire(guestMat), eudi_hash: GUEST_HASH, storage_proof: voucher, ...extra });

  let anna = null;
  await check('1. the owner opens a place: own identity, tag, claim, key half', async () => {
    const r = await call('POST', '/nest/places', { body: { name: 'Anna' } });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.headers.get('content-type'), 'application/octet-stream', 'the answer is sealed');
    const j = await opened(r);
    assert.strictEqual(j.ok, true);
    anna = j.place;
    assert.match(anna.tag, /^[A-Za-z0-9_-]{24}$/);
    assert.match(anna.claim, /^[A-Za-z0-9_-]{43}$/);
    assert.strictEqual(anna.share, LIMIT / 2);
    assert.strictEqual(anna.until, clock + CLAIM_TTL_MS);
    const dir = join(root, 'places', anna.id);
    const own = await deriveDeviceIdFromJwk(ownerIdentity.publicKeyJwk);
    assert.notStrictEqual(anna.deviceId, own, 'not the owner\'s identity');
    assert.strictEqual(await deriveDeviceIdFromJwk(anna.publicKeyJwk), anna.deviceId, 'the id is the place key\'s');
    assert.strictEqual(anna.keyHalf, await nestKeyHalf(anna.publicKeyJwk, anna.tag.slice(0, 6)));
    assert.ok(existsSync(join(dir, 'identity.json')));
    assert.strictEqual(registry.get(anna.id).state, 'invited');
    for (const f of readdirSync(dir)) {
      assert.ok(!readFileSync(join(dir, f)).includes(anna.claim), `the claim not in ${f}`);
    }
    for (const f of readdirSync(root).filter((n) => n.startsWith('nest.db'))) {
      assert.ok(!readFileSync(join(root, f)).includes(anna.claim), `the claim not in the owner's ${f}`);
    }
  });

  const claimKey = () => deriveNestByteMaterial(anna.claim).key;
  await check('2. a wrong claim, an unknown tag, no voucher', async () => {
    let r = await call('POST', '/nest/place/claim', { token: null, tag: anna.tag, body: claimBody(), key: deriveNestByteMaterial('wrong').key });
    assert.strictEqual(r.status, 401);
    r = await call('POST', '/nest/place/claim', { token: null, tag: 'no-such-tag-5670xx', body: claimBody(), key: claimKey() });
    assert.strictEqual(r.status, 401);
    r = await call('POST', '/nest/place/claim', { token: null, tag: anna.tag, body: claimBody({ storage_proof: null }), key: claimKey() });
    assert.strictEqual(r.status, 400);
    assert.strictEqual((await opened(r, claimKey())).error, 'storage_proof_required');
    r = await call('POST', '/nest/place/claim', { token: null, tag: anna.tag, body: claimBody({ nest_key: 'x' }), key: claimKey() });
    assert.strictEqual(r.status, 400);
    assert.strictEqual(links.length, 0);
    throttle.succeed('127.0.0.1'); throttle.succeed('::ffff:127.0.0.1');
  });

  await check('3. the server refuses the link — the claim stays good', async () => {
    refuseLink = true;
    const r = await call('POST', '/nest/place/claim', { token: null, tag: anna.tag, body: claimBody(), key: claimKey() });
    refuseLink = false;
    assert.strictEqual(r.status, 409);
    assert.strictEqual((await opened(r, claimKey())).error, 'link_refused');
    assert.strictEqual(registry.get(anna.id).state, 'invited');
    assert.ok(doors.pendingByTag(anna.tag));
  });

  await check('4. the claim: own id under the guest\'s hash, single use', async () => {
    const r = await call('POST', '/nest/place/claim', { token: null, tag: anna.tag, body: claimBody(), key: claimKey() });
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(await opened(r, claimKey()), { ok: true, deviceId: anna.deviceId });
    assert.strictEqual(links.length, 1);
    assert.strictEqual(links[0].eudiHash, GUEST_HASH, 'under the GUEST\'s hash');
    assert.strictEqual(links[0].deviceId, anna.deviceId, 'the place\'s own id');
    assert.deepStrictEqual(links[0].storageProof, voucher, 'with the guest device\'s voucher');
    assert.strictEqual(registry.get(anna.id).state, 'active');
    assert.deepStrictEqual(claimed.map((c) => c.id), [anna.id]);
    const st = openNestStore(join(root, 'places', anna.id));
    const acc = st.loadAccount();
    assert.strictEqual(acc.eudiHash, GUEST_HASH);
    assert.strictEqual(acc.deviceId, anna.deviceId);
    assert.ok(acc.material.key.equals(guestMat.key) && acc.material.authToken === guestMat.authToken);
    assert.strictEqual(st.get('place_claim_key'), '', 'the claim\'s key is gone');
    st.close();
    const again = await call('POST', '/nest/place/claim', { token: null, tag: anna.tag, body: claimBody(), key: claimKey() });
    assert.strictEqual(again.status, 401, 'single use');
    assert.strictEqual(links.length, 1);
    throttle.succeed('127.0.0.1'); throttle.succeed('::ffff:127.0.0.1');
  });

  await check('5. withdraw an invitation; an active place is not withdrawn', async () => {
    const j = await opened(await call('POST', '/nest/places', { body: { name: 'Bert' } }));
    const dir = join(root, 'places', j.place.id);
    assert.ok(existsSync(dir));
    let r = await call('DELETE', `/nest/places/${j.place.id}`);
    assert.strictEqual(r.status, 200);
    assert.ok(!existsSync(dir), 'its folder is gone');
    assert.strictEqual(registry.get(j.place.id), null);
    assert.strictEqual(doors.pendingByTag(j.place.tag), null);
    assert.deepStrictEqual(doors.withdraw(anna.id), { ok: false, error: 'active' });
    assert.strictEqual(registry.get(anna.id).state, 'active');
    r = await call('DELETE', '/nest/places/nope');
    assert.strictEqual(r.status, 404);
    r = await call('POST', '/nest/places', { token: 'wrong', body: { name: 'X' } });
    assert.strictEqual(r.status, 401);
    throttle.succeed('127.0.0.1'); throttle.succeed('::ffff:127.0.0.1');
  });

  await check('6. an invitation past its time: 410, then swept', async () => {
    const j = await opened(await call('POST', '/nest/places', { body: { name: 'Carla' } }));
    clock += CLAIM_TTL_MS + 1;
    const k = deriveNestByteMaterial(j.place.claim).key;
    const r = await call('POST', '/nest/place/claim', { token: null, tag: j.place.tag, body: claimBody(), key: k });
    assert.strictEqual(r.status, 410);
    doors.sweep();
    assert.strictEqual(registry.get(j.place.id), null);
    assert.ok(!existsSync(join(root, 'places', j.place.id)));
    assert.strictEqual(links.length, 1);
  });

  await check('7. the owner sets a share, never past the limit', async () => {
    let r = await call('PUT', `/nest/places/${anna.id}`, { body: { share: 300 } });
    assert.strictEqual(r.status, 200);
    assert.strictEqual((await r.json()).place.share, 300);
    r = await call('PUT', `/nest/places/${anna.id}`, { body: { share: LIMIT + 1 } });
    assert.strictEqual(r.status, 409);
    assert.strictEqual(registry.get(anna.id).share, 300);
  });

  await check('8. the claimed place\'s settings: none of the owner\'s machine', async () => {
    const dir = join(root, 'places', anna.id);
    const gStore = openNestStore(dir);
    const gAcc = gStore.loadAccount();
    const gStorage = createNestStorage({ backend: createFsStorage(dir), store: gStore, limitBytes: null });
    const gPlace = createPlaceHandler({
      cfg: { ...cfg, dataDir: dir }, nestStorage: gStorage, material: gAcc.material, store: gStore, account: gAcc, owner: false, tag: anna.tag, throttle,
    });
    guestPlace = gPlace;
    byTag.set(anna.tag, gPlace);
    let r = await call('GET', '/nest/settings', { token: guestMat.authToken, tag: anna.tag });
    assert.strictEqual(r.status, 200);
    const j = await r.json();
    assert.strictEqual(j.update, null);
    assert.strictEqual(j.host, null);
    assert.strictEqual(j.relay, null);
    assert.strictEqual(j.deviceId, anna.deviceId);
    r = await call('PUT', '/nest/settings', { token: guestMat.authToken, tag: anna.tag, body: { update: { mode: 'nie' } }, key: guestMat.key });
    assert.strictEqual(r.status, 403, 'no update choice at a guest place');
    r = await call('POST', '/nest/places', { token: guestMat.authToken, tag: anna.tag, body: { name: 'X' }, key: guestMat.key });
    assert.strictEqual(r.status, 403, 'a guest opens no place');
    gStore.close();
  });
} finally {
  door?.close();
  guestPlace?.close();
  ownPlace?.close();
  doors?.close();
  try { ownStore.close(); } catch {}
  rmSync(root, { recursive: true, force: true });
}

if (failures) { console.log(`nest-place-claim.smoke: ${failures} RED`); process.exit(1); }
console.log('nest-place-claim.smoke: all green');
