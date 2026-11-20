// 4353c — the direct line contact ↔ Nest, both halves against each other:
// the app's (`src/app/lib/nest/nest-contact-line.ts`) and the Nest's
// (`daemon/nest/nest-contact-line.js`), over a real werift channel through a
// stand-in server.
//
// Held here:
//   [core] both halves derive the same meeting point from the line key, and the
//          room is the mesh's own form (`ncl:` + hash of channel and sorted ids)
//   [core] a frame sealed by one half opens in the other — and not turned back
//          at its sender, nor under another line key
//   [core] the Nest takes a contact's knock only with the right line key, in
//          time, for itself, signed by the key `from` is the fingerprint of
//   [core] the app takes a Nest's knock only from a Nest whose card it holds,
//          under exactly that card's line key and Nest key
//   [core] after a good knock the Nest joins the contact's room and a werift
//          channel opens; 3 MiB cross in pieces and arrive whole on the Nest's disk
//   [core] the receipt is signed by the Nest and checked by the contact; the
//          handler's own answer rides with it
//   [core] a broken-off transfer resumes where the Nest stands
//   [core] a wrong hash, a full disk, and a receipt by another key are refused
//   [core] the server's relay path carries nothing on this line
//   [core] 5126: two offers at once cannot share the same free space; an offer
//          without pieces is let go after INCOMING_IDLE_MS; one peer holds at most
//          MAX_INCOMING_PER_PEER open transfers
//   [core] the other way: the Nest knocks, the app opens, the Nest's transfer
//          arrives and the app's receipt holds at the Nest
//
// Runs as:  npx tsx tests/nest-contact-line.smoke.mjs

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
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true }); } catch { /* set */ }

import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(new URL('../daemon/package.json', import.meta.url));
const { RTCPeerConnection } = await import(require.resolve('werift'));

await (await import('../src/app/lib/core/app-core.ts')).whenCards();
const { createIdentity } = await import('../src/app/auth/identity.ts');
const accountKey = await import('../src/app/lib/account-key.ts');
const card = await import('../src/app/lib/nest/nest-card.ts');
const app = await import('../src/app/lib/nest/nest-contact-line.ts');
const nest = await import('../daemon/nest/nest-contact-line.js');
const { createNestMesh, nestPairRoom } = await import('../daemon/nest/nest-mesh.js');
const daemonIdentity = await import('../daemon/identity.js');
const { openNestStore } = await import('../daemon/nest/account-store.js');
const { deriveDeviceIdFromJwk } = await import('../daemon/nest/account-crypto.js');

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (b) => createHash('sha256').update(b).digest('hex');

// ── the people ─────────────────────────────────────────────────────────────
const ben = await createIdentity('Ben');            // the contact's device (this app)
await accountKey.ensureAccountKey();
const BEN = ben.deviceId;
const dir = mkdtempSync(join(tmpdir(), 'ncl-nest-'));
const nestKeys = await daemonIdentity.loadOrCreateIdentity(dir);
const NEST = await deriveDeviceIdFromJwk(nestKeys.publicKeyJwk);
const nstore = openNestStore(dir);
const K = nest.contactLineKey(nstore);
const otherK = 'Q'.repeat(43);

// ── 1. the same derivations ────────────────────────────────────────────────
const dApp = await app.deriveLine(K);
const dNest = await nest.deriveLine(K);
ok(dApp.channelId === dNest.channelId && /^[A-Za-z0-9_-]{32}$/.test(dApp.channelId), '[core] both halves derive the same meeting point');
const meshForm = `ncl:${Buffer.from(createHash('sha256').update(`${dApp.channelId}|${[BEN, NEST].sort().join('|')}`).digest()).toString('base64url').slice(0, 32)}`;
ok(nestPairRoom(dNest.channelId, NEST, BEN, 'ncl:') === meshForm && nestPairRoom(dNest.channelId, BEN, NEST, 'ncl:') === meshForm, '[core] the room is the mesh\'s own form, the same from both sides');

