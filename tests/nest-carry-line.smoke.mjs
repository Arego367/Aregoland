// 4353f — my Nest → a contact's device over the contact line: Ben's devices are
// off, his Nest brings Aras what Ben's phone sealed and signed for him
// (`daemon/nest/nest-contact-line.js` `deliverCarry` → the app's
// `takeFromNestLine` → `handleNestCarry`), the receipt back on the line.
//
// Held here:
//   [core] the Nest knocks, Aras' app opens the line (it holds Ben's Nest card)
//   [core] a carried text arrives in Aras' chat, from Ben's pair room
//   [core] …and Aras' signed `nest_carry_ack` comes back on the line — the
//          carrier's normal receipt; the line receipt is signed by the key Aras'
//          id is the fingerprint of (the Nest knew no key for him)
//   [core] a carried file of 12 MiB comes WITH ITS BODY and arrives byte for byte
//   [core] a frame whose carrier is not the Nest of this line is refused
//   [core] a body other than the one the sealed form names is refused, not filed
//
// Runs as:  npx tsx tests/nest-carry-line.smoke.mjs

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

import { mkdtempSync } from 'node:fs';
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
      if (String(frame.room).startsWith('inbox:')) { if (frame.room === `inbox:${ARAS}`) setTimeout(() => sides.aras.handle(frame), 1); return true; }
      for (const o of rooms.get(frame.room) ?? []) if (o !== name) setTimeout(() => sides[o].handle(frame), 1);
      return true;
    },
  };
}

// Ben's Nest.
const contactLine = line.createContactLine({ line: lineFor('nest'), nestId: NEST, identity: nestKeys, store: nstore, RTCPeerConnection, dataDir: dir });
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
  bodies: app.createMemoryBodies(), onTransfer: (t) => app.takeFromNestLine({ ...t, nestId: NEST }),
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

// ── 1. a text ──────────────────────────────────────────────────────────────
const textInner = JSON.stringify({ tag: 'untagged:message', payload: JSON.stringify({ _t: 'msg', id: 'msg-ben-1', text: 'Hallo Aras, mein Handy ist aus', at: Date.now() }) });
const r1 = await contactLine.deliverCarry(ARAS, await carried('carry-text-0001', textInner));
ok(knocks[0] === true, '[core] the Nest knocks, Aras\' app opens the line (it holds Ben\'s Nest card)');
ok(got[0]?.text === 'Hallo Aras, mein Handy ist aus' && got[0].roomId === deriveRoomId(ARAS, BEN), '[core] a carried text arrives in Aras\' chat, from Ben\'s pair room');
const ack = r1.ack;
const ackHolds = !!ack && ack.type === 'nest_carry_ack' && card.sameDeviceId(ack.from, ARAS) && await (async () => {
  const key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: ack.jwk.x, y: ack.jwk.y }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  return crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, Buffer.from(ack.sig, 'base64'), new TextEncoder().encode(carryAckSignedData('carry-text-0001', BEN, ARAS, ack.at)));
})();
ok(r1.ok && ackHolds, '[core] …Aras\' signed nest_carry_ack comes back on the line');
ok(r1.ok && r1.receipt?.jwk?.x === aras.publicKeyJwk.x, '[core] …and the line receipt is signed by the key Aras\' id is the fingerprint of');

// ── 2. a file of 12 MiB with its body ──────────────────────────────────────
const big = randomBytes(12 * 1024 * 1024);
const meta = JSON.stringify({ _t: 'file_start', chunkId: 'msg-file-1', fileName: 'ferien.mov', fileMime: 'video/quicktime', totalChunks: chunkCountForSize(big.length), size: big.length });
const form = { first: { tag: 'file', payload: meta }, chunks: { tag: 'file', base: { _t: 'file_chunk', chunkId: 'msg-file-1' }, cut: 'b64', unit: WIRE_CHUNK_RAW }, body: { size: big.length, sha: sha(big) } };
const r2 = await contactLine.deliverCarry(ARAS, await carried('carry-file-0001', JSON.stringify({ tag: NEST_BODY_TAG, payload: JSON.stringify(form) })), bodyOf(big));
const f = got.find((g) => g.senderMsgId === 'msg-file-1');
ok(r2.ok && !!f?.bytes && Buffer.compare(f.bytes, big) === 0, '[core] a carried file of 12 MiB comes with its body and arrives byte for byte');

// ── 3. a frame whose carrier is another Nest ───────────────────────────────
const before = got.length;
const r3 = await contactLine.deliverCarry(ARAS, await carried('carry-other-001', textInner.replace('msg-ben-1', 'msg-ben-3'), { carrier: 'AC-0000-1111-2222-3333' }));
ok(!r3.ok && got.length === before, '[core] a frame whose carrier is not the Nest of this line is refused');

// ── 4. a body other than the one the sealed form names ─────────────────────
const other = randomBytes(300_000);
const form4 = { ...form, first: { tag: 'file', payload: meta.replace('msg-file-1', 'msg-file-4') }, chunks: { ...form.chunks, base: { _t: 'file_chunk', chunkId: 'msg-file-4' } }, body: { size: other.length, sha: sha(randomBytes(10)) } };
const r4 = await contactLine.deliverCarry(ARAS, await carried('carry-file-0004', JSON.stringify({ tag: NEST_BODY_TAG, payload: JSON.stringify(form4) })), bodyOf(other));
ok(!r4.ok && r4.why === 'refused' && !got.some((g) => g.senderMsgId === 'msg-file-4'), '[core] a body other than the one the sealed form names is refused, not filed');

contactLine.close();
mesh.close();
console.log(failed ? `\n${failed} checks failed.` : '\nall checks passed.');
process.exit(failed ? 1 : 0);
