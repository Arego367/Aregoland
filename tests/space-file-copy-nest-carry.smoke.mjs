// 4896 — my Nest carries a Haus file to a member's own cloud
// (`cross-owner-delivery.ts` carryCopyForOwnNest / takeCarriedCrossOwnerCopy /
// settleCarriedCopies, the door of `nest/nest-carry-send.ts` buildNestDoor and
// `nest/nest-carry-receive.ts` openNestDoor, the copy branch there, and the
// carrier's door and final refusal in `daemon/nest/nest-carrier.js`).
//
// Held here (werift on both sides of the contact line, the real carrier, sync
// store and object store of the Nest, the real sender and receive code):
//   [core] the sender's phone parks a 20 MiB house file for a member who is no
//          contact: one relay order whose carry is sealed to the member with
//          the key from the house roster, with a body (the sealed copy, put up
//          to the Nest sealed at rest) and a door — then the phone goes off
//   [core] the member holds no card of the Nest: the door with the knock opens
//          the line; the member's own cloud gets the copy byte for byte
//   [core] the member's receipt removes the order on the Nest, and the removal
//          takes the copy out of the outbox on every own device of the sender
//   [core] the same copy carried again is kept once (receipted, not filed twice)
//   [core] a member without an own cloud answers 'no_cloud': the Nest ends its
//          tries for that order, the copy stays waiting in the sender's outbox
//   [core] a door from a device that is no member of a shared house opens nothing;
//          a door-opened line brings nothing but that author's house copy
//
// Mutant (tests/mutants/tests/space-file-copy-nest-carry.smoke.mjs.patch): the
// Nest no longer hands the door on with its knock — the member's device holds
// no card of it, so the line never opens and nothing arrives.
//
// Runs as:  npx tsx tests/space-file-copy-nest-carry.smoke.mjs

