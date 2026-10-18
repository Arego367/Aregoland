// Sicherheits-Regression Aufgabe 289 — /eudi/register und /identity/link
// verlangen einen Eigentümer-Nachweis (ECDSA, selbst-zertifizierende ID-Bindung,
// max. 5 Min), gleiche Mechanik wie /child-link (281), /directory (282),
// /fsk/eudi-upgrade (284).
//
// /eudi/register — Angriff (vorher live): Wer eine fremde Aregoland-ID kennt,
// konnte einen EUDI-Hash-Eintrag für diese ID setzen → fremde ID an den eigenen
// Hash binden. Jetzt:
//   1. Ohne Signatur/Timestamp                        → 401 auth_required.
//   2. Falscher Public-Key (passt nicht zur ID)        → 403 key_id_mismatch.
//   3. Echter Opfer-Key, fremde Signatur               → 403 invalid_signature.
//   4. Abgelaufener Timestamp                          → 400 timestamp_expired.
//   5. Signatur auf anderen Hash umgehängt             → 403 invalid_signature.
//   6. Gültige, selbst signierte Registrierung         → 200.
//
// /identity/link — Angriff (vorher live): Wer einen EUDI-Hash kennt, konnte ein
// FREMDES Gerät (fremde Aregoland-ID) an den Hash hängen = Konto-Zugriff. Jetzt
// muss das verknüpfte Gerät die Verknüpfung selbst signieren:
//   7. Neue Verknüpfung ohne Signatur                  → 401 auth_required.
//   8. Fremder Public-Key (passt nicht zur ID)          → 403 key_id_mismatch.
//   9. Fremdes Gerät anhängen (Opfer-Key, fremde Sig.)  → 403 invalid_signature.
//  10. Abgelaufener Timestamp                           → 400 timestamp_expired.
//  11. Gültige, vom Gerät signierte Verknüpfung         → 200.
//  12. Idempotenter Schreib-Pfad (Hardware) OHNE Nachweis → 403 not_this_device (1171).
//  13. Reiner Herzschlag ohne Nachweis                   → 200, bleibt signaturfrei
//      (auch mit einem Namen im Body — den hält der Server seit 3409 nicht).
//  14. Eigene Hardware-Angabe, vom Gerät nachgewiesen    → 200.
//
// Lauf: node signaling-server/eudi-identity-auth.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto } from 'crypto';
import { makeIdentity, signEudiRegister, signIdentityLink } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('eudi-identity-auth-smoke.db');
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
const b64 = (buf) => Buffer.from(buf).toString('base64');
const enc = (s) => new TextEncoder().encode(s);

