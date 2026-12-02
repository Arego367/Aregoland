// 5657a — the house call's signals on the node's line (house-call-line.js,
// card 6.73).
//
// A real line door (house-line-server.js) with the call line hung on it, real
// member logins (`auth_v: 3`), and the node's real call roster (handlers.js,
// fed with the server's call frames as the server hands them to every node):
//   * a sealed SDP / ICE frame reaches every line of the target as the server
//     writes it, `fromId` always the sending line; nobody else, no answer;
//   * a plain one (no sealed object), a wrong SDP kind, another house, a
//     sender or target not in the call, a frame to oneself, an oversized one:
//     dropped; with no call running nothing passes;
//   * a leave reaches the others as the server's participant_left (moderator
//     set and guests as the server named them, the leaver taken out) and the
//     node's roster follows; a moderator's leave and one that leaves only
//     guests are the server's alone;
//   * mute and kick only from the call's moderator set, to a seated target:
//     the target gets muted_by_moderator / kicked, a kick tells the others;
//   * the minute's caps per device;
//   * a frame that is no call frame is not taken here.
//
// Run: `node daemon/house-call-line.smoke.mjs`.

import { rmSync, mkdirSync } from 'node:fs';
import { startHouseLineServer } from './house-line-server.js';
import { createHouseCallLine, SIGNALS_PER_MIN, MODERATION_PER_MIN, SIGNAL_MAX_BYTES } from './house-call-line.js';
import { openDaemonStore } from './store.js';
import { createHandlers } from './handlers.js';
import { smokeDbPath } from '../signaling-server/test-db.mjs';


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

const SPACE = 'space-call-line';
const founder = await makeIdentity();
const anna = await makeIdentity();
const ben = await makeIdentity();
const carl = await makeIdentity();
const guest = 'AC-0000-0000-0000-0000-0000-0001'; // a guest seat: in the call, no line

const state = {
  founderId: founder.id,
  members: [
    { deviceId: founder.id, roles: ['founder'] },
    { deviceId: anna.id, roles: ['member'] },
    { deviceId: ben.id, roles: ['member'] },
    { deviceId: carl.id, roles: ['member'] },
  ],
  content: { channels: [] },
};

const DATA_DIR = smokeDbPath('daemon-house-call-line-smoke');
try { rmSync(DATA_DIR, { recursive: true, force: true }); } catch {}
mkdirSync(DATA_DIR, { recursive: true });
const handlers = createHandlers({ store: openDaemonStore(DATA_DIR), storage: null, log: () => {}, spaceId: SPACE });

let t = 1_000_000;
let calls = null;
const others = [];
const srv = startHouseLineServer({
  port: 0, host: '127.0.0.1', spaceId: SPACE, nodeId: 'node-call',
  houseState: () => state, anchor: () => founder.id,
  onFrame: (id, msg, line, text) => { if (calls.onFrame(id, msg, line, text)) return; others.push(msg?.type); },
});
calls = createHouseCallLine({
  spaceId: SPACE, linesOf: (id) => srv.linesOf(id), now: () => t,
  callRoster: (id) => handlers.callRoster(id),
  note: (frame) => handlers.dispatch(frame, () => {}),
});
await new Promise((r) => srv.server.on('listening', r));
const doorUrl = `ws://127.0.0.1:${srv.server.address().port}`;

const F = await login(doorUrl, founder);
const A = await login(doorUrl, anna);
const B = await login(doorUrl, ben);
const B2 = await login(doorUrl, ben); // a second tab of the same device
const C = await login(doorUrl, carl);
const all = [F, A, B, B2, C];
const drainAll = () => all.forEach(drain);

const sealed = () => ({ v: 1, iv: 'iv-' + Math.random(), ct: 'ct-' + Math.random() });
const sdp = (target, extra = {}) => ({ type: 'space_call_sdp', spaceId: SPACE, targetId: target.id ?? target, sealedSdp: sealed(), sdpType: 'offer', ...extra });
const ice = (target, extra = {}) => ({ type: 'space_call_ice', spaceId: SPACE, targetId: target.id ?? target, sealedCandidate: sealed(), ...extra });

// ── no call yet ──────────────────────────────────────────────────────────────
A.send(sdp(ben));
await quiet();
check(all.every((l) => !l.inbox.length), 'with no call running in the house nothing passes');

