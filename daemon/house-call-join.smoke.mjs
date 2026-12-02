// 5658a — the house call itself on the node's line (house-call-line.js join,
// card 6.25/6.73).
//
// A real line door with the call line hung on it, real member logins, and the
// node's real call roster (handlers.js, fed with the server's frames):
//   * a member's join opens the call: `space_call_joined` to the joining line
//     only, the first joiner the fall-back moderator, the moderator set the
//     house's list (founder, admin, moderateCalls) — never what a frame says;
//   * the next joiner: its joined names everyone, the others hear
//     `space_call_participant_joined`; it can signal at once;
//   * the same line again: `already_joined`; another line of the device takes
//     the seat over and nobody hears a new join;
//   * `call_full` at the mesh cap, and below it at the device's child cap —
//     5715: only from a cap ticket our server signed (admission key), never a
//     bare `cap`: a valid cap counts, a valid no-cap leaves the mesh, a
//     missing, forged, run-out or other device's ticket is the strictest 2;
//   * a device the server seated and one only the node seated are one call:
//     the joiner hears a participant_joined for each node-only seat;
//   * a moderator's leave says the hand-over (the node knows the list); a
//     line that closes ends its seat and the others hear it — unless the
//     server still seats the device;
//   * not a member: no line at all; another house's join: nothing;
//   * 5686c: a member under the house's call block (the server's list,
//     `node_soft_blocks` through the node's handlers) gets no seat and hears
//     `space_call_error` `soft_blocked` as from the server; a posting block
//     or another house's list stops no join.
//
// Run: `node daemon/house-call-join.smoke.mjs`.

import { rmSync, mkdirSync } from 'node:fs';
import { startHouseLineServer, isHouseDevice } from './house-line-server.js';
import { createHouseCallLine, MESH_CAP } from './house-call-line.js';
import { capTicketCanonical } from './admission.js';
import { computeCallModeratorAcl } from './house-lists.js';
import { openDaemonStore } from './store.js';
import { createHandlers } from './handlers.js';
import { createHouseBlocks } from './house-blocks.js';
import Database from 'better-sqlite3';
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
  // Every join carries the device's ticket (no child cap) unless a case says otherwise.
  line.join = async (extra = {}) => line.send(join({ capTicket: await capTicket(who), ...extra }));
  return line;
}
const quiet = (ms = 150) => new Promise((r) => setTimeout(r, ms));

const SPACE = 'space-call-join';

// 5715: the server's ticket key, a test one handed to the node as its pinned list.
const capKey = await subtle.generateKey(ALGO, true, ['sign', 'verify']);
const capJwk = await subtle.exportKey('jwk', capKey.publicKey);
const otherKey = await subtle.generateKey(ALGO, true, ['sign', 'verify']);
/** A ticket as signaling-server/call-cap-ticket.js signs it. */
async function capTicket(who, { cap = null, exp = t + 6 * 3_600_000, device_id = who.id, key = capKey } = {}) {
  const sig = await subtle.sign(SIGN, key.privateKey, new TextEncoder().encode(capTicketCanonical({ device_id, cap, exp })));
  return { v: 1, device_id, cap, exp, signature: b64(sig) };
}
const founder = await makeIdentity();
const anna = await makeIdentity();
const ben = await makeIdentity();
const carl = await makeIdentity();
const crowd = [];
for (let i = 0; i < MESH_CAP; i++) crowd.push(await makeIdentity());
const stranger = await makeIdentity();

const state = {
  founderId: founder.id,
  members: [
    { deviceId: founder.id, roles: ['founder'] },
    { deviceId: anna.id, roles: ['member'] },
    { deviceId: ben.id, roles: ['admin'] },
    { deviceId: carl.id, roles: ['member'] },
    ...crowd.map((c) => ({ deviceId: c.id, roles: ['member'] })),
  ],
  customRoles: [],
  content: { channels: [] },
};
const hex = (id) => String(id).replace(/^AC-/i, '').replace(/-/g, '').toLowerCase();
const mods = new Set(computeCallModeratorAcl(state.members, state.customRoles).reader_ids.map(hex));

