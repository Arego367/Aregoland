// 4354h — the cover smoke of „Nest stellt alles zu" (plan 4332 part 6): Ben's
// phone queues one waiting order of every family my Nest carries, goes off;
// Aras comes online and gets every one from Ben's Nest; Ben's phone starts
// again and each order is gone exactly once.
//
// Three runs of this file. BEN'S PHONE is its own process (its own app
// identity and storage, saved to a file between its two runs): `--ben-init`
// makes the identity, `--ben-send` queues the orders with the REAL send paths
// (the text queue, `carryForOwnNest`, `offerNestFrames` → the small file's
// frames and the large file's body carry, `sendMlsWelcome`), `--ben-back`
// takes the Nest's deletion notes through the real sync apply. THIS process is
// Ben's NEST (sync store, object store, carrier, contact line — werift) and
// ARAS' APP (the real `handleNestCarry`, the real line receive).
//
// Held here:
//   [core] Ben's phone queues one order of each family, each with its carry:
//          text, task, calendar, chat, house, circle, MLS welcome, small file,
//          large file (body)
//   [core] the large file's bytes went up to the Nest sealed at rest, and the
//          order names only the object
//   [core] Aras gets every packet from Ben's Nest, sealed and signed by Ben's
//          phone (the carrier is the Nest), the large file byte for byte
//   [core] every receipt removes its order on the Nest; a second round sends nothing
//   [core] Ben's phone, back, has no order left; the welcome is not sent again
//
// The guardian bridge and the contact request are not carried (ceo 4354o, A —
// card 0.79 „What my Nest carries"); each family's own filing is held by its
// sister-device run (4347–4352).
//
// Mutant (tests/mutants/tests/nest-delivers-all.smoke.mjs.patch): the large
// order's body carry is not built — the large-file checks go red.
//
// Runs as:  npx tsx tests/nest-delivers-all.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k), clear: () => store.clear(), key: (i) => [...store.keys()][i] ?? null, get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: 'https:', host: 'localhost', hostname: 'localhost', href: 'https://localhost/', origin: 'https://localhost' };
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: 'visible' };
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true, storage: undefined }, configurable: true }); } catch { /* set */ }

