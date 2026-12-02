// 5645a — the node's own frames on the house line (house-node-line.js, card 6.73).
//
// A real line door (house-line-server.js) with the house's rooms and the node
// line hung on it, real member logins (`auth_v: 3`):
//   * a member's `node_send` reaches the node's handlers as the server's
//     `node_wishes` / `node_site`, sender = the line, `from_founder` from the
//     house state; the page only from the founder; another house or node,
//     no enc, over the cap: dropped;
//   * a member's `node_olm` reaches them as the server's `node_olm`, sender =
//     the line; not while the node's grant is off;
//   * the copy over the other way is dropped, a same-way repeat passes;
//   * the node's `node_wishes_send` / `node_olm_send` / `node_report_send` /
//     `node_backfill` reach the target's lines as the server builds them —
//     a report only the founder's side, a backfill only the asker's lines in
//     that room, key for key the server's frame;
//   * a channel post the line brings is kept, a digest answered only for the
//     line's own device, a channel the founder may not read not at all;
//   * the minute's cap per device; the ws client copies out also with our
//     server's line down.
//
// Run: `node daemon/house-node-line.smoke.mjs`.

import { startHouseLineServer, isHouseDevice } from './house-line-server.js';
import { createHouseRooms, restrictedReaders } from './house-rooms.js';
import { createHouseNodeLine, FRAMES_PER_MIN, PACKET_MAX_BYTES } from './house-node-line.js';
import { createWsClient } from './ws-client.js';
import { founderSideOf } from './node-mls.js';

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

const SPACE = 'space-node-line';
const NODE = 'node-own';
const founder = await makeIdentity();
const anna = await makeIdentity();
const ben = await makeIdentity();
const stranger = await makeIdentity();
const hex = (id) => id.replace(/^AC-/, '').replace(/-/g, '').toLowerCase();

let state = {
  founderId: founder.id,
  members: [
    { deviceId: founder.id, roles: ['founder'] },
    { deviceId: anna.id, roles: ['member'] },
    { deviceId: ben.id, roles: ['member'] },
  ],
  nodeGrants: [{ node_id: NODE, active: true }],
  content: { channels: [] },
};
// Reader lists: only anna reads `closed` (not the founder), only founder+anna read `inner`.
const lists = new Map([['closed', new Set([hex(anna.id)])], ['inner', new Set([hex(founder.id), hex(anna.id)])]]);
const acls = () => [...lists].map(([channel_id, s]) => ({ channel_id, reader_ids: [...s] }));

let t = 1_000_000;
let nodeLine = null;
const rooms = createHouseRooms({ spaceId: SPACE, computeRestrictedChannelAcls: acls, isMember: (id) => isHouseDevice(state, founder.id, id) });
rooms.setHouseState(state);
const handed = [];
const srv = startHouseLineServer({
  port: 0, host: '127.0.0.1', spaceId: SPACE, nodeId: NODE,
  houseState: () => state, anchor: () => founder.id,
  onFrame: (id, msg, line, text) => {
    if (nodeLine.onFrame(id, msg, line, text)) return;
    if (rooms.onFrame(id, msg, line, text)) nodeLine.onRoomFrame(id, msg);
  },
  onClose: (line) => rooms.onClose(line),
});
nodeLine = createHouseNodeLine({
  spaceId: SPACE, nodeId: NODE, now: () => t,
  linesOf: (id) => srv.linesOf(id),
  roomLines: (room) => rooms.linesIn(room),
  isMember: (id) => isHouseDevice(state, founder.id, id),
  founderSide: () => founderSideOf(state),
  grantActive: () => !!(state.nodeGrants ?? []).find((g) => g.node_id === NODE && g.active),
  mayRead: (ch, id) => { const l = restrictedReaders(state, acls).get(ch); return !l || l.has(hex(id)); },
  dispatch: async (msg) => { handed.push(msg); return true; },
});
await new Promise((r) => srv.server.on('listening', r));
const url = `ws://127.0.0.1:${srv.server.address().port}`;