const DATA_DIR = smokeDbPath('daemon-house-call-join-smoke');
try { rmSync(DATA_DIR, { recursive: true, force: true }); } catch {}
mkdirSync(DATA_DIR, { recursive: true });
let t = 1_000_000;
const houseBlocks = createHouseBlocks({ db: new Database(':memory:'), spaceId: SPACE, now: () => t });
const handlers = createHandlers({ store: openDaemonStore(DATA_DIR), storage: null, log: () => {}, spaceId: SPACE, houseBlocks });

let calls = null;
const srv = startHouseLineServer({
  port: 0, host: '127.0.0.1', spaceId: SPACE, nodeId: 'node-join',
  houseState: () => state, anchor: () => founder.id,
  onFrame: (id, msg, line, text) => { calls.onFrame(id, msg, line, text); },
  onClose: (line) => calls.onClose(line),
});
calls = createHouseCallLine({
  spaceId: SPACE, linesOf: (id) => srv.linesOf(id), now: () => t,
  callRoster: (id) => handlers.callRoster(id),
  note: (frame) => handlers.dispatch(frame, () => {}),
  isMember: (id) => isHouseDevice(state, founder.id, id),
  mayModerate: (id) => mods.has(hex(id)),
  blockOf: (id, scope) => houseBlocks.find(id, scope),
  capKeys: [{ kty: capJwk.kty, crv: capJwk.crv, x: capJwk.x, y: capJwk.y }],
});
await new Promise((r) => srv.server.on('listening', r));
const doorUrl = `ws://127.0.0.1:${srv.server.address().port}`;

const join = (extra = {}) => ({ type: 'space_call_join', spaceId: SPACE, ...extra });
const of = (line, type) => line.inbox.filter((m) => m.type === type);

// ── not a member ────────────────────────────────────────────────────────────
{
  const s = await open(doorUrl);
  s.send({ type: 'auth_challenge_request' });
  const ch = await s.next();
  s.send(await authFrame(stranger, ch?.nonce));
  const a = await s.next();
  check(a?.type === 'auth_error' || (await s.closedSoon()) !== null, 'a device of no member gets no line, so no seat');
  s.ws.close();
}

const A = await login(doorUrl, anna);
const B = await login(doorUrl, ben);
const C = await login(doorUrl, carl);
const F = await login(doorUrl, founder);

// ── another house, then the first join ──────────────────────────────────────
A.send(join({ spaceId: 'other-house' }));
await quiet();
check(!A.inbox.length && calls.seats().length === 0, 'a join for another house: nothing');

await A.join();
const aj = await A.next();
check(aj?.type === 'space_call_joined' && aj.spaceId === SPACE && JSON.stringify(aj.participants) === JSON.stringify([anna.id])
  && aj.moderatorId === anna.id && Array.isArray(aj.moderatorIds) && aj.moderatorIds.length === 0 && aj.mode === 'mesh'
  && aj.startTime === t && aj.sfuAvailable === false, 'the first join opens the call: joined to the joiner, first joiner the fall-back moderator, no moderator set beyond the house list');
await quiet();
check(!B.inbox.length && !C.inbox.length && !F.inbox.length, 'nobody else hears a call with one seat');

// ── the next joiners ───────────────────────────────────────────────────────
await B.join({ moderatorIds: [carl.id] });
const bj = await B.next();
check(bj?.type === 'space_call_joined' && bj.participants.length === 2 && bj.participants.includes(anna.id)
  && JSON.stringify(bj.moderatorIds) === JSON.stringify([ben.id]), 'the second joiner hears everyone; the moderators are the house list\'s, not what a frame says');
const ap = await A.next();
check(ap?.type === 'space_call_participant_joined' && ap.deviceId === ben.id && ap.participantCount === 2
  && JSON.stringify(ap.moderatorIds) === JSON.stringify([ben.id]), 'the others hear participant_joined with the moderator set');
await quiet();
const bExtra = of(B, 'space_call_participant_joined').map((m) => m.deviceId);
check(JSON.stringify(bExtra) === JSON.stringify([anna.id]), 'the joiner hears a participant_joined for the node-only seat before it, never for itself');
B.inbox.length = 0;