// ── Browser stand-in: IndexedDB (the chunk store of the file receive) ───────
/** Schlüssel-Ordnung wie IndexedDB: Zahl < Zeichenkette < Feld (elementweise). */
function cmpKey(a, b) {
  const rank = (k) => (typeof k === "number" ? 0 : typeof k === "string" ? 1 : 2);
  if (rank(a) !== rank(b)) return rank(a) - rank(b);
  if (rank(a) === 2) {
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      if (i >= a.length) return -1;
      if (i >= b.length) return 1;
      const c = cmpKey(a[i], b[i]);
      if (c !== 0) return c;
    }
    return 0;
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

globalThis.IDBKeyRange = {
  bound: (lower, upper) => ({ lower, upper }),
};

const stores = new Map(); // name → { keyPath, rows: Map<serialisierterSchlüssel, {key, value}> }

function keyOf(keyPath, value) {
  return Array.isArray(keyPath) ? keyPath.map((p) => value[p]) : value[keyPath];
}

function makeStore(name, keyPath) {
  if (!stores.has(name)) stores.set(name, { keyPath, rows: new Map() });
  const st = stores.get(name);
  const sorted = () => [...st.rows.values()].sort((x, y) => cmpKey(x.key, y.key));
  const inRange = (k, range) =>
    !range || (cmpKey(k, range.lower) >= 0 && cmpKey(k, range.upper) <= 0);

  const cursorOver = (range, withValue) => {
    const req = {};
    queueMicrotask(() => {
      const hits = sorted().filter((r) => inRange(r.key, range));
      let i = 0;
      const step = () => {
        if (i >= hits.length) { req.result = null; req.onsuccess?.(); return; }
        const row = hits[i++];
        req.result = {
          key: row.key,
          primaryKey: row.key,
          value: withValue ? row.value : undefined,
          continue: () => queueMicrotask(step),
        };
        req.onsuccess?.();
      };
      step();
    });
    return req;
  };

  return {
    put: (value) => {
      // 3375de: a store that refuses Blobs, as WebKit's in-memory ones do
      // (Safari private browsing, an app's non-persistent store).
      if (refuseBlobs && value && value.blob instanceof Blob) {
        const e = new Error("Error preparing Blob/File data to be stored in object store");
        e.name = "UnknownError";
        throw e;
      }
      const k = keyOf(st.keyPath, value);
      st.rows.set(JSON.stringify(k), { key: k, value });
      return {};
    },
    get: (k) => {
      const req = {};
      queueMicrotask(() => { req.result = st.rows.get(JSON.stringify(k))?.value; req.onsuccess?.(); });
      return req;
    },
    delete: (k) => { st.rows.delete(JSON.stringify(k)); return {}; },
    openCursor: (range) => cursorOver(range, true),
    // 4353e: the index the Nest's partial store asks (`hash`).
    createIndex: () => {},
    index: (field) => ({
      getAll: (val) => {
        const req = {};
        queueMicrotask(() => { req.result = [...st.rows.values()].map((r) => r.value).filter((v) => v[field] === val); req.onsuccess?.(); });
        return req;
      },
    }),
    openKeyCursor: (range) => cursorOver(range, false),
  };
}

let refuseBlobs = false;
globalThis.indexedDB = {
  open: () => {
    const req = {};
    queueMicrotask(() => {
      const created = new Set();
      const db = {
        objectStoreNames: { contains: (n) => created.has(n) || stores.has(n) },
        createObjectStore: (n, opts) => { created.add(n); return makeStore(n, opts.keyPath); },
        close() {},
        transaction: (names) => {
          const list = Array.isArray(names) ? names : [names];
          const tx = {
            objectStore: (n) => makeStore(n, stores.get(n)?.keyPath),
            _names: list,
          };
          // Erst nach den Mikro-Aufgaben der Operationen abschließen.
          queueMicrotask(() => queueMicrotask(() => queueMicrotask(() => tx.oncomplete?.())));
          return tx;
        },
        onversionchange: null,
      };
      req.result = db;
      req.transaction = { objectStore: (n) => makeStore(n, stores.get(n)?.keyPath) };
      req.onupgradeneeded?.();
      req.onsuccess?.();
    });
    return req;
  },
};

import { mkdtempSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(new URL('../daemon/package.json', import.meta.url));
const { RTCPeerConnection } = await import(require.resolve('werift'));

await (await import('../src/app/lib/core/app-core.ts')).whenCards();
const { createIdentity } = await import('../src/app/auth/identity.ts');
const { saveContact } = await import('../src/app/auth/contacts.ts');
const { deriveRoomId } = await import('../src/app/auth/share.ts');
const accountKey = await import('../src/app/lib/account-key.ts');
const card = await import('../src/app/lib/nest/nest-card.ts');
const app = await import('../src/app/lib/nest/nest-contact-line.ts');
const carry = await import('../src/app/lib/nest/nest-carry-receive.ts');
const { NEST_BODY_TAG } = await import('../src/app/lib/nest/nest-mail-send.ts');
const rc = await import('../src/app/lib/nest/nest-rest-crypto.ts');
const { encryptForRecipient } = await import('../src/app/lib/cross-owner-crypto.ts');
const { P2PManager } = await import('../src/app/lib/p2p-manager.ts');
const { saveHistory, loadHistory, receiptFromWrite } = await import('../src/app/lib/chats.ts');
const { chunkCountForSize, WIRE_CHUNK_RAW } = await import('../src/app/lib/file-chunk-store.ts');
const line = await import('../daemon/nest/nest-contact-line.js');
const { carryAckSignedData } = await import('../daemon/nest/nest-carrier.js');
const { createNestMesh } = await import('../daemon/nest/nest-mesh.js');
const daemonIdentity = await import('../daemon/identity.js');
const { openNestStore } = await import('../daemon/nest/account-store.js');
const { deriveDeviceIdFromJwk } = await import('../daemon/nest/account-crypto.js');

const ROLE = process.argv.find((a) => a.startsWith('--ben-')) ?? null;
const WORK = process.argv[process.argv.indexOf(ROLE ?? '') + 1];
const saveStore = (file) => writeFileSync(file, JSON.stringify([...store.entries()]));
const loadStore = (file) => { for (const [k, v] of JSON.parse(readFileSync(file, 'utf8'))) store.set(k, v); };
let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (b) => createHash('sha256').update(b).digest('hex');
const b64 = (buf) => Buffer.from(new Uint8Array(buf)).toString('base64');

// ── Ben's phone (its own process) ──────────────────────────────────────────
if (ROLE) {
  const queue = await import('../src/app/lib/delivery-queue.ts');
  const { savePendingMessage } = await import('../src/app/lib/chats.ts');
  const out = (o) => writeFileSync(join(WORK, `${ROLE}.json`), JSON.stringify(o));
  if (ROLE === '--ben-init') {
    const ben = await createIdentity('Ben');
    saveStore(join(WORK, 'ben-store.json'));
    out({ id: ben.deviceId, jwk: ben.publicKeyJwk });
    process.exit(0);
  }
  loadStore(join(WORK, 'ben-store.json'));
  const { loadIdentity } = await import('../src/app/auth/identity.ts');
  const BEN = loadIdentity().deviceId;
  const A = JSON.parse(readFileSync(join(WORK, 'aras.json'), 'utf8'));
  const roomId = deriveRoomId(BEN, A.id);
  if (ROLE === '--ben-send') {
    saveContact({ deviceId: A.id, displayName: 'Aras', publicKeyJwk: A.jwk, addedAt: new Date().toISOString() });
    localStorage.setItem('aregoland_own_nest_card', JSON.stringify({ v: 1, nestId: A.nestId, at: new Date().toISOString(), sig: 'c2ln' }));
    // The own Nest's at-rest keys and its upload — the bytes go to a file the Nest takes in.
    const { getNestByteTransport } = await import('../src/app/lib/nest/nest-byte-transport.ts');
    const t = getNestByteTransport();
    const keys = await rc.nestRestKeys('ab'.repeat(32));
    t.restKeysOfNest = async () => ({ url: 'http://bens-nest.test:7777', keys });
    const uploads = [];
    t.folderUpload = async (_url, job) => {
      const bytes = new Uint8Array(await job.blob.arrayBuffer());
      const o = await rc.nestRestSealObject(keys, job.hash, bytes);
      const addr = await rc.nestRestAddress(keys, job.hash);
      writeFileSync(join(WORK, 'object.bin'), Buffer.from(o.sealed));
      uploads.push({ addr, ctHash: o.ctHash, name: job.name });
      return true;
    };
    t.folderChange = async () => ({ put: 1, removed: 0 });
    const manager = new P2PManager();
    const packet = (o) => JSON.stringify(o);
    // text — the real text queue
    savePendingMessage(roomId, 'msg-h-text', 'Hallo Aras, mein Handy ist gleich aus');
    await manager['carryForOwnNest'](roomId, A.id, 'untagged:message', packet({ _t: 'msg', id: 'msg-h-text', text: 'Hallo Aras, mein Handy ist gleich aus', at: Date.now() }));
    // task, calendar, chat, house, circle — an order of each family, the packet under its door id
    const doors = [
      ['task', 'task_invite', 'ob-h-task'], ['calendar', 'calendar_invite', 'ob-h-cal'], ['chat', 'msg_edit', 'ob-h-edit'],
      ['house', 'booking_relay', 'ob-h-book'], ['circle', 'pinboard_post', 'ob-h-pin'],
    ];
    for (const [family, tag, ob] of doors) {
      queue.enqueueOrder(family, null, A.id, ob, { tag });
      await manager['carryForOwnNest'](roomId, A.id, tag, packet({ _ob: ob, family }));
    }
    // MLS welcome — the real send without a line
    await manager.sendMlsWelcome(roomId, { v: 1, spaceId: 'space-4354h', welcome: 'V0VMQ09NRQ==', ownKeyPackage: 'S1A=', epoch: 7 });
    // files — the real frames of a small one, the body carry of a large one
    const { chunkCountForSize: cc, WIRE_CHUNK_RAW: unit } = await import('../src/app/lib/file-chunk-store.ts');
    const fileOrder = async (msgId, bytes) => {
      queue.enqueueOrder('file', 'file', A.id, msgId, { mediaId: `cm-${msgId}`, fileName: `${msgId}.bin`, fileMime: 'application/octet-stream', size: bytes.length });
      const blob = new Blob([bytes], { type: 'application/octet-stream' });
      const meta = () => JSON.stringify({ _t: 'file_start', chunkId: msgId, fileName: `${msgId}.bin`, fileMime: 'application/octet-stream', totalChunks: cc(blob.size), size: blob.size });
      await manager['offerNestFrames'](roomId, { msgIds: [msgId], packetIds: [] },
        () => manager['nestFileFrames'](blob, 'file', meta, (idx, data) => JSON.stringify({ _t: 'file_chunk', chunkId: msgId, idx, data })),
        async () => ({ first: { tag: 'file', payload: meta() }, chunks: { tag: 'file', base: { _t: 'file_chunk', chunkId: msgId }, cut: 'b64', unit }, blob }));
    };
    const small = new Uint8Array(40_000).map((_, i) => i % 251);
    const large = new Uint8Array(12 * 1024 * 1024 + 4321).map((_, i) => (i * 7) % 253);
    writeFileSync(join(WORK, 'small.bin'), small);
    writeFileSync(join(WORK, 'large.bin'), large);
    await fileOrder('file-h-small', small);
    await fileOrder('file-h-large', large);
    for (let i = 0; i < 50 && !uploads.length; i++) await wait(20);
    const orders = queue.deliveryOrderPot.readState().filter((o) => o.target === A.id);
    saveStore(join(WORK, 'ben-store.json'));
    out({ orders, uploads });
    process.exit(0);
  }
  if (ROLE === '--ben-back') {
    queue.initDeliveryQueueSync();
    const waiting = queue.loadOrders(A.id).length;
    const notes = JSON.parse(readFileSync(join(WORK, 'notes.json'), 'utf8'));
    const { applySyncState } = await import('../src/app/lib/sync-engine.ts');
    await applySyncState({ type: 'sync_state', pots: {}, removes: { delivery_order: notes.map((id) => ({ id, at: Date.now() })) } }, 'nest');
    const left = queue.loadOrders(A.id).map((o) => o.receipt);
    const welcome = await import('../src/app/lib/mls/welcome-pending.ts');
    const inner = { v: 1, spaceId: 'space-4354h', welcome: 'V0VMQ09NRQ==', ownKeyPackage: 'S1A=', epoch: 7 };
    out({ waiting, left, welcomeGone: welcome.welcomeGoneViaNest(A.id, inner) });
    process.exit(0);
  }
  process.exit(2);
}
const benRun = (role) => {
  const r = spawnSync(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url), role, WORKDIR], { encoding: 'utf8', timeout: 300_000 });
  if (r.status !== 0) console.error(`${role} failed (${r.status}):\n${(r.stderr || '').slice(-3000)}\n${(r.stdout || '').slice(-1500)}`);
  return JSON.parse(readFileSync(join(WORKDIR, `${role}.json`), 'utf8'));
};

