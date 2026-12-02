// 5145 — contact mail sealed at rest on the Nest (Aras 5120 Q984; card 10
// 10.64 „The mail"). The app's sender (`nest-mail-send.ts`, line and inbox)
// against the REAL Nest (`daemon/nest/nest-mail.js`, `nest-contact-line.js`,
// `nest-mail-seal.js`) over a real werift channel.
//
// Held here:
//   [core] before any device laid a mail key, mail is kept as before (plain)
//   [core] the mail key is taken once; another key is refused, a bad point too
//   [core] with the key, the Nest seals what lay plain — rows and bodies — and
//          an older app's list (no v=2) shows nothing it could not open
//   [core] new mail — over the line, through the inbox, a 20 MiB body — is
//          kept only sealed; the body is sealed as it comes
//   [core] the owner's mail key opens every row to exactly what came, and the
//          row's body key opens the body to the very bytes (nestRestOpenBlob)
//   [core] 5125 still holds on sealed rows (another sender's id refused)
//   [core] 5212: a sealed row names no sender — no tag in the row; a tag an
//          older Nest left is wiped at the start; after a restart a sealed
//          id counts as taken (no receipt) and is never kept twice
//   [core] afterwards no message text, sender id or 64-byte run of a body lies
//          anywhere in the Nest's folder (nest.db with WAL, bodies, line parts)
//
// Runs as:  npx tsx tests/nest-mail-at-rest.smoke.mjs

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
globalThis.fetch = async () => ({ ok: false, status: 503, json: async () => ({}) });
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true }); } catch { /* set */ }

import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(new URL('../daemon/package.json', import.meta.url));
const { RTCPeerConnection } = await import(require.resolve('werift'));

await (await import('../src/app/lib/core/app-core.ts')).whenCards();
const { createIdentity } = await import('../src/app/auth/identity.ts');
const { deriveRoomId } = await import('../src/app/auth/share.ts');
const accountKey = await import('../src/app/lib/account-key.ts');
const card = await import('../src/app/lib/nest/nest-card.ts');
const app = await import('../src/app/lib/nest/nest-contact-line.ts');
const send = await import('../src/app/lib/nest/nest-mail-send.ts');
const { P2PManager } = await import('../src/app/lib/p2p-manager.ts');
const nest = await import('../daemon/nest/nest-contact-line.js');
const nestMail = await import('../daemon/nest/nest-mail.js');
const { createNestMesh } = await import('../daemon/nest/nest-mesh.js');
const daemonIdentity = await import('../daemon/identity.js');
const { openNestStore } = await import('../daemon/nest/account-store.js');
const { deriveDeviceIdFromJwk } = await import('../daemon/nest/account-crypto.js');

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, n = 200) => { for (let i = 0; i < n && !f(); i++) await wait(50); return f(); };
const sha = (b) => createHash('sha256').update(b).digest('hex');

// ── Ben (this app) sends to Aras, whose Nest is online ─────────────────────
const ben = await createIdentity('Ben');
await accountKey.ensureAccountKey(); // stands in for Aras' account key on the card
const BEN = ben.deviceId;
const ARAS = 'AC-ARAS-0000-0000-0001';
const dir = mkdtempSync(join(tmpdir(), 'nmr-nest-'));
const nestKeys = await daemonIdentity.loadOrCreateIdentity(dir);
const NEST = await deriveDeviceIdFromJwk(nestKeys.publicKeyJwk);
const nstore = openNestStore(dir);
const K = nest.contactLineKey(nstore);
const at = new Date().toISOString();
const { kty, crv, x, y } = nestKeys.publicKeyJwk;
const c = { v: 1, nestId: NEST, jwk: { kty, crv, x, y }, at, sig: await accountKey.signWithAccountKey(card.nestCardSignedData(NEST, x, y, at)) };
c.line = { key: K, at, sig: await accountKey.signWithAccountKey(card.nestLineSignedData(NEST, K, at)) };
await card.absorbContactNestCard(ARAS, c, accountKey.getAccountPublicKeyJwk());
const room = deriveRoomId(BEN, ARAS);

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
      if (String(frame.room).startsWith('inbox:')) { if (frame.room === `inbox:${NEST}`) setTimeout(() => sides.nest.handle(frame), 1); return true; }
      for (const o of rooms.get(frame.room) ?? []) if (o !== name) setTimeout(() => sides[o].handle(frame), 1);
      return true;
    },
  };
}