const sealedByApp = await app.sealFrame(dApp.sealKey, BEN, NEST, { t: 'x', n: 1 });
ok((await nest.openFrame(dNest.sealKey, BEN, NEST, sealedByApp))?.n === 1, '[core] a frame sealed by the app opens at the Nest');
const sealedByNest = await nest.sealFrame(dNest.sealKey, NEST, BEN, { t: 'y', n: 2 });
ok((await app.openFrame(dApp.sealKey, NEST, BEN, sealedByNest))?.n === 2, '[core] …and the other way');
ok(await nest.openFrame(dNest.sealKey, NEST, BEN, sealedByApp) === null, '[core] a frame is not taken turned back at its sender');
ok(await nest.openFrame((await nest.deriveLine(otherK)).sealKey, BEN, NEST, sealedByApp) === null, '[core] …nor under another line key');

// ── 2. the contact's knock at the Nest ─────────────────────────────────────
const knock = await app.buildKnock(NEST, dApp.knockKey);
ok((await nest.checkKnock(knock, { ownId: NEST, knockKey: dNest.knockKey })).ok, '[core] the Nest takes the contact\'s knock with the right line key');
ok((await nest.checkKnock(await app.buildKnock(NEST, (await app.deriveLine(otherK)).knockKey), { ownId: NEST, knockKey: dNest.knockKey })).why === 'proof', '[core] …not with another line key');
ok((await nest.checkKnock(knock, { ownId: NEST, knockKey: dNest.knockKey, now: Date.now() + 11 * 60_000 })).why === 'time', '[core] …not out of time');
ok((await nest.checkKnock(knock, { ownId: 'AC-0000-1111-2222-3333', knockKey: dNest.knockKey })).why === 'to', '[core] …not for another Nest');
const mallory = await daemonIdentity.loadOrCreateIdentity(mkdtempSync(join(tmpdir(), 'ncl-mal-')));
ok(!(await nest.checkKnock({ ...knock, jwk: { ...mallory.publicKeyJwk } }, { ownId: NEST, knockKey: dNest.knockKey })).ok, '[core] …not with a key `from` is not the fingerprint of');
const forged = await nest.buildKnock({ from: BEN, to: NEST, identity: mallory, knockKey: dNest.knockKey });
ok((await nest.checkKnock({ ...forged, jwk: knock.jwk }, { ownId: NEST, knockKey: dNest.knockKey })).why === 'signature', '[core] …not signed by another key');

// ── 3. a Nest's knock at the app ───────────────────────────────────────────
const at = new Date().toISOString();
const { kty, crv, x, y } = nestKeys.publicKeyJwk;
const cardOf = async (nestId, jwk, key) => {
  const c = { v: 1, nestId, jwk, at, sig: await accountKey.signWithAccountKey(card.nestCardSignedData(nestId, jwk.x, jwk.y, at)) };
  c.line = { key, at, sig: await accountKey.signWithAccountKey(card.nestLineSignedData(nestId, key, at)) };
  return c;
};
const nestKnockForBen = await nest.buildKnock({ from: NEST, to: BEN, identity: nestKeys, knockKey: dNest.knockKey });
ok((await app.checkNestKnock(nestKnockForBen, BEN)).why === 'no-card', '[core] the app does not take a knock from a Nest whose card it does not hold');
await card.absorbContactNestCard('AC-ARAS-0000-0000-0001', await cardOf(NEST, { kty, crv, x, y }, K), accountKey.getAccountPublicKeyJwk());
ok((await app.checkNestKnock(nestKnockForBen, BEN)).ok, '[core] …it takes it from a Nest whose card it holds');
ok((await app.checkNestKnock(await nest.buildKnock({ from: NEST, to: BEN, identity: nestKeys, knockKey: (await nest.deriveLine(otherK)).knockKey }), BEN)).why === 'proof', '[core] …only under that card\'s line key');
ok(!(await app.checkNestKnock(await nest.buildKnock({ from: NEST, to: BEN, identity: mallory, knockKey: dNest.knockKey }), BEN)).ok, '[core] …only signed by that card\'s Nest key');