// ── the people ─────────────────────────────────────────────────────────────
const WORKDIR = mkdtempSync(join(tmpdir(), 'nest-all-'));
const benInit = benRun('--ben-init');
const BEN = benInit.id;
const aras = await createIdentity('Aras');           // this app, the recipient
await accountKey.ensureAccountKey();                 // stands in for Ben's account key on his card
const ARAS = aras.deviceId;
saveContact({ deviceId: BEN, displayName: 'Ben', publicKeyJwk: benInit.jwk, addedAt: new Date().toISOString() });
const dir = mkdtempSync(join(tmpdir(), 'nest-all-nest-'));
const nestKeys = await daemonIdentity.loadOrCreateIdentity(dir);
const NEST = await deriveDeviceIdFromJwk(nestKeys.publicKeyJwk);
const nstore = openNestStore(dir);
const K = line.contactLineKey(nstore);
const at = new Date().toISOString();
{
  const { kty, crv, x, y } = nestKeys.publicKeyJwk;
  const c = { v: 1, nestId: NEST, jwk: { kty, crv, x, y }, at, sig: await accountKey.signWithAccountKey(card.nestCardSignedData(NEST, x, y, at)) };
  c.line = { key: K, at, sig: await accountKey.signWithAccountKey(card.nestLineSignedData(NEST, K, at)) };
  await card.absorbContactNestCard(BEN, c, accountKey.getAccountPublicKeyJwk());
}
writeFileSync(join(WORKDIR, 'aras.json'), JSON.stringify({ id: ARAS, jwk: aras.publicKeyJwk, nestId: NEST }));

