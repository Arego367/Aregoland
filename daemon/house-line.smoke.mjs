// 5523a — the house line on the node (house-line-server.js, card 6.73).
//
// A real door on a free port, real WebSocket lines (Node's built-in client,
// as the app's browser), real line-bound proofs (`auth_v: 3`) made with fresh
// P-256 keys the way the app makes them:
//   * a member logs in and is held; a ping is answered; sendTo reaches them;
//   * a proof made for another line's nonce, a wrong purpose, a stale
//     certificate, a key that is not the id's, are refused (4001);
//   * a proven stranger is turned away (4003, `not_member`);
//   * a frame before the login gets `auth_required` and nothing else;
//   * before the first house state only the founder named at login gets in;
//   * a new house state without the member closes their line;
//   * GET /house-line names the door; with a certificate it is HTTPS/WSS.
//
// Run: `node daemon/house-line.smoke.mjs`.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { get as httpsGet, request as httpsRequest } from 'node:https';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startHouseLineServer, verifyLineProof, isHouseDevice } from './house-line-server.js';
import { houseLineConfig } from './config.js';

const { subtle } = globalThis.crypto;
let ok = 0, fail = 0;
function check(cond, label) {
  if (cond) { ok++; console.log(`✓ ${label}`); } else { fail++; console.error(`✗ ${label}`); }
}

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

async function login(url, who, opts = {}) {
  const line = await open(url);
  line.send({ type: 'auth_challenge_request' });
  const ch = await line.next();
  const nonce = opts.nonce ?? ch?.nonce;
  line.send(await authFrame(who, nonce, opts));
  return { line, answer: await line.next(), challenge: ch };
}

const founder = await makeIdentity();
const member = await makeIdentity();
const memberPhone = await makeIdentity();
const stranger = await makeIdentity();

let state = null;
const anchorId = founder.id;
const frames = [];
const srv = startHouseLineServer({
  port: 0, host: '127.0.0.1', spaceId: 'space-test', nodeId: 'node-test',
  houseState: () => state, anchor: () => anchorId,
  onFrame: (id, msg) => { frames.push({ id, msg }); },
});
await new Promise((r) => srv.server.on('listening', r));
const port = srv.server.address().port;
const url = `ws://127.0.0.1:${port}`;

// ── before the first house state: the founder only ──────────────────────────
{
  const f = await login(url, founder);
  check(f.challenge?.type === 'auth_challenge' && typeof f.challenge.nonce === 'string' && f.challenge.nonce.length >= 20, 'a line asks and gets its own nonce');
  check(f.answer?.type === 'auth_ok' && f.answer.space_id === 'space-test' && f.answer.node_id === 'node-test', 'before any house state the founder named at login gets in');
  const m = await login(url, member);
  check(m.answer?.type === 'auth_error' && m.answer.error === 'not_member' && await m.line.closedSoon() === 4003, 'before any house state nobody else gets in (4003)');
  f.line.ws.close();
}

state = {
  founderId: founder.id,
  members: [
    { deviceId: founder.id, roles: ['founder'] },
    { deviceId: member.id, roles: ['member'], memberDevices: { devices: [{ deviceId: memberPhone.id }] } },
  ],
};

// ── a member logs in and is held ────────────────────────────────────────────
const m1 = await login(url, member);
check(m1.answer?.type === 'auth_ok' && m1.answer.proven === true, 'a member device with a valid line proof is let in');
const phone = await login(url, memberPhone);
check(phone.answer?.type === 'auth_ok', 'a member\'s further device (signed device list) is let in');
check(srv.devices().includes(member.id) && srv.count().lines === 2, 'the node holds both lines');
m1.line.send({ type: 'ping' });
check((await m1.line.next())?.type === 'pong', 'a ping on a proven line is answered');
m1.line.send({ type: 'house_test', x: 1 });
await new Promise((r) => setTimeout(r, 100));
check(frames.some((f) => f.id === member.id && f.msg.type === 'house_test'), 'a proven line\'s frame reaches the node with its proven id');
check(srv.sendTo(member.id, { type: 'hello' }) === 1 && (await m1.line.next())?.type === 'hello', 'the node reaches a member over the held line');
m1.line.send(await authFrame(stranger, 'x'));
await new Promise((r) => setTimeout(r, 100));
check(srv.devices().includes(member.id) && !srv.devices().includes(stranger.id), 'a second auth on a proven line changes nothing');

// ── what is refused ─────────────────────────────────────────────────────────
{
  const s = await login(url, stranger);
  check(s.answer?.type === 'auth_error' && s.answer.error === 'not_member' && await s.line.closedSoon() === 4003, 'a proven stranger is turned away (not_member, 4003)');
}
{
  const other = await open(url);
  other.send({ type: 'auth_challenge_request' });
  const foreignNonce = (await other.next()).nonce;
  const r = await login(url, member, { nonce: foreignNonce });
  check(r.answer?.type === 'auth_error' && r.answer.error === 'invalid_proof' && await r.line.closedSoon() === 4001, 'a proof bound to another line\'s nonce is refused (4001)');
  other.ws.close();
}
{
  const r = await login(url, member, { purpose: 'join' });
  check(r.answer?.error === 'invalid_proof', 'a proof made for another purpose (join) is refused');
}
{
  const r = await login(url, member, { ts: Date.now() - 8 * 24 * 60 * 60 * 1000 });
  check(r.answer?.error === 'invalid_proof', 'a session certificate older than 7 days is refused');
}
{
  const r = await login(url, member, { signer: stranger });
  check(r.answer?.error === 'invalid_proof', 'a certificate signed by a key that is not the id\'s is refused');
}
{
  const line = await open(url);
  line.send(await authFrame(member, 'never-asked'));
  const a = await line.next();
  check(a?.error === 'invalid_proof', 'an auth without asking for a nonce first is refused');
}
{
  const line = await open(url);
  line.send({ type: 'house_test' });
  const a = await line.next();
  await new Promise((r) => setTimeout(r, 100));
  check(a?.type === 'auth_error' && a.error === 'auth_required' && !frames.some((f) => f.id === undefined || f.id === null), 'a frame before the login gets auth_required and reaches nothing');
  line.ws.close();
}