// ── Aras' Nest: mailbox with bodies, contact line wired to it ──────────────
const mailStore = nestMail.openMailStore(nstore.db, { bodiesDir: join(dir, 'mail-bodies') });
const nestLine = lineFor('nest');
const mailbox = nestMail.createNestMailbox({ line: nestLine, nestId: NEST, identity: nestKeys, mailStore });
const contactLine = nest.createContactLine({
  line: nestLine, nestId: NEST, identity: nestKeys, store: nstore, RTCPeerConnection, dataDir: dir,
  onTransfer: (t) => mailbox.takeLine(t), sealBodies: () => mailStore.sealsBodies(),
});
await contactLine.ready;
sides.nest = { handle: (m) => contactLine.handle(m) || mailbox.handle(m) };

// ── Ben's line half (werift mesh + the app's engine) ───────────────────────
const d = await app.deriveLine(K);
const benJoin = await daemonIdentity.loadOrCreateIdentity(mkdtempSync(join(tmpdir(), 'nmr-benjoin-')));
let engine = null;
const benMesh = createNestMesh({ line: lineFor('ben'), deviceId: BEN, identity: benJoin, channelId: d.channelId, RTCPeerConnection, prefix: 'ncl:', relay: false, onFrame: (raw, from) => { void engine.take(raw, from); } });
engine = app.createLineTransfers({ me: BEN, sealKey: d.sealKey, sendRaw: (p, raw) => benMesh.send(p, raw), peerJwk: () => nestKeys.publicKeyJwk, bodies: app.createMemoryBodies(), onTransfer: async () => ({ ok: false, why: 'unknown' }) });
sides.ben = { handle: (m) => benMesh.handle(m) };
lineFor('ben').send({ ...(await app.buildKnock(NEST, d.knockKey)), room: `inbox:${NEST}` });
benMesh.setPeers([NEST]);
await until(() => benMesh.reachable().includes(NEST), 300);
ok(benMesh.reachable().includes(NEST), 'setup: Ben\'s line to Aras\' Nest stands');

// The route with this line (the app's own is DeviceSyncMesh + the shared mux).
let lineOpen = true;
let lineWorks = true;
const inboxFrames = [];
const receipts = [];
const mux = {
  joinRoom(r, h) { setTimeout(() => h.onJoined?.(), 1); },
  leaveRoom() {}, isRoomJoined: () => true,
  sendToRoom(r, f) { inboxFrames.push({ r, f }); if (r === `inbox:${NEST}`) setTimeout(() => mailbox.handle(f), 1); return true; },
};
const route = send.createNestMailRoute({
  mux, sink: { nestReceipt: (roomId, msgIds, packetIds) => { receipts.push({ roomId, msgIds, packetIds }); } },
  line: {
    isOpen: () => lineOpen,
    send: (n, t) => (lineWorks ? engine.send(n.nestId, t) : Promise.resolve({ ok: false, why: 'no-line' })),
  },
});


const seal = await import('../daemon/nest/nest-mail-seal.js');
const { openSealed } = await import('../daemon/wishes-crypto.js');
const restCrypto = await import('../src/app/lib/nest/nest-rest-crypto.ts');
const { readdirSync, statSync } = await import('node:fs');

const textOf = (n, word) => JSON.stringify({ _t: 'msg', id: `msg-ben-${n}`, text: `${word} Aras`, at: Date.now() });
const offer = (n, word) => route.offer({ roomId: room, peerId: ARAS, tag: 'untagged:message', payload: textOf(n, word) });
const bodyMail = async (n, bytes) => {
  const manager = new P2PManager();
  manager.nestRoute = route;
  const blob = new Blob([bytes]);
  const form = async () => ({
    first: { tag: 'file', payload: JSON.stringify({ _t: 'file_start', chunkId: `msg-file-${n}`, fileName: `geheim-${n}.bin`, fileMime: 'application/octet-stream', totalChunks: 1, size: blob.size }) },
    chunks: { tag: 'file', base: { _t: 'file_chunk', chunkId: `msg-file-${n}` }, cut: 'b64', unit: 49152 },
    blob,
  });
  const before = receipts.length;
  await manager.offerNestFrames(room, { msgIds: [`msg-file-${n}`], packetIds: [] }, async () => null, form);
  await until(() => receipts.length > before, 1200);
};
/** Every file under the Nest's folder — nest.db, its WAL and SHM, bodies, the line's parts. */
const allFiles = (d) => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? allFiles(p) : [p]; });
const lies = (needle) => allFiles(dir).filter((p) => readFileSync(p).indexOf(needle) >= 0);