A.send({ type: 'space_call_sdp', spaceId: SPACE, targetId: ben.id, sealedSdp: { v: 1, ct: 'x' }, sdpType: 'offer' });
const sd = await B.next();
check(sd?.type === 'space_call_sdp' && sd.fromId === anna.id, 'a node-seated device signals at once');

// ── the same line again / another line of the device ───────────────────────
await A.join();
const dup = await A.next();
check(dup?.type === 'space_call_error' && dup.error === 'already_joined', 'the same line joins twice: already_joined');
const A2 = await login(doorUrl, anna);
await A2.join();
const a2j = await A2.next();
check(a2j?.type === 'space_call_joined' && a2j.participants.length === 2, 'another line of the device takes the seat over');
await quiet();
check(!of(B, 'space_call_participant_joined').length, 'a seat taken over is no new join for the others');
A.ws.close();
await quiet(200);
check(!of(B, 'space_call_participant_left').length && calls.seats().some((s) => hex(s) === hex(anna.id)), 'the old line closing ends nothing: the seat moved');

// ── the server's seat beside the node's ────────────────────────────────────
await handlers.dispatch({ type: 'space_call_joined', spaceId: SPACE, participants: [founder.id], moderatorId: founder.id, moderatorIds: [founder.id], guestIds: [], startTime: 5, mode: 'mesh', sfuAvailable: false });
B.inbox.length = 0; A2.inbox.length = 0;
await C.join();
const cj = await C.next();
check(cj?.type === 'space_call_joined' && cj.participants.length === 4 && cj.participants[0] === founder.id
  && JSON.stringify([...cj.moderatorIds].sort()) === JSON.stringify([founder.id, ben.id].sort()) && cj.startTime === 5, 'one call: the server\'s seats and the node\'s, the server\'s start');
await quiet();
const cExtra = of(C, 'space_call_participant_joined').map((m) => m.deviceId).sort();
check(JSON.stringify(cExtra) === JSON.stringify([anna.id, ben.id].sort()), 'the joiner hears a participant_joined for each seat only the node knows');
check(of(F, 'space_call_participant_joined').some((m) => m.deviceId === carl.id) && of(B, 'space_call_participant_joined').some((m) => m.deviceId === carl.id), 'the others (server-seated too) hear the new joiner');

// ── a moderator's leave: the hand-over ─────────────────────────────────────
[A2, B, C, F].forEach((l) => { l.inbox.length = 0; });
B.send({ type: 'space_call_leave', spaceId: SPACE });
await quiet();
const bl = of(C, 'space_call_participant_left')[0];
check(!!bl && bl.deviceId === ben.id && JSON.stringify(bl.moderatorIds) === JSON.stringify([founder.id]) && bl.participantCount === 3,
  'a moderator\'s leave is said with the hand-over (the node knows the list)');
check(!calls.seats().some((s) => hex(s) === hex(ben.id)), 'the leave ends the node\'s seat');

// ── a line that closes ─────────────────────────────────────────────────────
[A2, C, F].forEach((l) => { l.inbox.length = 0; });
C.ws.close();
await quiet(200);
check(of(A2, 'space_call_participant_left').some((m) => m.deviceId === carl.id), 'a node-seated line that closes: the others hear the leave');
F.ws.close();
await quiet(200);
check(!of(A2, 'space_call_participant_left').some((m) => m.deviceId === founder.id), 'a device the server seats is not said to have left by the node when a line of it closes');

