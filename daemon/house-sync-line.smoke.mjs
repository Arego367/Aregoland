// 5643a — the house sync on the node's line (house-sync-line.js, card 6.73).
//
// A real line door (house-line-server.js) with the house sync hung on it,
// real member logins (`auth_v: 3`):
//   * a `space_sync` frame reaches every line of the device it names — both
//     lines of a two-tab device —, as the server's `space_sync_enc` frame;
//     nobody else, not the sender, no answer to the sender;
//   * an envelope that names another sender than the sending line is dropped;
//   * another house, a missing target or a missing envelope is dropped;
//   * the notice / report marks pass on a small envelope only;
//   * more than 600 frames a minute from one device are dropped;
//   * a frame over the server's 1 MiB body cap is dropped;
//   * a target with no line (a non-member) gets nothing; a member gone loses
//     its line with the next house state (the line server);
//   * a room frame still goes to the rooms, not here;
//   * 5686b: a member under the house's posting block gets no envelope
//     through — but a small report passes, and only as a report; a call
//     block does not stop the sync; the block runs out at its time.
//
// Run: `node daemon/house-sync-line.smoke.mjs`.

import { startHouseLineServer, isHouseDevice } from './house-line-server.js';
import { createHouseRooms } from './house-rooms.js';
import { createHouseSyncLine, SYNC_PER_MIN, REPORT_MAX_BYTES } from './house-sync-line.js';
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

const SPACE = 'space-sync-line';
const founder = await makeIdentity();
const anna = await makeIdentity();
const ben = await makeIdentity();
const stranger = await makeIdentity();

let state = {
  founderId: founder.id,
  members: [
    { deviceId: founder.id, roles: ['founder'] },
    { deviceId: anna.id, roles: ['member'] },
    { deviceId: ben.id, roles: ['member'] },
  ],
  content: { channels: [] },
};

const rooms = createHouseRooms({ spaceId: SPACE, computeRestrictedChannelAcls, isMember: (id) => isHouseDevice(state, founder.id, id) });
rooms.setHouseState(state);
let t = 1_000_000;
let sync = null;
const srv = startHouseLineServer({
  port: 0, host: '127.0.0.1', spaceId: SPACE, nodeId: 'node-sync',
  houseState: () => state, anchor: () => founder.id,
  onFrame: (id, msg, line, text) => { if (sync.onFrame(id, msg, line, text)) return; rooms.onFrame(id, msg, line, text); },
  onClose: (line) => rooms.onClose(line),
});
const blocks = createHouseBlocks({ db: new Database(':memory:'), spaceId: SPACE, now: () => t });
sync = createHouseSyncLine({ spaceId: SPACE, linesOf: (id) => srv.linesOf(id), blockOf: (id, scope) => blocks.find(id, scope), now: () => t });
await new Promise((r) => srv.server.on('listening', r));
const url = `ws://127.0.0.1:${srv.server.address().port}`;

const A = await login(url, anna);
const B = await login(url, ben);
const B2 = await login(url, ben); // a second tab of the same device
const F = await login(url, founder);
const all = [A, B, B2, F];
const drainAll = () => all.forEach(drain);

const envOf = (who, extra = {}) => ({ v: 1, sender_device_id: who.id, olm_message: { type: 1, body: 'sealed-' + Math.random() }, ...extra });
const frame = (who, target, extra = {}) => ({ type: 'space_sync', space_id: SPACE, target: target.id, enc: envOf(who), ...extra });

// ── hand-over ────────────────────────────────────────────────────────────────
const f1 = frame(anna, ben);
A.send(f1);
await quiet();
const got = B.inbox.find((m) => m.type === 'space_sync_enc');
check(!!got && got.space_id === SPACE && JSON.stringify(got.enc) === JSON.stringify(f1.enc), 'the envelope reaches the target as the server writes it (space_sync_enc, the house, the envelope unchanged)');
check(B2.inbox.some((m) => m.type === 'space_sync_enc'), 'every line of the target device gets it (a second tab too)');
check(!('target' in got) && got.notice === undefined && got.report === undefined, 'no target name and no mark travel on');
check(!F.inbox.length && !A.inbox.length, 'nobody else gets it, and the sender gets no answer');
drainAll();

check(srv.linesOf(ben.id.replace(/^AC-/, '').replace(/-/g, '').toLowerCase()).length === 2, 'the target is found by its bare hex as well');

// ── the gates ────────────────────────────────────────────────────────────────
A.send({ ...frame(anna, ben), enc: envOf(founder) });
await quiet();
check(!B.inbox.length, 'an envelope naming another sender than the sending line is dropped');
A.send({ ...frame(anna, ben), enc: { olm_message: 'x' } });
await quiet();
check(!B.inbox.length, 'an envelope naming no sender is dropped');
A.send({ ...frame(anna, ben), space_id: 'another-house' });
A.send({ ...frame(anna, ben), target: '' });
A.send({ type: 'space_sync', space_id: SPACE, target: ben.id });
A.send({ ...frame(anna, ben), enc: 'not-an-object' });
await quiet();
check(!B.inbox.length, 'another house, no target or no envelope object: dropped');
A.send(frame(anna, stranger));
await quiet();
check(all.every((l) => !l.inbox.length), 'a target without a line here (no member) gets nothing, nobody else either');

