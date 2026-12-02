// 5145 — my device takes from my Nest what it keeps sealed (card 10 10.64
// „The mail"): the app (`src/app/lib/nest/nest-mail-take.ts`) against the REAL
// Nest (`daemon/nest/nest-mail.js`, `nest-mail-seal.js`, `byte-server.js`
// incl. POST /nest/mail/key and the rest-secret doors), Ben's file over a real
// werift contact line.
//
// Held here:
//   [core] a Nest with mail from before: the phone takes it as ever, and lays
//          the account's mail key — its private half only wrapped (no `d` on the Nest)
//   [core] the Nest then seals what it keeps; new mail lies there only sealed
//   [core] another device of the account opens the key through the rest
//          secret and takes the sealed text, from Ben's pair room
//   [core] a 20 MiB file sealed as it came reaches the phone byte for byte,
//          fetched as it lies (sealed size), and leaves the Nest
//   [core] a device without the rest keys takes nothing sealed and drops nothing
//   [core] a mail key on the Nest that does not open (a host swapped it): no
//          row is read and none is dropped
//   [core] a sealed row that does not open is not run and stays at the Nest
//   [core] a second device's key is refused by the Nest (409) — the first stays
//
// Runs as:  npx tsx tests/nest-mail-sealed-take.smoke.mjs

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

// ── Browser stand-in: IndexedDB (the chunk store's and the partial store's) ──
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

import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createHash, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(new URL('../daemon/package.json', import.meta.url));
const { RTCPeerConnection } = await import(require.resolve('werift'));
const vec = JSON.parse(readFileSync(new URL('../native/shared/generated/vectors/nest.json', import.meta.url), 'utf8'));

// Count what the phone asks its Nest for — inside the sealed envelope (4308).
const { innerRequest } = await import('./nest-wire.mjs');
const asked = [];
let token = null;
let oldNest = false;
const realFetch = globalThis.fetch;
globalThis.fetch = (url, init) => {
  const inner = token ? innerRequest(url, init, token).url : String(url);
  asked.push(inner);
  if (oldNest && inner.includes('/nest/mail/body')) return Promise.resolve(new Response(JSON.stringify({ ok: false }), { status: 404 }));
  return realFetch(url, init);
};

await (await import('../src/app/lib/core/app-core.ts')).whenCards();
const { createIdentity } = await import('../src/app/auth/identity.ts');
const { saveContact } = await import('../src/app/auth/contacts.ts');
const { deriveRoomId } = await import('../src/app/auth/share.ts');
const { P2PManager } = await import('../src/app/lib/p2p-manager.ts');
const { saveHistory, loadHistory, receiptFromWrite } = await import('../src/app/lib/chats.ts');
const { deriveNestByteMaterial } = await import('../src/app/lib/nest/nest-byte-crypto.ts');
const take = await import('../src/app/lib/nest/nest-mail-take.ts');
const { nestRestKeysFor } = await import('../src/app/lib/nest/nest-rest-secret.ts');
const { openSealed } = await import('../daemon/wishes-crypto.js');
const partials = await import('../src/app/lib/nest/nest-partial-store.ts');
const { nestMailSignedData, NEST_BODY_TAG } = await import('../src/app/lib/nest/nest-mail-send.ts');
const { chunkCountForSize, WIRE_CHUNK_RAW } = await import('../src/app/lib/file-chunk-store.ts');
const nestMail = await import('../daemon/nest/nest-mail.js');
const seal = await import('../daemon/nest/nest-mail-seal.js');
const line = await import('../daemon/nest/nest-contact-line.js');
const { createNestMesh } = await import('../daemon/nest/nest-mesh.js');
const daemonIdentity = await import('../daemon/identity.js');
const { openNestStore } = await import('../daemon/nest/account-store.js');
const { createNestStorage } = await import('../daemon/nest/nest-storage.js');
const { createFsStorage } = await import('../daemon/nest/fs-storage.js');
const { startByteServer } = await import('../daemon/nest/byte-server.js');
const { deriveDeviceIdFromJwk } = await import('../daemon/nest/account-crypto.js');
const { smokePort } = await import('../signaling-server/test-port.mjs');

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, n = 400) => { for (let i = 0; i < n && !(await f()); i++) await wait(50); return f(); };
const sha = (b) => createHash('sha256').update(b).digest('hex');

// ── the people ─────────────────────────────────────────────────────────────
const aras = await createIdentity('Aras');           // the phone (this app)
const benKeys = await daemonIdentity.loadOrCreateIdentity(mkdtempSync(join(tmpdir(), 'nst-ben-')));
const BEN = await deriveDeviceIdFromJwk(benKeys.publicKeyJwk);
saveContact({ deviceId: BEN, displayName: 'Ben', publicKeyJwk: benKeys.publicKeyJwk, addedAt: new Date().toISOString() });
const room = deriveRoomId(aras.deviceId, BEN);