const A = await login(url, anna);
const B = await login(url, ben);
const B2 = await login(url, ben); // a second tab of the same device
const F = await login(url, founder);
const all = [A, B, B2, F];
const drainAll = () => { all.forEach(drain); handed.length = 0; };
const enc = () => 'sealed-' + Math.random().toString(36).slice(2);

// ── member → node: a sealed packet ───────────────────────────────────────────
const e1 = enc();
A.send({ type: 'node_send', space_id: SPACE, node_id: NODE, enc: e1, from: founder.id, from_founder: true });
await quiet();
check(handed.length === 1 && JSON.stringify(handed[0]) === JSON.stringify({ type: 'node_wishes', space_id: SPACE, from: anna.id, from_founder: false, enc: e1 }),
  'a member\'s packet reaches the handlers as the server\'s node_wishes, the sender being the line (not what the frame names)');
check(all.every((l) => !l.inbox.length), 'nobody gets an answer or a copy on the line');
drainAll();
A.send({ type: 'node_send', space_id: SPACE, node_id: NODE, enc: enc(), kind: 'site' });
await quiet();
check(!handed.length, 'a page packet from a member who is not the founder is dropped');
F.send({ type: 'node_send', space_id: SPACE, node_id: NODE, enc: e1, kind: 'site' });
await quiet();
check(handed.length === 1 && handed[0].type === 'node_site' && handed[0].from === founder.id && handed[0].from_founder === true, 'the founder\'s page packet reaches them as node_site, from_founder true');
drainAll();
A.send({ type: 'node_send', space_id: 'another-house', node_id: NODE, enc: enc() });
A.send({ type: 'node_send', space_id: SPACE, node_id: 'another-node', enc: enc() });
A.send({ type: 'node_send', space_id: SPACE, node_id: NODE, enc: '' });
A.send({ type: 'node_send', space_id: SPACE, node_id: NODE, enc: 'x'.repeat(PACKET_MAX_BYTES + 2048) });
await quiet(400);
check(!handed.length, 'another house, another node, no enc, over the 1 MiB cap: dropped');

// ── member → node: an Olm message ────────────────────────────────────────────
const olm = (body, extra = {}) => ({ type: 'node_olm', space_id: SPACE, node_id: NODE, olm_message: { type: 1, body }, sender_device_id: ben.id, ...extra });
A.send(olm('olm-1', { sender_bundle: { b: 1 }, sender_public_key_jwk: { kty: 'EC' } }));
await quiet();
check(handed.length === 1 && handed[0].type === 'node_olm' && handed[0].sender_device_id === anna.id && handed[0].olm_message.body === 'olm-1'
  && handed[0].sender_bundle?.b === 1 && handed[0].sender_public_key_jwk?.kty === 'EC',
  'an Olm message reaches the handlers as the server\'s node_olm, the sender being the line, bundle and key along');
drainAll();
A.send(olm('olm-2', { olm_message: { type: 7, body: 'x' } }));
A.send(olm('olm-3', { node_id: 'another-node' }));
await quiet();
check(!handed.length, 'a wrong Olm type or another node: dropped');
state = { ...state, nodeGrants: [{ node_id: NODE, active: false }] };
A.send(olm('olm-4'));
await quiet();
check(!handed.length, 'while the node\'s grant is off: dropped');
state = { ...state, nodeGrants: [{ node_id: NODE, active: true }] };

