// Smoke-Test 366x — Kurzcode trägt den Namen nur noch verschlüsselt; der Client
// erzeugt den Code selbst, der Server hält/reicht nur Ciphertext.
//
// Hintergrund (Grundsatz „Server nur unvermeidbar"): Früher lag der ganze
// Kurzcode-Payload — inkl. Anzeige-Name + AL-ID des Anzeigers — bis zu 1 h im
// Klartext auf dem Server. Jetzt vergibt der Client den 6-Zeichen-Code selbst
// (er muss ihn zum Sealen kennen), sealt den Namen mit einem aus dem Code
// abgeleiteten Schlüssel (`enc:sc1:`) und schickt ihn neben einem namenlosen
// Payload. Der Server speichert/reicht den `sealed`-Blob blind durch.
//
// Prüft serverseitig (die Krypto selbst deckt der Client-Round-Trip ab):
//   1. POST /code mit Client-Code + sealed → 200, Code = Client-Code.
//   2. GET /code/:code → 200, gibt payload UND sealed zurück.
//   3. GET /code/:code erneut → 404 (single-use).
//   4. POST /code mit kollidierendem (noch gültigem) Code → 409 code_taken.
//   5. POST /code ohne Code (Alt-Client) → 200, Server vergibt selbst (kompat.).
//   7. 5927k: a Nest code posted again with the SAME Nest payload only gets its
//      time extended (200 kept, sealed unchanged); another Nest's payload on
//      the same code is still a 409.
//
// 1057c: Der Kontakt-Kurzcode trägt eine Altersstufe (zeigen ab 12, einlösen ab
// 16) und verlangt dafür den Session-Token aus dem signierten WS-Login. Das
// Konto hier steht darum auf 16; an der geprüften Mechanik (Client-Code, sealed
// blind durchgereicht, single-use, Kollision) ändert das nichts.
//
// Lauf: node signaling-server/short-code-sealed.smoke.mjs

