// DSGVO-Befund 535f — GET /account/export/:device_id gibt dem Inhaber die
// server-seitig zu seinem KONTO gespeicherten Daten heraus (Art. 15 + 20).
// Abgesichert wie der Kind-Export: nur die eigene, signierte Anfrage; fremde IDs
// und falsche Signaturen werden abgewiesen.
//
// Diese Datei prüft den ZUGANG. Was der Export ausgibt und was bewusst nicht,
// steht in account-export-scope.smoke.mjs (1142n).
//
// Geprüft:
//   1. Ohne Signatur/Timestamp                              → 400.
//   2. requester != Ziel-Gerät (fremdes Konto exportieren)  → 403 access_denied.
//   3. Signatur mit fremdem Schlüssel                       → 403 invalid_signature.
//   4. Gültige, vom Inhaber selbst signierte Anfrage        → 200, device_id passt,
//      und die zuvor registrierte Geräte-Zeile ist im Export enthalten.
//   5. 1139: Der EUDI-Anker steht NICHT im Export — weder als Wert noch
//      irgendwo sonst in der Antwort. Statt des Wertes benennt der Export die
//      Kategorie (Art. 15 DSGVO ist damit gedeckt: was, wozu, wie lange).
//   6.-8. 1142d: Der Zeitstempel läuft nach 5 Minuten ab (beidseitig, auch bei
//      unlesbarem Wert), 9. dasselbe am Kind-Export.
//
// Punkt 5 stand hier bis 1139 andersherum („der Anker MUSS drinstehen") und
// hätte den Riegel als Fehler aussehen lassen. Der Anker verbindet alle Geräte
// und alle Profile einer Person; ein Export ist eine Datei, die durch fremde
// Hände geht. Aras dazu (1142): „Das mit EUDI hat da nichts verloren."
//
// Lauf: node signaling-server/account-export-auth.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto } from 'crypto';
import { makeIdentity, signEudiRegister } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('account-export-auth-smoke.db');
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
// Signiert + holt den Eigen-Export. `signer`/`requesterId`/`pubkey` getrennt
// übergebbar, um Angriffe (fremder Schlüssel, fremde ID) nachzustellen.
async function exportAccount(deviceId, { signer, requesterId, pubkey, omit = false, timestamp } = {}) {
  const ts = timestamp ?? new Date().toISOString();
  // 2955br: requester_id stays in the query, the proof travels in headers (2955cq).
  const params = new URLSearchParams();
  const headers = {};
  if (!omit) {
    const sigRaw = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, signer.priv,
      new TextEncoder().encode(deviceId + 'account_export' + ts));
    params.set('requester_id', requesterId ?? signer.id);
    headers['x-aregoland-signature'] = Buffer.from(sigRaw).toString('base64');
    headers['x-aregoland-timestamp'] = ts;
    headers['x-aregoland-pubkey'] = JSON.stringify(pubkey ?? signer.jwk);
  }
  const r = await fetch(`${BASE}/account/export/${encodeURIComponent(deviceId)}?${params}`, { headers });
  return { status: r.status, json: await r.json().catch(() => null) };
}