// ── Aras' Nest: store, mailbox with bodies, contact line, HTTP door ─────────
const dir = mkdtempSync(join(tmpdir(), 'nst-nest-'));
const nestKeys = await daemonIdentity.loadOrCreateIdentity(dir);
const NEST = await deriveDeviceIdFromJwk(nestKeys.publicKeyJwk);
const nstore = openNestStore(dir);
const mailStore = nestMail.openMailStore(nstore.db, { bodiesDir: join(dir, 'mail-bodies') });
const cfg = { bytePort: await smokePort(), byteHost: '127.0.0.1', byteMaxBytes: 1 << 20, allowedOrigins: '', dataDir: join(dir, 'data') };
const server = startByteServer({
  cfg, nestStorage: createNestStorage({ backend: createFsStorage(dir), store: nstore, limitBytes: null }),
  accountSecret: vec.material.accountSecret, store: nstore, account: { deviceId: NEST, deviceName: 'Nest (t)' },
  identity: nestKeys, mailStore,
});
await once(server.server, 'listening');
const ep = { url: `http://127.0.0.1:${cfg.bytePort}`, deviceId: NEST };
const material = await deriveNestByteMaterial(vec.material.eudiHash, vec.material.accountSecret);
token = material.authToken;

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
      if (String(frame.room).startsWith('inbox:')) { if (frame.room === `inbox:${NEST}`) setTimeout(() => sides.nest.handle(frame), 1); return true; }
      for (const o of rooms.get(frame.room) ?? []) if (o !== name) setTimeout(() => sides[o].handle(frame), 1);
      return true;
    },
  };
}
const nestLine = lineFor('nest');
const mailbox = nestMail.createNestMailbox({ line: nestLine, nestId: NEST, identity: nestKeys, mailStore });
const contactLine = line.createContactLine({ line: nestLine, nestId: NEST, identity: nestKeys, store: nstore, RTCPeerConnection, dataDir: dir, onTransfer: (t) => mailbox.takeLine(t), sealBodies: () => mailStore.sealsBodies() });
await contactLine.ready;
sides.nest = { handle: (m) => contactLine.handle(m) || mailbox.handle(m) };

// ── Ben's device: knock, line, and his sender of the 4353d form ────────────
const K = line.contactLineKey(nstore);
const d = await line.deriveLine(K);
let benEngine = null;
const benMesh = createNestMesh({ line: lineFor('ben'), deviceId: BEN, identity: benKeys, channelId: d.channelId, RTCPeerConnection, prefix: 'ncl:', relay: false, onFrame: (raw, from) => { void benEngine.take(raw, from); } });
benEngine = line.createLineTransfers({ me: BEN, identity: benKeys, sealKey: d.sealKey, sendRaw: (p, raw) => benMesh.send(p, raw), peerJwk: () => nestKeys.publicKeyJwk, bodies: line.createFsBodies(join(mkdtempSync(join(tmpdir(), 'nst-benb-')), 'b')), onTransfer: async () => ({ ok: false, why: 'unknown' }) });
sides.ben = { handle: (m) => benMesh.handle(m) };
lineFor('ben').send({ ...(await line.buildKnock({ from: BEN, to: NEST, identity: benKeys, knockKey: d.knockKey })), room: `inbox:${NEST}` });
benMesh.setPeers([NEST]);
await until(() => benMesh.reachable().includes(NEST));
ok(benMesh.reachable().includes(NEST), 'setup: Ben\'s line to Aras\' Nest stands');

/** Ben hands a file to Aras' Nest as one mail with a body — what his app's offerNestBody sends. */
async function handFile(mailId, msgId, bytes, { claimSize = bytes.length } = {}) {
  const meta = JSON.stringify({ _t: 'file_start', chunkId: msgId, fileName: 'urlaub.mp4', fileMime: 'video/mp4', totalChunks: chunkCountForSize(bytes.length), size: bytes.length });
  const form = { first: { tag: 'file', payload: meta }, chunks: { tag: 'file', base: { _t: 'file_chunk', chunkId: msgId }, cut: 'b64', unit: WIRE_CHUNK_RAW }, body: { size: claimSize, sha: sha(bytes) } };
  const inner = JSON.stringify({ tag: NEST_BODY_TAG, payload: JSON.stringify(form) });
  const sig = await daemonIdentity.signWithKey(await daemonIdentity.importPrivateKey(benKeys.privateKeyJwk), nestMailSignedData(NEST, BEN, mailId, sha(Buffer.from(inner))));
  const { kty, crv, x, y } = benKeys.publicKeyJwk;
  const head = JSON.stringify({ type: 'nest_mail', v: 2, id: mailId, from: BEN, jwk: { kty, crv, x, y }, inner, sig, to: aras.deviceId, kind: NEST_BODY_TAG, at: new Date().toISOString() });
  return benEngine.send(NEST, { id: mailId, head, body: { size: bytes.length, sha: sha(bytes), read: async (o, l) => bytes.subarray(o, o + l) } });
}