import { spawn } from 'child_process';
import { makeChildIdentity, online } from './test-child-identity.mjs';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { deriveDeviceIdFromJwk, buildNestRendezvousPayload } from '../daemon/nest/account-crypto.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('short-code-sealed.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const childOutput = [];
let childExit = null;
function startServer() {
  childExit = null; // frischer Start: alter Merker gilt nicht mehr
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: {
      ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
      // 1057c: 16 deckt beide Wege ab (zeigen ab 12, einlösen ab 16).
      AREGOLAND_ACCOUNT_FSK: JSON.stringify({ [user.id]: 16 }),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
  child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
  child.on('exit', (code, signal) => { childExit = { code, signal }; });
  return child;
}

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    // Schnellabbruch: ist der Server schon tot, ist Weiterpollen sinnlos —
    // der echte Grund (z. B. EADDRINUSE) steht dann in childOutput.
    if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code}, signal=${childExit.signal})`);
    // Eigene Frist je Versuch: haelt ein fremder Prozess den Port und nimmt die
    // Verbindung an, ohne je zu antworten, haengt fetch sonst unbegrenzt — dann
    // wird weder die Gesamtfrist noch childExit je wieder geprueft.
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not ready');
}

function stopServer(child) {
  // Ist der Server schon tot (Fehlstart, z. B. EADDRINUSE), kommt kein
  // 'exit' mehr — ohne diese Abkuerzung haengt das Warten fuer immer und der
  // Smoke endet mit "unsettled top-level await" statt mit dem echten Grund.
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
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

// 1057c: Identität VOR dem Start — ihre ID muss in die Hand-Freischalt-Liste,
// die der Server beim Hochfahren einliest.
const user = await makeChildIdentity();

let child = startServer();
let failed = false;
const sockets = [];
let TOKEN = null;
try {
  await waitForReady();
  console.log('server gestartet');

  // Ausweis für die gegateten /code-Wege (ausgestellt im auth_ok).
  sockets.push(await online(TEST_PORT, user, { onAuthOk: (msg) => { TOKEN = msg.session_token; } }));
  assert(!!TOKEN, 'Session-Token aus auth_ok');

  const CLIENT_CODE = 'K7M9PQ';
  const PUBLIC_PAYLOAD = 'eyJ2IjoxfQ=='; // base64(JSON) ohne Namen (server-blind)
  const SEALED = 'enc:sc1:DEADBEEF';

  // 1. Client-Code + sealed
  const post1 = await fetch(`${BASE}/code`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-session-token': TOKEN },
    body: JSON.stringify({ code: CLIENT_CODE, payload: PUBLIC_PAYLOAD, sealed: SEALED }),
  });
  assertEq(post1.status, 200, 'POST /code (Client-Code + sealed) Status');
  const body1 = await post1.json();
  assertEq(body1.code, CLIENT_CODE, 'Server übernimmt den Client-Code');

  // 4 (vor dem Einlösen prüfen): kollidierender Code → 409.
  const postCollide = await fetch(`${BASE}/code`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-session-token': TOKEN },
    body: JSON.stringify({ code: CLIENT_CODE, payload: 'eHh4', sealed: 'enc:sc1:ZZ' }),
  });
  assertEq(postCollide.status, 409, 'Kollision mit gültigem Code → 409');

  // 2. GET gibt payload + sealed zurück.
  const get1 = await fetch(`${BASE}/code/${CLIENT_CODE}`, { headers: { 'x-session-token': TOKEN } });
  assertEq(get1.status, 200, 'GET /code Status');
  const got = await get1.json();
  assertEq(got.payload, PUBLIC_PAYLOAD, 'GET liefert namenlosen Payload');
  assertEq(got.sealed, SEALED, 'GET liefert sealed-Blob');

  // 3. Single-use.
  const get2 = await fetch(`${BASE}/code/${CLIENT_CODE}`, { headers: { 'x-session-token': TOKEN } });
  assertEq(get2.status, 404, 'GET /code zweites Mal (single-use)');

  // 4b: Nach dem Einlösen ist der Code frei — gleicher Code wieder vergebbar.
  const postReuse = await fetch(`${BASE}/code`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-session-token': TOKEN },
    body: JSON.stringify({ code: CLIENT_CODE, payload: PUBLIC_PAYLOAD, sealed: SEALED }),
  });
  assertEq(postReuse.status, 200, 'Eingelöster Code wieder vergebbar → 200');

  // 5. Alt-Client ohne Code → Server vergibt selbst (Rückwärts-Kompatibilität).
  const postLegacy = await fetch(`${BASE}/code`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-session-token': TOKEN },
    body: JSON.stringify({ payload: 'bGVnYWN5' }),
  });
  assertEq(postLegacy.status, 200, 'POST /code ohne Code (Alt-Client) Status');
  const legacy = await postLegacy.json();
  assert(/^[A-Z2-9]{6}$/.test(legacy.code), `Server-vergebener Code-Format ${legacy.code}`);

  // 6. 554: ein zu langer Code (kein reiner 6-Zeichen-Kurzcode) wird NICHT als
  //    Client-Code übernommen — der Server vergibt stattdessen selbst einen
  //    6-stelligen. (Seit 554 trägt der QR denselben 6-Zeichen-Code; kein langer
  //    QR-Code mehr.)
  const TOO_LONG = 'K7M9PQRSTUVWXYZ234567ABCDE'; // 26 Zeichen
  const postLong = await fetch(`${BASE}/code`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-session-token': TOKEN },
    body: JSON.stringify({ code: TOO_LONG, payload: PUBLIC_PAYLOAD, sealed: SEALED }),
  });
  assertEq(postLong.status, 200, 'POST /code (zu langer Code) Status');
  const longBody = await postLong.json();
  assert(/^[A-Z2-9]{6}$/.test(longBody.code) && longBody.code !== TOO_LONG,
    `Langer Code verworfen, Server vergibt 6-stellig (${longBody.code})`);

  // 7. 5927k: the Nest keeps its code alive by posting it again.
  const nestPayload = async () => {
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const { kty, crv, x, y } = await crypto.subtle.exportKey('jwk', pair.publicKey);
    const jwk = { kty, crv, x, y };
    return buildNestRendezvousPayload(await deriveDeviceIdFromJwk(jwk), jwk);
  };
  const NEST_CODE = 'N3STQ7';
  const nestA = await nestPayload();
  const nestB = await nestPayload();
  const postNest = (payload, sealed) => fetch(`${BASE}/code`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: NEST_CODE, payload, sealed }),
  });
  assertEq((await postNest(nestA, 'enc:sc1:NESTA')).status, 200, 'Nest code first post');
  const again = await postNest(nestA, 'enc:sc1:OTHER');
  assertEq(again.status, 200, 'same Nest payload again → 200 (time extended)');
  assertEq((await again.json()).kept, true, 'answer says kept');
  assertEq((await postNest(nestB, 'enc:sc1:NESTB')).status, 409, 'another Nest on the same code → 409');
  const getNest = await fetch(`${BASE}/code/${NEST_CODE}`);
  assertEq(getNest.status, 200, 'Nest code still redeemable');
  assertEq((await getNest.json()).sealed, 'enc:sc1:NESTA', 'name blob unchanged by the re-post');
  assertEq((await postNest(nestA, 'enc:sc1:NESTA')).status, 200, 'redeemed Nest code laid again by the Nest');

  console.log('\nPASS: Kurzcode-Name nur Ciphertext, 409-Kollision, Alt-Kompat, langer Code verworfen.');
} catch (err) {
  failed = true;
  console.error('\n' + err.message);
  for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
} finally {
  try { for (const s of sockets) s.close(); } catch {}
  await stopServer(child);
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
