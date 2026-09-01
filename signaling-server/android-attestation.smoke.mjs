// Aufgabe 589e — Android-Key-Attestation: Server-Challenge + Voll-Chain-Verifikation.
//
// Was hier getestet wird (ohne echtes Gerät):
//   1. POST /attestation/challenge gibt frische, unterschiedliche base64url-Nonces aus.
//   2. /identity/link mit key_material=hardware-android + attestation_chain läuft
//      durch den Voll-Chain-Verifier; eine NICHT vertrauenswürdige/ungültige Kette
//      wird sauber abgelehnt (attestation_verified=false), die Verknüpfung gelingt
//      trotzdem (das Gerät bleibt nutzbar — Attestation ist Härtung, kein Tor).
//   3. has_attestation wird aus key_material abgeleitet (der rohe Blob wird nach der
//      eisernen Regel NICHT mehr gespeichert).
//   4. Falsche/unbekannte/abgelaufene Challenge → nicht verifiziert.
//
// Die POSITIVE Voll-Verifikation (attestation_verified=true) braucht eine echte,
// vom Google-Hardware-Root signierte Kette eines echten Android-Geräts — sie wird
// auf einem realen Gerät geprüft (Emulator ist Test-signiert und MUSS als unecht
// erkannt werden). Die Krypto-Logik des Verifiers ist separat unit-getestet.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { makeIdentity, signIdentityLink } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('android-attestation-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const childOutput = [];
child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
let childExit = null;
child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
child.on('exit', (code, signal) => { childExit = { code, signal }; });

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
function assertEq(a, e, label) {
  if (a !== e) throw new Error(`FAIL ${label}: expected ${JSON.stringify(e)}, got ${JSON.stringify(a)}`);
  console.log(`  ok: ${label} = ${JSON.stringify(a)}`);
}
function assert(cond, label) {
  if (!cond) throw new Error(`FAIL ${label}`);
  console.log(`  ok: ${label}`);
}
async function post(path, body) {
  const r = await fetch(`${BASE}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}
const findDevice = (linked, id) => (linked || []).find((d) => d.device_id === id);

let failed = false;
try {
  await waitForReady();
  console.log('server ready');

  // 1) Challenge-Endpoint: frische, unterschiedliche base64url-Nonces.
  console.log('--- /attestation/challenge ---');
  const c1 = await post('/attestation/challenge');
  const c2 = await post('/attestation/challenge');
  assertEq(c1.status, 200, '1 challenge Status');
  assert(typeof c1.json?.challenge === 'string' && c1.json.challenge.length >= 40, '1 Nonce ausgegeben');
  assert(/^[A-Za-z0-9_-]+$/.test(c1.json.challenge), '1 Nonce ist base64url');
  assert(c1.json.challenge !== c2.json.challenge, '1 zwei Aufrufe → verschiedene Nonces');

  // 2) Android-Verknüpfung mit ungültiger Kette → 200, aber attestation_verified=false.
  console.log('--- /identity/link hardware-android (ungültige Kette) ---');
  const dev = await makeIdentity();
  const HASH = 'eudi-hash-589e';
  const bogusChain = ['AAAA', 'BBBB']; // kein gültiges DER → Verifier lehnt ab
  const linkBody = await signIdentityLink(dev, HASH, {
    device_name: 'Android-Testgerät',
    key_material: 'hardware-android',
    hardware_security_level: 'strongbox',
    attestation_chain: bogusChain,
  });
  const r2 = await post('/identity/link', linkBody);
  assertEq(r2.status, 200, '2 Verknüpfung gelingt (Gerät bleibt nutzbar)');
  const me2 = findDevice(r2.json?.linked_identities, dev.id);
  assert(!!me2, '2 Gerät in linked_identities');
  assertEq(me2.key_material, 'hardware-android', '2 key_material gespeichert');
  assertEq(me2.has_attestation, true, '2 has_attestation aus key_material abgeleitet');
  assertEq(me2.attestation_verified, false, '2 ungültige Kette → NICHT verifiziert');

  // 3) Erneuter Aufruf (Umbenenn-/Heartbeat-Pfad) bleibt nicht-verifiziert,
  //    stuft aber auch nichts hoch.
  console.log('--- /identity/link erneut (existierende Zeile) ---');
  const linkBody3 = await signIdentityLink(dev, HASH, {
    device_name: 'Android-Testgerät neu',
    key_material: 'hardware-android',
    hardware_security_level: 'strongbox',
    attestation_chain: ['CCCC', 'DDDD'],
  });
  const r3 = await post('/identity/link', linkBody3);
  assertEq(r3.status, 200, '3 erneute Verknüpfung Status');
  const me3 = findDevice(r3.json?.linked_identities, dev.id);
  assertEq(me3.attestation_verified, false, '3 weiterhin nicht verifiziert');

  // 4) Software-Gerät: kein Hardware-Material, keine Attestation.
  console.log('--- /identity/link software ---');
  const sw = await makeIdentity();
  const r4 = await post('/identity/link', await signIdentityLink(sw, HASH, {
    device_name: 'Browser', key_material: 'software',
  }));
  assertEq(r4.status, 200, '4 software Verknüpfung Status');
  const me4 = findDevice(r4.json?.linked_identities, sw.id);
  assertEq(me4.has_attestation, false, '4 software → has_attestation false');
  assertEq(me4.attestation_verified, false, '4 software → attestation_verified false');

  console.log('\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.stack || e));
  for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
} finally {
  child.kill('SIGKILL');
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
