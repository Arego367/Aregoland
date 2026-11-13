// 4353d — mail of any size from a contact to my Nest over the contact line:
// the app's sender (`src/app/lib/nest/nest-mail-send.ts`, `P2PManager.offerNestFrames`
// → `offerNestBody`) against the REAL Nest (`daemon/nest/nest-mail.js` `takeLine`,
// `daemon/nest/nest-contact-line.js`), over a real werift channel.
//
// Held here:
//   [core] with the line open, a small mail goes over it; the Nest keeps it exactly,
//          and its signed receipt on the line clears the entry (Aras B)
//   [core] with the line not open, a small mail goes into the inbox as before
//   [core] a file of 20 MiB goes as ONE mail with a body; the Nest keeps the row
//          and the body on disk, byte for byte, counted against its storage
//   [core] the body form names the first frame and how the body cuts into the rest
//   [core] a body never goes into the inbox — no line, no hand-over
//   [core] the Nest refuses a line mail with a foreign signature, from another
//          device than the line's, or whose body is not the one its inner names
//   [core] taking the mail lets the body file go
//
// Runs as:  npx tsx tests/nest-mail-line.smoke.mjs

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
const dir = mkdtempSync(join(tmpdir(), 'nml-nest-'));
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
  onTransfer: (t) => mailbox.takeLine(t),
});
await contactLine.ready;
sides.nest = { handle: (m) => contactLine.handle(m) || mailbox.handle(m) };

// ── Ben's line half (werift mesh + the app's engine) ───────────────────────
const d = await app.deriveLine(K);
const benJoin = await daemonIdentity.loadOrCreateIdentity(mkdtempSync(join(tmpdir(), 'nml-benjoin-')));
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
  sendToRoom(r, f) { inboxFrames.push({ r, f }); return true; },
};
const route = send.createNestMailRoute({
  mux, sink: { nestReceipt: (roomId, msgIds, packetIds) => { receipts.push({ roomId, msgIds, packetIds }); } },
  line: {
    isOpen: () => lineOpen,
    send: (n, t) => (lineWorks ? engine.send(n.nestId, t) : Promise.resolve({ ok: false, why: 'no-line' })),
  },
});

// ── 1. a small mail over the open line ─────────────────────────────────────
const text = JSON.stringify({ _t: 'msg', id: 'msg-ben-1', text: 'Hallo Aras', at: Date.now() });
ok(await route.offer({ roomId: room, peerId: ARAS, tag: 'untagged:message', payload: text }) === true, 'setup: the route takes the text');
await until(() => receipts.length > 0);
const kept1 = mailStore.list(0).find((m) => JSON.parse(m.inner).payload === text);
ok(!!kept1 && JSON.parse(kept1.inner).tag === 'untagged:message', '[core] with the line open, the text goes over it and the Nest keeps it exactly');
ok(receipts[0]?.msgIds?.[0] === 'msg-ben-1' && receipts[0].roomId === room, '[core] …its signed receipt on the line clears the entry');
ok(!inboxFrames.some((i) => i.f.type === 'nest_mail'), '[core] …and nothing went into the inbox');

// ── 2. line not open: inbox as before ──────────────────────────────────────
lineOpen = false;
await route.offer({ roomId: room, peerId: ARAS, tag: 'untagged:message', payload: JSON.stringify({ _t: 'msg', id: 'msg-ben-2', text: 'zwei', at: Date.now() }) });
ok(inboxFrames.some((i) => i.r === `inbox:${NEST}` && i.f.type === 'nest_mail' && i.f.v === 1), '[core] with the line not open, a small mail goes into the inbox as before');
lineOpen = true;