// ── 1. no mail key yet: as before ──────────────────────────────────────────
await offer(1, 'Erstens');
await until(() => receipts.length >= 1);
const oldBody = randomBytes(3 * 1024 * 1024 + 77);
await bodyMail(1, oldBody);
const plainRows = mailStore.list(0);
ok(plainRows.length === 2 && mailStore.plainCount() === 2 && plainRows.some((m) => m.body?.size === oldBody.length),
  '[core] before any device laid a mail key, mail is kept as before (plain), a body too');
ok(lies(Buffer.from('Erstens Aras')).length > 0, 'setup: the plain text lies on the Nest\'s disk (what 5145 ends)');

// ── 2. the mail key ────────────────────────────────────────────────────────
const owner = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
const ownerPriv = await crypto.subtle.exportKey('jwk', owner.privateKey);
const ownerPub = { kty: 'EC', crv: 'P-256', x: ownerPriv.x, y: ownerPriv.y };
const wrapped = Buffer.from('stands in for the sealed meta of the private half').toString('base64');
const mk = await seal.checkMailKey({ jwk: ownerPub, wrapped });
ok(!!mk && (await seal.checkMailKey({ jwk: { ...ownerPub, y: ownerPub.x }, wrapped })) === null && (await seal.checkMailKey({ jwk: ownerPub, wrapped: '' })) === null,
  '[core] a mail key must be a point on the curve with its wrapped half');
ok(mailStore.setMailKey(mk) === 'set', '[core] the first mail key is taken');
const other = await crypto.subtle.exportKey('jwk', (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])).privateKey);
ok(mailStore.setMailKey(await seal.checkMailKey({ jwk: { kty: 'EC', crv: 'P-256', x: other.x, y: other.y }, wrapped })) === 'exists' && mailStore.setMailKey(mk) === 'same',
  '[core] …once: another key is refused, the same again is no change');
await until(() => mailStore.plainCount() === 0);
await mailStore.resealPlain();
ok(mailStore.plainCount() === 0 && mailStore.list(0).length === 0 && mailStore.list(0, 200, { sealed: true }).length === 2,
  '[core] with the key, the Nest seals what lay plain; an older app\'s list shows nothing it could not open');

// ── 3. new mail after the key ──────────────────────────────────────────────
lineOpen = true;
await offer(2, 'Zweitens');
await until(() => mailStore.count() >= 3);
lineOpen = false;
await offer(3, 'Drittens');
await until(() => mailStore.count() >= 4);
lineOpen = true;
const newBody = randomBytes(20 * 1024 * 1024 + 5);
await bodyMail(2, newBody);
await until(() => mailStore.count() >= 5, 400);
const rows = mailStore.list(0, 200, { sealed: true });
ok(rows.length === 5 && mailStore.list(0).length === 0, '[core] new mail — over the line, through the inbox, a 20 MiB body — is kept only sealed');

// ── 4. the owner's key opens all of it ─────────────────────────────────────
const opened = [];
for (const r of rows) opened.push(await openSealed(ownerPriv, seal.MAIL_SEAL_ID, r.sealed));
const payloads = opened.map((o) => { try { return JSON.parse(JSON.parse(o.inner).payload); } catch { return null; } });
ok(opened.every((o) => o && o.from === BEN && typeof o.sig === 'string') && ['Erstens Aras', 'Zweitens Aras', 'Drittens Aras'].every((t) => payloads.some((p) => p?.text === t)),
  '[core] the owner\'s mail key opens every row to exactly what came, signature and sender included');
const stranger = await crypto.subtle.exportKey('jwk', (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])).privateKey);
ok((await openSealed(stranger, seal.MAIL_SEAL_ID, rows[0].sealed)) === null && (await openSealed(nestKeys.privateKeyJwk, seal.MAIL_SEAL_ID, rows[0].sealed)) === null,
  '[core] …and neither another key nor the Nest\'s own opens a row');
