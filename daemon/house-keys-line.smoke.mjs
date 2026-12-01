// 5644a — the house's key shares and sync asks on the node's line
// (house-keys-line.js, card 6.73).
//
// A real line door (house-line-server.js) with the key line hung on it, real
// member logins (`auth_v: 3`):
//   * a `space_sender_key_share` frame reaches every line of the target
//     device as the server writes it (`{type, payload}`); nobody else, no
//     answer to the sender;
//   * a payload naming another sender, another house, no sender, a target
//     that is no member, the sender itself, or a reader-list channel the
//     target may not read: dropped; over the 8 KiB body cap: dropped;
//   * a `space_sync_request` reaches the founder's lines as the server writes
//     it, the asker always the sending line (a named requester is ignored);
//   * no founder line open: the node answers the ask itself;
//   * the minute's caps (600 keys, 30 asks) per device;
//   * a room frame or a house sync is not taken here.
//
// Run: `node daemon/house-keys-line.smoke.mjs`.

import { startHouseLineServer, isHouseDevice } from './house-line-server.js';
import { createHouseKeysLine, KEYS_PER_MIN, SYNC_ASKS_PER_MIN, KEY_MAX_BYTES } from './house-keys-line.js';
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

const SPACE = 'space-keys-line';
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
  content: { channels: [] },
};
// The reader list of one channel: only anna reads `closed`.
const readers = new Map([['closed', new Set([hex(anna.id)])]]);

let t = 1_000_000;
let keys = null;
const answered = [];
const others = [];
const srv = startHouseLineServer({
  port: 0, host: '127.0.0.1', spaceId: SPACE, nodeId: 'node-keys',
  houseState: () => state, anchor: () => founder.id,
  onFrame: (id, msg, line, text) => { if (keys.onFrame(id, msg, line, text)) return; others.push(msg?.type); },
});
keys = createHouseKeysLine({
  spaceId: SPACE, linesOf: (id) => srv.linesOf(id), now: () => t,
  isMember: (id) => isHouseDevice(state, founder.id, id),
  mayRead: (ch, id) => { const l = readers.get(ch); return !l || l.has(hex(id)); },
  founderSide: () => founderSideOf(state),
  answerSelf: async (id) => { answered.push(id); return { sent: true }; },
});
await new Promise((r) => srv.server.on('listening', r));
const url = `ws://127.0.0.1:${srv.server.address().port}`;

const A = await login(url, anna);
const B = await login(url, ben);
const B2 = await login(url, ben); // a second tab of the same device
const F = await login(url, founder);
const all = [A, B, B2, F];
const drainAll = () => all.forEach(drain);

const payloadOf = (who, extra = {}) => ({ sender_device_id: who.id, channel_id: 'open', space_id: SPACE, olm_message: { type: 1, body: 'sealed-' + Math.random() }, ...extra });
const share = (who, target, extra = {}, pextra = {}) => ({ type: 'space_sender_key_share', space_id: SPACE, target: target.id, payload: payloadOf(who, pextra), ...extra });

// ── the key hand-over ────────────────────────────────────────────────────────
const s1 = share(anna, ben);
A.send(s1);
await quiet();
const got = B.inbox.find((m) => m.type === 'space_sender_key_share');
check(!!got && JSON.stringify(got.payload) === JSON.stringify(s1.payload) && Object.keys(got).join() === 'type,payload', 'the key reaches the target as the server writes it ({type, payload}, unchanged)');
check(B2.inbox.some((m) => m.type === 'space_sender_key_share'), 'every line of the target device gets it (a second tab too)');
check(!F.inbox.length && !A.inbox.length, 'nobody else gets it, and the sender gets no answer');
drainAll();

