// Smoke: removing a guest place (5675, card 10 „Guest places — removal").
//
// Aras 5593f: the owner removes a place → the place is READ-ONLY for 30 days with a notice to the guest's
// devices, then wiped; its identity unlinks itself at our server.
//
// Driven: the REAL registry (places.js), the REAL doors (place-claim.js), the
// REAL owner and guest place handlers behind the REAL listener
// (byte-server.js), the REAL mailbox (nest-mail.js), the REAL attention
// (nest-attention.js) and the REAL unlink call (account-pairing.js) against a
// stand-in server that checks its signature. Held here:
//
//   1. DELETE /nest/places/<id> on an active place: it leaves — `until` is 30
//      days on, the notice hook runs once, a second DELETE keeps the first end;
//      the owner's list shows `leavingUntil`; a leaving place frees its seat
//      under guestsMax
//   2. the leaving place is read-only: reads and the settings answer (with
//      `leaving.until`) pass, every write is 409 `place_leaving`; taking mail
//      out passes; a stranger gets 401, never the state
//   3. lowering guestsMax removes nobody (5354p, Aras Q1345): no invitation
//      withdrawn, no place leaving; it only stops new invitations
//   4. the mailbox of a leaving place takes no inbox and no line mail
//   5. the notice: a guest place's attention carries only `full` and
//      `leaving:<until>` (nothing of the owner's machine) and wakes its devices
//      even on its very first round
//   6. after 30 days the sweep stops and wipes the place: its share is free,
//      its folder keeps only what the unlink needs until the server took it;
//      a refused unlink is tried again on the next sweep
//   7. the unlink: the place's OWN id under the GUEST's hash, itself as the
//      target, signed by the place's key
//
// Mutant (tests/mutants/tests/nest-place-leave.smoke.mjs.patch): the leaving
// place takes uploads again — 2 goes red.
//
// Runs as:  node tests/nest-place-leave.smoke.mjs

import assert from 'node:assert';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { webcrypto } from 'node:crypto';
import { createFsStorage } from '../daemon/nest/fs-storage.js';
import { openNestStore } from '../daemon/nest/account-store.js';
import { createNestStorage } from '../daemon/nest/nest-storage.js';
import { openPlaceRegistry, LEAVE_MS } from '../daemon/nest/places.js';
import { createPlaceDoors } from '../daemon/nest/place-claim.js';
import { createPlaceHandler, startByteListener, createAuthThrottle, takesNew } from '../daemon/nest/byte-server.js';
import { createNestMailbox } from '../daemon/nest/nest-mail.js';
import { openSyncStore } from '../daemon/nest/sync-store.js';
import { attentionKeys, createNestAttention } from '../daemon/nest/nest-attention.js';
import { unlinkStorageSelf } from '../daemon/nest/account-pairing.js';
import { deriveNestByteMaterial, encryptResponseBody, decryptUploadBody, materialToWire } from '../daemon/nest/nest-byte-crypto.js';
import { loadOrCreateIdentity } from '../daemon/identity.js';
import { smokePort } from '../signaling-server/test-port.mjs';

const root = mkdtempSync(join(tmpdir(), 'nest-place-leave-'));
let failures = 0;
async function check(name, fn) {
  try { await fn(); console.log(`ok   ${name}`); }
  catch (err) { failures++; console.log(`FAIL ${name}\n     ${err.stack?.split('\n').slice(0, 3).join('\n     ') ?? err.message}`); }
}