// ── the two ways ─────────────────────────────────────────────────────────────
A.send(olm('olm-5'));
await quiet();
const viaServer = { type: 'node_olm', space_id: SPACE, sender_device_id: anna.id, olm_message: { type: 1, body: 'olm-5' } };
check(handed.length === 1 && nodeLine.passes(viaServer) === false, 'the server\'s copy of what the line brought first is dropped');
check(nodeLine.passes(viaServer) === true, '… once: a later repeat over the server passes');
drainAll();
const e2 = enc();
check(nodeLine.passes({ type: 'node_wishes', space_id: SPACE, from: anna.id, from_founder: false, enc: e2 }) === true, 'the server\'s copy that came first passes');
A.send({ type: 'node_send', space_id: SPACE, node_id: NODE, enc: e2 });
await quiet();
check(!handed.length, '… and the line\'s copy after it is dropped');
A.send({ type: 'node_send', space_id: SPACE, node_id: NODE, enc: e2 });
await quiet();
check(handed.length === 1, 'a repeat over the same way passes (a real resend)');
check(nodeLine.passes({ type: 'space-chat-msg', room: 'x' }) === true, 'any other server frame passes untouched');
drainAll();

// ── node → member ────────────────────────────────────────────────────────────
const e3 = enc();
check(nodeLine.copyOut({ type: 'node_wishes_send', target_user_id: ben.id, space_id: SPACE, enc: e3 }) === true, 'a Wünsche packet to a member goes out on the line');
await quiet();
check(B.raw.length === 1 && B.raw[0] === JSON.stringify({ type: 'node_wishes', space_id: SPACE, node_id: NODE, enc: e3 }) && B2.raw.length === 1,
  '… to every line of the target as the server builds it, node and house stamped');
check(!A.raw.length && !F.raw.length, '… and to nobody else');
drainAll();
check(nodeLine.copyOut({ type: 'node_wishes_send', target_user_id: stranger.id, space_id: SPACE, enc: e3 }) === false, 'a target that is no member gets nothing');
check(nodeLine.copyOut({ type: 'node_wishes_send', target_user_id: ben.id, space_id: 'another-house', enc: e3 }) === false, 'another house: nothing');
const m1 = { type: 1, body: 'to-ben' };
check(nodeLine.copyOut({ type: 'node_olm_send', space_id: SPACE, target_device_id: ben.id, olm_message: m1 }) === true, 'an Olm message to a member goes out');
await quiet();
check(B.raw[0] === JSON.stringify({ type: 'node_olm_from', space_id: SPACE, node_id: NODE, target_device_id: ben.id, olm_message: m1 }), '… as the server\'s node_olm_from');
drainAll();
state = { ...state, nodeGrants: [] };
check(nodeLine.copyOut({ type: 'node_olm_send', space_id: SPACE, target_device_id: ben.id, olm_message: m1 }) === false, 'not while the node\'s grant is off');
state = { ...state, nodeGrants: [{ node_id: NODE, active: true }] };
check(nodeLine.copyOut({ type: 'node_report_send', target_user_id: anna.id, space_id: SPACE, enc: e3 }) === false, 'a page report to a member who is not the founder: nothing');
check(nodeLine.copyOut({ type: 'node_report_send', target_user_id: founder.id, space_id: SPACE, enc: e3 }) === true, 'a page report to the founder goes out');
await quiet();
check(F.raw[0] === JSON.stringify({ type: 'node_report', space_id: SPACE, node_id: NODE, enc: e3 }) && !A.raw.length, '… as the server\'s node_report, to the founder only');
check(nodeLine.copyOut({ type: 'node_status', received: 1 }) === false, 'a frame for our server alone is no member frame');
drainAll();

// ── the backfill ─────────────────────────────────────────────────────────────
const ROOM = `space-chat:${SPACE}:open`;
B.send({ type: 'room_join', room: ROOM });
A.send({ type: 'room_join', room: ROOM });
await quiet();
drainAll();
const wire = { id: 'p1', ts: 5, ct: 'sealed' };
check(nodeLine.copyOut({ type: 'node_backfill', room: ROOM, targetId: ben.id, messages: [wire] }) === true, 'a backfill to the asker in the room goes out');
await quiet();
check(B.raw.length === 1 && B.raw[0] === JSON.stringify({ type: 'space-chat-backfill', room: ROOM, channelId: 'open', messages: [wire], targetId: ben.id }),
  '… key for key the server\'s frame (the app drops the second copy by its text)');
