// 4354g — my Nest delivers a large waiting order of mine (daemon
// `nest-carrier.js`): Ben's devices are off, his order for Aras carries a BODY
// (4354f) — the sealed object Ben's Nest holds. The carrier streams it over the
// contact line to Aras' device; when Aras' device does not answer, it brings it
// to Aras' own Nest on THAT Nest's line (its key from the order), as a carried
// mail Aras' Nest keeps with its body. A signed receipt removes the order.
//
// Held here (werift on every side, the real carrier, sync store, object store,
// contact lines and mailbox):
//   [core] the order with a body never goes into an inbox
//   [core] Aras' device gets the 20 MiB file byte for byte from Ben's Nest,
//          and its nest_carry_ack removes the order from the sync store
//   [core] an order whose object this Nest does not hold (or holds otherwise)
//          waits: nothing sent, no try counted
//   [core] Aras' device does not take it → Aras' Nest takes it as a carried mail, its body
//          on disk byte for byte, and its signed nest_mail_ack removes the order
//   [core] Aras' Nest refuses a carried mail whose carrier is not the line's peer
//
// Mutant (tests/mutants/tests/nest-carrier-line.smoke.mjs.patch): a body order
// goes into the inbox as before 4354g — the first two checks go red.
//
// Runs as:  npx tsx tests/nest-carrier-line.smoke.mjs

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

import { mkdtempSync, existsSync, readFileSync } from 'node:fs';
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

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (b) => createHash('sha256').update(b).digest('hex');
const b64 = (buf) => Buffer.from(new Uint8Array(buf)).toString('base64');

// ── the people ─────────────────────────────────────────────────────────────
const aras = await createIdentity('Aras');           // this app, the recipient
await accountKey.ensureAccountKey();                 // stands in for Ben's account key on his card
const ARAS = aras.deviceId;
const benKeys = await daemonIdentity.loadOrCreateIdentity(mkdtempSync(join(tmpdir(), 'ncline-ben-')));
const BEN = await deriveDeviceIdFromJwk(benKeys.publicKeyJwk);
saveContact({ deviceId: BEN, displayName: 'Ben', publicKeyJwk: benKeys.publicKeyJwk, addedAt: new Date().toISOString() });
const dir = mkdtempSync(join(tmpdir(), 'ncline-nest-'));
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

/** What Ben's phone sealed and signed for Aras when it queued the order (4220cm). */
async function carried(id, inner, { carrier = NEST } = {}) {
  const sig = await daemonIdentity.signWithKey(await daemonIdentity.importPrivateKey(benKeys.privateKeyJwk), carry.nestCarrySignedData(ARAS, BEN, id, sha(Buffer.from(inner))));
  const blob = await encryptForRecipient(ARAS, aras.publicKeyJwk, new TextEncoder().encode(JSON.stringify({ inner, sig, to: ARAS, at })).buffer);
  const { kty, crv, x, y } = benKeys.publicKeyJwk;
  return { type: 'nest_carry', v: 1, id, from: BEN, jwk: { kty, crv, x, y }, sealed: b64(await blob.arrayBuffer()), carrier };
}
const bodyOf = (bytes) => ({ size: bytes.length, sha: sha(bytes), read: async (o, l) => bytes.subarray(o, o + l) });

// ── Ben's Nest: its object store, sync store and carrier ───────────────────
const { createFsStorage } = await import('../daemon/nest/fs-storage.js');
const { createNestStorage } = await import('../daemon/nest/nest-storage.js');
const { openSyncStore } = await import('../daemon/nest/sync-store.js');
const { createNestCarrier } = await import('../daemon/nest/nest-carrier.js');
const nestMail = await import('../daemon/nest/nest-mail.js');
const nestStorage = createNestStorage({ backend: createFsStorage(dir), store: nstore, limitBytes: null });
const syncStore = openSyncStore(nstore.db);
const carrier = createNestCarrier({ line: lineFor('nest'), nestId: NEST, syncStore, contactLine: () => contactLine, objects: nestStorage });
const keys = await rc.nestRestKeys(randomBytes(32).toString('hex'));
const until = (cond, ms = 60_000) => new Promise((res) => { const t0 = Date.now(); const s = setInterval(() => { if (cond() || Date.now() - t0 > ms) { clearInterval(s); res(cond()); } }, 50); });

/** An object Ben's phone put up sealed, and the order that carries it. */
async function bodyOrder(name, bytes, { nest = null, putUp = true } = {}) {
  const plainSha = sha(bytes);
  const object = await rc.nestRestSealObject(keys, plainSha, new Uint8Array(bytes));
  const addr = await rc.nestRestAddress(keys, plainSha);
  if (putUp) await nestStorage.acceptRest(addr, Buffer.from(object.sealed), { ctHash: object.ctHash });
  const rest = { key: b64(await rc.nestRestObjectKeyRaw(keys, plainSha)), size: bytes.length, sha: plainSha };
  const meta = JSON.stringify({ _t: 'file_start', chunkId: name, fileName: `${name}.mp4`, fileMime: 'video/mp4', totalChunks: chunkCountForSize(bytes.length), size: bytes.length });
  const form = { first: { tag: 'file', payload: meta }, chunks: { tag: 'file', base: { _t: 'file_chunk', chunkId: name }, cut: 'b64', unit: WIRE_CHUNK_RAW }, body: { size: object.sealed.length, sha: object.ctHash }, rest };
  const inner = JSON.stringify({ tag: NEST_BODY_TAG, payload: JSON.stringify(form) });
  const id = `carry-${name}`.padEnd(12, '0');
  const frame = await carried(id, inner);
  const c = { v: 1, id, from: BEN, jwk: frame.jwk, sealed: frame.sealed, body: { addr, size: object.sealed.length, sha: object.ctHash } };
  if (nest) {
    const sig = await daemonIdentity.signWithKey(await daemonIdentity.importPrivateKey(benKeys.privateKeyJwk), nestMail.mailSignedData(nest.id, BEN, id, inner));
    const sealed = await encryptForRecipient(nest.id, nest.jwk, new TextEncoder().encode(JSON.stringify({ inner, sig, to: ARAS, kind: NEST_BODY_TAG, at })).buffer);
    c.nest = { id: nest.id, sealed: b64(await sealed.arrayBuffer()), line: nest.line };
  }
  const order = { id: `${ARAS}|${name}`, target: ARAS, triesUntil: Date.now() + 3_600_000, attemptsBy: {}, updatedAt: new Date(Date.now() - 1000).toISOString(), carry: c };
  syncStore.applyChanges([{ pot: 'delivery_order', id: order.id, op: 'upsert', updatedAt: order.updatedAt, item: order }]);
  return { order, object, bytes };
}
const held = (id) => syncStore.itemsOfPot('delivery_order').some((r) => r.id === id);