// ── 4. the real line ───────────────────────────────────────────────────────
const rooms = new Map();
const sides = {};
let relayed = 0;
function lineFor(name) {
  return {
    nonce: () => `nonce-${name}`,
    isOnline: () => true,
    sessionToken: () => null,
    send(frame) {
      if (frame.type === 'join') {
        if (String(frame.roomId).startsWith('inbox:')) return true;
        const set = rooms.get(frame.roomId) ?? new Set();
        set.add(name);
        rooms.set(frame.roomId, set);
        setTimeout(() => {
          sides[name].handle({ type: 'joined', room: frame.roomId, peers: set.size });
          for (const other of set) if (other !== name) sides[other].handle({ type: 'peer_joined', room: frame.roomId, peers: set.size });
        }, 1);
        return true;
      }
      if (frame.type === 'leave') { rooms.get(frame.roomId)?.delete(name); return true; }
      if (String(frame.room).startsWith('inbox:')) {
        const target = frame.room.slice(6) === NEST ? 'nest' : 'ben';
        setTimeout(() => sides[target].handle(frame), 1);
        return true;
      }
      if (frame._dsrelay) relayed++;
      const set = rooms.get(frame.room);
      if (!set) return false;
      for (const other of set) if (other !== name) setTimeout(() => sides[other].handle(frame), 1);
      return true;
    },
  };
}

const kept = [];
let diskRoom = Infinity;
const seenReserved = [];
const contactLine = nest.createContactLine({
  line: lineFor('nest'), nestId: NEST, identity: nestKeys, store: nstore, RTCPeerConnection, dataDir: dir,
  mayTake: (_p, size, reserved = 0) => { seenReserved.push(reserved); return size + reserved <= diskRoom; },
  onTransfer: async (t) => {
    kept.push({ ...t, bytes: readFileSync(t.body.path) });
    return { ok: true, extra: { kept: t.id } };
  },
});
await contactLine.ready;

// Ben's side: the same mesh form in werift (the app's DeviceSyncMesh meets it in a
// browser) and the APP's transfer engine on top.
const benJoinKeys = await daemonIdentity.loadOrCreateIdentity(mkdtempSync(join(tmpdir(), 'ncl-benjoin-')));
let benEngine = null;
const benGot = [];
const benMesh = createNestMesh({
  line: lineFor('ben'), deviceId: BEN, identity: benJoinKeys, channelId: dApp.channelId, RTCPeerConnection,
  prefix: 'ncl:', relay: false, onFrame: (raw, from) => { void benEngine.take(raw, from); },
});
let benPeerJwk = nestKeys.publicKeyJwk;
benEngine = app.createLineTransfers({
  me: BEN, sealKey: dApp.sealKey,
  sendRaw: (peerId, raw) => benMesh.send(peerId, raw),
  peerJwk: () => benPeerJwk,
  bodies: app.createMemoryBodies(),
  onTransfer: async (t) => { benGot.push({ ...t, bytes: new Uint8Array(await t.body.blob.arrayBuffer()) }); return { ok: true }; },
});
sides.nest = contactLine;
sides.ben = {
  handle(msg) {
    if (msg.type === 'nest_line_knock') {
      void app.checkNestKnock(msg, BEN).then((r) => { if (r.ok) benMesh.setPeers([NEST]); });
      return true;
    }
    return benMesh.handle(msg);
  },
};

