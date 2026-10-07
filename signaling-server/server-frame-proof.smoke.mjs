// Smoke test 1859 — the server attests the frames it builds, and only those.
//
// THE FINDING (1298 step C, 1301q). A stranger relayed `sym_pairing`,
// `contact_reverse {family:true}`, `contact_request` and the child-profile
// frames into a victim's `inbox:<id>` without any sign-in, and the victim's
// app could not tell them from the frames the server builds after checking
// something. See `server-frame-proof.js`.
//
// WHAT THIS RUN PINS DOWN, against a real server:
//
//  A  Relay vs. server. A raw connection relays a pairing (and one with a
//     forged `srv` field) — the victim receives both, neither verifies. The
//     same pairing through `/sym-pairing` arrives attested under the victim's
//     OWN key, and under no other. `request_allowed` follows the victim's
//     switch. `/contact-request` is attested as well. A connection that sent
//     no key (an older app) gets the same frames without the field.
//  B  Family handover (`contact_reverse`). Guardian → child and child →
//     guardian arrive attested; a stranger, a claimed id and a foreign card
//     get nothing through.
//  C  Child profile (`child_profile_sync`, server form). Only a PROVEN guardian
//     reaches the child; a stranger and an unproven claim of the guardian's id
//     reach nothing.
//  D  `child_profile_self_edit` from the proven child reaches the guardian
//     attested, an unproven claim of the child's id does not; `POST
//     /child-profile` no longer exists.
//
// Each "nothing arrived" is paired with a "this arrived" on the same socket in
// the same run, so a dead socket cannot pass as a closed door.
//
// Run: node signaling-server/server-frame-proof.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { createHmac, randomBytes, webcrypto } from 'crypto';
import { WebSocket } from './websocket-client.js';
import { makeIdentity, makeChildIdentity, signChildLink, signWsAuth, signChildSettings } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('server-frame-proof-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}/ws-signal`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

let ok = 0;
let fail = 0;
function check(name, cond, detail = '') {
  if (cond) { ok++; console.log(`  ok   ${name}`); } else { fail++; console.error(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}

// Written out independently of server-frame-proof.js on purpose: checking the
// module with itself would prove nothing.
function verifies(raw, keyHex) {
  const m = /,"srv":"([0-9a-f]{64})"\}$/.exec(raw);
  if (!m || !keyHex) return false;
  const body = `${raw.slice(0, m.index)}}`;
  const mac = createHmac('sha256', Buffer.from(keyHex, 'hex')).update(`aregoland-server-frame:v1\n${body}`).digest('hex');
  return mac === m[1];
}

class Line {
  constructor(ident, { proven = true, withKey = true } = {}) {
    this.ident = ident;
    this.proven = proven;
    this.key = withKey ? randomBytes(32).toString('hex') : null;
    this.frames = [];
  }
  async open() {
    this.ws = new WebSocket(WS_URL);
    await new Promise((r, j) => { this.ws.once('open', r); this.ws.once('error', j); });
    this.ws.on('message', (m) => this.frames.push(m.toString()));
    // 2955bs: the proof is bound to this line and to the frame key it carries.
    const proof = this.proven ? await signWsAuth(this.ident, this.ws, { frameKey: this.key ?? '' }) : {};
    this.ws.send(JSON.stringify({
      type: 'auth', deviceId: this.ident.id, publicKeyJwk: this.ident.jwk,
      ...proof, ...(this.key ? { frame_key: this.key } : {}),
    }));
    this.ws.send(JSON.stringify({ type: 'join', roomId: `inbox:${this.ident.id}` }));
    await sleep(300);
    return this;
  }
  mark() { return this.frames.length; }
  since(mark, type) {
    return this.frames.slice(mark).filter((f) => { try { return JSON.parse(f).type === type; } catch { return false; } });
  }
  send(obj) { this.ws.send(JSON.stringify(obj)); }
  close() { try { this.ws.close(); } catch {} }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function card(ident) {
  return Buffer.from(JSON.stringify({
    v: 1, deviceId: ident.id, displayName: '', publicKeyJwk: ident.jwk,
    exp: Date.now() + 86_400_000, n: randomBytes(8).toString('hex'),
  })).toString('base64');
}

async function signed(ident, canonical) {
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, ident.priv, new TextEncoder().encode(canonical));
  return Buffer.from(sig).toString('base64');
}

async function post(path, body) {
  const r = await fetch(`${BASE}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null) };
}

async function pairing(sender, targetId) {
  const ts = Date.now();
  return post(`/sym-pairing/${encodeURIComponent(targetId)}`, {
    payload: card(sender), signature: await signed(sender, `sym-pairing|${sender.id}|${targetId}|${ts}`), timestamp: ts,
  });
}

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const out = [];
let exited = null;
child.stdout.on('data', (b) => out.push(b.toString()));
child.stderr.on('data', (b) => out.push(b.toString()));
child.on('exit', (code) => { exited = code; });

const lines = [];
try {
  const deadline = Date.now() + 10_000;
  for (;;) {
    if (exited !== null) throw new Error(`server exited (${exited})`);
    try { if ((await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) })).ok) break; } catch {}
    if (Date.now() > deadline) throw new Error('server not ready');
    await sleep(100);
  }

  const victim = await makeIdentity();
  const stranger = await makeIdentity();
  const guardian = await makeIdentity();
  const kid = await makeChildIdentity();
  const oldApp = await makeIdentity();

  const V = await new Line(victim).open(); lines.push(V);
  const S = await new Line(stranger).open(); lines.push(S);
  const O = await new Line(oldApp, { withKey: false }).open(); lines.push(O);

  // ── A: relay vs. server ────────────────────────────────────────────────
  console.log('— A relay vs. server');
  {
    const raw = new WebSocket(WS_URL);
    await new Promise((r, j) => { raw.once('open', r); raw.once('error', j); });
    raw.send(JSON.stringify({ type: 'join', roomId: `inbox:${victim.id}` }));
    await sleep(200);
    const m = V.mark();
    raw.send(JSON.stringify({ type: 'sym_pairing', payload: card(stranger) }));
    raw.send(`{"type":"sym_pairing","payload":"${card(stranger)}","srv":"${'ab'.repeat(32)}"}`);
    raw.send(JSON.stringify({ type: 'relay_probe', payload: 'x' }));
    await sleep(500);
    raw.close();
    // 2943 (step C): a type only the server builds never rides the open inbox
    // relay — neither plain nor with a forged stamp. Other types still pass.
    const got = V.since(m, 'sym_pairing');
    check('A1 a server-only type over the relay reaches nobody (plain or forged)', got.length === 0, `got ${got.length}`);
    check('A2 the relay itself stays open for other types', V.since(m, 'relay_probe').length === 1);
  }
  {
    const m = V.mark();
    const r = await pairing(stranger, victim.id);
    await sleep(300);
    const got = V.since(m, 'sym_pairing');
    check('A3 /sym-pairing is accepted', r.status === 202, `status ${r.status}`);
    check('A4 the server-built pairing verifies under the victim\'s key', got.length === 1 && verifies(got[0], V.key));
    check('A5 … and under no other key', got.length === 1 && !verifies(got[0], S.key));
    check('A6 request_allowed while the victim accepts requests', got.length === 1 && JSON.parse(got[0]).request_allowed === true);
  }
  {
    const m = V.mark();
    const ts = Date.now();
    const r = await post(`/contact-request/${encodeURIComponent(victim.id)}`, {
      payload: card(stranger), signature: await signed(stranger, `contact-request|${stranger.id}|${victim.id}|${ts}`), timestamp: ts,
    });
    await sleep(300);
    const got = V.since(m, 'contact_request');
    check('A7 /contact-request arrives attested', r.status === 202 && got.length === 1 && verifies(got[0], V.key), `status ${r.status}, ${got.length} frames`);
  }
  {
    const ts = Date.now();
    const pol = await post('/contact-request-policy', {
      deviceId: victim.id, accept: false, timestamp: ts, publicKeyJwk: victim.jwk,
      signature: await signed(victim, `contact-request-policy|${victim.id}|0|${ts}`),
    });
    const m = V.mark();
    await pairing(stranger, victim.id);
    await sleep(300);
    const got = V.since(m, 'sym_pairing');
    check('A8 switch off → the pairing still arrives attested, without request_allowed',
      pol.status === 200 && got.length === 1 && verifies(got[0], V.key) && JSON.parse(got[0]).request_allowed === undefined,
      `policy ${pol.status}, ${got.length} frames`);
  }
  {
    const m = O.mark();
    await pairing(stranger, oldApp.id);
    await sleep(300);
    const got = O.since(m, 'sym_pairing');
    check('A9 a connection without a key (older app) gets the frame, without the field',
      got.length === 1 && !/"srv":/.test(got[0]));
  }

  // ── B: family handover ─────────────────────────────────────────────────
  console.log('— B contact_reverse');
  const G = await new Line(guardian).open(); lines.push(G);
  let C = await new Line(kid).open(); lines.push(C);
  const link = await post('/child-link', await signChildLink(kid, guardian));
  check('B0 guardian link established', link.status === 200, `status ${link.status}`);
  C.close();
  C = await new Line(kid).open(); lines.push(C); // fresh session knows it is a child

  {
    const m = V.mark();
    S.send({ type: 'contact_reverse', target_id: victim.id, payload: card(stranger) });
    const mc = C.mark();
    G.send({ type: 'contact_reverse', target_id: kid.id, payload: card(guardian) });
    await sleep(500);
    check('B1 stranger → victim: nothing arrives', V.since(m, 'contact_reverse').length === 0);
    const got = C.since(mc, 'contact_reverse');
    check('B2 guardian → child: arrives attested, family', got.length === 1 && verifies(got[0], C.key) && JSON.parse(got[0]).family === true);
  }
  {
    const mg = G.mark();
    C.send({ type: 'contact_reverse', target_id: guardian.id, payload: card(kid) });
    await sleep(400);
    const got = G.since(mg, 'contact_reverse');
    check('B3 child → guardian: arrives attested', got.length === 1 && verifies(got[0], G.key));
  }
  {
    const mc = C.mark();
    G.send({ type: 'contact_reverse', target_id: kid.id, payload: card(stranger) });
    const claim = await new Line(guardian, { proven: false }).open(); lines.push(claim);
    claim.send({ type: 'contact_reverse', target_id: kid.id, payload: card(guardian) });
    G.send({ type: 'contact_reverse', target_id: kid.id, payload: card(guardian) });
    await sleep(500);
    const got = C.since(mc, 'contact_reverse');
    check('B4 a foreign card and an unproven claim get nothing through (only the real one arrives)', got.length === 1, `got ${got.length}`);
  }

  // ── C: child profile, server form ──────────────────────────────────────
  console.log('— C child_profile_sync');
  {
    const mc = C.mark();
    S.send({ type: 'child_profile_sync', child_id: kid.id, encrypted_profiles: { [kid.id]: 'PWCv1-stranger' } });
    const claim = await new Line(guardian, { proven: false }).open(); lines.push(claim);
    claim.send({ type: 'child_profile_sync', child_id: kid.id, encrypted_profiles: { [kid.id]: 'PWCv1-claim' } });
    G.send({ type: 'child_profile_sync', child_id: kid.id, encrypted_profiles: { [kid.id]: 'PWCv1-guardian' } });
    await sleep(500);
    const got = C.since(mc, 'child_profile_sync');
    check('C1 only the proven guardian reaches the child', got.length === 1 && JSON.parse(got[0]).encrypted_profile === 'PWCv1-guardian', `got ${got.map((f) => JSON.parse(f).encrypted_profile).join(',')}`);
    check('C2 … attested, and `from` is the guardian', got.length === 1 && verifies(got[0], C.key) && JSON.parse(got[0]).from === guardian.id);
  }

  // ── D: self edit, removed endpoint ─────────────────────────────────────
  console.log('— D child_profile_self_edit');
  {
    // 2943: the nickname goes on only while the guardian's switch allows it
    // (`nickname_self_edit`, or from 12 on) — before, the switch held only in
    // the guardian's client.
    const m0 = G.mark();
    C.send({ type: 'child_profile_self_edit', profile: { nickname: 'Verboten' } });
    await sleep(400);
    check('D0 with the switch off the nickname reaches nobody', G.since(m0, 'child_profile_self_edit').length === 0);
    const sw = await post('/child-settings', await signChildSettings(guardian, kid.id, { nickname_self_edit: true }));
    check('D0b the guardian switches nickname editing on', sw.status === 200, `status ${sw.status}`);
    const mg = G.mark();
    C.send({ type: 'child_profile_self_edit', profile: { nickname: 'Lini' } });
    await sleep(400);
    const got = G.since(mg, 'child_profile_self_edit');
    check('D1 the proven child reaches its guardian attested', got.length === 1 && verifies(got[0], G.key) && JSON.parse(got[0]).child_id === kid.id);
    const mg2 = G.mark();
    const claim = await new Line(kid, { proven: false }).open(); lines.push(claim);
    claim.send({ type: 'child_profile_self_edit', profile: { nickname: 'Fremd' } });
    C.send({ type: 'child_profile_self_edit', profile: { nickname: 'Lini2' } });
    await sleep(400);
    const got2 = G.since(mg2, 'child_profile_self_edit');
    check('D3 an unproven claim of the child\'s id reaches nothing (only the real edit arrives)',
      got2.length === 1 && JSON.parse(got2[0]).profile?.nickname === 'Lini2', `got ${got2.length}`);
    const gone = await post('/child-profile', { child_id: kid.id, parent_id: guardian.id, firstName: 'X' });
    check('D2 POST /child-profile no longer exists', gone.status === 404, `status ${gone.status}`);
  }
} catch (err) {
  fail++;
  console.error(err?.stack || err);
  console.error(out.slice(-20).join(''));
} finally {
  for (const l of lines) l.close();
  child.kill('SIGTERM');
  await sleep(200);
}

console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
