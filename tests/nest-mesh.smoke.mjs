// 4220 Stage 1 part 2 — the Nest's direct line to the own devices
// (`daemon/nest/nest-mesh.js`, werift).
//
// Held here:
//   [core] the Nest derives the SAME meeting point and pair room as the app
//          (the core's vectors: nest.json material.channelId, device-sync.json pairRoom)
//   [core] a pair-room join carries the line proof for `join`, bound to the line's nonce
//   [core] pieces `{__dsc}` go back together; a wrong total, a fraction or an
//          index out of range is dropped
//   [core] two meshes (the Nest and a phone) meet in their pair room over a
//          stand-in server, open a real werift data channel, and a frame of
//          150 000 characters crosses it in pieces and arrives whole — both ways
//   [core] a relay frame `{_dsrelay}` is taken like a channel frame
//   [core] 5723: a relay-only mesh (a child's place) builds its connection
//          with `iceTransportPolicy: 'relay'` and only our TURN entry, and
//          builds none at all while no TURN entry with credentials is there
//
// Runs as:  node tests/nest-mesh.smoke.mjs   (from the repo root; werift in daemon/)

import { readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { nestChannelId, nestPairRoom, buildRoomJoin, splitFrame, createPieceJoiner, createNestMesh } from '../daemon/nest/nest-mesh.js';
import { loadOrCreateIdentity } from '../daemon/identity.js';
import { deriveDeviceIdFromJwk } from '../daemon/nest/account-crypto.js';
import { createRequire } from 'node:module';
import { relayOnlyServers } from '../daemon/nest/nest-ice.js';

const require = createRequire(new URL('../daemon/package.json', import.meta.url));
const { RTCPeerConnection } = await import(require.resolve('werift'));

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ── the same meeting point as the app ───────────────────────────────────────
const nestVec = JSON.parse(readFileSync(new URL('../native/shared/generated/vectors/nest.json', import.meta.url), 'utf8'));
ok(nestChannelId(nestVec.material.eudiHash) === nestVec.material.channelId, '[core] channelId equals the core\'s vector');
const syncVec = JSON.parse(readFileSync(new URL('../native/shared/generated/vectors/device-sync.json', import.meta.url), 'utf8'));
const pr = syncVec.pairRoom;
ok(nestPairRoom(syncVec.material.channelId, pr.own, pr.peer, pr.prefix) === pr.room, '[core] pair room equals the core\'s vector');
ok(nestPairRoom(syncVec.material.channelId, pr.peer, pr.own, pr.prefix) === pr.room, '[core] …the same from the other side');
ok(nestPairRoom('c', 'a', 'b').startsWith('nbrtc:'), '[core] the Nest mesh uses the byte mesh prefix nbrtc:');

// ── the join proof ──────────────────────────────────────────────────────────
const nestId_ = await loadOrCreateIdentity(mkdtempSync(join(tmpdir(), 'nest-mesh-a-')));
const phoneId_ = await loadOrCreateIdentity(mkdtempSync(join(tmpdir(), 'nest-mesh-b-')));
const NEST = await deriveDeviceIdFromJwk(nestId_.publicKeyJwk);
const PHONE = await deriveDeviceIdFromJwk(phoneId_.publicKeyJwk);
{
  const f = await buildRoomJoin({ deviceId: NEST, identity: nestId_, roomId: 'nbrtc:x', nonce: 'n-7' });
  const { subtle } = globalThis.crypto;
  const key = await subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: f.session_jwk.x, y: f.session_jwk.y }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  const bound = await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, Buffer.from(f.binding, 'base64'), new TextEncoder().encode(`aregoland/ws-bind/v1|${NEST}|n-7|join|`));
  ok(f.type === 'join' && f.roomId === 'nbrtc:x' && f.mux === true && f.auth_v === 3, '[core] a mux join of the pair room with the v3 proof');
  ok(bound, '[core] …bound to this line\'s nonce for `join`');
}

