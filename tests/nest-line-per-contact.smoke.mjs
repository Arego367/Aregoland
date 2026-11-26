// 5146 — one line key per contact on the Nest (`daemon/nest/nest-contact-line.js`,
// the doors POST /nest/line/keys and /nest/line/drop in `byte-server.js`).
// Finding 8 of the Nest security check (5120), Aras Q985.
//
// Held here:
//   [core] the register makes a fresh random key per ref, keeps it, and never
//          hands one for a malformed ref; a dropped ref given again gets a NEW key
//   [core] a v2 knock names its key's id (never the ref) and is taken only under
//          that key; another contact's key, an unknown key, a swapped id are refused
//   [core] from the first registration on, a knock under the shared key is refused
//   [core] two contacts on their own keys meet the Nest in different rooms, over
//          real werift channels; one's frames do not open under the other's key
//   [core] a dropped contact's line is closed at once and its next knock refused;
//          the other contact's line keeps working
//   [core] the Nest's own knock to a contact is v2 under that contact's key id,
//          found by the device ids my device named for the ref
//   [core] the doors: keys only sealed and only for account devices; drop works
//
// Runs as:  npx tsx tests/nest-line-per-contact.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k), clear: () => store.clear(), key: (i) => [...store.keys()][i] ?? null, get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: 'https:', host: 'localhost', hostname: 'localhost', href: 'https://localhost/', origin: 'https://localhost' };

import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createHash, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(new URL('../daemon/package.json', import.meta.url));
const { RTCPeerConnection } = await import(require.resolve('werift'));
const vec = JSON.parse(readFileSync(new URL('../native/shared/generated/vectors/nest.json', import.meta.url), 'utf8'));

const nest = await import('../daemon/nest/nest-contact-line.js');
const { createNestMesh, nestPairRoom } = await import('../daemon/nest/nest-mesh.js');
const daemonIdentity = await import('../daemon/identity.js');
const { openNestStore } = await import('../daemon/nest/account-store.js');
const { deriveDeviceIdFromJwk } = await import('../daemon/nest/account-crypto.js');
const { createNestStorage } = await import('../daemon/nest/nest-storage.js');
const { createFsStorage } = await import('../daemon/nest/fs-storage.js');
const { startByteServer } = await import('../daemon/nest/byte-server.js');
const { nestFetch } = await import('../src/app/lib/nest/nest-auth.ts');
const { deriveNestByteMaterial, sealPiece, openPiece } = await import('../src/app/lib/nest/nest-byte-crypto.ts');
const { smokePort } = await import('../signaling-server/test-port.mjs');

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (b) => createHash('sha256').update(b).digest('hex');
const refOf = (n) => Buffer.from(createHash('sha256').update(`ref-${n}`).digest()).toString('base64url').slice(0, 22);

const dir = mkdtempSync(join(tmpdir(), 'nlpc-nest-'));
const nestKeys = await daemonIdentity.loadOrCreateIdentity(dir);
const NEST = await deriveDeviceIdFromJwk(nestKeys.publicKeyJwk);
const nstore = openNestStore(dir);
const SHARED = nest.contactLineKey(nstore);