A.send(frame(anna, ben, { notice: true }));
await quiet();
check(B.inbox[0]?.notice === true, 'a small envelope keeps its notice mark');
drainAll();
A.send(frame(anna, ben, { report: true }));
await quiet();
check(B.inbox[0]?.report === true, 'a small envelope keeps its report mark');
drainAll();
const big = frame(anna, ben, { report: true });
big.enc.pad = 'x'.repeat(REPORT_MAX_BYTES + 10);
A.send(big);
await quiet();
check(B.inbox[0]?.type === 'space_sync_enc' && B.inbox[0]?.report === undefined, 'a big envelope loses the report mark and goes on unmarked');
drainAll();
const huge = frame(anna, ben);
huge.enc.pad = 'x'.repeat(1_048_576 + 2048);
A.send(huge);
await quiet(400);
check(!B.inbox.length, 'over the server\'s 1 MiB body cap: dropped');

// ── the minute's cap ─────────────────────────────────────────────────────────
sync.resetRate();
for (let i = 0; i < SYNC_PER_MIN + 5; i++) F.send(frame(founder, anna));
await quiet(800);
check(A.inbox.filter((m) => m.type === 'space_sync_enc').length === SYNC_PER_MIN, `at most ${SYNC_PER_MIN} frames a minute from one device`);
drain(A);
B.send(frame(ben, anna));
await quiet();
check(A.inbox.length === 1, 'another device has its own count');
drain(A);
t += 61_000;
F.send(frame(founder, anna));
await quiet();
check(A.inbox.length === 1, 'a minute later the device sends again');
drainAll();

// ── 5686b: the posting block ─────────────────────────────────────────────────
sync.resetRate();
const blockList = (list) => blocks.take({ type: 'node_soft_blocks', space_id: SPACE, blocks: list });
const until = (ms) => new Date(t + ms).toISOString();
blockList([{ device_id: anna.id, scope: 'space-post', expires_at: until(3_600_000), reason_sealed: null }]);
A.send(frame(anna, ben));
A.send(frame(anna, ben, { notice: true }));
await quiet();
check(!B.inbox.length && !B2.inbox.length, 'a blocked member\'s envelope (and its notice) goes nowhere');
check(!A.inbox.length, 'the blocked sender hears nothing from the node');
A.send(frame(anna, ben, { report: true }));
await quiet();
check(B.inbox.length === 1 && B.inbox[0]?.report === true, 'a blocked member\'s small report passes, marked as a report (2961ax)');
drainAll();
A.send(frame(anna, ben, { report: true, notice: true }));
await quiet();
check(B.inbox[0]?.report === true && B.inbox[0]?.notice === undefined, 'a blocked member\'s report goes on as a report only, never as a notice');
drainAll();
const bigReport = frame(anna, ben, { report: true });
bigReport.enc.pad = 'x'.repeat(REPORT_MAX_BYTES + 10);
A.send(bigReport);
await quiet();
check(!B.inbox.length, 'a blocked member\'s big "report" is no report: dropped');
B.send(frame(ben, anna));
await quiet();
check(A.inbox.length === 1, 'a member without a block still sends to the blocked one');
drainAll();
blockList([{ device_id: anna.id, scope: 'space-call', expires_at: until(3_600_000) }]);
A.send(frame(anna, ben));
await quiet();
check(B.inbox.length === 1, 'a call block does not stop the house sync');
drainAll();
blockList([{ device_id: anna.id, scope: 'space-post', expires_at: until(60_000) }]);
t += 61_000;
A.send(frame(anna, ben));
await quiet();
check(B.inbox.length === 1, 'a run-out block stops nothing');
drainAll();
blockList([{ device_id: anna.id, scope: 'space-post', expires_at: until(3_600_000) }]);
blockList([]);
A.send(frame(anna, ben));
await quiet();
check(B.inbox.length === 1, 'a lifted block (the next list without it) stops nothing');
drainAll();

// ── a room frame is not a sync ───────────────────────────────────────────────
const meta = `space-meta:${SPACE}`;
A.send({ type: 'room_join', room: meta });
B.send({ type: 'room_join', room: meta });
await quiet();
drainAll();
const probe = JSON.stringify({ type: 'space-version-probe', spaceId: SPACE, version: 1, room: meta });
A.ws.send(probe);
await quiet();
check(B.raw.includes(probe), 'a room frame still goes to the room');

// ── a member gone ────────────────────────────────────────────────────────────
state = { ...state, members: state.members.filter((m) => m.deviceId !== ben.id) };
srv.setHouseState(state);
await quiet(300);
A.send(frame(anna, ben));
await quiet();
check(!B.inbox.some((m) => m.type === 'space_sync_enc') && !B2.inbox.some((m) => m.type === 'space_sync_enc'), 'a member gone gets no envelope over the node');

for (const l of all) try { l.ws.close(); } catch {}
await srv.close();
console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