const bodyOk = async (bytes) => {
  const at = rows.findIndex((r, i) => opened[i]?.body?.size === bytes.length);
  if (at < 0) return false;
  const b = opened[at].body;
  const file = mailStore.bodyFile(rows[at].id);
  // 5672: the row names the true sealed size; the file lies padded to its bucket, the app reads only that far.
  if (!file || b.rest.size !== seal.sealedLen(bytes.length) || file.size !== seal.padBucket(b.rest.size) || file.size <= b.rest.size) return false;
  const got = await restCrypto.nestRestOpenBlob(Buffer.from(b.rest.key, 'base64'), new Blob([readFileSync(file.path).subarray(0, b.rest.size)]), { size: b.size, sha: b.sha });
  return !!got && Buffer.compare(Buffer.from(await got.arrayBuffer()), bytes) === 0 && b.sha === sha(bytes);
};
ok(await bodyOk(oldBody), '[core] the body from before, sealed by the Nest, opens with its row\'s key to the very bytes');
ok(await bodyOk(newBody), '[core] the body sealed as it came opens with its row\'s key to the very bytes (the app\'s nestRestOpenBlob)');

// ── 5. 5125 on sealed rows ─────────────────────────────────────────────────
const it0 = { ...opened[0], id: rows[0].id };
ok((await mailStore.put(it0)) === false && (await mailStore.put({ ...it0, from: 'AC-1111-2222-3333-4444' })) === 'taken',
  '[core] 5125 holds on sealed rows: the same mail again is no second one, another sender\'s id is refused');

// ── 5b. 5212: no sender on a sealed row ────────────────────────────────────
const hexId = (id) => id.replace(/^AC-/i, '').replace(/-/g, '').toUpperCase();
const oldTag = (id) => createHash('sha256').update(`nest-mail-sender\n${id}\n${hexId(BEN)}`, 'utf8').digest('hex');
ok(nstore.db.prepare("SELECT COUNT(*) AS n FROM nest_mail WHERE sealed = 1 AND sender <> ''").get().n === 0,
  '[core] 5212: a sealed row keeps no sender, not even a tag');
// An older Nest (5145) left `sha256(id, sender)` on its sealed rows: wiped at the next start.
nstore.db.prepare('UPDATE nest_mail SET sender = ? WHERE id = ?').run(oldTag(rows[1].id), rows[1].id);
const restarted = nestMail.openMailStore(nstore.db, { bodiesDir: join(dir, 'mail-bodies') });
ok(nstore.db.prepare("SELECT COUNT(*) AS n FROM nest_mail WHERE sender <> ''").get().n === 0,
  '[core] 5212: a sender tag an older Nest left on a sealed row is wiped at the start');
const before = restarted.count();
ok((await restarted.put(it0)) === 'taken' && (await restarted.put({ ...it0, from: 'AC-1111-2222-3333-4444' })) === 'taken' && restarted.count() === before,
  '[core] 5212: after a restart a sealed id counts as taken for anyone — no receipt, nothing kept twice');

// ── 6. nothing readable on the disk ────────────────────────────────────────
const leaks = [
  ...['Erstens Aras', 'Zweitens Aras', 'Drittens Aras', 'geheim-1.bin', 'geheim-2.bin'].map((t) => [t, Buffer.from(t)]),
  ['the sender id', Buffer.from(BEN)],
  ...rows.map((r) => ['a sender tag (id + sender id)', Buffer.from(oldTag(r.id))]),
  ['a run of the old body', oldBody.subarray(1_000_000, 1_000_064)],
  ['a run of the new body', newBody.subarray(15_000_000, 15_000_064)],
  ['the new body\'s last bytes', newBody.subarray(newBody.length - 64)],
].flatMap(([name, needle]) => lies(needle).map((p) => `${name} in ${p.slice(dir.length)}`));
ok(leaks.length === 0, `[core] no message text, file name, sender id or run of a body lies anywhere in the Nest's folder${leaks.length ? ` — ${leaks.join(', ')}` : ''}`);

contactLine.close();
benMesh.close();
console.log(failed ? `\n${failed} checks failed.` : '\nall checks passed.');
process.exit(failed ? 1 : 0);