// ── 1. the register ────────────────────────────────────────────────────────
const A = refOf('ben');
const B = refOf('cara');
const C = refOf('dora');
ok(!nest.lineRegistered(nstore), '[core] before any registration the shared key still opens the line');
const r1 = nest.lineKeysFor(nstore, [A, B, 'not-a-ref', 7]);
ok(!nest.lineRegistered(nstore), '[core] handing out keys alone does not end the shared key');
nest.lineKeysFor(nstore, [A], Date.now(), { end: true });
ok(r1.made === 2 && Object.keys(r1.keys).length === 2 && nest.LINE_KEY_RE.test(r1.keys[A]) && nest.LINE_KEY_RE.test(r1.keys[B]), '[core] a fresh key per ref, none for a malformed one');
ok(r1.keys[A] !== r1.keys[B] && r1.keys[A] !== SHARED && r1.keys[B] !== SHARED, '[core] …each different, none the shared key');
ok(nest.lineRegistered(nstore), '[core] …my device\'s `end` does, from then on');
const r1b = nest.lineKeysFor(nstore, [A]);
ok(r1b.made === 0 && r1b.keys[A] === r1.keys[A], '[core] asked again, the same key');
ok(nest.lineKeyOf(openNestStore(dir), B) === r1.keys[B], '[core] …kept across a restart');
ok(nest.dropLineRefs(nstore, [C]) === 0 && nest.lineKeysFor(nstore, [C]).made === 1 && nest.dropLineRefs(nstore, [C]) === 1 && nest.lineKeyOf(nstore, C) === null, '[core] drop forgets a key');
const cAgain = nest.lineKeysFor(nstore, [C]).keys[C];
ok(nest.LINE_KEY_RE.test(cAgain), '[core] …a dropped ref given again gets a key');
nest.dropLineRefs(nstore, [C]);
ok(nest.lineRegistered(nstore), '[core] the shared key stays ended even when refs are dropped');
{
  const s2 = openNestStore(mkdtempSync(join(tmpdir(), 'nlpc-cap-')));
  const many = Array.from({ length: 30 }, (_, i) => refOf(`m${i}`));
  s2.set(nest.CONTACT_LINE_REFS, JSON.stringify(Object.fromEntries(Array.from({ length: nest.MAX_LINE_REFS - 10 }, (_, i) => [refOf(`f${i}`), { key: 'k'.repeat(43), at: '' }]))));
  const r = nest.lineKeysFor(s2, many);
  ok(r.made === 10 && r.full === 20, `[core] no more than MAX_LINE_REFS keys (${r.made} made, ${r.full} refused)`);
}

// ── 2. the knocks ──────────────────────────────────────────────────────────
const benKeys = await daemonIdentity.loadOrCreateIdentity(mkdtempSync(join(tmpdir(), 'nlpc-ben-')));
const caraKeys = await daemonIdentity.loadOrCreateIdentity(mkdtempSync(join(tmpdir(), 'nlpc-cara-')));
const BEN = await deriveDeviceIdFromJwk(benKeys.publicKeyJwk);
const CARA = await deriveDeviceIdFromJwk(caraKeys.publicKeyJwk);
const dA = await nest.deriveLine(r1.keys[A]);
const dB = await nest.deriveLine(r1.keys[B]);
const dS = await nest.deriveLine(SHARED);
const kidA = nest.lineKid(r1.keys[A]);
const kidB = nest.lineKid(r1.keys[B]);
ok(nest.LINE_REF_RE.test(kidA) && kidA !== kidB && nest.lineRefOfKid(nstore, kidA) === A && nest.lineRefOfKid(nstore, kidB) === B, '[core] a key\'s id leads the Nest to its ref, and to no other');
const keyFor = async (kid) => { const ref = nest.lineRefOfKid(nstore, kid); return ref ? (await nest.deriveLine(nest.lineKeyOf(nstore, ref))).knockKey : null; };
const benKnock = await nest.buildKnock({ from: BEN, to: NEST, identity: benKeys, knockKey: dA.knockKey, kid: kidA });
ok(benKnock.v === 2 && benKnock.kid === kidA && !JSON.stringify(benKnock).includes(A), '[core] a knock under a contact key is v2, names the key\'s id and not the ref');
ok((await nest.checkKnock(benKnock, { ownId: NEST, knockKeyFor: keyFor })).kid === kidA, '[core] the Nest takes it under that key');
ok((await nest.checkKnock(await nest.buildKnock({ from: BEN, to: NEST, identity: benKeys, knockKey: dB.knockKey, kid: kidA }), { ownId: NEST, knockKeyFor: keyFor })).why === 'proof', '[core] …not made with another contact\'s key');
ok((await nest.checkKnock({ ...benKnock, kid: kidB }, { ownId: NEST, knockKeyFor: keyFor })).why === 'proof', '[core] …not with the key id swapped after signing');
ok((await nest.checkKnock(await nest.buildKnock({ from: BEN, to: NEST, identity: benKeys, knockKey: dA.knockKey, kid: nest.lineKid('Z'.repeat(43)) }), { ownId: NEST, knockKeyFor: keyFor })).why === 'kid', '[core] …not under a key the Nest does not hold');
const sharedKnock = await nest.buildKnock({ from: BEN, to: NEST, identity: benKeys, knockKey: dS.knockKey });
ok((await nest.checkKnock(sharedKnock, { ownId: NEST, knockKey: null, knockKeyFor: keyFor })).why === 'shared', '[core] a v1 knock is refused once the shared key ended');