// ── pieces ──────────────────────────────────────────────────────────────────
{
  const big = 'x'.repeat(130_000);
  const parts = splitFrame(big);
  ok(parts.length === 3, '[core] a frame above 48 000 goes in pieces');
  const j = createPieceJoiner();
  let whole;
  for (const p of [parts[2], parts[0], parts[0], parts[1]]) { const r = j.take(p); if (r.whole !== undefined) whole = r.whole; }
  ok(whole === big, '[core] pieces in any order (one twice) give the frame back');
  ok(j.take(JSON.stringify({ __dsc: 'a', i: 0.5, n: 2, d: 'x' })).drop, '[core] a fractional index is dropped');
  ok(j.take(JSON.stringify({ __dsc: 'b', i: 3, n: 2, d: 'x' })).drop, '[core] an index beyond the total is dropped');
  j.take(JSON.stringify({ __dsc: 'c', i: 0, n: 2, d: 'x' }));
  ok(j.take(JSON.stringify({ __dsc: 'c', i: 1, n: 3, d: 'x' })).drop, '[core] another total for the same frame is dropped');
  ok(j.take('plain').whole === 'plain', '[core] a plain frame passes as it is');
}
{
  // 5126: all open frames of one link together hold at most maxChars.
  const j = createPieceJoiner({ maxChars: 100 });
  const piece = (id, i, n, d) => JSON.stringify({ __dsc: id, i, n, d });
  ok(j.take(piece('a', 0, 3, 'x'.repeat(40))).wait && j.take(piece('b', 0, 3, 'y'.repeat(40))).wait, '[core] 5126: pieces under the cap wait');
  ok(j.heldChars() === 80, '[core] 5126: …and are counted');
  ok(j.take(piece('b', 1, 3, 'y'.repeat(40))).drop, '[core] 5126: a piece past the cap drops its frame');
  ok(j.heldChars() === 40 && j.openCount() === 1, '[core] 5126: …and frees what that frame held');
  j.take(piece('a', 1, 3, 'x'.repeat(30)));
  const r = j.take(piece('a', 2, 3, 'x'.repeat(30)));
  ok(r.whole === 'x'.repeat(100) && j.heldChars() === 0, '[core] 5126: a frame that fits comes whole, the count back to 0');
}

// ── two meshes over a stand-in server, real werift ─────────────────────────
const rooms = new Map(); // room → Set(side)
const sides = {};
function lineFor(name) {
  return {
    nonce: () => `nonce-${name}`,
    send(frame) {
      if (frame.type === 'join') {
        const set = rooms.get(frame.roomId) ?? new Set();
        set.add(name);
        rooms.set(frame.roomId, set);
        setTimeout(() => {
          sides[name].handle({ type: 'joined', room: frame.roomId, peers: set.size });
          for (const other of set) if (other !== name) sides[other].handle({ type: 'peer_joined', room: frame.roomId, peers: set.size });
        }, 1);
        return true;
      }
      if (frame.type === 'leave') return true;
      const set = rooms.get(frame.room);
      if (!set) return false;
      for (const other of set) if (other !== name) setTimeout(() => sides[other].handle(frame), 1);
      return true;
    },
  };
}
const channelId = nestChannelId(nestVec.material.eudiHash);
const gotNest = [];
const gotPhone = [];
sides.nest = createNestMesh({ line: lineFor('nest'), deviceId: NEST, identity: nestId_, channelId, RTCPeerConnection, onFrame: (raw, from) => gotNest.push({ raw, from }) });
sides.phone = createNestMesh({ line: lineFor('phone'), deviceId: PHONE, identity: phoneId_, channelId, RTCPeerConnection, onFrame: (raw, from) => gotPhone.push({ raw, from }) });
sides.nest.setPeers([PHONE, NEST]);
await wait(20);
sides.phone.setPeers([NEST]);
for (let i = 0; i < 100 && !(sides.nest.reachable().includes(PHONE) && sides.phone.reachable().includes(NEST)); i++) await wait(100);
ok(sides.nest.reachable().includes(PHONE) && sides.phone.reachable().includes(NEST), '[core] the Nest and the phone open a direct werift channel in their pair room');
ok([...rooms.keys()].length === 1, '[core] …in ONE pair room, its own id left out of the peers');
const big = 'sealed-'.repeat(25_000);
ok(sides.phone.send(NEST, big), '[core] the phone sends a 175 000-character frame');
ok(sides.nest.send(PHONE, 'hallo zurück'), '[core] the Nest answers');
for (let i = 0; i < 50 && !(gotNest.length && gotPhone.length); i++) await wait(100);
ok(gotNest[0]?.raw === big && gotNest[0]?.from === PHONE, '[core] …it arrives whole at the Nest, from the phone');
ok(gotPhone[0]?.raw === 'hallo zurück' && gotPhone[0]?.from === NEST, '[core] …and the answer at the phone');
const room = [...rooms.keys()][0];
sides.nest.handle({ _dsrelay: 'over-the-relay', room });
ok(gotNest.some((g) => g.raw === 'over-the-relay'), '[core] a relay frame is taken like a channel frame');
ok(sides.nest.send('AC-UNKNOWN', 'x') === false, '[core] no channel, nothing sent');
sides.nest.close();
sides.phone.close();

