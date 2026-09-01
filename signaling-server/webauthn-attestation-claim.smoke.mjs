// Aufgabe 1011m — Eine Behauptung darf nicht als Beweis gespeichert werden.
//
// Der Fall: Für `key_material=hardware-webauthn` lief das mitgeschickte
// `attestation`-Feld bis hierher durch `validateAttestationFormat()`, und dessen
// Ergebnis landete direkt in `attestation_verified`. Dieser Check prüft aber nur
// „sieht aus wie CBOR mit Map-Header, 32..4096 Bytes" — das erfüllt jeder
// Client, der ein paar passende Bytes schickt. Ein `attestation_verified = true`
// daraus ist eine Behauptung im Gewand eines Beweises (S7: eine Zusage ohne
// Beweis ist Werbung).
//
// Getestet wird darum genau das, was ein Angreifer täte: irgendein Byte-Salat,
// der zufällig wie CBOR aussieht, mit der Behauptung „mein Schlüssel liegt in
// Hardware". Das Gerät darf sich verknüpfen (Attestierung ist Härtung, kein
// Tor) und seine BEHAUPTUNG darf gespeichert werden — aber `attestation_verified`
// muss falsch bleiben. Nur die echte Ketten-Verifikation (Android, siehe
// `android-attestation.smoke.mjs`) darf das Flag setzen.
//
// Ohne Server-Neustart läuft das nicht: geprüft wird die echte Endpunkt-Logik
// von /identity/link und /eudi/register, nicht eine nachgebaute Kopie.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { makeIdentity, signIdentityLink, signEudiRegister } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('webauthn-attestation-claim-smoke.db');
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
    if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code}, signal=${childExit.signal})`);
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

/**
 * 64 Bytes, deren erstes Byte den CBOR-Major-Type 5 (Map) trägt — genau das,
 * was `validateAttestationFormat` für `hardware-webauthn` sehen will. Sonst
 * reiner Füll-Salat: es ist KEINE echte Attestierung und beweist nichts.
 */
const FAKE_ATTESTATION = (() => {
  const bytes = new Uint8Array(64);
  bytes[0] = 0xa3; // Major Type 5 (Map), 3 Einträge — besteht den Formatcheck
  for (let i = 1; i < bytes.length; i++) bytes[i] = i;
  return Buffer.from(bytes).toString('base64url');
})();

let failed = false;
try {
  await waitForReady();
  console.log('server ready');

  // Vorprobe: Der Salat besteht den Formatcheck wirklich. Ohne die wäre der
  // Test unten grün, weil das Format durchfiel — und nicht, weil die Behauptung
  // richtig abgewiesen wurde. Genau dieser Irrtum macht so einen Test wertlos.
  assert(FAKE_ATTESTATION.length > 40, '0 Attrappe hat plausible Größe');
  assertEq(Buffer.from(FAKE_ATTESTATION, 'base64url')[0] >> 5, 5, '0 Attrappe trägt CBOR-Map-Header');

  // 1) /identity/link mit behaupteter WebAuthn-Hardware.
  console.log('--- /identity/link hardware-webauthn (behauptet) ---');
  const dev = await makeIdentity();
  const HASH = 'eudi-hash-1011m';
  const r1 = await post('/identity/link', await signIdentityLink(dev, HASH, {
    device_name: 'PC mit Behauptung',
    key_material: 'hardware-webauthn',
    attestation: FAKE_ATTESTATION,
  }));
  assertEq(r1.status, 200, '1 Verknüpfung gelingt (Gerät bleibt nutzbar)');
  const me1 = findDevice(r1.json?.linked_identities, dev.id);
  assert(!!me1, '1 Gerät in linked_identities');
  assertEq(me1.key_material, 'hardware-webauthn', '1 Behauptung wird als Behauptung gespeichert');
  assertEq(me1.attestation_verified, false, '1 Formatcheck zählt NICHT als Verifikation');

  // 2) Zweiter Anlauf darf nichts hochstufen (der Update-Pfad ist ein eigener
  //    Zweig im Server — er hatte dieselbe Zeile).
  console.log('--- /identity/link erneut ---');
  const r2 = await post('/identity/link', await signIdentityLink(dev, HASH, {
    device_name: 'PC mit Behauptung, zweiter Anlauf',
    key_material: 'hardware-webauthn',
    attestation: FAKE_ATTESTATION,
  }));
  assertEq(r2.status, 200, '2 erneute Verknüpfung Status');
  assertEq(findDevice(r2.json?.linked_identities, dev.id).attestation_verified, false,
    '2 bleibt unverifiziert');

  // 3) /eudi/register trägt dieselbe Stelle — dort wurde sie separat gepflegt.
  console.log('--- /eudi/register hardware-webauthn (behauptet) ---');
  const dev3 = await makeIdentity();
  const HASH3 = 'eudi-hash-1011m-register';
  const reg = await post('/eudi/register', await signEudiRegister(dev3, HASH3, {
    key_material: 'hardware-webauthn',
    attestation: FAKE_ATTESTATION,
  }));
  assert(reg.status === 200 || reg.status === 201, '3 Registrierung angenommen');
  const me3 = findDevice(reg.json?.linked_identities, dev3.id);
  if (me3) {
    assertEq(me3.attestation_verified, false, '3 auch bei der Registrierung nicht verifiziert');
  } else {
    // Der Register-Endpunkt liefert die Geräteliste nicht in jeder Fassung mit —
    // dann über die Verknüpfung nachsehen statt still durchzuwinken.
    const back = await post('/identity/link', await signIdentityLink(dev3, HASH3, {
      device_name: 'Nachschau', key_material: 'hardware-webauthn', attestation: FAKE_ATTESTATION,
    }));
    assertEq(findDevice(back.json?.linked_identities, dev3.id).attestation_verified, false,
      '3 auch bei der Registrierung nicht verifiziert (über /identity/link nachgesehen)');
  }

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