// The server's frames, as every node of the house gets them (Aufgabe 25).
await handlers.dispatch({ type: 'space_call_joined', spaceId: SPACE, participants: [founder.id, anna.id, ben.id], moderatorId: founder.id, moderatorIds: [founder.id], guestIds: [], mode: 'mesh' });
await handlers.dispatch({ type: 'space_call_participant_joined', spaceId: SPACE, deviceId: guest, participantCount: 4, moderatorIds: [founder.id], guestIds: [guest], mode: 'mesh' });
const r0 = handlers.callRoster(SPACE);
check(JSON.stringify(r0.moderatorIds) === JSON.stringify([founder.id]) && JSON.stringify(r0.guestIds) === JSON.stringify([guest]), 'the node\'s call roster keeps the moderator set and the guests the server named');

// ── SDP and ICE ──────────────────────────────────────────────────────────────
const s1 = sdp(ben, { fromId: founder.id });
A.send(s1);
await quiet();
const got = B.inbox.find((m) => m.type === 'space_call_sdp');
check(!!got && got.fromId === anna.id && got.targetId === ben.id && got.spaceId === SPACE && got.sdpType === 'offer'
  && JSON.stringify(got.sealedSdp) === JSON.stringify(s1.sealedSdp)
  && Object.keys(got).join() === 'type,spaceId,fromId,targetId,sealedSdp,sdpType', 'a sealed SDP reaches the target as the server writes it, from the sending line (not who the frame names)');
check(B2.inbox.some((m) => m.type === 'space_call_sdp'), 'every line of the target device gets it (a second tab too)');
check(!F.inbox.length && !A.inbox.length && !C.inbox.length, 'nobody else gets it, and the sender gets no answer');
drainAll();
const i1 = ice(anna);
B.send(i1);
await quiet();
const gotIce = A.inbox.find((m) => m.type === 'space_call_ice');
check(!!gotIce && gotIce.fromId === ben.id && JSON.stringify(gotIce.sealedCandidate) === JSON.stringify(i1.sealedCandidate)
  && Object.keys(gotIce).join() === 'type,spaceId,fromId,targetId,sealedCandidate', 'a sealed ICE candidate reaches the target as the server writes it');
drainAll();

A.send(sdp(ben, { sealedSdp: undefined, sdp: 'v=0 plain' }));
A.send(ice(ben, { sealedCandidate: 'plain' }));
A.send(sdp(ben, { sdpType: 'pranswer' }));
A.send(sdp(ben, { spaceId: 'another-house' }));
await quiet();
check(!B.inbox.length, 'a plain SDP/ICE (3887), a wrong SDP kind or another house: dropped');
C.send(sdp(ben));
A.send(sdp(carl));
A.send(sdp(anna));
await quiet();
check(all.every((l) => !l.inbox.length), 'a sender or a target not in the call, or a frame to oneself: dropped');
const big = sdp(ben);
big.sealedSdp.pad = 'x'.repeat(SIGNAL_MAX_BYTES);
A.send(big);
await quiet();
check(!B.inbox.length, 'over the signal cap: dropped');
calls.resetRate();
for (let i = 0; i < SIGNALS_PER_MIN + 5; i++) A.send(ice(ben));
await quiet(1500);
check(B.inbox.length === SIGNALS_PER_MIN, `at most ${SIGNALS_PER_MIN} signals a minute from one device`);
drainAll();
t += 61_000;

// ── mute and kick ────────────────────────────────────────────────────────────
A.send({ type: 'space_call_mute_remote', spaceId: SPACE, targetId: ben.id, track: 'audio' });
A.send({ type: 'space_call_kick', spaceId: SPACE, targetId: ben.id });
await quiet();
check(all.every((l) => !l.inbox.length), 'mute and kick from a device outside the moderator set: dropped');
F.send({ type: 'space_call_mute_remote', spaceId: SPACE, targetId: carl.id });
await quiet();
check(!C.inbox.length, 'a target not in the call is not muted');
F.send({ type: 'space_call_mute_remote', spaceId: SPACE, targetId: ben.id, track: 'video' });
await quiet();
const muted = B.inbox.find((m) => m.type === 'space_call_muted_by_moderator');
check(!!muted && muted.moderatorId === founder.id && muted.targetId === ben.id && muted.track === 'video', 'the moderator\'s mute reaches the target as the server writes it');
check(!A.inbox.length && !F.inbox.length, 'a mute goes to the target only');
check(handlers.callRoster(SPACE).mutedBy?.[ben.id] === 'video', 'the node\'s roster notes the mute');
drainAll();