// ── 3. the real lines ──────────────────────────────────────────────────────
const rooms = new Map();
const sides = {};
const inboxOf = { [NEST]: 'nest', [BEN]: 'ben', [CARA]: 'cara' };
const knocksAt = { ben: [], cara: [] };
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
        const target = inboxOf[frame.room.slice(6)];
        if (target) setTimeout(() => sides[target].handle(frame), 1);
        return true;
      }
      const set = rooms.get(frame.room);
      if (!set) return false;
      for (const other of set) if (other !== name) setTimeout(() => sides[other].handle(frame), 1);
      return true;
    },
  };
}

const kept = [];
const logs = [];
const contactLine = nest.createContactLine({
  line: lineFor('nest'), nestId: NEST, identity: nestKeys, store: nstore, RTCPeerConnection, dataDir: dir,
  log: (l) => logs.push(l),
  onTransfer: async (t) => { kept.push({ ...t, bytes: readFileSync(t.body.path) }); return { ok: true, extra: { kept: t.id } }; },
});
await contactLine.ready;
sides.nest = contactLine;
await contactLine.lineUp();

/** A contact's device: the mesh and the engine of the line, on its own key. */
function contactSide(name, id, keys, d) {
  let engine = null;
  const got = [];
  const mesh = createNestMesh({
    line: lineFor(name), deviceId: id, identity: keys, channelId: d.channelId, RTCPeerConnection,
    prefix: 'ncl:', relay: false, onFrame: (raw, from) => { void engine.take(raw, from); },
  });
  engine = nest.createLineTransfers({
    me: id, identity: keys, sealKey: d.sealKey,
    sendRaw: (peerId, raw) => mesh.send(peerId, raw),
    peerJwk: () => nestKeys.publicKeyJwk,
    bodies: nest.createFsBodies(mkdtempSync(join(tmpdir(), `nlpc-${name}-b-`))),
    onTransfer: async (t) => { got.push({ ...t, bytes: readFileSync(t.body.path) }); return { ok: true }; },
  });
  sides[name] = {
    handle(msg) {
      if (msg.type === 'nest_line_knock') { knocksAt[name].push(msg); mesh.setPeers([NEST]); return true; }
      return mesh.handle(msg);
    },
  };
  mesh.lineUp();
  return { mesh, engine, got };
}
const ben = contactSide('ben', BEN, benKeys, dA);
const cara = contactSide('cara', CARA, caraKeys, dB);
const bodyOf = (bytes) => ({ size: bytes.length, sha: sha(bytes), read: async (o, l) => bytes.subarray(o, o + l) });
const knockAs = async (name, id, keys, d, kid) => {
  lineFor(name).send({ ...(await nest.buildKnock({ from: id, to: NEST, identity: keys, knockKey: d.knockKey, kid })), room: `inbox:${NEST}` });
};
const reachable = async (side, id) => {
  for (let i = 0; i < 150 && !(side.mesh.reachable().includes(NEST) && contactLine.reachable().includes(id)); i++) await wait(100);
  return side.mesh.reachable().includes(NEST) && contactLine.reachable().includes(id);
};

// The shared key's old knock does not open anything any more.
lineFor('ben').send({ ...sharedKnock, room: `inbox:${NEST}` });
await wait(300);
ok(!contactLine.peers().includes(BEN) && logs.some((l) => l.includes('shared')), '[core] a contact with the old shared card is not let in');