// 5723: relay-only. A stand-in RTCPeerConnection records what it was built with.
{
  const TURN = { urls: ['turn:relay.example:3478', 'turn:relay.example:3478?transport=tcp', 'turns:relay.example:5349'], username: '1:n', credential: 'c' };
  const STUN = { urls: ['stun:relay.example:3478'] };
  ok(JSON.stringify(relayOnlyServers([STUN, TURN])) === JSON.stringify([{ urls: ['turn:relay.example:3478', 'turn:relay.example:3478?transport=tcp'], username: '1:n', credential: 'c' }]), '[core] 5723: relayOnlyServers keeps only the TURN entry, its plain turn: URLs');
  ok(relayOnlyServers([STUN, { urls: TURN.urls }]).length === 0, '[core] 5723: …a TURN entry without credentials is no relay');
  const built = [];
  class FakePc {
    constructor(cfg) { built.push(cfg); this.localDescription = { sdp: 'v=0' }; }
    createDataChannel() { return { readyState: 'connecting', close() {} }; }
    async createOffer() { return { type: 'offer', sdp: 'v=0' }; }
    async setLocalDescription() {}
    close() {}
  }
  const meshWith = (servers) => createNestMesh({
    line: { nonce: () => 'n', send: () => true }, deviceId: 'AC-AAAA', identity: nestId_, channelId, RTCPeerConnection: FakePc,
    iceServers: async () => servers, relayOnly: true, retryMs: 60_000,
  });
  const peer = 'AC-ZZZZ';
  const room = nestPairRoom(channelId, 'AC-AAAA', peer);
  const none = meshWith([STUN]);
  none.setPeers([peer]);
  none.handle({ type: 'peer_joined', room });
  await wait(50);
  ok(built.length === 0, '[core] 5723: relay-only without a TURN entry builds no connection (werift would gather host candidates)');
  none.close();
  const withTurn = meshWith([STUN, TURN]);
  withTurn.setPeers([peer]);
  withTurn.handle({ type: 'peer_joined', room });
  await wait(50);
  ok(built.length === 1 && built[0].iceTransportPolicy === 'relay', '[core] 5723: relay-only builds with iceTransportPolicy relay');
  ok(built[0]?.iceServers?.length === 1 && built[0].iceServers[0].urls.every((u) => u.startsWith('turn:')), '[core] 5723: …and only our TURN, no STUN');
  withTurn.close();
}

console.log(failed ? `\n${failed} checks failed.` : '\nall checks passed.');
process.exit(failed ? 1 : 0);