// ── the stand-in server ────────────────────────────────────────────────────
const rooms = new Map();
const inboxSeen = [];
let arasOnline = true;
let arasTakes = true;
let ARASNEST = '';
const sides = {};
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
      if (String(frame.room).startsWith('inbox:')) { inboxSeen.push(frame); if (frame.room === `inbox:${ARAS}` && arasOnline) setTimeout(() => sides.aras.handle(frame), 1); if (frame.room === `inbox:${ARASNEST}`) setTimeout(() => sides.arasNest?.handle(frame), 1); return true; }
      for (const o of rooms.get(frame.room) ?? []) if (o !== name) setTimeout(() => sides[o].handle(frame), 1);
      return true;
    },
  };
}

// Ben's Nest.
const contactLine = line.createContactLine({ line: lineFor('nest'), nestId: NEST, identity: nestKeys, store: nstore, RTCPeerConnection, dataDir: dir, openWaitMs: 4000 });
await contactLine.ready;
sides.nest = contactLine;

// Aras' app: the mesh form in werift (DeviceSyncMesh in the browser), the APP's engine and handler.
const d = await app.deriveLine(K);
const joinKeys = await daemonIdentity.loadOrCreateIdentity(mkdtempSync(join(tmpdir(), 'ncline-join-')));
let engine = null;
const knocks = [];
const mesh = createNestMesh({ line: lineFor('aras'), deviceId: ARAS, identity: joinKeys, channelId: d.channelId, RTCPeerConnection, prefix: 'ncl:', relay: false, onFrame: (raw, from) => { void engine.take(raw, from); } });
engine = app.createLineTransfers({
  me: ARAS, sealKey: d.sealKey, sendRaw: (p, raw) => mesh.send(p, raw), peerJwk: () => nestKeys.publicKeyJwk,
  bodies: app.createMemoryBodies(), onTransfer: (t) => (arasTakes ? app.takeFromNestLine({ ...t, nestId: NEST }) : Promise.resolve({ ok: false, why: 'off' })),
});
sides.aras = {
  handle(msg) {
    if (msg.type === 'nest_carry') { void takeCarry(msg); return true; }
    if (msg.type === 'nest_line_knock') { void app.checkNestKnock(msg, ARAS).then((r) => { knocks.push(r.ok); if (r.ok) mesh.setPeers([NEST]); }); return true; }
    return mesh.handle(msg);
  },
};