const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null), setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k), clear: () => ls.clear(), key: (i) => [...ls.keys()][i] ?? null, get length() { return ls.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: 'https:', host: 'localhost', hostname: 'localhost', href: 'https://localhost/', origin: 'https://localhost' };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: 'visible' };
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true }); } catch { /* set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.indexedDB = undefined;

// The member's own cloud: a stand-in S3 bucket (whole PUT and multipart).
const bucket = new Map();
const parts = new Map();
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url));
  const method = String(init.method ?? 'GET').toUpperCase();
  const body = init.body == null ? null : Buffer.from(init.body instanceof Uint8Array ? init.body : new Uint8Array(await new Response(init.body).arrayBuffer()));
  const reply = (status, text = '', headers = {}) => ({ ok: status < 300, status, headers: new Headers(headers), json: async () => ({}), text: async () => text, arrayBuffer: async () => new ArrayBuffer(0) });
  if (u.hostname !== 'speicher.example') return reply(503);
  if (method === 'POST' && u.searchParams.has('uploads')) return reply(200, '<InitiateMultipartUploadResult><UploadId>U1</UploadId></InitiateMultipartUploadResult>');
  if (method === 'PUT' && u.searchParams.has('partNumber')) {
    const m = parts.get(u.pathname) ?? new Map();
    m.set(Number(u.searchParams.get('partNumber')), body);
    parts.set(u.pathname, m);
    return reply(200, '', { etag: `"e${u.searchParams.get('partNumber')}"` });
  }
  if (method === 'POST' && u.searchParams.has('uploadId')) {
    const m = parts.get(u.pathname) ?? new Map();
    bucket.set(u.pathname, Buffer.concat([...m.entries()].sort((a, b) => a[0] - b[0]).map(([, b]) => b)));
    parts.delete(u.pathname);
    return reply(200, '<CompleteMultipartUploadResult/>');
  }
  if (method === 'PUT') { bucket.set(u.pathname, body); return reply(200, '', { etag: '"e"' }); }
  if (method === 'HEAD') return reply(404);
  return reply(200);
};

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(new URL('../daemon/package.json', import.meta.url));
const { RTCPeerConnection } = await import(require.resolve('werift'));

await (await import('../src/app/lib/core/app-core.ts')).whenCards();
const { deriveDeviceIdFromJwk, exportKeyPairAsJWK } = await import('../src/app/auth/crypto.ts');
const xo = await import('../src/app/lib/cross-owner-delivery.ts');
const queue = await import('../src/app/lib/delivery-queue.ts');
const send = await import('../src/app/lib/nest/nest-carry-send.ts');
const app = await import('../src/app/lib/nest/nest-contact-line.ts');
const rc = await import('../src/app/lib/nest/nest-rest-crypto.ts');
const { getNestByteTransport } = await import('../src/app/lib/nest/nest-byte-transport.ts');
const { decryptFromSender } = await import('../src/app/lib/cross-owner-crypto.ts');
const { getOpeningKey } = await import('../src/app/lib/device-seal-key.ts');
const { applySyncState } = await import('../src/app/lib/sync-engine.ts');
const line = await import('../daemon/nest/nest-contact-line.js');
const { createNestMesh } = await import('../daemon/nest/nest-mesh.js');
const daemonIdentity = await import('../daemon/identity.js');
const { openNestStore } = await import('../daemon/nest/account-store.js');
const nestCrypto = await import('../daemon/nest/account-crypto.js');
const { createFsStorage } = await import('../daemon/nest/fs-storage.js');
const { createNestStorage } = await import('../daemon/nest/nest-storage.js');
const { openSyncStore } = await import('../daemon/nest/sync-store.js');
const { createNestCarrier } = await import('../daemon/nest/nest-carrier.js');

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = (cond, ms = 60_000) => new Promise((res) => { const t0 = Date.now(); const s = setInterval(() => { if (cond() || Date.now() - t0 > ms) { clearInterval(s); res(cond()); } }, 50); });
const sha = (b) => createHash('sha256').update(b).digest('hex');
const T0 = '2026-01-01T00:00:00.000Z';
const SPACE = 'space-praxis';

async function makeKeys() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
}
const asPage = (k, name) => JSON.stringify({ deviceId: k.deviceId, displayName: name, publicKeyJwk: k.publicKeyJwk, privateKeyJwk: k.privateKeyJwk, createdAt: T0, keyType: 'jwk', isMainDevice: true });
const snapshot = () => new Map(ls);
const restore = (m) => { ls.clear(); for (const [k, v] of m) ls.set(k, v); };

const S = await makeKeys();  // the house's device that sends (its phone)
const S2 = await makeKeys(); // a sister device of the sender
const M = await makeKeys();  // the member — no contact of the sender
const X = await makeKeys();  // a stranger, in no house of the member
function houses() {
  const row = (k, name, role) => ({ deviceId: k.deviceId, displayName: name, role, roles: [role], joinedAt: T0, updatedAt: T0, signalBundle: { publicKeyJwk: k.publicKeyJwk, bundle: {} } });
  return [{ id: SPACE, name: 'Praxis', founderId: S.deviceId, removedMembers: [], channels: [{ id: 'ch-1', name: 'Allgemein', isGlobal: true }], rooms: [], createdAt: T0,
    members: [row(S, 'Praxis', 'founder'), row(M, 'Mia', 'member')] }];
}
const ownCloud = (on) => {
  ls.set('aregoland_cloud_index_folders', JSON.stringify(on ? [{ id: 'meinTop', name: 'Meine Wolke', parentFolderId: null, updatedAt: T0 }] : []));
  ls.set('aregoland_cloud_index_providers', JSON.stringify(on ? [{ id: 'meinTop:0', provider: 'custom-s3', config: { endpoint: 'https://speicher.example', bucket: 'eimer', region: 'eu' }, updatedAt: T0 }] : []));
  ls.set('aregoland_cloud_folder_secrets', JSON.stringify(on ? [{ id: 'meinTop:0', folderId: 'meinTop', position: 0, secrets: { accessKey: 'AK', secretKey: 'SK' }, updatedAt: T0 }] : []));
};
const filesInCloud = () => JSON.parse(ls.get('aregoland_cloud_index_files') ?? '[]');

// ── the sender's Nest ───────────────────────────────────────────────────────
const dir = mkdtempSync(join(tmpdir(), 'xo-nest-'));
const nestKeys = await daemonIdentity.loadOrCreateIdentity(dir);
const NEST = await nestCrypto.deriveDeviceIdFromJwk(nestKeys.publicKeyJwk);
const nstore = openNestStore(dir);
const K = line.contactLineKey(nstore);
const nestStorage = createNestStorage({ backend: createFsStorage(dir), store: nstore, limitBytes: null });
const syncStore = openSyncStore(nstore.db);
const restKeys = await rc.nestRestKeys(randomBytes(32).toString('hex'));
const { kty, crv, x, y } = nestKeys.publicKeyJwk;
const ownNestCard = JSON.stringify({ v: 1, nestId: NEST, jwk: { kty, crv, x, y }, at: T0, sig: 'c2ln', line: { key: K, at: T0, sig: 'c2ln' } });

// The byte transport of the sender's devices, reaching that Nest (sealed at rest as `folderUpload` does).
const transit = [];
{
  const t = getNestByteTransport();
  t.restKeysOfNest = async (id) => (id === NEST ? { url: 'https://nest.local', keys: restKeys } : null);
  t.folderEntries = async () => transit.map((p) => ({ path: p, hash: '', size: 0, mtime: Date.now() }));
  t.folderUpload = async (_url, { hash, blob }) => {
    const object = await rc.nestRestSealObject(restKeys, hash, new Uint8Array(await blob.arrayBuffer()));
    await nestStorage.acceptRest(await rc.nestRestAddress(restKeys, hash), Buffer.from(object.sealed), { ctHash: object.ctHash });
    return true;
  };
  t.folderChange = async (_url, _folder, change) => { for (const p of change.put ?? []) transit.push(p.path); return { put: (change.put ?? []).length, removed: 0 }; };
  // 5146g: the door carries the member's own key from the Nest's register (what POST /nest/line/keys does).
  t.nestLineKey = async (id, ref, devices) => (id === NEST ? line.lineKeysFor(nstore, [ref], Date.now(), { devices: { [ref]: devices } }).keys[ref] ?? null : null);
}

// ── 1. the sender's phone parks the copy, then goes off ─────────────────────
async function becomeSender(k, name) {
  ls.clear();
  ls.set('aregoland_identity', asPage(k, name));
  ls.set('aregoland_own_nest_card', ownNestCard);
  ls.set('aregoland_spaces', JSON.stringify(houses()));
  queue.initDeliveryQueueSync();
  xo.initCrossOwnerOutboxSync();
}
await becomeSender(S, 'Praxis');
ok(!send.deviceKeyOf(M.deviceId), 'setup: the member is no contact of the sender and no key is learned for it');
const plain = randomBytes(20 * 1024 * 1024);
const sendCopy = (bytes, name) => xo.sendCrossOwnerCopy({
  recipientDeviceId: M.deviceId, recipientName: 'Mia', recipientPublicKeyJwk: M.publicKeyJwk,
  spaceId: SPACE, spaceName: 'Praxis', sourceSpaceFileId: `hausdatei-${name}`, sourceFolderId: 'ordner-1',
  fileName: `${name}.pdf`, mimeType: 'application/pdf', plaintext: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
});
const result1 = await sendCopy(plain, 'befund');
await xo.lastCopyPut;
const item1 = xo.listCrossOwnerOutbox()[0];
const receipt1 = xo.copyCarryReceipt(item1.deliveryId);
const order1 = queue.loadOrders(M.deviceId).find((o) => o.receipt === receipt1);
const { openSealed } = await import('../daemon/wishes-crypto.js');
const opened1 = order1?.carry ? await openSealed(M.privateKeyJwk, M.deviceId, order1.carry.sealed) : null;
const inner1 = opened1 ? JSON.parse(opened1.inner) : null;
ok(result1 === 'queued_offline' && order1?.family === 'relay' && order1.carry?.from === S.deviceId && opened1?.to === M.deviceId
  && inner1?.tag === xo.COPY_CARRY_TAG && JSON.parse(inner1.payload).offer.deliveryId === item1.deliveryId
  && !!order1.carry.body && typeof order1.carry.door === 'string' && transit.includes(order1.id),
  '[core] the sender parks the 20 MiB copy as one relay order: sealed to the member with the roster key, with a body on the Nest and a door');
ok(nestStorage.restObject(order1.carry.body.addr)?.ctHash === order1.carry.body.sha, 'the sealed copy lies on the Nest as the order names it');
// The order travels to every own device and to the Nest (device sync).
const travelled = queue.deliveryOrderPot.readState().filter((o) => o.target === M.deviceId);
for (const o of travelled) syncStore.applyChanges([{ pot: 'delivery_order', id: o.id, op: 'upsert', updatedAt: o.updatedAt, item: o }]);
const senderPhone = snapshot();
// The sister device: the same outbox entry (travelled without bytes) and the same order.
await becomeSender(S2, 'Praxis 2');
await applySyncState({ type: 'sync_state', full: false, maxSeq: 0, pots: { cross_owner_outbox: [xo.travellingCopy(item1)], delivery_order: travelled }, removes: {} }, 'nest');
const sisterDevice = snapshot();
ok(xo.listCrossOwnerOutbox().some((i) => i.deliveryId === item1.deliveryId) && queue.loadOrders(M.deviceId).some((o) => o.receipt === receipt1),
  'setup: the sister device holds the waiting copy and its order');

// ── the member's device ────────────────────────────────────────────────────
ls.clear();
ls.set('aregoland_identity', asPage(M, 'Mia'));
ls.set('aregoland_spaces', JSON.stringify(houses()));
ownCloud(true);
ls.set('aregoland_cloud_index_files', '[]');
ls.set('aregoland_cross_owner_received', '[]');

// The stand-in server: rooms and inboxes (the member's device is online, all of the sender's are off).
const rooms = new Map();
const sides = {};
const inboxSeen = [];
function lineFor(name) {
  return {
    nonce: () => `nonce-${name}`, isOnline: () => true, sessionToken: () => null,
    send(frame) {
      if (frame.type === 'join') {
        if (String(frame.roomId).startsWith('inbox:')) return true;
        const set = rooms.get(frame.roomId) ?? new Set();
        set.add(name);
        rooms.set(frame.roomId, set);
        setTimeout(() => {
          sides[name].handle({ type: 'joined', room: frame.roomId, peers: set.size });
          for (const o of set) if (o !== name) sides[o].handle({ type: 'peer_joined', room: frame.roomId, peers: set.size });
        }, 1);
        return true;
      }
      if (frame.type === 'leave') return true;
      if (String(frame.room).startsWith('inbox:')) { inboxSeen.push(frame); if (frame.room === `inbox:${M.deviceId}`) setTimeout(() => sides.member.handle(frame), 1); return true; }
      for (const o of rooms.get(frame.room) ?? []) if (o !== name) setTimeout(() => sides[o].handle(frame), 1);
      return true;
    },
  };
}
const contactLine = line.createContactLine({ line: lineFor('nest'), nestId: NEST, identity: nestKeys, store: nstore, RTCPeerConnection, dataDir: dir, openWaitMs: 6000, log: (m) => { if (process.env.DBG) console.log(m); } });
await contactLine.ready;
sides.nest = contactLine;
const carrier = createNestCarrier({ line: lineFor('nest'), nestId: NEST, syncStore, contactLine: () => contactLine, objects: nestStorage, log: (m) => { if (process.env.DBG) console.log(m); } });

// The member's app: the mesh form in werift, the APP's knock check, engine and handler (as `lineFor` wires them).
const d = await app.deriveLine(line.lineKeyOf(nstore, line.lineRefOfDevice(nstore, M.deviceId)) ?? K); // 5146g: the member's own door key
const joinKeys = await daemonIdentity.loadOrCreateIdentity(mkdtempSync(join(tmpdir(), 'xo-join-')));
let engine = null;
let doors = null;
const knocks = [];
const mesh = createNestMesh({ line: lineFor('member'), deviceId: M.deviceId, identity: joinKeys, channelId: d.channelId, RTCPeerConnection, prefix: 'ncl:', relay: false, onFrame: (raw, from) => { void engine.take(raw, from); } });
engine = app.createLineTransfers({
  me: M.deviceId, sealKey: d.sealKey, sendRaw: (p, raw) => mesh.send(p, raw), peerJwk: () => nestKeys.publicKeyJwk,
  bodies: app.createMemoryBodies(), onTransfer: (t) => app.takeFromNestLine({ ...t, nestId: NEST, door: doors ? { authors: [...doors] } : null }),
});
sides.member = {
  handle(msg) {
    if (msg.type === 'nest_line_knock') {
      void app.checkNestKnock(msg, M.deviceId).then((r) => {
        knocks.push(r);
        if (r.ok) { if (r.door) (doors ??= new Set()).add(r.door.author); mesh.setPeers([NEST]); }
      });
      return true;
    }
    return mesh.handle(msg);
  },
};
const held = (id) => syncStore.itemsOfPot('delivery_order').some((r) => r.id === id);

// ── 2. the Nest delivers it over the door-opened line ──────────────────────
ok((await import('../src/app/lib/nest/nest-card.ts')).contactNests().length === 0, 'setup: the member holds no card of the sender\'s Nest');
const sent1 = await carrier.tick();
await until(() => !held(order1.id), 120_000);
const stored = filesInCloud();
const object = [...bucket.values()][0];
let roundTrip = null;
if (object) {
  try { roundTrip = Buffer.from(new Uint8Array(await decryptFromSender(getOpeningKey(JSON.parse(ls.get('aregoland_identity'))), M.deviceId, new Blob([object])))); } catch { roundTrip = null; }
}
ok(sent1 === 1 && knocks.some((k) => k.ok && k.door?.author === S.deviceId) && !inboxSeen.some((f) => f.type === 'nest_carry'),
  '[core] the member holds no card of the Nest: the door with the knock opens the line (the body never goes into an inbox)');
ok(stored.length === 1 && stored[0].sourceSpaceId === SPACE && stored[0].name === 'befund.pdf' && !!roundTrip && Buffer.compare(roundTrip, plain) === 0,
  '[core] the member\'s own cloud gets the 20 MiB copy byte for byte');
ok(!held(order1.id), '[core] the member\'s receipt removes the order on the Nest');

// ── 3. the same copy again: kept once ──────────────────────────────────────
syncStore.applyChanges([{ pot: 'delivery_order', id: `${order1.id}-again`, op: 'upsert', updatedAt: new Date().toISOString(), item: { ...order1, id: `${order1.id}-again`, attemptsBy: {} } }]);
await carrier.tick();
await until(() => !held(`${order1.id}-again`), 120_000);
ok(!held(`${order1.id}-again`) && filesInCloud().length === 1, '[core] the same copy carried again is receipted, and kept once');

// ── 4. a door from a stranger, another kind over a door line ────────────────
{
  const memberDevice = snapshot();
  ls.clear();
  ls.set('aregoland_identity', asPage(X, 'Xaver'));
  ls.set('aregoland_own_nest_card', ownNestCard);
  const xDoor = await send.buildNestDoor({ target: M.deviceId, targetJwk: M.publicKeyJwk, space: SPACE });
  restore(memberDevice);
  const knock = await line.buildKnock({ from: NEST, to: M.deviceId, identity: nestKeys, knockKey: d.knockKey });
  const { kty: k1, crv: c1, x: x1, y: y1 } = X.publicKeyJwk;
  const r4 = await app.checkNestKnock({ ...knock, door: { from: X.deviceId, jwk: { kty: k1, crv: c1, x: x1, y: y1 }, sealed: xDoor } }, M.deviceId);
  ok(!!xDoor && !r4.ok && r4.why === 'door', '[core] a door from a device in no house of the member opens nothing');
  const other = await app.takeFromNestLine({ peerId: NEST, id: 'carry-other-0000', head: JSON.stringify({ type: 'nest_carry', v: 1, id: 'carry-other-0000', from: S.deviceId, jwk: order1.carry.jwk, sealed: (await (async () => {
    const memberHere = snapshot();
    restore(senderPhone);
    const c = await send.buildCarry({ roomId: (await import('../src/app/auth/share.ts')).deriveRoomId(S.deviceId, M.deviceId), target: M.deviceId, tag: 'space_leave', payload: '{}', targetJwk: M.publicKeyJwk });
    restore(memberHere);
    return c.sealed;
  })()), carrier: NEST }), body: { blob: new Blob([]) }, size: 0, sha: '', nestId: NEST, door: { authors: [S.deviceId] } });
  ok(!other.ok && other.why === 'refused', '[core] a door-opened line brings nothing but that author\'s house copy');
}

// ── 5. a member without an own cloud: 'no_cloud' ends the Nest's tries ──────
ownCloud(false);
const memberNoCloud = snapshot();
restore(senderPhone);
const small = randomBytes(300_000);
await sendCopy(small, 'roentgen');
await xo.lastCopyPut;
const item5 = xo.listCrossOwnerOutbox().find((i) => i.sourceSpaceFileId === 'hausdatei-roentgen');
const order5 = queue.loadOrders(M.deviceId).find((o) => o.receipt === xo.copyCarryReceipt(item5?.deliveryId ?? ''));
syncStore.applyChanges([{ pot: 'delivery_order', id: order5.id, op: 'upsert', updatedAt: order5.updatedAt, item: order5 }]);
const senderAfter5 = snapshot();
restore(memberNoCloud);
let clock = Date.now();
const carrier5 = createNestCarrier({ line: lineFor('nest'), nestId: NEST, syncStore, contactLine: () => contactLine, objects: nestStorage, now: () => clock });
syncStore.applyChanges([{ pot: 'delivery_order', id: order1.id, op: 'remove', updatedAt: new Date().toISOString(), deletedAt: Date.now() }]);
const first5 = await carrier5.tick();
const triesOf5 = () => syncStore.itemsOfPot('delivery_order').find((r) => r.id === order5.id)?.item?.attemptsBy?.[NEST] ?? 0;
await wait(8000);
clock += 10 * 60_000; // well past the spacing
const sentAgain = await carrier5.tick();
ok(first5 === 1 && held(order5.id) && sentAgain === 0 && triesOf5() === 1 && filesInCloud().length === 1,
  '[core] a member without an own cloud answers no_cloud: nothing filed, and the Nest ends its tries for that order');

// ── 6. the sender's devices back: the removal takes the copy out ────────────
const notes = [{ id: order1.id, at: Date.now() }];
for (const [name, dev] of [['phone', senderAfter5], ['sister', sisterDevice]]) {
  restore(dev);
  await applySyncState({ type: 'sync_state', full: false, maxSeq: 0, pots: {}, removes: { delivery_order: notes } }, 'nest');
  await xo.settleCarriedCopies();
  const left = xo.listCrossOwnerOutbox();
  ok(!left.some((i) => i.deliveryId === item1.deliveryId) && !queue.loadOrders(M.deviceId).some((o) => o.receipt === receipt1),
    `[core] the receipt clears the order and the delivered copy on the sender's ${name}`);
  if (name === 'phone') ok(left.some((i) => i.deliveryId === item5.deliveryId && i.status === 'pending'), 'the no_cloud copy stays waiting in the outbox (the next live offer answers it as today)');
}

contactLine.close();
mesh.close();
console.log(failed ? `\n${failed} checks failed.` : '\nall checks passed.');
process.exit(failed ? 1 : 0);