// ── 5686c: the call block ─────────────────────────────────────────────────
{
  const C2 = await login(doorUrl, carl);
  const blockList = (blocks, space_id = SPACE) => handlers.dispatch({ type: 'node_soft_blocks', space_id, blocks });
  await blockList([{ device_id: carl.id, scope: 'space-call', expires_at: new Date(t + 3_600_000).toISOString(), reason_sealed: 'enc:pw1:why' }]);
  A2.inbox.length = 0;
  await C2.join();
  const cb = await C2.next();
  check(cb?.type === 'space_call_error' && cb.error === 'soft_blocked' && cb.spaceId === SPACE && cb.space_id === SPACE
    && cb.scope === 'space-call' && cb.scope_target === SPACE && cb.reason === '' && cb.reason_sealed === 'enc:pw1:why' && !!cb.expires_at,
    'a call-blocked member hears soft_blocked as from the server (scope, house, until, sealed reason)');
  await quiet();
  check(!calls.seats().some((x) => hex(x) === hex(carl.id)) && !of(A2, 'space_call_participant_joined').some((m) => m.deviceId === carl.id),
    'a call-blocked member gets no seat and nobody hears a join');
  await blockList([], 'other-house');
  await C2.join();
  check((await C2.next())?.error === 'soft_blocked', 'another house\'s list changes nothing');
  await blockList([{ device_id: carl.id, scope: 'space-post', expires_at: new Date(t + 3_600_000).toISOString() }]);
  await C2.join();
  const cj2 = await C2.next();
  check(cj2?.type === 'space_call_joined', 'a posting block (the next list) stops no join');
  C2.send({ type: 'space_call_leave', spaceId: SPACE });
  await quiet();
  await blockList([]);
  C2.ws.close();
  await quiet(200);
}

// ── the cap ────────────────────────────────────────────────────────────────
const crowdLines = [];
for (const c of crowd) crowdLines.push(await login(doorUrl, c));
// In the call: founder (server), anna (node). Fill up to the mesh cap.
let full = null;
for (const l of crowdLines) {
  await l.join();
  const r = await l.next();
  if (r?.type === 'space_call_error') { full = r; break; }
}
check(full?.error === 'call_full' && full.cap === MESH_CAP, `call_full at the mesh cap (${MESH_CAP})`);
check(calls.seats().length + 1 === MESH_CAP, 'the full call holds exactly the cap');

// 5715: the child cap comes from the server's ticket alone. One seat is freed: MESH_CAP - 1 seated.
crowdLines[0].send({ type: 'space_call_leave', spaceId: SPACE });
await quiet();
check(calls.seats().length + 1 === MESH_CAP - 1, 'one seat free below the mesh cap');
const D = await login(doorUrl, ben);
const capOf = async (label, extra, want) => {
  D.inbox.length = 0;
  D.send(join(extra));
  const r = await D.next();
  const got = r?.type === 'space_call_error' ? r.cap : r?.type;
  check(got === want, `${label} (${JSON.stringify(got)})`);
  if (r?.type === 'space_call_joined') { D.send({ type: 'space_call_leave', spaceId: SPACE }); await quiet(); }
};
await capOf('a valid ticket with cap 3: call_full at 3', { capTicket: await capTicket(ben, { cap: 3 }) }, 3);
await capOf('a valid ticket without cap: the mesh holds a seat for it', { capTicket: await capTicket(ben) }, 'space_call_joined');
await capOf('a valid ticket with a cap at the mesh lowers nothing', { capTicket: await capTicket(ben, { cap: MESH_CAP }) }, 'space_call_joined');
await capOf('no ticket: the strictest cap 2', {}, 2);
await capOf('a bare cap the device says itself counts for nothing: 2', { cap: 7 }, 2);
const good = await capTicket(ben);
await capOf('a forged ticket (other key): 2', { capTicket: await capTicket(ben, { key: otherKey }) }, 2);
await capOf('a ticket whose cap was changed after signing: 2', { capTicket: { ...(await capTicket(ben, { cap: 3 })), cap: null } }, 2);
await capOf('a run-out ticket: 2', { capTicket: await capTicket(ben, { exp: t }) }, 2);
await capOf('a stretched ticket (exp changed after signing): 2', { capTicket: { ...good, exp: good.exp + 1 } }, 2);
await capOf('another device\'s ticket: 2', { capTicket: await capTicket(anna) }, 2);
await capOf('an admission signature passed off as a cap ticket: 2', { capTicket: { ...good, signature: b64(await subtle.sign(SIGN, capKey.privateKey,
  new TextEncoder().encode(['space-admission', SPACE, ben.id, good.exp].join('|')))) } }, 2);
await capOf('a ticket with cap 1 (no real cap): 2', { capTicket: await capTicket(ben, { cap: 1 }) }, 2);

for (const l of [A2, D, ...crowdLines]) l.ws.close();
await srv.close?.();
srv.server.close();
try { rmSync(DATA_DIR, { recursive: true, force: true }); } catch {}
console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
