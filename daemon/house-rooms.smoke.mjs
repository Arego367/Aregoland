// 5642a — the house's rooms on the node's line (house-rooms.js, card 6.73).
//
// A real line door (house-line-server.js) with the room module hung on it,
// real member logins (`auth_v: 3`), and three members plus a reader-less one:
//   * a member joins `space-chat:<house>:<channel>`, `space-meta:`, `space-mls:`
//     and gets `joined`; a room of another house or a sentinel is refused;
//   * a frame for a room reaches every OTHER line in that room byte for byte,
//     not the sender, not a line outside the room;
//   * a restricted channel: a non-reader is refused at the join, its frame is
//     dropped, and a reader who lost the role stops receiving at once;
//   * a meta frame naming another device as its sender is dropped;
//   * an MLS resync-tree goes to its target's lines only;
//   * the line's own frame types never ride a room;
//   * a closed line leaves its rooms; `room_leave` too;
//   * 5686a: a member under the house's posting block gets no post and no MLS
//     frame through and hears `soft_block_blocked` (with its sealed reason);
//     a reader's ask and the meta room stay open; a call block or a run-out
//     block stops no post; `isBlocked` says the same for the node's own copy.
//
// Run: `node daemon/house-rooms.smoke.mjs`.

import { startHouseLineServer, isHouseDevice } from './house-line-server.js';
import { createHouseRooms, parseHouseRoom } from './house-rooms.js';
import { computeRestrictedChannelAcls } from './house-lists.js';
import { createHouseBlocks } from './house-blocks.js';
import Database from 'better-sqlite3';

let ok = 0, fail = 0;
function check(cond, label) {
  if (cond) { ok++; console.log(`✓ ${label}`); } else { fail++; console.error(`✗ ${label}`); }
}
const { subtle } = globalThis.crypto;

const ALGO = { name: 'ECDSA', namedCurve: 'P-256' };
const SIGN = { name: 'ECDSA', hash: 'SHA-256' };
const b64 = (buf) => Buffer.from(buf).toString('base64');

async function makeIdentity() {
  const kp = await subtle.generateKey(ALGO, true, ['sign', 'verify']);
  const jwk = await subtle.exportKey('jwk', kp.publicKey);
  const raw = new Uint8Array(await subtle.exportKey('raw', kp.publicKey));
  const hash = new Uint8Array(await subtle.digest('SHA-256', raw));
  const hex = Buffer.from(hash.slice(0, 12)).toString('hex').toUpperCase();
  const id = 'AC-' + hex.match(/.{4}/g).join('-');
  return { id, kp, jwk: { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y } };
}

/** The app's `auth` frame for `nonce` (ownership-proof.ts): identity → session key → line. */
async function authFrame(who, nonce, { purpose = 'auth', ts = Date.now(), signer = who } = {}) {
  const session = await subtle.generateKey(ALGO, true, ['sign', 'verify']);
  const sj = await subtle.exportKey('jwk', session.publicKey);
  const cert = await subtle.sign(SIGN, signer.kp.privateKey,
    new TextEncoder().encode(`aregoland/ws-session/v1|${who.id}|${sj.x}|${sj.y}|${ts}`));
  const binding = await subtle.sign(SIGN, session.privateKey,
    new TextEncoder().encode(`aregoland/ws-bind/v1|${who.id}|${nonce}|${purpose}|`));
  return {
    type: 'auth', deviceId: who.id, publicKeyJwk: who.jwk, auth_v: 3,
    signature: b64(cert), timestamp: ts, session_jwk: { kty: 'EC', crv: 'P-256', x: sj.x, y: sj.y }, binding: b64(binding),
  };
}

/** A line with a queue of what came in, and the close code. */
function open(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const inbox = [];
    const waiters = [];
    const line = { ws, inbox, closed: null };
    ws.addEventListener('message', (e) => {
      const m = JSON.parse(e.data);
      const w = waiters.shift();
      if (w) w(m); else inbox.push(m);
    });
    ws.addEventListener('close', (e) => { line.closed = e.code; for (const w of waiters.splice(0)) w(null); });
    ws.addEventListener('open', () => resolve(line));
    ws.addEventListener('error', () => reject(new Error('line not opened')));
    line.send = (o) => ws.send(JSON.stringify(o));
    line.next = (ms = 3000) => inbox.length ? Promise.resolve(inbox.shift())
      : line.closed !== null ? Promise.resolve(null)
      : new Promise((r) => { waiters.push(r); setTimeout(() => r(null), ms); });
    line.closedSoon = async (ms = 3000) => { const end = Date.now() + ms; while (line.closed === null && Date.now() < end) await new Promise((r) => setTimeout(r, 20)); return line.closed; };
  });
}