const manager = new P2PManager();
const got = [];
manager.onMessage(async (roomId, m) => {
  const bytes = m.fileBlob ? Buffer.from(await m.fileBlob.arrayBuffer()) : null;
  got.push({ roomId, ...m, bytes });
  const history = loadHistory(roomId);
  const merged = history.some((h) => h.id === m.senderMsgId) ? history : [...history, { id: m.senderMsgId, text: m.text, sender: 'them', timestamp: m.timestamp }];
  return receiptFromWrite(saveHistory(roomId, merged), m.senderMsgId);
});
// Aras' app takes every packet through the real check (seal, signature,
// carrier); the text and the files are filed by the real P2P manager, the
// other kinds are recorded here (their filing is each family's own run).
const { setNestMailSink } = await import('../src/app/lib/nest/nest-mail-sink.ts');
const taken = [];
setNestMailSink(async (roomId, tag, payload) => {
  taken.push({ roomId, tag, payload });
  if (tag === 'untagged:message' || tag === 'nest:frames') return manager.ingestFromNest(roomId, tag, payload);
  return true;
});
const carriedFrames = [];
async function takeCarry(frame) {
  carriedFrames.push(frame);
  await carry.handleNestCarry(frame, { send: (_c, ack) => { carrier.handle(ack); } });
}