// ── leave ────────────────────────────────────────────────────────────────────
// carl joins (server frame), then leaves over the line.
await handlers.dispatch({ type: 'space_call_participant_joined', spaceId: SPACE, deviceId: carl.id, participantCount: 5, moderatorIds: [founder.id], guestIds: [guest], mode: 'mesh' });
C.send({ type: 'space_call_leave', spaceId: SPACE });
await quiet();
const left = A.inbox.find((m) => m.type === 'space_call_participant_left');
check(!!left && left.deviceId === carl.id && left.participantCount === 4 && JSON.stringify(left.moderatorIds) === JSON.stringify([founder.id])
  && JSON.stringify(left.guestIds) === JSON.stringify([guest]) && left.mode === 'mesh' && !('reason' in left), 'a leave reaches the others as the server\'s participant_left');
check(B.inbox.some((m) => m.type === 'space_call_participant_left') && F.inbox.some((m) => m.type === 'space_call_participant_left') && !C.inbox.length, 'every other participant gets it, the leaver none');
await quiet(50);
check(!handlers.callRoster(SPACE).participants.includes(carl.id), 'the node\'s roster follows the leave it handed on');
drainAll();
F.send({ type: 'space_call_leave', spaceId: SPACE });
await quiet();
check(all.every((l) => !l.inbox.length), 'a moderator\'s leave is the server\'s alone (its hand-over)');

// ── kick ─────────────────────────────────────────────────────────────────────
F.send({ type: 'space_call_kick', spaceId: SPACE, targetId: founder.id });
await quiet();
check(all.every((l) => !l.inbox.length), 'a moderator does not kick himself here');
F.send({ type: 'space_call_kick', spaceId: SPACE, targetId: ben.id });
await quiet();
const kicked = B.inbox.find((m) => m.type === 'space_call_kicked');
check(!!kicked && kicked.moderatorId === founder.id && kicked.targetId === ben.id && Object.keys(kicked).join() === 'type,spaceId,targetId,moderatorId', 'the kicked target gets space_call_kicked as the server writes it');
const kickLeft = A.inbox.find((m) => m.type === 'space_call_participant_left');
check(!!kickLeft && kickLeft.deviceId === ben.id && kickLeft.reason === 'kicked' && kickLeft.participantCount === 3, 'the others hear the kick as a participant_left with reason kicked');
await quiet(50);
check(!handlers.callRoster(SPACE).participants.includes(ben.id), 'the node\'s roster follows the kick');
drainAll();

// anna leaves: only the founder (moderator) and the guest stay — fine; then founder alone with guest.
await handlers.dispatch({ type: 'space_call_participant_left', spaceId: SPACE, deviceId: founder.id, participantCount: 2, moderatorId: null, moderatorIds: [], guestIds: [guest], mode: 'mesh' });
A.send({ type: 'space_call_leave', spaceId: SPACE });
await quiet();
await quiet(50);
check(all.every((l) => !l.inbox.length) && handlers.callRoster(SPACE).participants.includes(anna.id), 'a leave that leaves only guests behind is the server\'s alone (it ends the call)');

calls.resetRate();
await handlers.dispatch({ type: 'space_call_joined', spaceId: SPACE, participants: [founder.id, anna.id, ben.id, carl.id], moderatorId: founder.id, moderatorIds: [founder.id], guestIds: [], mode: 'mesh' });
for (let i = 0; i < MODERATION_PER_MIN + 5; i++) F.send({ type: 'space_call_mute_remote', spaceId: SPACE, targetId: anna.id });
await quiet(600);
check(A.inbox.filter((m) => m.type === 'space_call_muted_by_moderator').length === MODERATION_PER_MIN, `at most ${MODERATION_PER_MIN} moderator frames a minute from one device`);
drainAll();

// ── not ours ─────────────────────────────────────────────────────────────────
A.send({ type: 'room_join', room: `space-chat:${SPACE}:x` });
A.send({ type: 'space_call_reaction', spaceId: SPACE });
await quiet();
// 5659a: the question frames (space_call_qa_*) are the call line's now (house-call-questions.smoke.mjs).
check(others.includes('room_join') && others.includes('space_call_reaction'), 'a frame that is no call frame is not taken here');

for (const l of all) l.ws.close();
await srv.close?.();
srv.server.close();
try { rmSync(DATA_DIR, { recursive: true, force: true }); } catch {}
console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