check(!B2.raw.length && !A.raw.length, '… only to the asker\'s lines sitting in that room');
drainAll();
nodeLine.copyOut({ type: 'node_backfill', room: ROOM, targetId: ben.id, end: true, more: true });
await quiet();
check(B.raw[0] === JSON.stringify({ type: 'space-chat-backfill-end', room: ROOM, channelId: 'open', targetId: ben.id, more: true }), 'the end frame as the server builds it');
check(nodeLine.copyOut({ type: 'node_backfill', room: ROOM, targetId: stranger.id, messages: [wire] }) === false
  && nodeLine.copyOut({ type: 'node_backfill', room: `space-meta:${SPACE}`, targetId: ben.id, messages: [wire] }) === false
  && nodeLine.copyOut({ type: 'node_backfill', room: ROOM, targetId: ben.id, messages: Array(51).fill(wire) }) === false,
  'no line in the room, not a channel room, over 50 posts: nothing');
drainAll();

// ── posts and digests the line brings ────────────────────────────────────────
A.send({ type: 'space-chat-msg', msg: wire, room: ROOM });
await quiet();
check(handed.length === 1 && handed[0].type === 'space-chat-msg' && B.inbox.length === 1, 'a post the line brings is relayed and kept');
drainAll();
A.send({ type: 'space-chat-digest', requesterId: ben.id, have: '', room: ROOM });
await quiet();
check(!handed.length, 'a digest naming another asker is not answered');
A.send({ type: 'space-chat-digest', requesterId: anna.id, have: '', room: ROOM });
await quiet();
check(handed.length === 1 && handed[0].type === 'space-chat-digest', 'the line\'s own digest is answered');
drainAll();
A.send({ type: 'room_join', room: `space-chat:${SPACE}:closed` });
A.send({ type: 'room_join', room: `space-chat:${SPACE}:inner` });
await quiet();
A.send({ type: 'space-chat-msg', msg: wire, room: `space-chat:${SPACE}:closed` });
await quiet();
check(!handed.length, 'a channel the founder may not read is not kept on the node');
A.send({ type: 'space-chat-msg', msg: wire, room: `space-chat:${SPACE}:inner` });
await quiet();
check(handed.length === 1, 'a restricted channel the founder reads is kept');
drainAll();

// ── the minute's cap ─────────────────────────────────────────────────────────
nodeLine.resetRate();
for (let i = 0; i < FRAMES_PER_MIN + 5; i++) B.send({ type: 'node_send', space_id: SPACE, node_id: NODE, enc: `r${i}` });
await quiet(800);
check(handed.length === FRAMES_PER_MIN, `at most ${FRAMES_PER_MIN} frames a minute from one device`);
drainAll();
t += 61_000;

// ── the ws client copies out, also with our server's line down ───────────────
const client = createWsClient({
  wsUrl: 'ws://127.0.0.1:1', identity: {}, pairing: {}, handlers: { dispatch: async () => false }, log: () => {},
  onOut: (f) => nodeLine.copyOut(f),
});
const e4 = enc();
check(client.send({ type: 'node_wishes_send', target_user_id: anna.id, space_id: SPACE, enc: e4 }) === true, 'the ws client hands a member frame to the line with our server down (true: a line took it)');
check(client.send({ type: 'node_status' }) === false, '… and a server-only frame stays undelivered');
await quiet();
check(A.raw[0] === JSON.stringify({ type: 'node_wishes', space_id: SPACE, node_id: NODE, enc: e4 }), '… the member got it');

// ── a member gone ────────────────────────────────────────────────────────────
state = { ...state, members: state.members.filter((m) => m.deviceId !== ben.id) };
srv.setHouseState(state);
rooms.setHouseState(state);
await quiet(300);
drainAll();
check(nodeLine.copyOut({ type: 'node_wishes_send', target_user_id: ben.id, space_id: SPACE, enc: e4 }) === false, 'a member gone gets nothing over the node');

for (const l of all) try { l.ws.close(); } catch {}
await srv.close();
console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