const LIMIT = 1200;
const cfg = { bytePort: await smokePort(), byteHost: '127.0.0.1', byteMaxBytes: 4 * 1024 * 1024, allowedOrigins: '', dataDir: root };
const throttle = createAuthThrottle();
let clock = Date.now();
const noticed = [];
const stopped = [];
const unlinks = [];
let refuseUnlink = false;
let door = null;
let ownPlace = null;
let doors = null;
const byTag = new Map();
const guestPlaces = [];
const ownStore = openNestStore(root);
const GUEST_HASH = 'eudi-hash-guest-5675';
const guestMat = deriveNestByteMaterial('guest-account-secret-5675');
const voucher = { device_id: 'AC-GUEST-PHONE', public_key_jwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' }, signature: 'c2lnbmF0dXJl', timestamp: new Date().toISOString() };

try {
  const registry = openPlaceRegistry({ store: ownStore, now: () => clock });
  const ownStorage = createNestStorage({ backend: createFsStorage(root), store: ownStore, limitBytes: LIMIT });
  doors = createPlaceDoors({
    dataDir: root, registry, serverUrl: 'http://server.invalid',
    splitLimit: async () => LIMIT,
    now: () => clock,
    link: async () => {},
    unlink: async (args) => { if (refuseUnlink) throw new Error('HTTP 503'); unlinks.push(args); },
    onLeaving: (n) => noticed.push(n),
    onStop: async (id) => {
      stopped.push(id);
      const p = guestPlaces.find((g) => g.id === id);
      if (p && !p.closed) { p.closed = true; byTag.delete(p.tag); p.handler.close(); p.store.close(); }
    },
  });
  const ownMat = deriveNestByteMaterial('owner-secret-5675');
  ownPlace = createPlaceHandler({
    cfg, nestStorage: ownStorage, material: ownMat, store: ownStore, account: { deviceId: 'AC-owner' }, owner: true, tag: null,
    throttle, guests: { registry, usedOf: () => null, splitLimit: async () => LIMIT, doors },
  });
  door = startByteListener({ cfg, places: { owner: () => ownPlace, byTag: (t) => byTag.get(t)?.handler ?? null, all: () => [ownPlace, ...guestPlaces.filter((g) => !g.closed).map((g) => g.handler)], claims: doors }, throttle });
  await once(door.server, 'listening');
  const url = `http://127.0.0.1:${cfg.bytePort}`;
  const call = (method, path, { token = ownMat.authToken, tag = null, body = null, key = ownMat.key } = {}) => fetch(`${url}${path}`, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(tag ? { 'x-nest-place': tag } : {}) },
    body: body == null ? undefined : encryptResponseBody(key, Buffer.from(JSON.stringify(body))),
  });
  const opened = async (r, key = ownMat.key) => JSON.parse(decryptUploadBody(key, Buffer.from(await r.arrayBuffer())).toString('utf8'));

  /** Opens and claims a place (the real doors), and starts its handler like index.js does. */
  async function claimedPlace(name, share = 200) {
    const j = await opened(await call('POST', '/nest/places', { body: { name, share } }));
    const entry = doors.pendingByTag(j.place.tag);
    const t = await doors.take(entry, { ...materialToWire(guestMat), eudi_hash: GUEST_HASH, storage_proof: voucher });
    assert.strictEqual(t.status, 200);
    const dir = join(root, 'places', j.place.id);
    const gStore = openNestStore(dir);
    const gAcc = gStore.loadAccount();
    const gStorage = createNestStorage({ backend: createFsStorage(dir), store: gStore, limitBytes: null });
    gStorage.setRoom(() => registry.get(j.place.id)?.share ?? 0);
    const handler = createPlaceHandler({
      cfg: { ...cfg, dataDir: dir }, nestStorage: gStorage, material: gAcc.material, store: gStore, account: gAcc, owner: false, tag: j.place.tag, throttle,
      syncStore: openSyncStore(gStore.db),
      leaving: () => registry.leavingUntil(j.place.id),
    });
    const g = { id: j.place.id, tag: j.place.tag, deviceId: j.place.deviceId, dir, store: gStore, handler, closed: false };
    guestPlaces.push(g);
    byTag.set(g.tag, g);
    return g;
  }
  clock = Date.now();
  const anna = await claimedPlace('Anna');
  clock += 1000;
  const bert = await claimedPlace('Bert');

  let annaUntil = null;
  await check('1. the owner removes an active place: it leaves for 30 days', async () => {
    let r = await call('DELETE', `/nest/places/${anna.id}`);
    assert.strictEqual(r.status, 200);
    const j = await r.json();
    assert.strictEqual(j.ok, true);
    assert.strictEqual(j.until, clock + LEAVE_MS);
    annaUntil = j.until;
    assert.deepStrictEqual(noticed, [{ id: anna.id, until: annaUntil }]);
    clock += 5000;
    r = await call('DELETE', `/nest/places/${anna.id}`);
    assert.strictEqual((await r.json()).until, annaUntil, 'a second removal keeps the first end');
    assert.strictEqual(noticed.length, 1, 'the notice runs once');
    const list = await (await call('GET', '/nest/guests')).json();
    assert.strictEqual(list.guests.find((g) => g.id === anna.id).leavingUntil, annaUntil);
    assert.strictEqual(list.guests.find((g) => g.id === bert.id).leavingUntil, null);
    assert.strictEqual(registry.list().length, 2, 'it stays in the list until wiped');
    assert.strictEqual(registry.add({ id: 'seat', name: 'x', share: 1, limit: 1e12 }).ok, true, 'a leaving place frees its seat under guestsMax');
    registry.remove('seat');
    assert.deepStrictEqual(registry.leave('nope'), { ok: false, error: 'not_found' });
  });

  await check('2. a leaving place is read-only: reads pass, writes 409', async () => {
    const as = (method, path, body = null) => call(method, path, { token: guestMat.authToken, tag: anna.tag, body, key: guestMat.key });
    let r = await as('GET', '/nest/settings');
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual((await r.json()).leaving, { until: annaUntil });
    r = await as('GET', '/nest/sync/pull?since=0&v=2');
    assert.strictEqual(r.status, 200, 'the guest still fetches');
    for (const [method, path, body] of [
      ['POST', '/nest/upload', { size: 10 }],
      ['POST', '/nest/sync/push', { changes: [] }],
      ['PUT', '/nest/settings', { deviceName: 'x' }],
      ['PUT', '/nest/recovery', { blob: 'x' }],
      ['POST', '/nest/line/keys', { keys: [] }],
      ['POST', '/nest/mail/key', { key: 'x' }],
    ]) {
      r = await as(method, path, body);
      assert.strictEqual(r.status, 409, `${method} ${path}`);
      assert.deepStrictEqual(await r.json(), { ok: false, error: 'place_leaving', until: annaUntil });
    }
    r = await as('POST', '/nest/mail/taken', { ids: [] });
    assert.notStrictEqual(r.status, 409, 'taking mail out passes');
    r = await call('POST', '/nest/sync/push', { token: 'wrong', tag: anna.tag, body: { changes: [] } });
    assert.strictEqual(r.status, 401, 'a stranger learns nothing of the state');
    throttle.succeed('127.0.0.1'); throttle.succeed('::ffff:127.0.0.1');
    r = await call('POST', '/nest/sync/push', { token: guestMat.authToken, tag: bert.tag, body: { changes: [] }, key: guestMat.key });
    assert.notStrictEqual(r.status, 409, 'a staying place still takes');
    assert.strictEqual(takesNew('GET', '/nest/objects'), false);
    assert.strictEqual(takesNew('DELETE', '/nest/upload/0123'), false);
    assert.strictEqual(takesNew('POST', '/nest/sealed'), false, 'the envelope: the request inside is checked');
    assert.strictEqual(takesNew('PUT', '/nest/folder/x'), true);
  });

  await check('3. lowering guestsMax removes nobody, it only stops new invitations (5354p)', async () => {
    clock += 1000;
    const inv = await opened(await call('POST', '/nest/places', { body: { name: 'Carla', share: 100 } }));
    assert.strictEqual(registry.get(inv.place.id).state, 'invited');
    const r = await call('PUT', '/nest/guests', { body: { guestsMax: 0 } });
    assert.strictEqual(r.status, 200);
    const j = await r.json();
    assert.strictEqual(j.guestsMax, 0);
    assert.strictEqual(registry.get(inv.place.id)?.state, 'invited', 'the open invitation stays');
    assert.ok(existsSync(join(root, 'places', inv.place.id)));
    assert.strictEqual(j.guests.find((g) => g.id === bert.id).leavingUntil, null, 'Bert stays');
    assert.strictEqual(j.guests.find((g) => g.id === anna.id).leavingUntil, annaUntil, 'Anna keeps her end');
    assert.deepStrictEqual(noticed.map((n) => n.id), [anna.id], 'no notice for anyone else');
    const more = await call('POST', '/nest/places', { body: { name: 'Dora', share: 100 } });
    assert.strictEqual(more.status, 409, 'no new invitation while the places are over the number');
    assert.strictEqual((await more.json()).error, 'full');
    // Back to where it was for the checks below: the invitation withdrawn by the owner.
    assert.strictEqual((await call('DELETE', `/nest/places/${encodeURIComponent(inv.place.id)}`)).status, 200);
  });

  await check('4. the mailbox of a leaving place takes nothing new', async () => {
    const put = [];
    const sent = [];
    const mb = createNestMailbox({
      line: { send: (m) => { sent.push(m); return true; } }, nestId: anna.deviceId, identity: {},
      mailStore: { put: async (...a) => { put.push(a); return true; } },
      takesNew: () => false,
    });
    assert.deepStrictEqual(await mb.takeLine({ peerId: 'AC-x', head: '{}', body: null, size: 1, sha: 'x' }), { ok: false, why: 'leaving' });
    assert.strictEqual(mb.handle({ type: 'nest_mail', id: 'm1' }), true, 'swallowed');
    await new Promise((r) => setTimeout(r, 20));
    assert.strictEqual(put.length, 0, 'nothing kept');
    assert.strictEqual(sent.length, 0, 'no receipt — the sender keeps it');
  });

  await check('5. the notice: only the place itself, woken at once', async () => {
    const machine = { update: { installed: false, state: 'failed', lastError: 'x' }, host: { reboot: true } };
    assert.deepStrictEqual(attentionKeys({ ...machine, full: false, guest: true, leaving: null }), [], 'nothing of the owner\'s machine');
    assert.deepStrictEqual(attentionKeys({ ...machine, full: true, guest: true, leaving: 123 }), ['full', 'leaving:123']);
    const kv = new Map();
    const store = { get: (k) => kv.get(k) ?? null, set: (k, v) => kv.set(k, v) };
    const woken = [];
    let att = null;
    const line = {
      isOnline: () => true,
      send: (m) => { woken.push(m.target_device_id); setTimeout(() => att.handle({ type: 'push_wakeup_result', req: m.req, status: 200 }), 1); return true; },
    };
    att = createNestAttention({
      store, line, nestId: anna.deviceId,
      readState: async () => ({ update: null, host: null, full: false, guest: true, leaving: annaUntil }),
      listDevices: async () => ['AC-GUEST-PHONE', 'AC-GUEST-PC'],
    });
    await att.round();
    assert.deepStrictEqual(woken.sort(), ['AC-GUEST-PC', 'AC-GUEST-PHONE'], 'its end is told even on the first round');
    await att.round();
    assert.strictEqual(woken.length, 2, 'once');
  });

  await check('6. after 30 days: stopped, wiped, share free, unlink retried', async () => {
    const sharesBefore = registry.sharesSum();
    clock = annaUntil - 1;
    await doors.sweep();
    assert.deepStrictEqual(stopped, [], 'not before its end');
    clock = annaUntil;
    refuseUnlink = true;
    await doors.sweep();
    assert.deepStrictEqual(stopped, [anna.id]);
    assert.strictEqual(registry.get(anna.id), null, 'its row is gone');
    assert.strictEqual(registry.sharesSum(), sharesBefore - 200, 'its share is free');
    assert.deepStrictEqual(readdirSync(anna.dir).sort(), ['identity.json', 'leave.json'], 'only what the unlink needs');
    assert.strictEqual(unlinks.length, 0);
    let r = await call('GET', '/nest/settings', { token: guestMat.authToken, tag: anna.tag });
    assert.strictEqual(r.status, 401, 'its tag answers nobody');
    throttle.succeed('127.0.0.1'); throttle.succeed('::ffff:127.0.0.1');
    refuseUnlink = false;
    await doors.sweep();
    assert.strictEqual(unlinks.length, 1);
    assert.strictEqual(unlinks[0].eudiHash, GUEST_HASH, 'under the GUEST\'s hash');
    assert.strictEqual(unlinks[0].deviceId, anna.deviceId, 'the place\'s own id');
    assert.ok(!existsSync(anna.dir), 'then the folder goes');
    assert.notStrictEqual(registry.get(bert.id), null, 'Bert still has his days');
  });

  await check('7. the unlink call: itself as target, signed by its own key', async () => {
    const identity = await loadOrCreateIdentity(join(root, 'unlink-probe'), { fromCredentials: false });
    let seen = null;
    let answer = { status: 200, body: { ok: true } };
    const srv = createServer((req, res) => {
      let b = '';
      req.on('data', (c) => { b += c; });
      req.on('end', () => { seen = { url: req.url, body: JSON.parse(b) }; res.writeHead(answer.status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(answer.body)); });
    });
    srv.listen(0, '127.0.0.1');
    await once(srv, 'listening');
    const serverUrl = `http://127.0.0.1:${srv.address().port}`;
    try {
      assert.strictEqual(await unlinkStorageSelf({ serverUrl, eudiHash: GUEST_HASH, identity, deviceId: 'AC-PLACE' }), true);
      assert.strictEqual(seen.url, '/identity/unlink');
      assert.strictEqual(seen.body.device_id, 'AC-PLACE');
      assert.strictEqual(seen.body.target_device_id, 'AC-PLACE', 'itself as the target');
      assert.strictEqual(seen.body.eudi_hash, GUEST_HASH);
      const pub = await webcrypto.subtle.importKey('jwk', identity.publicKeyJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
      const data = new TextEncoder().encode(`AC-PLACEidentity_unlink${GUEST_HASH}AC-PLACE${seen.body.timestamp}`);
      assert.ok(await webcrypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, Buffer.from(seen.body.signature, 'base64'), data), 'signed by the place');
      answer = { status: 403, body: { error: 'caller_not_linked_under_eudi' } };
      assert.strictEqual(await unlinkStorageSelf({ serverUrl, eudiHash: GUEST_HASH, identity, deviceId: 'AC-PLACE' }), true, 'already gone = done');
      answer = { status: 403, body: { error: 'invalid_signature' } };
      await assert.rejects(unlinkStorageSelf({ serverUrl, eudiHash: GUEST_HASH, identity, deviceId: 'AC-PLACE' }), /invalid_signature/);
    } finally {
      srv.close();
    }
  });
} finally {
  door?.close();
  for (const g of guestPlaces) if (!g.closed) { g.handler.close(); try { g.store.close(); } catch {} }
  ownPlace?.close();
  doors?.close();
  try { ownStore.close(); } catch {}
  rmSync(root, { recursive: true, force: true });
}

if (failures) { console.log(`nest-place-leave.smoke: ${failures} RED`); process.exit(1); }
console.log('nest-place-leave.smoke: all green');