async function login(url, who) {
  const line = await open(url);
  line.send({ type: 'auth_challenge_request' });
  const ch = await line.next();
  line.send(await authFrame(who, ch?.nonce));
  const answer = await line.next();
  if (answer?.type !== 'auth_ok') throw new Error(`login failed: ${JSON.stringify(answer)}`);
  // `next` hands JSON; the raw text of what came is kept beside it.
  const raw = [];
  line.ws.addEventListener('message', (e) => raw.push(e.data));
  line.raw = raw;
  return line;
}
const quiet = (ms = 150) => new Promise((r) => setTimeout(r, ms));
const drain = (line) => { line.inbox.length = 0; line.raw.length = 0; };

const SPACE = 'space-rooms';
const founder = await makeIdentity();
const anna = await makeIdentity();
const ben = await makeIdentity();
const guest = await makeIdentity();

let state = {
  founderId: founder.id,
  members: [
    { deviceId: founder.id, roles: ['founder'] },
    { deviceId: anna.id, roles: ['member', 'team'] },
    { deviceId: ben.id, roles: ['member', 'team'] },
    { deviceId: guest.id, roles: ['member'] },
  ],
  content: { channels: [
    { id: 'ch-open', isGlobal: true },
    { id: 'ch-team', readRoles: ['team'] },
  ] },
};

let t = Date.now();
const blocks = createHouseBlocks({ db: new Database(':memory:'), spaceId: SPACE, now: () => t });
const rooms = createHouseRooms({
  spaceId: SPACE, computeRestrictedChannelAcls,
  isMember: (id) => isHouseDevice(state, founder.id, id),
  blockOf: (id, scope) => blocks.find(id, scope),
});
rooms.setHouseState(state);
const srv = startHouseLineServer({
  port: 0, host: '127.0.0.1', spaceId: SPACE, nodeId: 'node-rooms',
  houseState: () => state, anchor: () => founder.id,
  onFrame: (id, msg, line, text) => { rooms.onFrame(id, msg, line, text); },
  onClose: (line) => rooms.onClose(line),
});
await new Promise((r) => srv.server.on('listening', r));
const url = `ws://127.0.0.1:${srv.server.address().port}`;

// ── names ───────────────────────────────────────────────────────────────────
check(parseHouseRoom(`space-chat:${SPACE}:ch-open`, SPACE)?.channelId === 'ch-open', 'a channel room of this house is read');
check(parseHouseRoom(`space-meta:${SPACE}`, SPACE)?.kind === 'meta' && parseHouseRoom(`space-mls:${SPACE}`, SPACE)?.kind === 'mls', 'the meta and MLS rooms are read');
check(parseHouseRoom('space-meta:other', SPACE) === null && parseHouseRoom(`space-chat:${SPACE}:__call__`, SPACE) === null
  && parseHouseRoom(`space-call:${SPACE}`, SPACE) === null && parseHouseRoom(`inbox:${anna.id}`, SPACE) === null, 'another house, the call sentinel, the call room and an inbox are no room here');

const A = await login(url, anna);
const A2 = await login(url, anna); // a second tab of the same device
const B = await login(url, ben);
const G = await login(url, guest);
const F = await login(url, founder);

const open_ = `space-chat:${SPACE}:ch-open`;
const team = `space-chat:${SPACE}:ch-team`;
const meta = `space-meta:${SPACE}`;
const mls = `space-mls:${SPACE}`;

for (const l of [A, A2, B, G, F]) for (const r of [open_, meta, mls]) l.send({ type: 'room_join', room: r });
await quiet();
check([A, B, G, F].every((l) => l.inbox.filter((m) => m.type === 'joined').length === 3), 'every member joins the open channel, meta and MLS (joined ×3)');
for (const l of [A, A2, B, G, F]) drain(l);

A.send({ type: 'room_join', room: 'space-meta:another-house' });
A.send({ type: 'room_join', room: `space-chat:${SPACE}:__call__` });
await quiet();
check(A.inbox.filter((m) => m.type === 'join_rejected' && m.reason === 'unknown_room').length === 2, 'another house\'s room and the call sentinel are refused at the join');
drain(A);

