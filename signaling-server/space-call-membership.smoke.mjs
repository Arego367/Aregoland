// Smoke-Test für Aufgabe 202g — Mitgliedschafts-Gate beim Raum-Call-Beitritt.
//
// Aras-Entscheid (202g): „natürlich muss geprüft werden, ob der Beitretende eine
// Rolle dafür hat — wenn nicht, sollte er es nicht mal sehen können." Der Gründer
// publiziert die Call-Beitritts-Allowlist (alle Mitglieder) unter dem Sentinel-
// channel_id `__call__` an `/space-channel-acl`; der Server gated den WS-Join
// `space-call:<spaceId>` dagegen. Zwei Riegel: Eigentums-Nachweis (signierter
// auth) UND Allowlist-Mitgliedschaft. Fail-open, solange keine Allowlist da ist.
//
// Bringt den Signaling-Server in einem Sub-Prozess auf einem freien Port hoch
// und prüft:
//  1. Ohne publizierte Allowlist (fail-open) → fremde ID mit signiertem auth joint.
//  2. Mit Allowlist → Mitglied (signiert) joint → space_call_joined.
//  3. Mit Allowlist → Nicht-Mitglied (signiert) → space_call_error: not_a_member.
//  4. Mit Allowlist → Mitglied OHNE Signatur → space_call_error: ownership_required.
//
// Lauf: `node signaling-server/space-call-membership.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from './websocket-client.js';
import { online } from './test-child-identity.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = '/tmp/aregoland-space-call-membership-smoke.db';
const TEST_PORT = '30721';
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}`;
const JSON_H = { 'Content-Type': 'application/json' };

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

let failures = 0;
async function check(name, fn) {
  try { await fn(); console.log(`  ✓ ${name}`); }
  catch (err) { failures++; console.log(`  ✗ ${name}\n      ${err.message}`); }
}
function assertEq(actual, expected, label) {
  if (actual !== expected) throw new Error(`${label}: erwartet ${JSON.stringify(expected)}, war ${JSON.stringify(actual)}`);
}
function assertTrue(cond, label) { if (!cond) throw new Error(label); }

async function signCanonical(privateKey, data) {
  const sig = await globalThis.crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, privateKey, new TextEncoder().encode(data),
  );
  return Buffer.from(sig).toString('base64');
}
async function deriveDeviceId(publicKeyJwk) {
  const key = await globalThis.crypto.subtle.importKey(
    'jwk', publicKeyJwk, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['verify'],
  );
  const raw = new Uint8Array(await globalThis.crypto.subtle.exportKey('raw', key));
  const hash = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', raw));
  const toHex = (bytes) => Array.from(bytes).map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join('');
  // 374: Voll-Breite 96-Bit-ID (12 Bytes, 2-Byte-Gruppen) — Spiegel von
  // deriveDeviceIdFromJwk im Server; nur diese zertifiziert sich selbst.
  const groups = [];
  for (let i = 0; i < 12; i += 2) groups.push(toHex(hash.slice(i, i + 2)));
  return `AC-${groups.join('-')}`;
}
async function generateIdentity() {
  const keyPair = await globalThis.crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'],
  );
  const publicJwk = await globalThis.crypto.subtle.exportKey('jwk', keyPair.publicKey);
  const publicKeyJwk = { kty: publicJwk.kty, crv: publicJwk.crv, x: publicJwk.x, y: publicJwk.y };
  const deviceId = await deriveDeviceId(publicKeyJwk);
  return { privateKey: keyPair.privateKey, publicKeyJwk, deviceId };
}
async function canonicalAclsHashHex(acls) {
  const norm = acls
    .map(e => ({ c: String(e.channel_id ?? ''), r: [...(e.reader_ids ?? [])].map(String).sort() }))
    .filter(e => e.c)
    .sort((a, b) => (a.c < b.c ? -1 : a.c > b.c ? 1 : 0));
  const bytes = new TextEncoder().encode(JSON.stringify(norm));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}
async function publishAcl(spaceId, founder, acls, version) {
  const ts = Date.now();
  const aclsHash = await canonicalAclsHashHex(acls);
  const canonical = `space-channel-acl|${spaceId}|${founder.deviceId}|${version}|${aclsHash}|${ts}`;
  const signature = await signCanonical(founder.privateKey, canonical);
  return fetch(`${BASE}/space-channel-acl`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({
      space_id: spaceId, gruender_id: founder.deviceId, version, timestamp: ts,
      acls, signature, gruender_public_key_jwk: founder.publicKeyJwk,
    }),
  });
}

// Öffnet eine WS, meldet sich an (signiert oder nicht) + joint space-call:<spaceId>,
// sammelt die Server-Antworten für ~700 ms und schließt wieder.
async function joinCall(spaceId, identity, { signed = true } = {}) {
  return new Promise((resolveP) => {
    const ws = new WebSocket(WS_URL);
    const log = [];
    const done = () => { try { ws.close(); } catch {} resolveP(log); };
    let joined = false;
    ws.on('message', (raw) => {
      let m; try { m = JSON.parse(raw.toString()); } catch { return; }
      log.push(m);
      // Wie der echte Client (space-call-manager): erst nach auth_ok beitreten,
      // damit das `join` die async Eigentums-Prüfung nicht überholt.
      if (m.type === 'auth_ok' && !joined) {
        joined = true;
        ws.send(JSON.stringify({ type: 'join', room: `space-call:${spaceId}` }));
      }
    });
    ws.on('error', () => {});
    ws.on('open', async () => {
      const authMsg = { type: 'auth', deviceId: identity.deviceId };
      if (signed) {
        const ts = Date.now();
        authMsg.signature = await signCanonical(identity.privateKey, `${identity.deviceId}auth${ts}`);
        authMsg.timestamp = ts;
        authMsg.publicKeyJwk = identity.publicKeyJwk;
      }
      ws.send(JSON.stringify(authMsg));
      setTimeout(done, 800);
    });
  });
}

// 1130a: Identitäten VOR dem Server-Start — ein Haus gründet nur, wer FSK 18
// hat, und die Hand-Freischalt-Liste liest der Server beim Hochfahren ein.
const founder = await generateIdentity();   // = Gründer + Mitglied
const member = await generateIdentity();     // Mitglied (in Allowlist)
const outsider = await generateIdentity();   // Nicht-Mitglied

async function run() {
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: {
      ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
      AREGOLAND_ACCOUNT_FSK: JSON.stringify({ [founder.deviceId]: 18 }),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const childOutput = [];
  child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
  child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
  let childExit = null;
  child.on('exit', (code, signal) => { childExit = { code, signal }; });

  const sockets = [];
  try {
    let ready = false;
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      // Schnellabbruch: ist der Server schon tot, ist Weiterpollen sinnlos —
      // der echte Grund (z. B. EADDRINUSE) steht dann in childOutput.
      if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code}, signal=${childExit.signal})`);
      // Eigene Frist je Versuch: haelt ein fremder Prozess den Port und nimmt die
      // Verbindung an, ohne je zu antworten, haengt fetch sonst unbegrenzt — dann
      // wird weder die Gesamtfrist noch childExit je wieder geprueft.
      try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) { ready = true; break; } } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }
    if (!ready) throw new Error('server not ready');

    const spaceId = 'space-smoke-202g';
    const openSpaceId = 'space-smoke-202g-open'; // ohne publizierte Allowlist

    // 374: Der Gründer signiert HTTP-Anfragen (subscription + ACL-Publish). Der
    // Server prüft sie gegen den live im WS-Login bewiesenen Schlüssel — Gründer
    // online bringen und Socket bis Test-Ende offen halten.
    sockets.push(await online(TEST_PORT, { id: founder.deviceId, jwk: founder.publicKeyJwk, priv: founder.privateKey }, { fsk: 18 }));

    // Founder-Anker (Trial-Abo) anlegen.
    await check('setup: subscription init (Founder-Anker) → 200', async () => {
      const ts = Date.now();
      const signature = await signCanonical(founder.privateKey, `space-sub-init|${spaceId}|${founder.deviceId}|${ts}`);
      const res = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/subscription`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ gruender_id: founder.deviceId, signature, timestamp: ts, gruender_public_key_jwk: founder.publicKeyJwk }),
      });
      assertEq(res.status, 200, 'status');
    });

    // ── 1. Fail-open: keine Allowlist im offenen Space → fremde ID joint ──────
    await check('fail-open: kein __call__-ACL → Außenstehender (signiert) joint', async () => {
      const log = await joinCall(openSpaceId, outsider, { signed: true });
      assertTrue(log.some(m => m.type === 'space_call_joined'), 'space_call_joined erwartet (fail-open)');
      assertTrue(!log.some(m => m.type === 'space_call_error'), 'kein space_call_error erwartet');
    });

    // ── Allowlist publizieren: nur founder + member dürfen in den Call ───────
    await check('publish: Call-Allowlist (__call__) mit founder+member → 200', async () => {
      const acls = [{ channel_id: '__call__', reader_ids: [founder.deviceId, member.deviceId] }];
      const res = await publishAcl(spaceId, founder, acls, 1);
      assertEq(res.status, 200, 'status');
    });

    // ── 2. Mitglied (signiert) → joint ───────────────────────────────────────
    await check('gate: Mitglied (signiert) → space_call_joined', async () => {
      const log = await joinCall(spaceId, member, { signed: true });
      assertTrue(log.some(m => m.type === 'space_call_joined'), 'space_call_joined erwartet');
      assertTrue(!log.some(m => m.type === 'space_call_error'), 'kein Fehler erwartet');
    });

    // ── 3. Nicht-Mitglied (signiert) → not_a_member ──────────────────────────
    await check('gate: Nicht-Mitglied (signiert) → space_call_error not_a_member', async () => {
      const log = await joinCall(spaceId, outsider, { signed: true });
      const err = log.find(m => m.type === 'space_call_error');
      assertTrue(!!err, 'space_call_error erwartet');
      assertEq(err.error, 'not_a_member', 'error');
      assertTrue(!log.some(m => m.type === 'space_call_joined'), 'KEIN Join erwartet');
    });

    // ── 4. Mitglied OHNE Signatur → ownership_required (Gate nicht umgehbar) ──
    await check('gate: Mitglied OHNE Signatur → space_call_error ownership_required', async () => {
      const log = await joinCall(spaceId, member, { signed: false });
      const err = log.find(m => m.type === 'space_call_error');
      assertTrue(!!err, 'space_call_error erwartet');
      assertEq(err.error, 'ownership_required', 'error');
      assertTrue(!log.some(m => m.type === 'space_call_joined'), 'KEIN Join erwartet');
    });

  } catch (err) {
    console.error('\n' + (err?.message || err));
    for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
    throw err;
  } finally {
    for (const s of sockets) { try { s.close(); } catch {} }
    child.kill('SIGKILL');
  }

  if (failures > 0) { console.log(`\n${failures} Check(s) fehlgeschlagen.`); process.exit(1); }
  console.log('\nAlle Checks bestanden.');
  process.exit(0);
}

run().catch((err) => { console.error(err); process.exit(1); });