// ── Ben's Nest: its object store, sync store and carrier ───────────────────
const { createFsStorage } = await import('../daemon/nest/fs-storage.js');
const { createNestStorage } = await import('../daemon/nest/nest-storage.js');
const { openSyncStore } = await import('../daemon/nest/sync-store.js');
const { createNestCarrier } = await import('../daemon/nest/nest-carrier.js');
const nestStorage = createNestStorage({ backend: createFsStorage(dir), store: nstore, limitBytes: null });
const syncStore = openSyncStore(nstore.db);
const carrier = createNestCarrier({ line: lineFor('nest'), nestId: NEST, syncStore, contactLine: () => contactLine, objects: nestStorage });
const until = (cond, ms = 60_000) => new Promise((res) => { const t0 = Date.now(); const s = setInterval(() => { if (cond() || Date.now() - t0 > ms) { clearInterval(s); res(cond()); } }, 50); });

// ── 1. Ben's phone queues one of each family, then goes off ─────────────────
const sent = benRun('--ben-send');
const byReceipt = new Map(sent.orders.map((o) => [o.receipt, o]));
const families = ['msg-h-text', 'ob-h-task', 'ob-h-cal', 'ob-h-edit', 'ob-h-book', 'ob-h-pin', 'mls:space-4354h:7', 'file-h-small', 'file-h-large'];
const missing = families.filter((r) => !byReceipt.get(r)?.carry);
ok(missing.length === 0, `[core] Ben's phone queues one order of each family, each with its carry${missing.length ? ' — missing: ' + missing.join(', ') : ''}`);
const largeOrder = byReceipt.get('file-h-large');
const up = sent.uploads[0];
ok(!!largeOrder?.carry?.body && up && largeOrder.carry.body.addr === up.addr && largeOrder.carry.body.sha === up.ctHash && up.name === largeOrder.id,
  '[core] the large file\'s bytes went up to the Nest sealed at rest, and the order names only the object');

// ── 2. the Nest holds the synced orders and the object; Aras is online ──────
const sealedObject = readFileSync(join(WORKDIR, 'object.bin'));
if (up) await nestStorage.acceptRest(up.addr, sealedObject, { ctHash: up.ctHash });
syncStore.applyChanges(sent.orders.map((o) => ({ pot: 'delivery_order', id: o.id, op: 'upsert', updatedAt: o.updatedAt, item: o })));
const held = () => syncStore.itemsOfPot('delivery_order').map((r) => r.id);
await carrier.tick();
await until(() => held().length === 0, 120_000);
const tags = new Set(taken.map((t) => t.tag));
const want = ['untagged:message', 'task_invite', 'calendar_invite', 'msg_edit', 'booking_relay', 'pinboard_post', 'mls_welcome', 'nest:frames'];
const text = got.find((g) => g.senderMsgId === 'msg-h-text');
const smallFile = got.find((g) => g.senderMsgId === 'file-h-small');
const largeFile = got.find((g) => g.senderMsgId === 'file-h-large');
ok(want.every((t) => tags.has(t)) && carriedFrames.every((f) => f.carrier === NEST && f.from === BEN)
  && text?.roomId === deriveRoomId(ARAS, BEN) && !!smallFile?.bytes && Buffer.compare(smallFile.bytes, readFileSync(join(WORKDIR, 'small.bin'))) === 0
  && !!largeFile?.bytes && Buffer.compare(largeFile.bytes, readFileSync(join(WORKDIR, 'large.bin'))) === 0,
  `[core] Aras gets every packet from Ben's Nest, sealed and signed by Ben's phone, the files byte for byte (got: ${[...tags].join(',')}${largeFile ? ', large' : ''})`);

// ── 3. every receipt removed its order; a second round sends nothing ────────
const before = carriedFrames.length;
const again = await carrier.tick();
ok(held().length === 0 && again === 0 && carriedFrames.length === before, `[core] every receipt removed its order on the Nest; a second round sends nothing (left ${held().length})`);

// ── 4. Ben's phone is back ─────────────────────────────────────────────────
writeFileSync(join(WORKDIR, 'notes.json'), JSON.stringify(sent.orders.map((o) => o.id)));
const back = benRun('--ben-back');
ok(back.waiting === families.length && back.left.length === 0 && back.welcomeGone === true, `[core] Ben's phone, back, had ${back.waiting} waiting and has no order left after the Nest's notes; the welcome is not sent again (left: ${back.left.join(',')})`);

contactLine.close();
mesh.close();
console.log(failed ? `\n${failed} checks failed.` : '\nall checks passed.');
process.exit(failed ? 1 : 0);