// ── fan-out ─────────────────────────────────────────────────────────────────
const post = JSON.stringify({ type: 'space-chat-msg', msg: { id: 'm1', enc: 'sealed…' }, room: open_ });
A.ws.send(post);
await quiet();
check(B.raw.includes(post) && G.raw.includes(post) && F.raw.includes(post), 'a post reaches every other line in the room byte for byte');
check(A2.raw.includes(post), 'the same device\'s other line gets it too (it is another line)');
check(!A.raw.includes(post), 'the sender\'s own line gets no echo');
for (const l of [A, A2, B, G, F]) drain(l);

// ── a restricted channel ────────────────────────────────────────────────────
A.send({ type: 'room_join', room: team });
B.send({ type: 'room_join', room: team });
G.send({ type: 'room_join', room: team });
F.send({ type: 'room_join', room: team });
await quiet();
check(A.inbox.some((m) => m.type === 'joined' && m.room === team) && B.inbox.some((m) => m.type === 'joined' && m.room === team), 'readers of the restricted channel join it');
check(G.inbox.some((m) => m.type === 'join_rejected' && m.room === team && m.reason === 'not_allowed'), 'a member without the role is refused at the join');
check(F.inbox.some((m) => m.type === 'join_rejected' && m.room === team), 'the founder without the role is refused too, as in the lists the server gates with');
for (const l of [A, A2, B, G, F]) drain(l);
const teamPost = JSON.stringify({ type: 'space-chat-msg', msg: { id: 't1' }, room: team });
G.ws.send(teamPost);
await quiet();
check(!A.raw.includes(teamPost) && !B.raw.includes(teamPost), 'a non-reader\'s frame into the restricted channel is dropped (no join needed to be refused)');
A.ws.send(teamPost);
await quiet();
check(B.raw.includes(teamPost) && !G.raw.includes(teamPost), 'a reader\'s post reaches the other reader only');
for (const l of [A, A2, B, G, F]) drain(l);

state = { ...state, members: state.members.map((m) => m.deviceId === ben.id ? { ...m, roles: ['member'] } : m) };
rooms.setHouseState(state);
const teamPost2 = JSON.stringify({ type: 'space-chat-msg', msg: { id: 't2' }, room: team });
A.ws.send(teamPost2);
await quiet();
check(!B.raw.includes(teamPost2), 'a reader who lost the role gets nothing more of the channel at once');
check(rooms.counts()[team] === 1, 'and has left the channel room with the new house state');
for (const l of [A, A2, B, G, F]) drain(l);

// ── meta: a name is the sender's own ────────────────────────────────────────
const probeOwn = JSON.stringify({ type: 'space-version-probe', spaceId: SPACE, version: 3, responderId: anna.id, room: meta });
const probeForged = JSON.stringify({ type: 'space-version-sync-request', spaceId: SPACE, requesterId: ben.id, room: meta });
A.ws.send(probeOwn);
A.ws.send(probeForged);
await quiet();
check(B.raw.includes(probeOwn), 'a version probe naming its own sender goes through');
check(!B.raw.includes(probeForged) && !F.raw.includes(probeForged), 'a sync request naming another device as sender is dropped');
for (const l of [A, A2, B, G, F]) drain(l);

// ── MLS: a tree answer to one device ────────────────────────────────────────
const tree = JSON.stringify({ type: 'mls', kind: 'resync-tree', targetDeviceId: ben.id, msg: 'x', room: mls });
F.ws.send(tree);
await quiet();
check(B.raw.includes(tree) && !A.raw.includes(tree) && !G.raw.includes(tree), 'an MLS resync-tree reaches its target\'s lines only');
const commit = JSON.stringify({ type: 'mls', kind: 'commit', epoch: 4, msg: 'y', room: mls });
F.ws.send(commit);
await quiet();
check(A.raw.includes(commit) && B.raw.includes(commit) && G.raw.includes(commit), 'an MLS commit reaches every member line in the room');
for (const l of [A, A2, B, G, F]) drain(l);

// ── the line's own frames never ride a room ─────────────────────────────────
for (const type of ['auth_ok', 'joined', 'peer_left', 'node_olm', 'soft_block_blocked']) A.send({ type, room: open_, x: 1 });
await quiet();
check(B.raw.length === 0, 'auth_ok, joined, peer_left, node_* and soft_block_blocked are never relayed into a room');