// ── the key gates ────────────────────────────────────────────────────────────
A.send(share(anna, ben, {}, { sender_device_id: founder.id }));
A.send(share(anna, ben, {}, { sender_device_id: undefined }));
await quiet();
check(!B.inbox.length, 'a key naming another sender, or none, is dropped');
A.send(share(anna, ben, { space_id: 'another-house' }));
A.send(share(anna, ben, {}, { space_id: 'another-house' }));
A.send(share(anna, ben, { target: '' }));
A.send({ type: 'space_sender_key_share', space_id: SPACE, target: ben.id, payload: 'x' });
await quiet();
check(!B.inbox.length, 'another house (frame or payload), no target or no payload object: dropped');
A.send(share(anna, stranger));
await quiet();
check(all.every((l) => !l.inbox.length), 'a target that is no member gets nothing, nobody else either');
A.send(share(anna, anna));
await quiet();
check(!A.inbox.length, 'a key to oneself is dropped');
F.send(share(founder, ben, {}, { channel_id: 'closed' }));
await quiet();
check(!B.inbox.length, 'a key for a channel the target may not read is dropped');
F.send(share(founder, anna, {}, { channel_id: 'closed' }));
await quiet();
check(A.inbox.length === 1, 'a reader of that channel gets its key');
drainAll();
const big = share(anna, ben);
big.payload.pad = 'x'.repeat(KEY_MAX_BYTES + 1024);
A.send(big);
await quiet();
check(!B.inbox.length, 'over the server\'s 8 KiB body cap: dropped');

keys.resetRate();
for (let i = 0; i < KEYS_PER_MIN + 5; i++) F.send(share(founder, anna));
await quiet(800);
check(A.inbox.length === KEYS_PER_MIN, `at most ${KEYS_PER_MIN} keys a minute from one device`);
drainAll();
t += 61_000;

// ── the sync ask ─────────────────────────────────────────────────────────────
A.send({ type: 'space_sync_request', space_id: SPACE, requester_id: ben.id });
await quiet();
const askGot = F.inbox.find((m) => m.type === 'space_sync_request');
check(!!askGot && askGot.requester_id === anna.id && askGot.space_id === SPACE && Object.keys(askGot).length === 3, 'the ask reaches the founder as the server writes it, the asker being the sending line (not who the frame names)');
check(!B.inbox.length && !A.inbox.length && answered.length === 0, 'nobody else gets it, and the node does not answer while a founder line is open');
drainAll();
A.send({ type: 'space_sync_request', space_id: 'another-house' });
await quiet();
check(!F.inbox.length && answered.length === 0, 'an ask for another house is dropped');
for (let i = 0; i < SYNC_ASKS_PER_MIN + 3; i++) B.send({ type: 'space_sync_request', space_id: SPACE });
await quiet(400);
check(F.inbox.length === SYNC_ASKS_PER_MIN, `at most ${SYNC_ASKS_PER_MIN} asks a minute from one device`);
drainAll();
F.ws.close();
await quiet(300);
A.send({ type: 'space_sync_request', space_id: SPACE });
await quiet();
check(answered.length === 1 && answered[0] === anna.id, 'no founder line open: the node answers the asker itself');

// ── not ours ─────────────────────────────────────────────────────────────────
A.send({ type: 'space_sync', space_id: SPACE, target: ben.id, enc: {} });
A.send({ type: 'room_join', room: `space-meta:${SPACE}` });
await quiet();
check(others.includes('space_sync') && others.includes('room_join'), 'a house sync or a room frame is not taken here');

// ── a member gone ────────────────────────────────────────────────────────────
state = { ...state, members: state.members.filter((m) => m.deviceId !== ben.id) };
srv.setHouseState(state);
await quiet(300);
drainAll();
A.send(share(anna, ben));
await quiet();
check(!B.inbox.some((m) => m.type === 'space_sender_key_share') && !B2.inbox.some((m) => m.type === 'space_sender_key_share'), 'a member gone gets no key over the node');

for (const l of all) try { l.ws.close(); } catch {}
await srv.close();
console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