const manager = new P2PManager();
const got = [];
manager.onMessage(async (roomId, m) => {
  const bytes = m.fileBlob ? Buffer.from(await m.fileBlob.arrayBuffer()) : null;
  got.push({ roomId, ...m, bytes });
  const history = loadHistory(roomId);
  const merged = history.some((h) => h.id === m.senderMsgId) ? history : [...history, { id: m.senderMsgId, text: m.text, sender: 'them', timestamp: m.timestamp }];
  return receiptFromWrite(saveHistory(roomId, merged), m.senderMsgId);
});
const restKeys = () => nestRestKeysFor(ep.url, material, vec.material.accountSecret);

/** Ben's text into Aras' Nest inbox (the sender side is held in nest-mail-send.smoke.mjs). */
async function handText(mailId, msgId, words) {
  const inner = JSON.stringify({ tag: 'untagged:message', payload: JSON.stringify({ _t: 'msg', id: msgId, text: words, at: Date.now() }) });
  const sig = await daemonIdentity.signWithKey(await daemonIdentity.importPrivateKey(benKeys.privateKeyJwk), nestMailSignedData(NEST, BEN, mailId, sha(Buffer.from(inner))));
  const { kty, crv, x, y } = benKeys.publicKeyJwk;
  const { sealFor } = await import('../daemon/wishes-crypto.js');
  const n = mailStore.count();
  mailbox.handle({ type: 'nest_mail', v: 1, id: mailId, from: BEN, jwk: { kty, crv, x, y }, sealed: await sealFor(NEST, nestKeys.publicKeyJwk, { inner, sig, to: aras.deviceId, kind: 'untagged:message', at: new Date().toISOString() }) });
  await until(() => mailStore.count() > n);
}

// ── 1. mail from before; the phone lays the key ───────────────────────────
await handText('mail-old-00000001', 'msg-old-1', 'Von vorher');
ok(mailStore.list(0).length === 1 && mailStore.mailKey() === null, 'setup: the Nest keeps a mail from before, plain, and no mail key');
await take.takeNestMail(ep, material, [NEST], restKeys);
const laid = mailStore.mailKey();
ok(got.some((g) => g.text === 'Von vorher') && mailStore.count() === 0, '[core] the phone takes the mail from before as ever');
ok(!!laid?.jwk?.x && !JSON.stringify(laid).includes('"d"') && !laid.wrapped.includes(laid.jwk.x),
  '[core] …and lays the account\'s mail key — its private half only wrapped (no `d` on the Nest)');

// ── 2. new mail lies only sealed ───────────────────────────────────────────
await handText('mail-new-00000002', 'msg-new-2', 'Jetzt verschlossen');
ok(mailStore.list(0).length === 0 && mailStore.list(0, 200, { sealed: true }).length === 1, '[core] new mail lies at the Nest only sealed');
ok((await openSealed(nestKeys.privateKeyJwk, 'aregoland/nest-mail-rest/v1', mailStore.list(0, 200, { sealed: true })[0].sealed)) === null, '[core] …the Nest\'s own key does not open it');

// ── 3. a device without the rest keys takes nothing sealed ─────────────────
take.resetNestMailKeys();
const n3 = got.length;
await take.takeNestMail(ep, material, [NEST]);
ok(got.length === n3 && mailStore.count() === 1, '[core] a device without the rest keys takes nothing sealed and drops nothing');

// ── 4. another device of the account opens the key through R ───────────────
take.resetNestMailKeys();
(await import('../src/app/lib/nest/nest-rest-secret.ts')).resetNestRestSecretMemo();
const r4 = await take.takeNestMail(ep, material, [NEST], restKeys);
const t4 = got.find((g) => g.text === 'Jetzt verschlossen');
ok(!!t4 && t4.roomId === room && t4.senderMsgId === 'msg-new-2' && r4.taken === 1 && mailStore.count() === 0,
  '[core] another device opens the mail key through the rest secret and takes the sealed text, from Ben\'s pair room');

