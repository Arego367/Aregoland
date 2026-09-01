// Sicherheits-Regression Aufgabe 583h (Tester-Befund Szenario 8 / Modul 0.2) —
// POST /identity/unlink ist destruktiv (ein Gerät verliert seinen Konto-Zugang)
// und MUSS einen Eigentümer-Nachweis des Callers verlangen, genau wie
// /identity/link (anhängen) und /identity/revoke (widerrufen).
//
// Angriff (vorher live, Status 200): Das Caller-Gate war nur isLinkedUnderEudi —
// es prüfte bloß, ob die mitgegebene device_id unter dem Hash verknüpft ist, ohne
// eine Signatur. Wer eine fremde verknüpfte device_id kannte, konnte sie damit
// einsetzen und ein beliebiges Gerät aus dem Konto werfen — ohne den privaten
// Schlüssel zu besitzen. (Bis 1171h gab `/eudi/recover` solche IDs ohne jede Auth
// heraus; das ist zu, ändert hier aber nichts: eine Aregoland-ID ist ohnehin
// öffentlich, und eine Selbstauskunft zählt nie — S17.)
// Jetzt signiert der Caller `<device_id>identity_unlink<hash><target><ts>`.
//
// Aufbau: Gründer A registriert den EUDI-Hash, Geräte B + C werden verknüpft.
// Geprüft:
//   1. unlink ohne Signatur → 401 auth_required (alter Angriffspfad zu).
//   2. unlink mit fremdem Schlüssel auf eine echte verknüpfte device_id (Angreifer
//      kennt nur den Hash) → 403 key_id_mismatch (kein Geräte-Inhaber).
//   3. unlink mit abgelaufenem Zeitstempel → 400 timestamp_expired.
//   4. unlink korrekt signiert von A → 200, B entfernt.
//
// Lauf: node signaling-server/identity-unlink-auth.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { makeIdentity, signEudiRegister, signIdentityLink, signIdentityList, signIdentityUnlink } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('identity-unlink-auth-smoke.db');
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
async function post(path, body) {
  const r = await fetch(`${BASE}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}

let failed = false;
try {
  await waitForReady();
  console.log('server ready');

  const HASH = 'eudi-hash-583h-unlink-auth';

  // Gründer A registriert den EUDI-Hash → primäres, nicht-abgespaltenes Gerät.
  const A = await makeIdentity();
  assertEq((await post('/eudi/register', await signEudiRegister(A, HASH))).status, 200, 'setup: A registriert');

  // Zwei verknüpfte Zweitgeräte B + C (jedes selbst signiert).
  const B = await makeIdentity();
  const C = await makeIdentity();
  assertEq((await post('/identity/link', await signIdentityLink(B, HASH, { device_name: 'Gerät B' }))).status, 200, 'setup: B verknüpft');
  assertEq((await post('/identity/link', await signIdentityLink(C, HASH, { device_name: 'Gerät C' }))).status, 200, 'setup: C verknüpft');

  console.log('--- 1) ohne Signatur abgewiesen ---');
  const r1 = await post('/identity/unlink', { eudi_hash: HASH, device_id: A.id, target_device_id: B.id });
  assertEq(r1.status, 401, '1 unlink ohne Signatur Status');
  assertEq(r1.json?.error, 'auth_required', '1 unlink ohne Signatur Fehler');

  console.log('--- 2) Angreifer kennt nur den Hash, signiert mit fremdem Schlüssel ---');
  // Angreifer X setzt eine echte verknüpfte ID (A.id, via /eudi/recover bekannt)
  // als device_id ein, kann sie aber nicht signieren — signiert mit eigenem Key.
  const X = await makeIdentity();
  const forged = await signIdentityUnlink(X, HASH, B.id); // signiert von X
  forged.device_id = A.id; // gibt sich als A aus, public_key_jwk bleibt X's
  const r2 = await post('/identity/unlink', forged);
  assertEq(r2.status, 403, '2 unlink mit fremdem Schlüssel Status');
  assertEq(r2.json?.error, 'key_id_mismatch', '2 unlink mit fremdem Schlüssel Fehler');

  console.log('--- 3) abgelaufener Zeitstempel abgewiesen ---');
  const stale = await signIdentityUnlink(A, HASH, B.id);
  stale.timestamp = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const r3 = await post('/identity/unlink', stale);
  assertEq(r3.status, 400, '3 unlink abgelaufen Status');
  assertEq(r3.json?.error, 'timestamp_expired', '3 unlink abgelaufen Fehler');

  // B ist nach den drei Fehlversuchen noch verknüpft.
  const stillThere = await post('/identity/list', await signIdentityList(A, HASH));
  const idsBefore = (stillThere.json?.linked_identities || []).map((d) => d.device_id);
  assertEq(idsBefore.includes(B.id), true, 'B noch verknüpft nach Fehlversuchen');

  console.log('--- 4) korrekt signiert von A → 200 ---');
  const r4 = await post('/identity/unlink', await signIdentityUnlink(A, HASH, B.id));
  assertEq(r4.status, 200, '4 unlink signiert Status');
  assertEq(r4.json?.ok, true, '4 unlink signiert ok');
  const idsAfter = (r4.json?.linked_identities || []).map((d) => d.device_id);
  assertEq(idsAfter.includes(B.id), false, '4 B entfernt');
  assertEq(idsAfter.includes(C.id), true, '4 C bleibt');

  console.log('\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.message || e));
  for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
} finally {
  child.kill('SIGKILL');
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