await knockAs('ben', BEN, benKeys, dA, kidA);
ben.mesh.setPeers([NEST]);
// The Nest reaches Cara first: it knocks in her inbox under her key, she opens.
knocksAt.cara.length = 0;
const toCara = randomBytes(5000);
// My device named Cara's devices with her ref; the order names only the target device.
nest.lineKeysFor(nstore, [B], Date.now(), { devices: { [B]: [CARA, 'AC-1234-5678-9ABC'] } });
ok(nest.lineRefOfDevice(nstore, CARA) === B && nest.lineRefOfDevice(nstore, BEN) === null, '[core] the Nest knows under which ref a device was named');
// 5293: those ids never reach the disk — the register there is {ref: {key, at}}.
{
  const disk = JSON.parse(nstore.get(nest.CONTACT_LINE_REFS) || '{}');
  ok(Object.values(disk).every((r) => !('devices' in r)) && !JSON.stringify(disk).includes(nest.lineRefs(nstore)[B].devices[0]), '[core] 5293: the Nest keeps no contact device id on its disk');
  const fresh = { m: new Map([[nest.CONTACT_LINE_REFS, JSON.stringify({ [B]: { key: 'k'.repeat(43), at: '', devices: [CARA.replace(/^AC-/i, '').replace(/-/g, '').toUpperCase()] } })]]), get(k) { return this.m.get(k) ?? null; }, set(k, v) { this.m.set(k, v); } };
  ok(nest.lineRefOfDevice(fresh, CARA) === B && !fresh.get(nest.CONTACT_LINE_REFS).includes('devices'), '[core] 5293: a register from before keeps its ids in memory and loses them on the disk');
  const other = { m: new Map([[nest.CONTACT_LINE_REFS, fresh.get(nest.CONTACT_LINE_REFS)]]), get(k) { return this.m.get(k) ?? null; }, set(k, v) { this.m.set(k, v); } };
  ok(nest.lineRefOfDevice(other, CARA) === null && nest.lineBoot(other) && nest.lineBoot(other) === nest.lineBoot(other) && nest.lineBoot(other) !== nest.lineBoot(fresh), '[core] 5293: after a start the ids are gone and the boot is new — my device hands them again');
  nest.dropLineRefs(fresh, [B]);
  ok(nest.lineRefOfDevice(fresh, CARA) === null, '[core] 5293: a dropped ref forgets its devices in memory too');
}
const rd = await contactLine.deliver(CARA, caraKeys.publicKeyJwk, { id: 'carry-0000001', head: 'c', body: bodyOf(toCara) });
ok(rd.ok && Buffer.compare(cara.got.at(-1)?.bytes ?? Buffer.alloc(0), toCara) === 0, '[core] the Nest delivers to Cara on her line');
ok(knocksAt.cara.length > 0 && knocksAt.cara.every((k) => k.v === 2 && k.kid === kidB), '[core] …its knock is v2 under Cara\'s key id');
ok(await reachable(ben, BEN) && await reachable(cara, CARA), '[core] both contacts reach the Nest on their own keys, over werift');
const roomA = nestPairRoom(dA.channelId, NEST, BEN, 'ncl:');
const roomB = nestPairRoom(dB.channelId, NEST, CARA, 'ncl:');
ok(rooms.has(roomA) && rooms.has(roomB) && roomA !== roomB && !rooms.has(nestPairRoom(dS.channelId, NEST, BEN, 'ncl:')), '[core] …each in the room of its own key, none in the shared key\'s');

const benBytes = randomBytes(600_000);
const rb = await ben.engine.send(NEST, { id: 'ben-mail-0001', head: '{"from":"ben"}', body: bodyOf(benBytes) });
ok(rb.ok && kept.at(-1)?.peerId === BEN && Buffer.compare(kept.at(-1).bytes, benBytes) === 0, '[core] Ben\'s mail arrives whole');
const caraFrame = await nest.sealFrame(dB.sealKey, CARA, NEST, { t: 'x' });
ok(await nest.openFrame(dA.sealKey, CARA, NEST, caraFrame) === null, '[core] Cara\'s frames do not open under Ben\'s key');
const rc = await cara.engine.send(NEST, { id: 'cara-mail-001', head: '{"from":"cara"}', body: bodyOf(randomBytes(1000)) });
ok(rc.ok && kept.at(-1)?.peerId === CARA, '[core] Cara\'s mail arrives too');

const dropKnock = await contactLine.deliver(BEN, benKeys.publicKeyJwk, { id: 'carry-0000002', head: 'b', body: null }, null, C);
ok(!dropKnock.ok && dropKnock.why === 'ref', '[core] …and does not open a line under a ref it does not hold');