let failed = false;
try {
  await waitForReady();
  console.log('server ready');

  const owner = await makeIdentity();
  const attacker = await makeIdentity();
  // 1139: echte Anker-Form (64 Hex, wie generateEudiHashCandidate sie liefert) —
  // sonst prüft Punkt 5 den Riegel nicht an dem Format, das im Betrieb vorkommt.
  const EUDI_HASH = 'e0d1' + '535f1139'.repeat(7) + 'abcd';

  // Vorbereitung: einen Geräte-Anker (eudi_identity_link) für den Inhaber anlegen,
  // damit der Export nachweisbar server-seitige Daten enthält.
  const reg = await post('/eudi/register', await signEudiRegister(owner, EUDI_HASH));
  if (reg.status !== 200) throw new Error('Vorbereitung /eudi/register fehlgeschlagen: ' + JSON.stringify(reg));
  console.log('  ok: Vorbereitung eudi_identity_link angelegt');

  // 1) Ohne Signatur/Timestamp → 400.
  const r1 = await exportAccount(owner.id, { omit: true });
  assertEq(r1.status, 400, '1 ohne Signatur abgelehnt');

  // 2) Fremdes Konto exportieren: Angreifer signiert für die OWNER-ID mit eigenem
  //    Schlüssel und eigener requester_id != device → 403 access_denied.
  const r2 = await exportAccount(owner.id, { signer: attacker });
  assertEq(r2.status, 403, '2 fremdes Konto Status');
  assertEq(r2.json?.error, 'access_denied', '2 fremdes Konto Fehler');

  // 3) requester == device == OWNER, aber mit fremdem Schlüssel signiert
  //    (Angreifer kennt OWNER-ID, hat aber nicht OWNERs Private-Key) → 403.
  const r3 = await exportAccount(owner.id, { signer: attacker, requesterId: owner.id, pubkey: owner.jwk });
  assertEq(r3.status, 403, '3 fremde Signatur Status');
  assertEq(r3.json?.error, 'invalid_signature', '3 fremde Signatur Fehler');

  // 4) Echte, vom Inhaber selbst signierte Anfrage → 200, vollständiger Export.
  const r4 = await exportAccount(owner.id, { signer: owner });
  assertEq(r4.status, 200, '4 gültiger Eigen-Export Status');
  assertEq(r4.json?.export?.device_id, owner.id, '4 device_id im Export');
  // 1142n: Die Zeilen stehen jetzt unter `daten.<Gruppe>` statt als Tabellen-
  // Namen auf oberster Ebene, und die Auskunft ist konto- statt geräte-weit.
  // Was welche Gruppe trägt, steht in `account-export.js`; der Umfang selbst
  // wird in account-export-scope.smoke.mjs geprüft.
  assertEq(Array.isArray(r4.json?.export?.daten?.geraete), true, '4 Geräte-Zeilen sind eine Liste');
  const eudiRow = (r4.json?.export?.daten?.geraete ?? []).find((r) => r.device_id === owner.id);
  assertEq(!!eudiRow, true, '4 registrierte Anker-Zeile enthalten');
  assertEq(eudiRow?.device_id, owner.id, '4 Geräte-ID im Anker korrekt');

  // 5) 1139/1142n: Der Anker-WERT ist nirgends in der Antwort — auch nicht in
  //    einer Ecke, an die beim Bauen niemand gedacht hat. Darum über den ganzen
  //    Text geprüft und nicht Feld für Feld. Seit 1142n steht `eudi_hash` in
  //    KEINER abgefragten Spalte mehr (kein `SELECT *`); an seiner Stelle nennt
  //    der Export die Kategorie mit Zweck und Frist.
  const rohText = JSON.stringify(r4.json);
  assertEq(rohText.includes(EUDI_HASH), false, '5 Anker-Wert nirgends im Export');
  assertEq(String(r4.json?.export?.eudi_anker ?? '').startsWith('EUDI-Anker vorhanden'), true,
    '5 Kategorie statt Wert (Art. 15: was, wozu, wie lange)');
  assertEq('eudi_hash' in (eudiRow ?? {}), false, '5 die Geräte-Zeile hat gar keine Anker-Spalte mehr');
  assertEq((r4.json?.export?.daten?.konto ?? []).some((z) => 'eudi_hash' in z), false,
    '5 auch die Konto-Zeile trägt keine Anker-Spalte');

  // 6) 1142d: Der Zeitstempel läuft ab. Er hing bisher nur in der Signatur, sein
  //    Alter prüfte niemand — eine einmal erzeugte Export-Adresse blieb damit
  //    für immer gültig. Und weil beim GET alles in der Adresse selbst steht
  //    (Kennung, Zeit, Signatur, Public-Key), genügte es, sie einmal irgendwo
  //    aufzuschnappen. Signiert wird hier über den ALTEN Zeitstempel, die
  //    Signatur ist also echt: was hier abweist, ist allein die Frist.
  const jahrAlt = new Date(Date.now() - 365 * 24 * 60 * 60 * 1000).toISOString();
  const r6 = await exportAccount(owner.id, { signer: owner, timestamp: jahrAlt });
  assertEq(r6.status, 400, '6 ein Jahr alter Zeitstempel Status');
  assertEq(r6.json?.error, 'timestamp_expired', '6 ein Jahr alter Zeitstempel Fehler');

  // 7) Auch knapp daneben zählt — sonst wäre die Grenze nur Zierde. Zehn
  //    Minuten liegen außerhalb des Fünf-Minuten-Fensters.
  const zehnMin = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  assertEq((await exportAccount(owner.id, { signer: owner, timestamp: zehnMin })).status, 400,
    '7a zehn Minuten alt → 400');
  // Und die Gegenrichtung: ein Zettel aus der Zukunft ist genauso wenig frisch.
  const zukunft = new Date(Date.now() + 10 * 60 * 1000).toISOString();
  assertEq((await exportAccount(owner.id, { signer: owner, timestamp: zukunft })).status, 400,
    '7b zehn Minuten in der Zukunft → 400');
  // Eine leichte Uhren-Abweichung sperrt dagegen nicht aus (das Fenster gilt
  // beidseitig) — sonst wäre die Frist ein Ausschluss-Grund für Geräte mit
  // ungenau gehender Uhr.
  const eineMinute = new Date(Date.now() - 60 * 1000).toISOString();
  assertEq((await exportAccount(owner.id, { signer: owner, timestamp: eineMinute })).status, 200,
    '7c eine Minute alt geht durch');

  // 8) Ein Zeitstempel, der sich gar nicht als Zeit lesen lässt, gilt als
  //    abgelaufen. Die verbreitete Kurzform `Math.abs(Date.now() - new
  //    Date(ts).getTime()) > FENSTER` rechnet hier mit NaN, und `NaN > x` ist
  //    false — der Zettel wäre wieder unbegrenzt gültig, ohne dass es jemandem
  //    auffällt.
  const r8 = await exportAccount(owner.id, { signer: owner, timestamp: 'irgendwann' });
  assertEq(r8.status, 400, '8 unlesbarer Zeitstempel Status');
  assertEq(r8.json?.error, 'timestamp_expired', '8 unlesbarer Zeitstempel Fehler');

  // 8b) Die zweite Zeit-Schreibweise des Hauses: Millisekunden statt ISO (so
  //     signiert z.B. /whoami). Aus einem Query-Parameter kommt sie als
  //     Ziffern-STRING an, und `new Date('1786582974993')` ist Invalid Date —
  //     ohne Ziffern-Weiche im Helfer kassierte ein Aufrufer, der dieses Muster
  //     kopiert, ein stilles 400 bei völlig richtiger Uhr.
  assertEq((await exportAccount(owner.id, { signer: owner, timestamp: String(Date.now()) })).status, 200,
    '8b frische Millisekunden gehen durch');
  assertEq((await exportAccount(owner.id, { signer: owner, timestamp: String(Date.now() - 10 * 60 * 1000) })).status, 400,
    '8c alte Millisekunden → 400');

  // 9) Dieselbe Frist am zweiten Export-Weg: GET /child-settings/export/:child_id
  //    (der Verwalter-/Eigen-Verlauf, den die App beim Export mitzieht). Die
  //    beiden Export-Endpunkte waren die einzigen signierten ohne Frist.
  //    Die Frist greift VOR der Signatur- und Konto-Prüfung — darum steht hier
  //    eine erfundene Signatur: frisch gäbe das 403, alt gibt es 400. Genau
  //    dieser Unterschied zeigt, dass die Frist wirklich zuerst läuft.
  async function exportChild(timestamp) {
    // 2944 #22: the proof in headers like the app (2955cq), not in the URL.
    const params = new URLSearchParams({ requester_id: owner.id });
    const r = await fetch(`${BASE}/child-settings/export/${encodeURIComponent(owner.id)}?${params}`, {
      headers: { 'x-aregoland-signature': 'AAAA', 'x-aregoland-timestamp': timestamp },
    });
    return { status: r.status, json: await r.json().catch(() => null) };
  }
  const r9alt = await exportChild(jahrAlt);
  assertEq(r9alt.status, 400, '9a Kind-Export, alter Zeitstempel Status');
  assertEq(r9alt.json?.error, 'timestamp_expired', '9a Kind-Export, alter Zeitstempel Fehler');
  const r9frisch = await exportChild(new Date().toISOString());
  assertEq(r9frisch.status, 403, '9b frisch kommt bis zur Signaturprüfung durch');
  assertEq(r9frisch.json?.error, 'invalid_signature', '9b und scheitert erst dort');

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
