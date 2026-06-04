// Smoke-Test 366u — Beitrittsanfrage + Einladungscode tragen die NAMEN nur noch
// verschlüsselt; der Server hält/reicht nur Ciphertext.
//
// Hintergrund (Grundsatz „Server nur unvermeidbar"): Früher lag bei einer
// Beitrittsanfrage der Anzeige-Name des Anfragenden im Klartext persistent in
// `join_requests`, und der Einladungscode trug Haus-/Gründer-Name im Klartext in
// `invite_registry`. Jetzt wandern die Namen in verschlüsselte Blobs:
//   • Beitrittsanfrage → `enc:pw1:` (ECIES, für den Gründer) — Server speichert
//     den `sealed`-Blob neben leerem `user_name` und gibt ihn im signierten
//     GET /join-requests zurück.
//   • Einladungscode → `enc:sc1:` (aus dem Code abgeleitet, Empfänger anonym) —
//     der Client erzeugt den 6-Zeichen-Code selbst und schickt `sealed`; der
//     Server reicht ihn beim Nachschlagen blind durch (wie der Kurzcode 366x).
//
// Prüft serverseitig (die Krypto selbst deckt der Client-Round-Trip + 366x ab):
//   A1. POST /join-request mit sealed + leerem user_name → 200.
//   A2. Signiertes GET /join-requests/:gruender → gibt die Anfrage MIT sealed
//       und leerem user_name zurück.
//   E1. POST /invite mit Client-Code + sealed → 200, Code = Client-Code.
//   E2. POST /invite mit kollidierendem Code → 409 code_taken.
//   E3. GET /invite/:code → 200, liefert sealed (und leere Klartext-Namen).
//   E4. POST /invite ohne Code (Alt-Client) → 200, Server vergibt selbst.
//
// Lauf: node signaling-server/join-invite-sealed.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = '/tmp/aregoland-join-invite-sealed.db';
const TEST_PORT = '33915';
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const AREGOLAND_ID_BYTES = 12;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

function startServer() {
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stderr.on('data', (b) => process.env.DEBUG && console.error(b.toString()));
  return child;
}

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try { const r = await fetch(`${BASE}/api/health`); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not ready');
}

function stopServer(child) {
  return new Promise((res) => {
    child.once('exit', () => res());
    child.kill('SIGKILL');
  });
}

function assertEq(a, e, label) {
  if (a !== e) throw new Error(`FAIL ${label}: expected ${JSON.stringify(e)}, got ${JSON.stringify(a)}`);
  console.log(`  ok: ${label} = ${JSON.stringify(a)}`);
}
function assert(cond, label) {
  if (!cond) throw new Error(`FAIL ${label}`);
  console.log(`  ok: ${label}`);
}

// Reproduziert die server-seitige AL-ID-Ableitung (deriveAregolandIdFromJwk):
// SHA-256 über den rohen Public-Key, in AC-XXXX-…-Gruppen.
async function deriveAregolandId(jwk) {
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['verify']);
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', key));
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', raw));
  const toHex = (bytes) => Array.from(bytes).map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join('');
  const groups = [];
  for (let i = 0; i < AREGOLAND_ID_BYTES; i += 2) groups.push(toHex(hash.slice(i, i + 2)));
  return `AC-${groups.join('-')}`;
}

let child = startServer();
let failed = false;
try {
  await waitForReady();
  console.log('server gestartet');

  // ── (A) Beitrittsanfrage ──────────────────────────────────────────────────
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const pubJwk = await crypto.subtle.exportKey('jwk', kp.publicKey);
  const founderId = await deriveAregolandId(pubJwk);
  const userId = 'AC-1111-2222-3333-4444-5555-6666';
  const spaceId = 'space-smoke-366u';
  const JOIN_SEALED = 'enc:pw1:DEADBEEFCAFE';

  const a1 = await fetch(`${BASE}/join-request`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ user_id: userId, user_name: '', space_id: spaceId, gruender_id: founderId, sealed: JOIN_SEALED }),
  });
  assertEq(a1.status, 200, 'A1 POST /join-request mit sealed Status');

  const ts = Date.now();
  const canonical = `join-requests|${founderId}|${ts}`;
  const sigBuf = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, kp.privateKey, new TextEncoder().encode(canonical));
  const sig = Buffer.from(new Uint8Array(sigBuf)).toString('base64');
  const params = new URLSearchParams({ sig, ts: String(ts), pubkey: JSON.stringify(pubJwk) });
  const a2 = await fetch(`${BASE}/join-requests/${encodeURIComponent(founderId)}?${params}`);
  assertEq(a2.status, 200, 'A2 signiertes GET /join-requests Status');
  const a2body = await a2.json();
  const row = (a2body.requests ?? []).find((r) => r.user_id === userId);
  assert(!!row, 'A2 Anfrage-Zeile vorhanden');
  assertEq(row.sealed, JOIN_SEALED, 'A2 sealed-Blob round-trip');
  assertEq(row.user_name, '', 'A2 user_name bleibt leer (Server sieht keinen Klar-Namen)');

  // ── (E) Einladungscode ────────────────────────────────────────────────────
  const INVITE_CODE = 'H7KP9R';
  const INVITE_SEALED = 'enc:sc1:FEEDFACE';

  const e1 = await fetch(`${BASE}/invite`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ spaceId, spaceName: '', role: 'member', founderId, founderName: '', expiresAt: null, singleUse: false, code: INVITE_CODE, sealed: INVITE_SEALED }),
  });
  assertEq(e1.status, 200, 'E1 POST /invite mit Client-Code + sealed Status');
  const e1body = await e1.json();
  assertEq(e1body.code, INVITE_CODE, 'E1 Server übernimmt den Client-Code');

  const eCollide = await fetch(`${BASE}/invite`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ spaceId, founderId, code: INVITE_CODE, sealed: 'enc:sc1:ZZ' }),
  });
  assertEq(eCollide.status, 409, 'E2 Kollision mit vergebenem Code → 409');

  const e3 = await fetch(`${BASE}/invite/${INVITE_CODE}`);
  assertEq(e3.status, 200, 'E3 GET /invite/:code Status');
  const e3body = await e3.json();
  assertEq(e3body.sealed, INVITE_SEALED, 'E3 sealed-Blob round-trip');
  assertEq(e3body.spaceName, '', 'E3 spaceName leer (Server sieht keinen Klar-Namen)');
  assertEq(e3body.founderName, '', 'E3 founderName leer (Server sieht keinen Klar-Namen)');

  const eLegacy = await fetch(`${BASE}/invite`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ spaceId, spaceName: 'Klar-Haus', founderId, founderName: 'Klar-Gründer' }),
  });
  assertEq(eLegacy.status, 200, 'E4 POST /invite ohne Code (Alt-Client) Status');
  const legacy = await eLegacy.json();
  assert(/^[A-Z2-9]{6}$/.test(legacy.code), `E4 Server-vergebener Code-Format ${legacy.code}`);

  console.log('\nPASS: Beitrittsanfrage + Einladungscode tragen Namen nur als Ciphertext; sealed-Round-Trip + 409 + Alt-Kompat.');
} catch (err) {
  failed = true;
  console.error('\n' + err.message);
} finally {
  await stopServer(child);
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
