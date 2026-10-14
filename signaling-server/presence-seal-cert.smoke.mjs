// Seal certificate beside the identity key (2952c).
//
// A keystore/passkey device opens envelopes only with its software seal key;
// the seal certificate (`device-seal-key.ts`) is how a sender learns that key.
// It now travels beside `keys` in the presence answer (`sealCerts`) and with a
// house join request. The server checks shape and size only — receivers verify
// the signature — and hands it out exactly where the key goes.
//
//   S1  proven login with sealCert → a watcher WITH a reason gets
//       `sealCerts[id]` next to `keys[id]` (auth_ok, update_presence both
//       branches). [core]
//   S2  a proven watcher WITHOUT a reason gets neither.
//   S3  oversized or malformed certs are not stored (key still comes).
//   S4  an UNPROVEN login cannot place a cert for the id.
//   S5  after the last socket closes the cert comes like the key does (last
//       proven); a new proven login WITHOUT a cert shows the online one was
//       dropped (no cert beside the online key).
//   S6  join request: founder's GET returns user_public_key_jwk +
//       user_seal_cert as objects [core]; a foreign key is not stored (and no
//       cert with it); an oversized cert is dropped, the key stays.
//
// Run: node signaling-server/presence-seal-cert.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto } from 'crypto';
import { WebSocket } from './websocket-client.js';
import { makeIdentity, lineProof, signIdentityLink } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('presence-seal-cert.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}/ws-signal`;
const JSON_H = { 'Content-Type': 'application/json' };
const SPACE = 'space-seal-cert';

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

let checksOk = 0;
let checksFail = 0;
async function check(name, fn) {
  try { await fn(); checksOk++; console.log(`✓ ${name}`); }
  catch (err) { checksFail++; console.error(`✗ ${name} — ${err?.message || err}`); }
}
function assertEq(actual, expected, label) {
  if (actual !== expected) {
    throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}
const warte = (ms = 250) => new Promise((r) => setTimeout(r, ms));
const paarRaum = (a, b) => [a, b].sort().join(':');

const ziel = await makeIdentity();      // the keystore device with a cert
const kontakt = await makeIdentity();   // has a reason (pair room)
const fremd = await makeIdentity();     // proven, no reason
const schief = await makeIdentity();    // sends bad certs
const konto1 = await makeIdentity();     // same account as konto2 (reason past offline)
const konto2 = await makeIdentity();
const founder = await makeIdentity();
const requester = await makeIdentity();
const requester2 = await makeIdentity();
const requester3 = await makeIdentity();

/** A well-formed (unsigned-for-real) cert: the server never verifies it. */
async function fakeCert(extra = {}) {
  const kp = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const full = await subtle.exportKey('jwk', kp.publicKey);
  return { jwk: { kty: full.kty, crv: full.crv, x: full.x, y: full.y }, at: Date.now(), sig: 'c2ln', ...extra };
}

const sockets = [];
async function anmelden(identity, felder = {}, { signiert = true } = {}) {
  const ws = new WebSocket(WS_URL);
  sockets.push(ws);
  const eingang = [];
  ws.on('message', (m) => { try { eingang.push(JSON.parse(m.toString())); } catch {} });
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
  const rahmen = { type: 'auth', deviceId: identity.id, publicKeyJwk: identity.jwk, hideOnlineStatus: true, watchIds: [], ...felder };
  if (signiert) Object.assign(rahmen, await lineProof(ws, identity, 'auth'));
  ws.send(JSON.stringify(rahmen));
  const deadline = Date.now() + 5000;
  let authOk = null;
  while (!authOk && Date.now() < deadline) {
    authOk = eingang.find((m) => m.type === 'auth_ok') || null;
    if (!authOk) await warte(20);
  }
  if (!authOk) throw new Error('deadline: no auth_ok');
  return { ws, authOk, pushes: () => eingang.filter((m) => m.type === 'presence_update'), alle: () => eingang };
}
async function sicht(frager, ids) {
  const l = await anmelden(frager, { watchIds: ids });
  try { l.ws.close(); } catch {}
  return l.authOk;
}
async function nachfragen(leitung, felder) {
  const vorher = leitung.pushes().length;
  leitung.ws.send(JSON.stringify({ type: 'update_presence', ...felder }));
  const deadline = Date.now() + 3000;
  while (leitung.pushes().length === vorher && Date.now() < deadline) await warte(20);
  const neu = leitung.pushes().slice(vorher);
  if (!neu.length) throw new Error('deadline: no answer to update_presence');
  return neu[neu.length - 1];
}
async function beitreten(leitung, room) {
  leitung.ws.send(JSON.stringify({ type: 'join', roomId: room, mux: true }));
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) {
    const q = leitung.alle().find((m) => m.room === room && (m.type === 'joined' || m.type === 'join_rejected'));
    if (q) { if (q.type !== 'joined') throw new Error(`setup: join ${room} refused`); return; }
    await warte(20);
  }
  throw new Error(`deadline: no join receipt for ${room}`);
}
async function signB64(priv, text) {
  return Buffer.from(await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, priv, new TextEncoder().encode(text))).toString('base64');
}
async function joinRequest(ident, extra) {
  const timestamp = Date.now();
  const signature = await signB64(ident.priv, `join-request|${ident.id}|${SPACE}|${founder.id}|${timestamp}`);
  const r = await fetch(`${BASE}/join-request`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({ user_id: ident.id, space_id: SPACE, gruender_id: founder.id, signature, timestamp, ...extra }),
  });
  return r.status;
}
async function founderList() {
  const ts = Date.now();
  const sig = await signB64(founder.priv, `join-requests|${founder.id}|${ts}`);
  const r = await fetch(`${BASE}/join-requests/${encodeURIComponent(founder.id)}`, {
    headers: { 'x-aregoland-signature': sig, 'x-aregoland-timestamp': String(ts) },
  });
  if (r.status !== 200) throw new Error(`GET /join-requests → ${r.status}`);
  return (await r.json()).requests;
}