// ── 5. a 20 MiB file sealed as it came ─────────────────────────────────────
const big = randomBytes(20 * 1024 * 1024 + 3);
const handed = await handFile('mail-big-00000003', 'msg-video-3', big);
const bf = mailStore.bodyFile('mail-big-00000003');
ok(handed.ok && !!bf && bf.size > big.length && readFileSync(bf.path).indexOf(big.subarray(5_000_000, 5_000_064)) < 0, 'setup: Ben\'s 20 MiB lie at the Nest sealed');
asked.length = 0;
const r5 = await take.takeNestMail(ep, material, [NEST], restKeys);
const f5 = got.find((g) => g.senderMsgId === 'msg-video-3');
const lens = asked.filter((u) => u.includes('/nest/mail/body')).map((u) => Number(new URL(u).searchParams.get('len')));
ok(!!f5?.bytes && Buffer.compare(f5.bytes, big) === 0 && f5.roomId === room, '[core] the sealed file reaches the phone byte for byte, from Ben\'s pair room');
// 5672: the file lies padded to its bucket; the phone fetches only the sealed bytes the row names.
const sealedBytes = seal.sealedLen(big.length);
ok(lens.reduce((a, b) => a + b, 0) === sealedBytes && bf.size === seal.padBucket(sealedBytes) && lens.every((l) => l <= 4 * 1024 * 1024), `[core] …fetched as it lies (${lens.length} ranges, ${sealedBytes} sealed bytes of ${bf.size} on disk)`);
ok(r5.taken === 1 && mailStore.count() === 0 && mailStore.bodyFile('mail-big-00000003') === null, '[core] …and leaves the Nest with its body');

// ── 6. a swapped key opens nothing, drops nothing ──────────────────────────
await handText('mail-swap-0000004', 'msg-swap-4', 'Bleibt liegen');
const evil = await crypto.subtle.exportKey('jwk', (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])).privateKey);
nstore.db.prepare('UPDATE nest_mail_key SET jwk = ? WHERE k = 1').run(JSON.stringify({ kty: 'EC', crv: 'P-256', x: evil.x, y: evil.y }));
take.resetNestMailKeys();
const n6 = got.length;
const r6 = await take.takeNestMail(ep, material, [NEST], restKeys);
ok(got.length === n6 && r6.taken === 0 && mailStore.count() === 1, '[core] a mail key that does not open (a host swapped it): no row is read and none is dropped');
nstore.db.prepare('UPDATE nest_mail_key SET jwk = ? WHERE k = 1').run(JSON.stringify(laid.jwk));

// ── 6b. a row that does not open stays ─────────────────────────────────────
{
  const row = nstore.db.prepare("SELECT id, body FROM nest_mail WHERE id = 'mail-swap-0000004'").get();
  const bad = Buffer.from(row.body, 'base64');
  bad[bad.length - 5] ^= 0xff;
  nstore.db.prepare('UPDATE nest_mail SET body = ? WHERE id = ?').run(bad.toString('base64'), row.id);
  take.resetNestMailKeys();
  const n = got.length;
  const r = await take.takeNestMail(ep, material, [NEST], restKeys);
  ok(got.length === n && r.left === 1 && mailStore.count() === 1, '[core] a sealed row that does not open (a host changed it) is not run and stays at the Nest');
  nstore.db.prepare('UPDATE nest_mail SET body = ? WHERE id = ?').run(row.body, row.id);
}

// ── 7. a second key is refused ─────────────────────────────────────────────
const { sealPiece } = await import('../src/app/lib/nest/nest-byte-crypto.ts');
const { nestFetch } = await import('../src/app/lib/nest/nest-auth.ts');
const post = async (v) => nestFetch(`${ep.url}/nest/mail/key`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: await sealPiece(material.key, new TextEncoder().encode(JSON.stringify(v))) }, material.authToken);
ok((await post({ jwk: { kty: 'EC', crv: 'P-256', x: evil.x, y: evil.y }, wrapped: laid.wrapped })).status === 409 && mailStore.mailKey().jwk.x === laid.jwk.x,
  '[core] a second device\'s key is refused (409) — the first stays');
ok((await post({ jwk: { kty: 'EC', crv: 'P-256', x: evil.x, y: evil.x }, wrapped: 'AA==' })).status === 400, '[core] …and a key off the curve is no key');
take.resetNestMailKeys();
await take.takeNestMail(ep, material, [NEST], restKeys);
ok(got.some((g) => g.text === 'Bleibt liegen') && mailStore.count() === 0, '[core] with the right key back, the row that stayed is taken');

contactLine.close();
benMesh.close();
server.close();
console.log(failed ? `\n${failed} checks failed.` : '\nall checks passed.');
process.exit(failed ? 1 : 0);