// Ben knocks, then joins.
const benSay = lineFor('ben');
benSay.send({ ...(await app.buildKnock(NEST, dApp.knockKey)), room: `inbox:${NEST}` });
benMesh.setPeers([NEST]);
for (let i = 0; i < 150 && !(benMesh.reachable().includes(NEST) && contactLine.reachable().includes(BEN)); i++) await wait(100);
ok(contactLine.peers().includes(BEN), '[core] after a good knock the Nest keeps the contact as a line peer');
ok(benMesh.reachable().includes(NEST) && contactLine.reachable().includes(BEN), '[core] …joins its room, and a werift channel opens');
ok([...rooms.keys()].some((r) => r === meshForm), '[core] …in the room both halves derived');

const bodyOf = (bytes, claimed = sha(bytes), failAfter = Infinity, reads = []) => ({
  size: bytes.length, sha: claimed,
  read: async (offset, len) => { reads.push(offset); if (offset >= failAfter) throw new Error('gone'); return bytes.subarray(offset, offset + len); },
});
const big = randomBytes(3 * 1024 * 1024);
const send = (id, head, body) => benEngine.send(NEST, { id, head, body }).catch((e) => ({ ok: false, why: e.message }));
const r1 = await send('transfer-0001', '{"kind":"test"}', bodyOf(big));
ok(r1.ok && kept[0]?.id === 'transfer-0001' && Buffer.compare(kept[0].bytes, big) === 0 && kept[0].head === '{"kind":"test"}', '[core] 3 MiB cross in pieces and arrive whole on the Nest\'s disk, with their head');
ok(r1.ok && r1.extra?.kept === 'transfer-0001', '[core] the receipt holds at the contact, the handler\'s answer rides with it');
ok((await send('transfer-0001', '{"kind":"test"}', bodyOf(big))).ok && kept.length === 1, '[core] the same transfer again is answered from the receipt, not kept twice');

// Broken off after ~1 MiB, then again.
const part = randomBytes(2 * 1024 * 1024);
const r2a = await send('transfer-0002', 'h', bodyOf(part, sha(part), 1024 * 1024));
seenReserved.length = 0;
const r2b = await send('transfer-0025', 'h', bodyOf(randomBytes(1000)));
ok(r2b.ok && seenReserved[0] > 0, `[core] what a half-finished body still needs counts against the disk for the next offer (${seenReserved[0]} bytes)`);
const reads = [];
const r2 = await send('transfer-0002', 'h', bodyOf(part, sha(part), Infinity, reads));
ok(!r2a.ok && r2.ok && Buffer.compare(kept.at(-1).bytes, part) === 0, '[core] a broken-off transfer completes on the next try');
ok(reads.length > 0 && Math.min(...reads) >= 512 * 1024, `[core] …resuming where the Nest stands (first read at ${Math.min(...reads)})`);

const wrong = randomBytes(400_000);
ok((await send('transfer-0003', 'h', bodyOf(wrong, sha(Buffer.from('other'))))).why === 'hash', '[core] a body whose hash does not hold is refused');
diskRoom = 1000;
ok((await send('transfer-0004', 'h', bodyOf(randomBytes(5000)))).why === 'full', '[core] a full disk refuses — the only limit');
diskRoom = Infinity;
benPeerJwk = mallory.publicKeyJwk;
ok((await send('transfer-0005', 'h', bodyOf(randomBytes(1000)))).why === 'receipt', '[core] a receipt not signed by the Nest\'s key is not taken');
benPeerJwk = nestKeys.publicKeyJwk;
const before = kept.length;
contactLine.handle({ _dsrelay: await app.sealFrame(dApp.sealKey, BEN, NEST, { t: 'offer', id: 'relay-000001', size: 0, sha: sha(''), head: 'r' }), room: meshForm });
await wait(300);
ok(kept.length === before && relayed === 0, '[core] the server\'s relay path carries nothing on this line');