// Ben is removed.
nest.dropLineRefs(nstore, [A]);
contactLine.sweepLanes();
await wait(200);
ok(!contactLine.peers().includes(BEN) && !contactLine.reachable().includes(BEN), '[core] a dropped contact\'s line is closed at once');
const rb2 = await ben.engine.send(NEST, { id: 'ben-mail-0002', head: 'h', body: null });
ok(!rb2.ok && !kept.some((k) => k.id === 'ben-mail-0002'), `[core] …nothing of it is taken any more (${rb2.why})`);
logs.length = 0;
await knockAs('ben', BEN, benKeys, dA, kidA);
await wait(300);
ok(!contactLine.peers().includes(BEN) && logs.some((l) => l.includes(': kid')), '[core] …its knock is refused');
const rc2 = await cara.engine.send(NEST, { id: 'cara-mail-002', head: 'h', body: bodyOf(randomBytes(2000)) });
ok(rc2.ok && kept.at(-1)?.id === 'cara-mail-002', '[core] Cara\'s line keeps working');

contactLine.close();
ben.mesh.close();
cara.mesh.close();

// ── 4. the doors ───────────────────────────────────────────────────────────
{
  const ddir = mkdtempSync(join(tmpdir(), 'nlpc-door-'));
  const dkeys = await daemonIdentity.loadOrCreateIdentity(ddir);
  const dstore = openNestStore(ddir);
  const cfg = { bytePort: await smokePort(), byteHost: '127.0.0.1', byteMaxBytes: 1 << 20, allowedOrigins: '', dataDir: join(ddir, 'data') };
  let changes = 0;
  const server = startByteServer({
    cfg, nestStorage: createNestStorage({ backend: createFsStorage(ddir), store: dstore, limitBytes: null }),
    accountSecret: vec.material.accountSecret, store: dstore, account: { deviceId: await deriveDeviceIdFromJwk(dkeys.publicKeyJwk), deviceName: 'Nest (t)' },
    identity: dkeys, onLineChange: () => { changes++; },
  });
  await once(server.server, 'listening');
  const base = `http://127.0.0.1:${cfg.bytePort}`;
  const material = await deriveNestByteMaterial(vec.material.eudiHash, vec.material.accountSecret);
  const post = async (path, payload, token = material.authToken) => nestFetch(`${base}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/octet-stream' },
    body: await sealPiece(material.key, new TextEncoder().encode(JSON.stringify(payload))),
  }, token);
  const res0 = await post('/nest/line/keys', { refs: [A] });
  ok(res0.ok && changes === 0 && !nest.lineRegistered(dstore), '[core] POST /nest/line/keys without `end` leaves the shared key open');
  const res = await post('/nest/line/keys', { refs: [A, B], end: true });
  const raw = new Uint8Array(await res.arrayBuffer());
  const answer = res.ok ? JSON.parse(new TextDecoder().decode(await openPiece(material.key, raw))) : null;
  ok(answer?.ok && answer.keys[A] === nest.lineKeyOf(dstore, A) && answer.keys[B] === nest.lineKeyOf(dstore, B), '[core] POST /nest/line/keys hands my device the keys of its refs');
  ok(!Buffer.from(raw).toString('latin1').includes(answer?.keys?.[A] ?? '§'), '[core] …only sealed');
  ok(changes === 1 && nest.lineRegistered(dstore), '[core] …with `end` it ends the shared key and tells the line');
  const denied = await post('/nest/line/keys', { refs: [C] }, 'x'.repeat(64));
  ok(!denied.ok && nest.lineKeyOf(dstore, C) === null, `[core] …nothing for a request without the account's sign-in (${denied.status})`);
  ok((await post('/nest/line/keys', { refs: Array(nest.LINE_REFS_PER_CALL + 1).fill(A) })).status === 400, '[core] …too many refs at once are refused');
  const dr = await post('/nest/line/drop', { refs: [A] });
  ok(dr.ok && (await dr.json()).dropped === 1 && nest.lineKeyOf(dstore, A) === null && changes === 2, '[core] POST /nest/line/drop forgets the key and closes its line');
  server.server.close();
}

console.log(failed ? `\n${failed} checks failed.` : '\nall checks passed.');
process.exit(failed ? 1 : 0);