// ── a recipient is asked at every frame, not only at its join ───────────────
{
  const held = state;
  state = { ...state, members: state.members.filter((m) => m.deviceId !== guest.id) };
  const p = JSON.stringify({ type: 'space-chat-msg', msg: { id: 'g1' }, room: open_ });
  A.ws.send(p);
  await quiet();
  check(!G.raw.includes(p) && B.raw.includes(p), 'a line whose device is no member any more gets no frame, even before its room is tidied');
  state = held;
  for (const l of [A, A2, B, G, F]) drain(l);
}

// ── 5686a: the posting block ────────────────────────────────────────────────
{
  const blockList = (list) => blocks.take({ type: 'node_soft_blocks', space_id: SPACE, blocks: list });
  const until = (ms) => new Date(t + ms).toISOString();
  blockList([{ device_id: anna.id, scope: 'space-post', expires_at: until(3_600_000), reason_sealed: 'enc:pw1:sealed-reason' }]);
  const p1 = JSON.stringify({ type: 'space-chat-msg', msg: { id: 'b1' }, room: open_ });
  A.ws.send(p1);
  await quiet();
  check(!B.raw.includes(p1) && !A2.raw.includes(p1), 'a blocked member\'s post reaches nobody');
  const told = A.inbox.find((m) => m.type === 'soft_block_blocked');
  check(told?.scope === 'space-post' && told.scope_target === SPACE && told.reason_sealed === 'enc:pw1:sealed-reason' && told.reason === '' && !!told.expires_at,
    'the blocked sender hears soft_block_blocked as from the server (scope, house, until, sealed reason)');
  check(rooms.isBlocked(anna.id, JSON.parse(p1)), 'isBlocked: the node keeps nothing of the blocked post either');
  for (const l of [A, A2, B, G, F]) drain(l);
  const m1 = JSON.stringify({ type: 'mls', kind: 'commit', epoch: 9, msg: 'z', room: mls });
  A.ws.send(m1);
  await quiet();
  check(!B.raw.includes(m1), 'a blocked member\'s MLS frame reaches nobody');
  for (const l of [A, A2, B, G, F]) drain(l);
  const digest = JSON.stringify({ type: 'space-chat-digest', requesterId: anna.id, ids: [], room: open_ });
  A.ws.send(digest);
  const probe = JSON.stringify({ type: 'space-version-probe', spaceId: SPACE, version: 5, responderId: anna.id, room: meta });
  A.ws.send(probe);
  await quiet();
  check(B.raw.includes(digest) && !rooms.isBlocked(anna.id, JSON.parse(digest)), 'a reader\'s ask (digest) still goes on under the block');
  check(B.raw.includes(probe), 'the meta room stays open under the block (2957de)');
  check(!A.inbox.some((m) => m.type === 'soft_block_blocked'), 'no block answer for what passes');
  for (const l of [A, A2, B, G, F]) drain(l);
  const p2 = JSON.stringify({ type: 'space-chat-msg', msg: { id: 'b2' }, room: open_ });
  B.ws.send(p2);
  await quiet();
  check(A.raw.includes(p2), 'the blocked member still receives the others\' posts');
  for (const l of [A, A2, B, G, F]) drain(l);
  blockList([{ device_id: anna.id, scope: 'space-call', expires_at: until(3_600_000) }]);
  const p3 = JSON.stringify({ type: 'space-chat-msg', msg: { id: 'b3' }, room: open_ });
  A.ws.send(p3);
  await quiet();
  check(B.raw.includes(p3), 'a call block stops no post');
  for (const l of [A, A2, B, G, F]) drain(l);
  blockList([{ device_id: anna.id, scope: 'space-post', expires_at: until(1000) }]);
  t += 2000;
  const p4 = JSON.stringify({ type: 'space-chat-msg', msg: { id: 'b4' }, room: open_ });
  A.ws.send(p4);
  await quiet();
  check(B.raw.includes(p4), 'a run-out block stops nothing');
  blockList([]);
  for (const l of [A, A2, B, G, F]) drain(l);
}

// ── leaving ─────────────────────────────────────────────────────────────────
G.send({ type: 'room_leave', room: open_ });
await quiet();
const after = JSON.stringify({ type: 'space-chat-msg', msg: { id: 'm2' }, room: open_ });
A.ws.send(after);
await quiet();
check(!G.raw.includes(after) && B.raw.includes(after), 'a line that left the room gets nothing more of it');
const before = rooms.counts()[meta];
B.ws.close();
await quiet(200);
check(rooms.counts()[meta] === before - 1, 'a closed line leaves every room it sat in');

for (const l of [A, A2, G, F]) l.ws.close();
await srv.close();
console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
