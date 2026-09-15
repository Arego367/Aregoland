// Sicherheits-Regression Aufgabe 282 — POST /directory verlangt einen
// Eigentümer-Nachweis (Signatur über `<id>directory<ts>`).
//
// Angriff (vorher live ausnutzbar): POST /directory hatte KEINE Auth — jeder
// konnte für eine fremde Aregoland-ID einen Public-Key eintragen/überschreiben
// → Identitäts-Übernahme (Signieren als das Opfer) und Lockout (die WS-Klon-
// Erkennung schlägt danach beim echten Eigentümer an). Jetzt blockiert:
//   1. Ohne Signatur/Timestamp                                  → 401 auth_required.
//   2. Public-Key passt nicht zur deviceId                   → 403 key_id_mismatch.
//   3. Echter Opfer-Key, aber mit fremdem Private-Key signiert  → 403 invalid_signature.
//   4. Abgelaufener Timestamp                                    → 400 timestamp_expired.
//   5. Gültige, vom Inhaber signierte Registrierung             → 200, Key liegt im Verzeichnis.
//   6. Update ohne neuen Key, gegen den Verzeichnis-Key signiert → 200.
//   7. Fremder kann einen bestehenden Eintrag NICHT überschreiben (Key bleibt).
//
// Lauf: node signaling-server/directory-auth.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto } from 'crypto';
import { makeIdentity, signDirectory, signDirectoryRemoval, online } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('directory-auth-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

// 1056b: Identitäten VOR dem Server-Start erzeugen — ihre Aregoland-IDs sind
// Fingerabdrücke frisch erzeugter Schlüssel und müssen in die Hand-Freischalt-
// Liste, die der Server beim Start einliest. Die im WS-Login gemeldete Stufe
// zählt nicht mehr (Selbstauskunft ist weg, P1).
// Nur das Opfer ist freigeschaltet — das Verzeichnis verlangt FSK >= 16.
const victim = await makeIdentity();   // ehrlicher Nutzer, dessen ID öffentlich ist
const attacker = await makeIdentity();  // will den Verzeichnis-Key des Opfers kapern

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: {
    ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
    AREGOLAND_ACCOUNT_FSK: JSON.stringify({ [victim.id]: 18 }),
  },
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
async function post(body) {
  const r = await fetch(`${BASE}/directory`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}
// 374 (Punkt 2): /directory/public-key ist entfernt — das Verzeichnis hält nur
// noch Name + ID (367), KEINEN Krypto-Schlüssel mehr. Existenz + Name des
// Eintrags prüfen wir über den reinen Namens-Pfad /directory/name (404 = kein
// Eintrag). Der Anti-Hijack-Schutz von POST/DELETE /directory bleibt unverändert.
async function getDirEntry(id) {
  const r = await fetch(`${BASE}/directory/name?device_id=${encodeURIComponent(id)}`);
  return { status: r.status, json: await r.json().catch(() => null) };
}
async function del(body) {
  const r = await fetch(`${BASE}/directory`, {
    method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}

let failed = false;
let sockets = [];
try {
  await waitForReady();
  console.log('server ready');


  // 1) Roher Angriff von früher: nur IDs/Key, kein Nachweis → 401.
  const r1 = await post({ deviceId: victim.id, displayName: 'Opfer', publicKeyJwk: victim.jwk });
  assertEq(r1.status, 401, '1 unsignierter Eintrag abgelehnt');
  assertEq(r1.json?.error, 'auth_required', '1 Fehler');

  // 2) Angreifer legt EIGENEN Key bei, behauptet aber die Opfer-ID → 403.
  const ts2 = new Date().toISOString();
  const sig2 = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, attacker.priv,
    new TextEncoder().encode(victim.id + 'directory' + ts2));
  const r2 = await post({
    deviceId: victim.id, displayName: 'Hijack', publicKeyJwk: attacker.jwk,
    signature: Buffer.from(sig2).toString('base64'), timestamp: ts2,
  });
  assertEq(r2.status, 403, '2 fremder Public-Key Status');
  assertEq(r2.json?.error, 'key_id_mismatch', '2 fremder Public-Key Fehler');

  // 3) Angreifer legt den ECHTEN Opfer-Key bei, signiert aber mit eigenem
  //    Private-Key (hat den privaten Schlüssel des Opfers nicht) → 403.
  const ts3 = new Date().toISOString();
  const sig3 = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, attacker.priv,
    new TextEncoder().encode(victim.id + 'directory' + ts3));
  const r3 = await post({
    deviceId: victim.id, displayName: 'Hijack', publicKeyJwk: victim.jwk,
    signature: Buffer.from(sig3).toString('base64'), timestamp: ts3,
  });
  assertEq(r3.status, 403, '3 fremde Signatur Status');
  assertEq(r3.json?.error, 'invalid_signature', '3 fremde Signatur Fehler');

  // 4) Gültige Signatur, aber Timestamp 10 Minuten alt → 400.
  const staleTs = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const staleSig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, victim.priv,
    new TextEncoder().encode(victim.id + 'directory' + staleTs));
  const r4 = await post({
    deviceId: victim.id, displayName: 'Opfer', publicKeyJwk: victim.jwk,
    signature: Buffer.from(staleSig).toString('base64'), timestamp: staleTs,
  });
  assertEq(r4.status, 400, '4 abgelaufener Timestamp Status');
  assertEq(r4.json?.error, 'timestamp_expired', '4 abgelaufener Timestamp Fehler');

  // 4b) Bis hier darf KEIN Eintrag fürs Opfer entstanden sein.
  const before = await getDirEntry(victim.id);
  assertEq(before.status, 404, '4b Opfer hat nach Angriffen KEINEN Eintrag');

  // 5) Echte, vom Inhaber signierte Registrierung → 200, Eintrag liegt im Verzeichnis.
  //
  // 1701e: Das Opfer geht HIER online, nicht erst vor Schritt 6. Der
  // Verzeichnis-Eintrag verlangt eine Anker-Zeile in `user_auth` mit FSK >= 16,
  // und die entsteht am WS-Login — ohne sie ist auch eine gueltig signierte
  // Registrierung abzuweisen (sonst entschiede der Riegel danach, ob der
  // Aufrufer sich vorher angemeldet hat, und das hat er in der Hand).
  //
  // Schritt 4b bleibt davon unberuehrt: `POST /directory` ist die EINZIGE Stelle
  // im Server, die in `user_directory` schreibt (eine Messung, kein Vertrauen:
  // `INSERT INTO user_directory` kommt in `server.js` genau einmal vor). Der
  // WS-Login legt dort also nichts an — die Zusicherung „Opfer hat nach den
  // Angriffen KEINEN Eintrag" misst weiter genau das, was sie soll.
  sockets = [await online(TEST_PORT, victim)];
  const r5 = await post(await signDirectory(victim, { displayName: 'Opfer' }));
  assertEq(r5.status, 200, '5 gültige Registrierung Status');
  assertEq(r5.json?.ok, true, '5 gültige Registrierung ok');
  const stored = await getDirEntry(victim.id);
  assertEq(stored.status, 200, '5 Eintrag liegt im Verzeichnis');
  assertEq(stored.json?.display_name, 'Opfer', '5 gespeicherter Name ist der ECHTE Opfer-Name');

  // 6) Folge-Update OHNE neuen Key → 200. 374: kein Server-Schlüssel mehr; das
  //    Opfer muss dafür per WS online sein (Schlüssel live an die Verbindung
  //    gebunden) — es ist es seit Schritt 5.
  const ts6 = new Date().toISOString();
  const sig6 = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, victim.priv,
    new TextEncoder().encode(victim.id + 'directory' + ts6));
  const r6 = await post({
    deviceId: victim.id, displayName: 'Opfer neu',
    signature: Buffer.from(sig6).toString('base64'), timestamp: ts6,
  });
  assertEq(r6.status, 200, '6 Update ohne Key gegen Verzeichnis-Key Status');

  // 7) Angreifer versucht jetzt den BESTEHENDEN Eintrag zu überschreiben — mit
  //    eigenem Key (key_id_mismatch) bzw. ohne Key (kann nicht gegen den
  //    Verzeichnis-Key signieren). Der Opfer-Key bleibt unverändert.
  const ts7 = new Date().toISOString();
  const sig7 = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, attacker.priv,
    new TextEncoder().encode(victim.id + 'directory' + ts7));
  const r7 = await post({
    deviceId: victim.id, displayName: 'Hijack',
    signature: Buffer.from(sig7).toString('base64'), timestamp: ts7,
  });
  assertEq(r7.status, 403, '7 fremde Überschreibung abgelehnt');
  const after = await getDirEntry(victim.id);
  assertEq(after.json?.display_name, 'Opfer neu', '7 Verzeichnis-Eintrag bleibt der ECHTE Opfer-Eintrag');

  // ── Aufgabe 366l: DELETE /directory verlangt denselben Eigentümer-Nachweis ──
  // 8) DELETE ohne Signatur (alter roher Angriff) → 401, Eintrag bleibt.
  const d1 = await del({ deviceId: victim.id });
  assertEq(d1.status, 401, '8 unsignierte Löschung abgelehnt');
  assertEq(d1.json?.error, 'auth_required', '8 Fehler');
  assertEq((await getDirEntry(victim.id)).status, 200, '8 Eintrag bleibt nach unsigniertem DELETE');

  // 9) Angreifer signiert die Löschung mit eigenem Key → 403, Eintrag bleibt.
  const tsD9 = new Date().toISOString();
  const sigD9 = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, attacker.priv,
    new TextEncoder().encode(victim.id + 'directory-delete' + tsD9));
  const d2 = await del({
    deviceId: victim.id, signature: Buffer.from(sigD9).toString('base64'),
    timestamp: tsD9, publicKeyJwk: attacker.jwk,
  });
  assertEq(d2.status, 403, '9 fremde Löschung abgelehnt');
  assertEq(d2.json?.error, 'invalid_signature', '9 Fehler');
  assertEq((await getDirEntry(victim.id)).status, 200, '9 Eintrag bleibt nach fremdem DELETE');

  // 10) Abgelaufener Timestamp, vom Inhaber signiert → 400, Eintrag bleibt.
  const staleD = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const sigStaleD = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, victim.priv,
    new TextEncoder().encode(victim.id + 'directory-delete' + staleD));
  const d3 = await del({
    deviceId: victim.id, signature: Buffer.from(sigStaleD).toString('base64'),
    timestamp: staleD, publicKeyJwk: victim.jwk,
  });
  assertEq(d3.status, 400, '10 abgelaufene Löschung abgelehnt');
  assertEq(d3.json?.error, 'timestamp_expired', '10 Fehler');
  assertEq((await getDirEntry(victim.id)).status, 200, '10 Eintrag bleibt nach abgelaufenem DELETE');

  // 11) Echte, vom Inhaber signierte Löschung → 200, Eintrag ist weg.
  const d4 = await del(await signDirectoryRemoval(victim));
  assertEq(d4.status, 200, '11 gültige Löschung Status');
  assertEq(d4.json?.ok, true, '11 gültige Löschung ok');
  assertEq((await getDirEntry(victim.id)).status, 404, '11 Eintrag ist nach gültigem DELETE weg');

  console.log('\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.message || e));
  for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
} finally {
  try { for (const s of sockets) s.close(); } catch {}
  child.kill('SIGKILL');
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