// A half-finished body nobody came back for goes after a week.
{
  const { writeFileSync, existsSync, mkdirSync } = await import('node:fs');
  const sweepDir = join(mkdtempSync(join(tmpdir(), 'ncl-sweep-')), 'contact-line');
  mkdirSync(sweepDir, { recursive: true });
  writeFileSync(join(sweepDir, 'AB-old-0000001.part'), 'x');
  nest.createFsBodies(sweepDir, { now: () => Date.now() + 6 * 24 * 3600_000 });
  const keptRecent = existsSync(join(sweepDir, 'AB-old-0000001.part'));
  nest.createFsBodies(sweepDir, { now: () => Date.now() + 8 * 24 * 3600_000 });
  ok(keptRecent && !existsSync(join(sweepDir, 'AB-old-0000001.part')), '[core] a half-finished body untouched for a week is swept, a younger one stays');
}

// ── 5126: offers that never send a piece, offers at the same time ──────────
{
  const d = await nest.deriveLine('k'.repeat(43));
  const ME = 'NEST-0000-0000-0001';
  const PEER = 'PEER-0000-0000-0002';
  let t = 1_000_000;
  const replies = [];
  let release = null;
  const gate = new Promise((r) => { release = r; });
  const asked = [];
  const engine = nest.createLineTransfers({
    me: ME, identity: ben, sealKey: d.sealKey, now: () => t,
    sendRaw: async (_p, raw) => { replies.push(await nest.openFrame(d.sealKey, ME, PEER, raw)); return true; },
    peerJwk: () => null,
    bodies: nest.createFsBodies(mkdtempSync(join(tmpdir(), 'ncl-5126-'))),
    onTransfer: async () => ({ ok: true }),
    mayTake: async (_p, size, reserved) => { asked.push(reserved); await gate; return size + reserved <= 1000; },
  });
  const offer = async (id, size) => engine.take(await nest.sealFrame(d.sealKey, PEER, ME, { t: 'offer', id, size, sha: 'a'.repeat(64), head: 'h' }), PEER);
  await offer('race-0000001', 600);
  await offer('race-0000002', 600);
  await wait(20);
  release();
  await wait(50);
  const needs = replies.filter((m) => m?.t === 'need').length;
  const fulls = replies.filter((m) => m?.t === 'refuse' && m.why === 'full').length;
  ok(asked[1] === 600 && needs === 1 && fulls === 1, '[core] two offers at once: the second counts the first one\'s space, only one is taken');
  ok(engine.incomingCount() === 1, '[core] …one transfer open');
  t += nest.INCOMING_IDLE_MS + 1;
  ok(engine.incomingCount() === 0, '[core] an offer with no piece for INCOMING_IDLE_MS is let go (its space free again)');
  replies.length = 0;
  for (let k = 0; k < nest.MAX_INCOMING_PER_PEER + 1; k++) await offer(`many-${String(k).padStart(7, '0')}`, 1);
  await wait(50);
  ok(engine.incomingCount() === nest.MAX_INCOMING_PER_PEER && replies.some((m) => m?.t === 'refuse' && m.why === 'busy'),
    '[core] one peer holds at most MAX_INCOMING_PER_PEER open transfers, the next is refused busy');
}

// ── 5. the other way: my Nest → contact ────────────────────────────────────
const toBen = randomBytes(700_000);
const r5 = await contactLine.deliver(BEN, ben.publicKeyJwk, { id: 'carry-00000001', head: '{"type":"nest_carry"}', body: bodyOf(toBen) });
ok(r5.ok && benGot[0]?.head === '{"type":"nest_carry"}' && Buffer.compare(Buffer.from(benGot[0].bytes), toBen) === 0, '[core] the Nest\'s transfer arrives at the contact\'s app');
ok(r5.ok && typeof r5.receipt?.sig === 'string', '[core] …and the app\'s receipt holds at the Nest');
const r6 = await contactLine.deliver(BEN, mallory.publicKeyJwk, { id: 'carry-00000002', head: 'x', body: null });
ok(!r6.ok && r6.why === 'receipt', '[core] …a receipt by another key than the contact\'s is not taken');

contactLine.close();
benMesh.close();
console.log(failed ? `\n${failed} checks failed.` : '\nall checks passed.');
process.exit(failed ? 1 : 0);