// ── 3. a file of 20 MiB as one mail with a body ────────────────────────────
const fileBytes = randomBytes(20 * 1024 * 1024);
const blob = new Blob([fileBytes]);
const manager = new P2PManager();
manager.nestRoute = route;
const bodyForm = async () => ({
  first: { tag: 'file', payload: JSON.stringify({ _t: 'file_start', chunkId: 'msg-file-1', fileName: 'gross.bin', fileMime: 'application/octet-stream', totalChunks: 1, size: blob.size }) },
  chunks: { tag: 'file', base: { _t: 'file_chunk', chunkId: 'msg-file-1' }, cut: 'b64', unit: 49152 },
  blob,
});
const before = receipts.length;
const t0 = Date.now();
ok(await manager.offerNestFrames(room, { msgIds: ['msg-file-1'], packetIds: [] }, async () => null, bodyForm) === false, 'setup: the door still parks (the line did not take it)');
await until(() => receipts.length > before, 1200);
const kept = mailStore.list(0).find((m) => m.kind === send.NEST_BODY_TAG);
const bf = mailStore.bodyFile(kept?.id ?? '');
ok(!!kept && kept.body?.size === fileBytes.length && kept.body?.sha === sha(fileBytes), `[core] a file of 20 MiB goes as ONE mail with a body (${Date.now() - t0} ms)`);
ok(!!bf && Buffer.compare(readFileSync(bf.path), fileBytes) === 0, '[core] …the Nest keeps the body on disk, byte for byte');
ok(mailStore.bytesUsed() >= fileBytes.length, '[core] …counted against its storage');
ok(receipts.at(-1)?.msgIds?.[0] === 'msg-file-1', '[core] …and its receipt clears the file\'s entry');
const form = JSON.parse(JSON.parse(kept.inner).payload);
ok(form.first?.tag === 'file' && form.chunks?.cut === 'b64' && form.chunks.base?.chunkId === 'msg-file-1' && form.body.size === fileBytes.length,
  '[core] the body form names the first frame and how the body cuts into the rest');

// ── 4. a body never goes into the inbox ────────────────────────────────────
lineWorks = false;
const inboxBefore = inboxFrames.length;
const pendingBefore = route.pendingCount();
await route.offer({ roomId: room, peerId: ARAS, tag: send.NEST_BODY_TAG, payload: JSON.stringify({ ...form, first: { ...form.first, payload: 'x' } }), receipt: { msgIds: ['msg-file-2'], packetIds: [] }, body: app.blobBody(new Blob([randomBytes(1000)]), sha(Buffer.alloc(0))) });
await wait(200);
ok(inboxFrames.length === inboxBefore && route.pendingCount() === pendingBefore, '[core] a body never goes into the inbox — no line, no hand-over');
lineWorks = true;

// ── 5. the Nest's own checks ───────────────────────────────────────────────
const mallory = await daemonIdentity.loadOrCreateIdentity(mkdtempSync(join(tmpdir(), 'nml-mal-')));
const sign = async (keys, id, inner) => daemonIdentity.signWithKey(await daemonIdentity.importPrivateKey(keys.privateKeyJwk), send.nestMailSignedData(NEST, BEN, id, sha(Buffer.from(inner))));
const headFor = async (id, inner, { signer = null, from = BEN } = {}) => JSON.stringify({
  type: 'nest_mail', v: 2, id, from, jwk: { ...ben.publicKeyJwk }, inner,
  sig: signer ? await sign(signer, id, inner) : await (async () => {
    const { signData } = await import('../src/app/auth/crypto.ts');
    const { getSigningKey } = await import('../src/app/auth/identity.ts');
    return signData(getSigningKey(ben), send.nestMailSignedData(NEST, from, id, sha(Buffer.from(inner))));
  })(),
  to: ARAS, kind: 'untagged:message', at,
});
const plainInner = JSON.stringify({ tag: 'untagged:message', payload: text });
ok((await engine.send(NEST, { id: 'mail-forge-01', head: await headFor('mail-forge-01', plainInner, { signer: mallory }) })).why === 'signature', '[core] the Nest refuses a line mail with a foreign signature');
ok((await nestMail.checkLineMail(await headFor('mail-other-01', plainInner), { nestId: NEST, peerId: 'AC-1111-2222-3333-4444', size: 0, sha: sha('') })).why === 'from',
  '[core] …from another device than the line\'s');
const small = randomBytes(5000);
const bodyInner = JSON.stringify({ tag: send.NEST_BODY_TAG, payload: JSON.stringify({ ...form, body: { size: small.length + 1, sha: sha(small) } }) });
ok((await engine.send(NEST, { id: 'mail-body-01', head: await headFor('mail-body-01', bodyInner), body: app.blobBody(new Blob([small]), sha(small)) })).why === 'body',
  '[core] …whose body is not the one its inner names');
ok((await engine.send(NEST, { id: 'mail-body-02', head: await headFor('mail-body-02', plainInner), body: app.blobBody(new Blob([small]), sha(small)) })).why === 'body',
  '[core] …or a body on a mail whose inner names none');

// ── 6. taken → the body goes ───────────────────────────────────────────────
ok(mailStore.take([kept.id]) === 1 && !existsSync(bf.path) && mailStore.bodyFile(kept.id) === null, '[core] taking the mail lets the body file go');

contactLine.close();
benMesh.close();
console.log(failed ? `\n${failed} checks failed.` : '\nall checks passed.');
process.exit(failed ? 1 : 0);