async function run() {
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: {
      ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
      AREGOLAND_ACCOUNT_FSK: JSON.stringify({
        [founder.id]: 18, [requester.id]: 18, [requester2.id]: 18, [requester3.id]: 18,
      }),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const childOutput = [];
  child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
  child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
  let childExit = null;
  child.on('exit', (code, signal) => { childExit = { code, signal }; });

  try {
    let ready = false;
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      if (childExit) throw new Error(`server ended at start (code=${childExit.code})`);
      try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) { ready = true; break; } } catch {}
      await warte(100);
    }
    if (!ready) throw new Error('server not ready');

    const cert = await fakeCert();
    const zielL = await anmelden(ziel, { sealCert: cert });
    assertEq(zielL.authOk.proven, true, 'setup: ziel proven');
    await beitreten(zielL, paarRaum(ziel.id, kontakt.id));

    await check('S1 watcher with a reason gets sealCerts beside keys [core]', async () => {
      const a = await sicht(kontakt, [ziel.id]);
      assertEq(a.keys?.[ziel.id]?.x, ziel.jwk.x, 'anchor: key comes');
      assertEq(JSON.stringify(a.sealCerts?.[ziel.id]), JSON.stringify(cert), 'auth_ok: cert untouched beside the key');
      assertEq(Object.keys(a.sealCerts).length, 1, 'only ids with a key');
      const l = await anmelden(kontakt);
      const hid = await nachfragen(l, { watchIds: [ziel.id], hideOnlineStatus: true });
      assertEq(hid.sealCerts?.[ziel.id]?.sig, cert.sig, 'update_presence (hidden branch): cert');
      const vis = await nachfragen(l, { watchIds: [ziel.id], hideOnlineStatus: false });
      assertEq(vis.sealCerts?.[ziel.id]?.sig, cert.sig, 'update_presence (visible branch): cert');
      assertEq(vis.keys?.[ziel.id]?.x, ziel.jwk.x, 'update_presence: key unchanged');
      try { l.ws.close(); } catch {}
    });

    await check('S2 proven watcher without a reason gets neither', async () => {
      const a = await sicht(fremd, [ziel.id]);
      assertEq(a.keys, undefined, 'no keys');
      assertEq(a.sealCerts, undefined, 'no sealCerts');
      const l = await anmelden(fremd);
      const vis = await nachfragen(l, { watchIds: [ziel.id], hideOnlineStatus: false });
      assertEq(vis.sealCerts, undefined, 'update_presence: no sealCerts');
      try { l.ws.close(); } catch {}
    });

    await check('S3 oversized or malformed certs are not stored', async () => {
      const bad = [
        await fakeCert({ pad: 'x'.repeat(25 * 1024) }),   // over 24 KB
        { ...(await fakeCert()), at: 'jetzt' },
        { ...(await fakeCert()), at: Infinity },           // JSON → null
        { ...(await fakeCert()), sig: 7 },
        { ...(await fakeCert()), jwk: 'x' },
        [await fakeCert()],
        'cert',
      ];
      for (const [i, b] of bad.entries()) {
        const l = await anmelden(schief, { sealCert: b });
        assertEq(l.authOk.proven, true, `setup ${i}: proven`);
        await beitreten(l, paarRaum(schief.id, kontakt.id));
        const a = await sicht(kontakt, [schief.id]);
        assertEq(a.keys?.[schief.id]?.x, schief.jwk.x, `anchor ${i}: key comes`);
        assertEq(a.sealCerts, undefined, `bad cert ${i} not stored`);
        try { l.ws.close(); } catch {}
        await warte(150);
      }
      // anchor: the same id with a good cert of exactly 24 KB or less is kept
      const good = await fakeCert({ pad: 'x'.repeat(20 * 1024) });
      const l = await anmelden(schief, { sealCert: good });
      await beitreten(l, paarRaum(schief.id, kontakt.id));
      const a = await sicht(kontakt, [schief.id]);
      assertEq(a.sealCerts?.[schief.id]?.pad?.length, 20 * 1024, 'anchor: a big but allowed cert is kept');
      try { l.ws.close(); } catch {}
      await warte(150);
    });

    await check('S4 an unproven login cannot place a cert', async () => {
      const before = (await sicht(kontakt, [ziel.id])).sealCerts?.[ziel.id];
      const forged = await fakeCert({ sig: 'Zm9yZ2Vk' });
      const u = await anmelden(ziel, { sealCert: forged }, { signiert: false });
      assertEq(u.authOk.proven, false, 'setup: unproven');
      try { u.ws.close(); } catch {}
      await warte(150);
      const after = (await sicht(kontakt, [ziel.id])).sealCerts?.[ziel.id];
      assertEq(after?.sig, before?.sig, 'cert unchanged');
      assertEq(after?.sig, cert.sig, 'still the proven one');
    });

    await check('S5 after the last socket: cert like the key; online cert dropped', async () => {
      // Reason "same account" holds while the target is offline (the pair
      // room does not), so the last proven key is what comes then.
      for (const k of [konto1, konto2]) {
        const r = await fetch(`${BASE}/identity/link`, {
          method: 'POST', headers: JSON_H,
          body: JSON.stringify(await signIdentityLink(k, 'eudi-hash-2952c-konto', { device_name: 'Gerät' })),
        });
        assertEq(r.status, 200, 'setup: /identity/link');
      }
      const kcert = await fakeCert();
      const l = await anmelden(konto2, { sealCert: kcert });
      const on = await sicht(konto1, [konto2.id]);
      assertEq(on.sealCerts?.[konto2.id]?.sig, kcert.sig, 'anchor: online cert comes');
      try { l.ws.close(); } catch {}
      await warte(400);
      const a = await sicht(konto1, [konto2.id]);
      assertEq(a.statuses?.[konto2.id], null, 'setup: status null');
      assertEq(a.keys?.[konto2.id]?.x, konto2.jwk.x, 'last proven key still comes');
      assertEq(a.sealCerts?.[konto2.id]?.jwk?.x, kcert.jwk.x, 'last proven cert comes with it');
      // New proven login WITHOUT a cert: the key is online again, the online
      // cert was dropped at close — nothing stale beside the online key.
      const l2 = await anmelden(konto2);
      const b = await sicht(konto1, [konto2.id]);
      assertEq(b.keys?.[konto2.id]?.x, konto2.jwk.x, 'anchor: online key');
      assertEq(b.sealCerts, undefined, 'online cert gone with the last socket');
      try { l2.ws.close(); } catch {}
      await warte(150);
    });

    // ── S6 join request ─────────────────────────────────────────────────────
    const founderL = await anmelden(founder);
    const reqL = await anmelden(requester);
    const req2L = await anmelden(requester2);
    const req3L = await anmelden(requester3);
    await check('S6 join request carries key + cert to the founder [core]', async () => {
      const jcert = await fakeCert();
      assertEq(await joinRequest(requester, { user_public_key_jwk: requester.jwk, user_seal_cert: jcert }), 200, 'request ok');
      // a foreign key (requester's own key is online, so the signature holds)
      assertEq(await joinRequest(requester2, { user_public_key_jwk: requester.jwk, user_seal_cert: await fakeCert() }), 200, 'foreign-key request still ok');
      assertEq(await joinRequest(requester3, { user_public_key_jwk: requester3.jwk, user_seal_cert: await fakeCert({ pad: 'x'.repeat(25 * 1024) }) }), 200, 'oversized-cert request still ok');
      const list = await founderList();
      const r1 = list.find((r) => r.user_id === requester.id);
      assertEq(r1?.user_public_key_jwk?.x, requester.jwk.x, 'key returned as object');
      assertEq(JSON.stringify(r1?.user_seal_cert), JSON.stringify(jcert), 'cert returned as object, untouched');
      const r2 = list.find((r) => r.user_id === requester2.id);
      assertEq(!!r2, true, 'setup: second request listed');
      assertEq(r2.user_public_key_jwk, undefined, 'foreign key not stored');
      assertEq(r2.user_seal_cert, undefined, 'no cert without its own key');
      const r3 = list.find((r) => r.user_id === requester3.id);
      assertEq(r3?.user_public_key_jwk?.x, requester3.jwk.x, 'key kept beside a dropped cert');
      assertEq(r3.user_seal_cert, undefined, 'oversized cert dropped');
      // a second knock with a newer cert replaces the stored one
      const newer = await fakeCert();
      assertEq(await joinRequest(requester, { user_public_key_jwk: requester.jwk, user_seal_cert: newer }), 200, 'second knock ok');
      const again = (await founderList()).find((r) => r.user_id === requester.id);
      assertEq(again?.user_seal_cert?.jwk?.x, newer.jwk.x, 'newer cert on the pending row');
    });
    for (const l of [founderL, reqL, req2L, req3L]) { try { l.ws.close(); } catch {} }
  } catch (err) {
    checksFail++;
    console.error('\n' + (err?.message || err));
    for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
  } finally {
    for (const ws of sockets) { try { ws.close(); } catch {} }
    child.kill('SIGTERM');
    for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
      try { if (existsSync(p)) unlinkSync(p); } catch {}
    }
  }
  console.log(`\n${checksOk} checks passed, ${checksFail} failed.`);
  process.exit(checksFail === 0 ? 0 : 1);
}

run().catch((err) => { console.error(err); process.exit(1); });