// ── 1+2. to Aras' device ────────────────────────────────────────────────────
const big = randomBytes(20 * 1024 * 1024);
const o1 = await bodyOrder('msg-big-20', big);
const sent1 = await carrier.tick();
await until(() => !held(o1.order.id));
ok(sent1 === 1 && !inboxSeen.some((f) => f.type === 'nest_carry'), '[core] the order with a body never goes into an inbox');
const f1 = got.find((g) => g.senderMsgId === 'msg-big-20');
ok(!!f1?.bytes && Buffer.compare(f1.bytes, big) === 0 && !held(o1.order.id), '[core] Aras\' device gets the 20 MiB file byte for byte, and its ack removes the order');

// ── 3. an object this Nest does not hold ───────────────────────────────────
const o3 = await bodyOrder('msg-missing', randomBytes(300_000), { putUp: false });
const before3 = inboxSeen.length;
const sent3 = await carrier.tick();
const row3 = syncStore.itemsOfPot('delivery_order').find((r) => r.id === o3.order.id);
ok(sent3 === 0 && inboxSeen.length === before3 && !row3?.item?.attemptsBy?.[NEST], '[core] an order whose object this Nest does not hold waits: nothing sent, no try counted');
syncStore.applyChanges([{ pot: 'delivery_order', id: o3.order.id, op: 'remove', updatedAt: new Date().toISOString(), deletedAt: Date.now() }]);

// ── 4. Aras' device does not take it → Aras' Nest ────────────────────────────────────────
const arasNestDir = mkdtempSync(join(tmpdir(), 'ncline-arasnest-'));
const arasNestKeys = await daemonIdentity.loadOrCreateIdentity(arasNestDir);
ARASNEST = await deriveDeviceIdFromJwk(arasNestKeys.publicKeyJwk);
const anStore = openNestStore(arasNestDir);
const anLineKey = line.contactLineKey(anStore);
const mailStore = nestMail.openMailStore(anStore.db, { bodiesDir: join(arasNestDir, 'mail-bodies') });
const mailbox = nestMail.createNestMailbox({ line: lineFor('arasNest'), nestId: ARASNEST, identity: arasNestKeys, mailStore });
const arasNestLine = line.createContactLine({
  line: lineFor('arasNest'), nestId: ARASNEST, identity: arasNestKeys, store: anStore, RTCPeerConnection, dataDir: arasNestDir,
  onTransfer: (t) => mailbox.takeLine(t),
});
await arasNestLine.ready;
sides.arasNest = { handle: (m) => arasNestLine.handle(m) || mailbox.handle(m) };
arasOnline = false;
// Aras' device does not take it (its line still stands from 1+2, so it answers with a refusal).
arasTakes = false;
const big4 = randomBytes(9 * 1024 * 1024 + 777);
const o4 = await bodyOrder('msg-big-nest', big4, { nest: { id: ARASNEST, jwk: arasNestKeys.publicKeyJwk, line: anLineKey } });
await carrier.tick();
await until(() => !held(o4.order.id), 90_000);
const rows = anStore.db.prepare('SELECT id, body_size FROM nest_mail').all();
const bodyFile = mailStore.bodyFile?.(o4.order.carry.id);
const onDisk = bodyFile && existsSync(bodyFile.path) ? readFileSync(bodyFile.path) : null;
ok(!held(o4.order.id) && rows.some((r) => r.id === o4.order.carry.id && r.body_size === o4.object.sealed.length)
  && !!onDisk && Buffer.compare(onDisk, Buffer.from(o4.object.sealed)) === 0,
  '[core] Aras\' device does not take it → Aras\' Nest keeps it as a carried mail with its body, and its ack removes the order');

// ── 5. a carried mail whose carrier is not the line's peer ─────────────────
const fake = JSON.parse(JSON.stringify(o4.order.carry));
const r5 = await nestMail.checkCarriedLineMail(JSON.stringify({ type: 'nest_mail', v: 1, id: fake.id, from: BEN, jwk: fake.jwk, sealed: fake.nest.sealed, ackTo: 'AC-0000-1111-2222-3333' }),
  { nestId: ARASNEST, nestPrivateJwk: arasNestKeys.privateKeyJwk, peerId: NEST, size: o4.object.sealed.length, sha: o4.object.ctHash });
ok(!r5.ok && r5.why === 'carrier', '[core] Aras\' Nest refuses a carried mail whose carrier is not the line\'s peer');

contactLine.close();
arasNestLine.close();
mesh.close();
console.log(failed ? `\n${failed} checks failed.` : '\nall checks passed.');
process.exit(failed ? 1 : 0);