let failed = false;
try {
  await waitForReady();
  console.log('server ready');

  // Angreifer-Schlüsselpaar — kennt fremde IDs, hat aber nie deren Private-Key.
  const attackerKp = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const attackerJwk = await subtle.exportKey('jwk', attackerKp.publicKey);

  // ── /eudi/register ───────────────────────────────────────────────────────
  console.log('--- /eudi/register ---');
  const victim = await makeIdentity();   // Opfer, dessen ID öffentlich ist
  const HASH = 'eudi-hash-289-victim';

  // 1) Roher Angriff: nur ID + Hash, kein Nachweis → 401.
  const r1 = await post('/eudi/register', { device_id: victim.id, eudi_hash: HASH });
  assertEq(r1.status, 401, '1 unsignierte Registrierung abgelehnt');
  assertEq(r1.json?.error, 'auth_required', '1 Fehler auth_required');

  // 2) Angreifer legt eigenen Schlüssel bei (passt nicht zur Opfer-ID) → 403.
  const ts2 = new Date().toISOString();
  const sig2 = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, attackerKp.privateKey,
    enc(victim.id + 'eudi_register' + HASH + ts2));
  const r2 = await post('/eudi/register', {
    device_id: victim.id, eudi_hash: HASH,
    public_key_jwk: attackerJwk, signature: b64(sig2), timestamp: ts2,
  });
  assertEq(r2.status, 403, '2 fremder Public-Key Status');
  assertEq(r2.json?.error, 'key_id_mismatch', '2 fremder Public-Key Fehler');

  // 3) Angreifer legt ECHTEN Opfer-Key bei, signiert aber mit eigenem Key → 403.
  const ts3 = new Date().toISOString();
  const sig3 = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, attackerKp.privateKey,
    enc(victim.id + 'eudi_register' + HASH + ts3));
  const r3 = await post('/eudi/register', {
    device_id: victim.id, eudi_hash: HASH,
    public_key_jwk: victim.jwk, signature: b64(sig3), timestamp: ts3,
  });
  assertEq(r3.status, 403, '3 fremde Signatur Status');
  assertEq(r3.json?.error, 'invalid_signature', '3 fremde Signatur Fehler');

  // 4) Gültige Opfer-Signatur, aber Timestamp 10 Minuten alt → 400.
  const staleTs = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const staleSig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, victim.priv,
    enc(victim.id + 'eudi_register' + HASH + staleTs));
  const r4 = await post('/eudi/register', {
    device_id: victim.id, eudi_hash: HASH,
    public_key_jwk: victim.jwk, signature: b64(staleSig), timestamp: staleTs,
  });
  assertEq(r4.status, 400, '4 abgelaufener Timestamp Status');
  assertEq(r4.json?.error, 'timestamp_expired', '4 abgelaufener Timestamp Fehler');

  // 5) Signatur für HASH wird auf einen ANDEREN Hash umgehängt → 403.
  const okBody = await signEudiRegister(victim, HASH);
  const r5 = await post('/eudi/register', { ...okBody, eudi_hash: 'eudi-hash-289-OTHER' });
  assertEq(r5.status, 403, '5 Hash-Umhängung Status');
  assertEq(r5.json?.error, 'invalid_signature', '5 Hash-Umhängung Fehler');

  // 6) Gültige, selbst signierte Registrierung → 200.
  const r6 = await post('/eudi/register', await signEudiRegister(victim, HASH));
  assertEq(r6.status, 200, '6 gültige Registrierung Status');
  assertEq(r6.json?.ok, true, '6 gültige Registrierung ok');

  // ── /identity/link ────────────────────────────────────────────────────────
  console.log('--- /identity/link ---');
  const device = await makeIdentity();   // legitimes neues Gerät
  const LINK_HASH = 'eudi-hash-289-link';

  // 7) Neue Verknüpfung ohne Signatur → 401.
  const r7 = await post('/identity/link', { eudi_hash: LINK_HASH, device_id: device.id, device_name: 'Gerät' });
  assertEq(r7.status, 401, '7 unsignierte Verknüpfung abgelehnt');
  assertEq(r7.json?.error, 'auth_required', '7 Fehler auth_required');

  // 8) Fremder Public-Key (passt nicht zur device.id) → 403.
  const ts8 = new Date().toISOString();
  const sig8 = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, attackerKp.privateKey,
    enc(device.id + 'identity_link' + LINK_HASH + ts8));
  const r8 = await post('/identity/link', {
    eudi_hash: LINK_HASH, device_id: device.id,
    public_key_jwk: attackerJwk, signature: b64(sig8), timestamp: ts8,
  });
  assertEq(r8.status, 403, '8 fremder Public-Key Status');
  assertEq(r8.json?.error, 'key_id_mismatch', '8 fremder Public-Key Fehler');

  // 9) KERN-ANGRIFF: Fremdes Gerät anhängen. Angreifer kennt device.id und dessen
  //    öffentlichen Key, hat aber nicht den Private-Key → kann nicht signieren → 403.
  const ts9 = new Date().toISOString();
  const sig9 = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, attackerKp.privateKey,
    enc(device.id + 'identity_link' + LINK_HASH + ts9));
  const r9 = await post('/identity/link', {
    eudi_hash: LINK_HASH, device_id: device.id,
    public_key_jwk: device.jwk, signature: b64(sig9), timestamp: ts9,
  });
  assertEq(r9.status, 403, '9 fremdes Gerät anhängen Status');
  assertEq(r9.json?.error, 'invalid_signature', '9 fremdes Gerät anhängen Fehler');

  // 10) Gültige Signatur, Timestamp 10 Minuten alt → 400.
  const staleTs2 = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const staleSig2 = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, device.priv,
    enc(device.id + 'identity_link' + LINK_HASH + staleTs2));
  const r10 = await post('/identity/link', {
    eudi_hash: LINK_HASH, device_id: device.id,
    public_key_jwk: device.jwk, signature: b64(staleSig2), timestamp: staleTs2,
  });
  assertEq(r10.status, 400, '10 abgelaufener Timestamp Status');
  assertEq(r10.json?.error, 'timestamp_expired', '10 abgelaufener Timestamp Fehler');

  // 11) Gültige, vom Gerät selbst signierte Verknüpfung → 200.
  const r11 = await post('/identity/link', await signIdentityLink(device, LINK_HASH, { device_name: 'Mein Gerät' }));
  assertEq(r11.status, 200, '11 gültige Verknüpfung Status');
  assertEq(r11.json?.ok, true, '11 gültige Verknüpfung ok');

  // 12) Aufgabe 1171: Der Idempotenz-Zweig war ein SCHREIBWEG AUF FREMDE ZEILEN.
  //     Er schrieb `device_name` (seit 3409 weg) und die Hardware-Merkmale auf jede
  //     Zeile unter dem Anker — und der Anker ist ein Geheimnis der ganzen
  //     Konto-Familie, auch jedes abgespaltenen Profils. Bis 1171 stand hier die
  //     Erwartung 200 („darf ohne Signatur durch"); genau das war die Lücke. Ein
  //     Gerät meldet seine eigene Hardware, nicht die einer fremden Zeile — und
  //     wer es ist, entscheidet der Nachweis (S17).
  const r12 = await post('/identity/link', { eudi_hash: LINK_HASH, device_id: device.id, key_material: 'hardware-webauthn' });
  assertEq(r12.status, 403, '12 Umschreiben ohne Nachweis Status');
  assertEq(r12.json?.error, 'not_this_device', '12 Umschreiben ohne Nachweis Fehler');

  // 13) Der reine Herzschlag (keine Hardware-Angabe) bleibt signaturfrei — er
  //     behauptet nichts über die Zeile, er frischt nur das Lebenszeichen auf.
  //     Ein mitgeschickter Name ändert daran nichts: der Server hält keinen (3409).
  const r13 = await post('/identity/link', { eudi_hash: LINK_HASH, device_id: device.id, device_name: 'Neuer Name' });
  assertEq(r13.status, 200, '13 Herzschlag ohne Signatur Status');
  assertEq(r13.json?.ok, true, '13 Herzschlag ok');

  // 14) Mit Nachweis meldet das Gerät seine eigene Hardware weiterhin.
  const r14 = await post('/identity/link', await signIdentityLink(device, LINK_HASH, { key_material: 'hardware-webauthn' }));
  assertEq(r14.status, 200, '14 eigene Angabe mit Nachweis Status');
  assertEq(r14.json?.ok, true, '14 eigene Angabe ok');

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