// ── a member leaves the house ───────────────────────────────────────────────
state = { founderId: founder.id, members: [{ deviceId: founder.id, roles: ['founder'] }] };
srv.setHouseState(state);
check(await m1.line.closedSoon() === 4003 && await phone.line.closedSoon() === 4003, 'a new house state without the member closes their lines (4003)');
check(srv.count().lines === 0 && srv.sendTo(member.id, { type: 'x' }) === 0, 'the node holds no line of a former member');

// ── the pure checks ─────────────────────────────────────────────────────────
check(isHouseDevice(null, founder.id, founder.id.replace(/^AC-/, '').replace(/-/g, '').toLowerCase()), 'the founder anchor matches in either id spelling');
check(!isHouseDevice(null, null, founder.id), 'no state and no anchor: nobody');
check(await verifyLineProof({ ...(await authFrame(member, 'n1')), auth_v: 2 }, 'n1') === false, 'auth_v other than 3 is refused');
check(await verifyLineProof(await authFrame(member, 'n1'), 'n1') === true, 'the app\'s proof form verifies');

// ── the door answers what it is ─────────────────────────────────────────────
{
  const r = await fetch(`http://127.0.0.1:${port}/house-line`);
  const j = await r.json();
  check(r.status === 200 && j.service === 'aregoland-house-line' && j.space_id === 'space-test', 'GET /house-line names the door and its house');
  check((await fetch(`http://127.0.0.1:${port}/other`)).status === 404, 'nothing else answers');
}
await srv.close();

// ── the settings ────────────────────────────────────────────────────────────
check(houseLineConfig({}) === null, 'no HOUSE_LINE_PORT: no house line');
check(houseLineConfig({ HOUSE_LINE_PORT: '8443', HOUSE_LINE_URL: 'wss://haus.example.org:8443/' }).url === 'wss://haus.example.org:8443', 'port and wss address are read');
let threw = 0;
for (const env of [{ HOUSE_LINE_PORT: 'x' }, { HOUSE_LINE_PORT: '8443', HOUSE_LINE_TLS_CERT: '/a' }, { HOUSE_LINE_PORT: '8443', HOUSE_LINE_URL: 'https://a.b' }, { HOUSE_LINE_PORT: '8443', HOUSE_LINE_URL: 'wss://a.b/path' }]) {
  try { houseLineConfig(env); } catch { threw++; }
}
check(threw === 4, 'a bad port, a lone certificate file and an address that is no bare wss address stop the start');

// ── with a certificate: HTTPS + WSS ─────────────────────────────────────────
{
  const dir = mkdtempSync(join(tmpdir(), 'house-line-'));
  try {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-days', '1',
      '-subj', '/CN=localhost', '-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem')], { stdio: 'ignore' });
    const tlsSrv = startHouseLineServer({
      port: 0, host: '127.0.0.1', spaceId: 'space-tls', nodeId: 'node-tls',
      tls: { certFile: join(dir, 'cert.pem'), keyFile: join(dir, 'key.pem') },
      houseState: () => state, anchor: () => anchorId,
    });
    await new Promise((r) => tlsSrv.server.on('listening', r));
    const tport = tlsSrv.server.address().port;
    const ca = readFileSync(join(dir, 'cert.pem'));
    const info = await new Promise((resolve, reject) => {
      httpsGet({ host: '127.0.0.1', port: tport, path: '/house-line', ca, servername: 'localhost' }, (res) => {
        let body = ''; res.on('data', (c) => { body += c; }); res.on('end', () => resolve(JSON.parse(body)));
      }).on('error', reject);
    });
    check(info.space_id === 'space-tls', 'with a certificate the door speaks HTTPS');
    const wssAnswer = async () => {
      const sock = await new Promise((resolve, reject) => {
        const req = httpsRequest({ host: '127.0.0.1', port: tport, path: '/', ca, servername: 'localhost', headers: {
          Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': randomBytes(16).toString('base64') } });
        req.on('upgrade', (_res, socket) => resolve(socket));
        req.on('response', () => reject(new Error('no upgrade')));
        req.on('error', reject);
        req.end();
      });
      // One masked text frame, as a browser sends it.
      const payload = Buffer.from(JSON.stringify({ type: 'auth_challenge_request' }));
      const mask = randomBytes(4);
      const frame = Buffer.concat([Buffer.from([0x81, 0x80 | payload.length]), mask, Buffer.from(payload.map((b, i) => b ^ mask[i % 4]))]);
      sock.write(frame);
      const reply = await new Promise((resolve) => sock.once('data', resolve));
      sock.destroy();
      return JSON.parse(reply.subarray(2, 2 + reply[1]).toString('utf8'));
    };
    check((await wssAnswer()).type === 'auth_challenge', 'with a certificate the line is WSS and answers the login\'s first frame');
    tlsSrv.reload();
    check((await wssAnswer()).type === 'auth_challenge', 'after reading the certificate anew new lines still come in');
    await tlsSrv.close();
  } catch (err) {
    check(false, `TLS run: ${err.message}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
