// Sicherheits-Regression Aufgabe 1171 — Die Trennung eines abgespaltenen Profils
// sitzt am SERVER, nicht in einem Filter der Oberfläche.
//
// Ein abgespaltenes Profil (2.7.3) ist ein getrenntes Konto, teilt sich aber den
// `eudi_hash` als Server-Anker mit dem Haupt-Konto. Solange der Server alle Zeilen
// unter dem Anker herausgab und erst die App aussortierte, war die Trennung eine
// Anzeige-Entscheidung: ein Fehler im Filter, ein neuer Leser der Liste oder ein
// anderer Client, und sie war weg. Schutz wird unmöglich gemacht, nicht verboten
// (S12) — also entscheidet es der Server, der weiß, wer fragt.
//
// Zwei Lücken waren offen (die anderen Grenzen — Entfernen, Wolke-Modus,
// Widerruf-Flag — sperren abgespaltene Profile längst mit 403):
//
//   A) ANSEHEN.    `/identity/list` gab jedem, der den Anker kannte, ALLE Zeilen
//                  darunter. Ein abgespaltenes Profil bekam damit die Geräte des
//                  Haupt-Kontos samt Namen, Online-Zustand und Wolke-Modus.
//   B) UMSCHREIBEN. Der signaturfreie Idempotenz-Pfad von `/identity/link` schrieb
//                  `device_name` und die Hardware-Merkmale auf JEDE Zeile unter dem
//                  Anker — ein Eingriff über die Trennungsgrenze hinweg. Den Namen
//                  hält der Server seit 3409 gar nicht mehr; geprüft wird an
//                  `key_material`, das der Riegel weiter schützt.
//
// Geprüft wird:
//   1. /identity/list ohne Nachweis (nur Anker) → 401. Der Anker allein öffnet nichts.
//   2. Normales Gerät A → sieht seinen Haupt-Cluster (A, B, Nest), NICHT das Profil.
//   3. Geschwister-Gerät B → sieht denselben Cluster. Multi-Device bleibt heil.
//   4. Abgespaltenes Profil S → sieht NUR sich selbst.
//   5. S nennt eine fremde device_id ohne Nachweis → 401 (Selbstauskunft zählt nicht, S17).
//   6. S signiert korrekt, behauptet dabei aber A's ID → 401.
//   7. Gerät ganz ohne Zeile unter dem Anker → 403 caller_not_linked_under_eudi.
//   8. /eudi/recover (der Pfad ohne Aufrufer) nennt ÜBERHAUPT kein Gerät mehr —
//      auch nicht die des Haupt-Kontos. Das war die letzte Tür, durch die ein
//      abgespaltenes Profil über den geteilten Anker an fremde Geräte kam.
//   9. /identity/link als reiner Herzschlag ohne Nachweis → keine Geräte-Liste zurück.
//  10. S schreibt A's Hardware-Angabe um → 403 not_this_device, A unverändert.
//  11. Auch das Geschwister-Gerät B schreibt A nicht um → 403.
//  12. B meldet SEINE Hardware (signiert) → 200 und steht in A's Liste; ein
//      mitgeschickter Name wird nicht gespeichert (3409: kein `device_name`).
//  13. B signiert, setzt aber A's ID in den Body → 403 (fremder Schlüssel zur ID).
//  14. Der Weg der APP: Ausweis über den `x-session-token` aus dem WS-Handshake —
//      A sieht seinen Cluster, S nur sich selbst, ohne eine einzige Signatur.
//  15. Eine WS-Sitzung, die ihre ID nur BEHAUPTET hat (kein signierter
//      Handshake), bekommt gar keinen Token — und nimmt dem echten Eigentümer
//      seinen auch nicht weg. Sonst wäre der Umweg offen: unter fremder ID
//      anmelden und ihr die laufende Sitzung entwerten (S17).
//  16. Ein Gerät, EIN Token: eine zweite eigene Sitzung (Anruf, Helfer) bekommt
//      denselben und entwertet den zuerst abgelegten nicht.
//
// Schwester-Regression: `separated-profile-cluster-control.smoke.mjs` (322b) deckt
// die STEUER-Seite ab — Entfernen, Wolke-Modus, Abspalten. Hier geht es um Ansehen
// und Umbenennen, die beiden Grenzen, die dort noch fehlten.
//
// Lauf: node signaling-server/identity-cluster-separation.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import {
  makeIdentity, online, signEudiRegister, signIdentityLink, signIdentityList, signIdentitySeparate,
} from './test-child-identity.mjs';
import { WebSocket } from './websocket-client.js';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('identity-cluster-separation-smoke.db');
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
child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
let childExit = null;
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
async function post(path, body, headers = {}) {
  const r = await fetch(`${BASE}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
  // Roh-Text mitgeben: Fall 8 prüft, dass eine fremde Geräte-ID NIRGENDWO in der
  // Antwort steht — auch nicht in einem Feld, das erst später dazukommt.
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* kein JSON — json bleibt null */ }
  return { status: r.status, json, text };
}
const idsOf = (resp) => (resp.json?.linked_identities || []).map((d) => d.device_id).sort();
const keyOf = (resp, id) => (resp.json?.linked_identities || []).find((d) => d.device_id === id)?.key_material ?? null;

let failed = false;
try {
  await waitForReady();
  console.log('server ready');

  const HASH = 'eudi-hash-1171-cluster-separation';

  // ── Aufbau: Haupt-Konto mit drei Zeilen + ein abgespaltenes Profil ────────
  const A = await makeIdentity();
  const B = await makeIdentity();
  const NEST = await makeIdentity();
  const FREMD = await makeIdentity();     // steht unter keinem Anker
  const S = await makeIdentity();         // wird das abgespaltene Profil

  assertEq((await post('/eudi/register', await signEudiRegister(A, HASH))).status, 200, 'setup: A registriert (Gründer)');
  assertEq((await post('/identity/link', await signIdentityLink(A, HASH, { key_material: 'software' }))).status, 200, 'setup: A verknüpft');
  assertEq((await post('/identity/link', await signIdentityLink(B, HASH))).status, 200, 'setup: B verknüpft');
  assertEq((await post('/identity/link', await signIdentityLink(NEST, HASH, { role: 'storage' }))).status, 200, 'setup: Nest verknüpft');
  // Abgespalten wird per `action:'mark'` (Konto-Hygiene, „dieses Gerät gehört nicht
  // mehr zu mir"). Das Ergebnis ist dieselbe Zeile mit `is_separated=1` wie beim
  // Anlegen eines neuen Profils — nur ohne den FSK-18-Riegel, der allein am
  // ANLEGEN hängt (1057c) und hier nichts prüft, was diese Regression angeht.
  assertEq((await post('/identity/link', await signIdentityLink(S, HASH))).status, 200, 'setup: S verknüpft');
  assertEq((await post('/identity/separate', await signIdentitySeparate(A, HASH, 'mark', S.id))).status, 200, 'setup: S abgespalten');

  const HAUPT_CLUSTER = [A.id, B.id, NEST.id].sort();

  // ── A) Ansehen ────────────────────────────────────────────────────────────
  console.log('--- 1) der Anker allein öffnet die Liste nicht mehr ---');
  const r1 = await post('/identity/list', { eudi_hash: HASH });
  assertEq(r1.status, 401, '1 ohne Nachweis Status');
  assertEq(r1.json?.error, 'auth_required', '1 ohne Nachweis Fehler');

  console.log('--- 2) normales Gerät A sieht seinen Haupt-Cluster ---');
  const r2 = await post('/identity/list', await signIdentityList(A, HASH));
  assertEq(r2.status, 200, '2 A Status');
  assertEq(JSON.stringify(idsOf(r2)), JSON.stringify(HAUPT_CLUSTER), '2 A sieht A + B + Nest');
  assertEq(idsOf(r2).includes(S.id), false, '2 A sieht das abgespaltene Profil NICHT');

  console.log('--- 3) Geschwister-Gerät B sieht dasselbe (Multi-Device unberührt) ---');
  const r3 = await post('/identity/list', await signIdentityList(B, HASH));
  assertEq(r3.status, 200, '3 B Status');
  assertEq(JSON.stringify(idsOf(r3)), JSON.stringify(HAUPT_CLUSTER), '3 B sieht seine Geschwister vollständig');

  console.log('--- 4) das abgespaltene Profil sieht NUR sich selbst ---');
  const r4 = await post('/identity/list', await signIdentityList(S, HASH));
  assertEq(r4.status, 200, '4 S Status');
  assertEq(JSON.stringify(idsOf(r4)), JSON.stringify([S.id]), '4 S sieht ausschließlich seine eigene Zeile');

  console.log('--- 5) fremde ID behaupten, ohne sie zu belegen ---');
  const r5 = await post('/identity/list', { eudi_hash: HASH, device_id: A.id });
  assertEq(r5.status, 401, '5 behauptete ID ohne Nachweis Status');

  console.log('--- 6) korrekt signiert, aber mit fremder ID im Body ---');
  const gefaelscht = await signIdentityList(S, HASH);
  gefaelscht.device_id = A.id;   // Signatur + Schlüssel bleiben die von S
  const r6 = await post('/identity/list', gefaelscht);
  assertEq(r6.status, 401, '6 fremde ID mit eigener Signatur Status');

  console.log('--- 7) Gerät ohne Zeile unter diesem Anker ---');
  const r7 = await post('/identity/list', await signIdentityList(FREMD, HASH));
  assertEq(r7.status, 403, '7 nicht verknüpft Status');
  assertEq(r7.json?.error, 'caller_not_linked_under_eudi', '7 nicht verknüpft Fehler');

  console.log('--- 8) /eudi/recover nennt ÜBERHAUPT keine Geräte ---');
  // Der Endpunkt verlangt keinen Nachweis (662, Testphasen-Interim) — ein
  // abgespaltenes Profil hat den geteilten Anker lokal und konnte sich hier
  // genau die Liste holen, die /identity/list ihm verwehrt. Ein Riegel, der nur
  // greift, wenn der Fragende sich freiwillig ausweist, wäre keiner (S12); also
  // fällt das Feld weg. Es begründete allein die Wahl „bestehendes Gerät
  // ablösen", die es in der Oberfläche nie gab.
  const r8 = await post('/eudi/recover', { eudi_hash: HASH });
  assertEq(r8.json?.found, true, '8 recover findet das Konto weiter');
  assertEq('linked_identities' in (r8.json ?? {}), false, '8 recover trägt gar keine Geräte-Liste mehr');
  assertEq(r8.text.includes(S.id), false, '8 das abgespaltene Profil steht nirgends in der Antwort');
  assertEq(r8.text.includes(B.id), false, '8 auch kein Geschwister-Gerät des Haupt-Kontos');
  assertEq(r8.text.includes(NEST.id), false, '8 auch nicht das Nest');
  // Was die Wiederherstellung braucht, ist noch da: das Recovery-Ziel.
  assertEq(r8.json?.device_id, A.id, '8 das Recovery-Ziel steht weiter drin');

  console.log('--- 9) reiner Herzschlag ohne Nachweis bekommt keine Liste ---');
  const r9 = await post('/identity/link', { eudi_hash: HASH, device_id: S.id });
  assertEq(r9.status, 200, '9 Herzschlag Status (bleibt signaturfrei)');
  assertEq(JSON.stringify(idsOf(r9)), JSON.stringify([]), '9 Herzschlag bekommt keine Geräte-Liste');

  // ── B) Umschreiben ────────────────────────────────────────────────────────
  console.log('--- 10) abgespaltenes Profil schreibt ein Gerät des Haupt-Kontos um ---');
  const r10 = await post('/identity/link', { eudi_hash: HASH, device_id: A.id, key_material: 'hardware-webauthn' });
  assertEq(r10.status, 403, '10 fremde Zeile umschreiben Status');
  assertEq(r10.json?.error, 'not_this_device', '10 fremde Zeile umschreiben Fehler');
  const nachher = await post('/identity/list', await signIdentityList(A, HASH));
  assertEq(keyOf(nachher, A.id), 'software', '10 A unverändert');

  console.log('--- 11) auch ein Geschwister-Gerät schreibt eine fremde Zeile nicht um ---');
  const r11 = await post('/identity/link', { eudi_hash: HASH, device_id: A.id, key_material: 'hardware-android' });
  assertEq(r11.status, 403, '11 Geschwister-Umschreiben Status');
  assertEq(keyOf(await post('/identity/list', await signIdentityList(A, HASH)), A.id), 'software', '11 A weiter unverändert');

  console.log('--- 12) ein Gerät meldet seine EIGENE Hardware; ein Name bleibt nicht liegen ---');
  const r12 = await post('/identity/link', await signIdentityLink(B, HASH, { key_material: 'hardware-webauthn', device_name: 'B neu benannt' }));
  assertEq(r12.status, 200, '12 eigene Angabe Status');
  const r12list = await post('/identity/list', await signIdentityList(A, HASH));
  assertEq(keyOf(r12list, B.id), 'hardware-webauthn', '12 die eigene Angabe steht in der Liste');
  // 3409 (Aras 661g): kein Gerätename auf dem Server — weder in der Liste noch im Bestand.
  assertEq(r12list.text.includes('B neu benannt'), false, '12 der mitgeschickte Name steht nirgends');
  assertEq((r12list.json?.linked_identities || []).some((d) => 'device_name' in d), false, '12 keine Zeile trägt device_name');

  console.log('--- 13) eigene Signatur, fremde ID im Body ---');
  const bAufA = await signIdentityLink(B, HASH, { key_material: 'hardware-android' });
  bAufA.device_id = A.id;    // Signatur + public_key_jwk bleiben die von B
  const r13 = await post('/identity/link', bAufA);
  assertEq(r13.status, 403, '13 fremde ID mit eigener Signatur Status');
  assertEq(keyOf(await post('/identity/list', await signIdentityList(A, HASH)), A.id), 'software', '13 A immer noch unverändert');

  console.log('--- 14) der Weg der App: Ausweis über den Session-Token ---');
  // Die App signiert NICHT pro Abruf (das wäre bei WebAuthn ein Nutzer-Touch auf
  // einem gepollten Pfad). Sie weist sich mit dem `x-session-token` aus, den der
  // Server beim signierten WS-Handshake ausstellt. Dieser Fall prüft genau das —
  // die Signatur-Wege oben sind der Ersatz für Aufrufer ohne offene WS-Verbindung.
  let tokenA = null; let tokenS = null;
  const wsA = await online(TEST_PORT, A, { onAuthOk: (m) => { tokenA = m.session_token; } });
  const wsS = await online(TEST_PORT, S, { onAuthOk: (m) => { tokenS = m.session_token; } });
  assertEq(typeof tokenA === 'string' && tokenA.length > 0, true, '14 A hat einen Session-Token');
  const r14a = await post('/identity/list', { eudi_hash: HASH }, { 'x-session-token': tokenA });
  assertEq(r14a.status, 200, '14 A per Token Status');
  assertEq(JSON.stringify(idsOf(r14a)), JSON.stringify(HAUPT_CLUSTER), '14 A per Token sieht seinen Cluster');
  const r14b = await post('/identity/list', { eudi_hash: HASH }, { 'x-session-token': tokenS });
  assertEq(r14b.status, 200, '14 S per Token Status');
  assertEq(JSON.stringify(idsOf(r14b)), JSON.stringify([S.id]), '14 S per Token sieht nur sich selbst');
  const r14c = await post('/identity/list', { eudi_hash: HASH }, { 'x-session-token': 'aa'.repeat(32) });
  assertEq(r14c.status, 401, '14 erfundener Token trägt nicht');
  try { wsA.close(); wsS.close(); } catch { /* egal */ }

  console.log('--- 15) eine unbewiesene Sitzung bekommt gar keinen Token ---');
  // Ausgestellt wird beim Handshake auf die Geräte-ID, die die Nachricht NENNT —
  // der Eigentums-Nachweis läuft erst danach. Eine unbewiesene Sitzung bekommt
  // darum seit 1171e überhaupt keinen Token mehr: er wäre ohnehin wertlos (jeder
  // Leser verlangt `authOwner`), aber das Ausstellen selbst warf den Token des
  // echten Eigentümers weg. Wer eine fremde Aregoland-ID kennt — die ist
  // öffentlich — meldete sich damit unsigniert als dieses Gerät an und nahm ihm
  // seine laufende Sitzung. Ohne Schlüssel, ohne Signatur (S17).
  const wsFake = new WebSocket(`ws://127.0.0.1:${TEST_PORT}/ws-signal`);
  await new Promise((res, rej) => { wsFake.once('open', res); wsFake.once('error', rej); });
  let fakeAuthOk = null;
  const gotAuth = new Promise((res) => {
    const t = setTimeout(res, 1500);
    wsFake.on('message', (m) => {
      try {
        const msg = JSON.parse(m.toString());
        if (msg.type === 'auth_ok') { fakeAuthOk = msg; clearTimeout(t); res(); }
      } catch { /* egal */ }
    });
  });
  wsFake.send(JSON.stringify({ type: 'auth', deviceId: A.id }));   // KEINE Signatur
  await gotAuth;
  assertEq(!!fakeAuthOk, true, '15 die unbewiesene Sitzung kommt durch (auth_ok)');
  assertEq(fakeAuthOk.session_token ?? null, null, '15 bekommt aber KEINEN Token');
  const r15 = await post('/identity/list', { eudi_hash: HASH }, { 'x-session-token': 'aa'.repeat(32) });
  assertEq(r15.status, 401, '15 ein erfundener Token öffnet die Liste nicht');
  const r15b = await post('/identity/link', { eudi_hash: HASH, device_id: A.id, key_material: 'hardware-webauthn' }, { 'x-session-token': 'aa'.repeat(32) });
  assertEq(r15b.status, 403, '15 ein erfundener Token schreibt auch nichts um');
  assertEq(keyOf(await post('/identity/list', await signIdentityList(A, HASH)), A.id), 'software', '15 A unverändert');
  // Der Kern des Befunds: A's Token muss die fremde Anmeldung ÜBERLEBEN.
  const r15c = await post('/identity/list', { eudi_hash: HASH }, { 'x-session-token': tokenA });
  assertEq(r15c.status, 200, '15 A’s Token trägt nach der fremden Anmeldung weiter');
  assertEq(JSON.stringify(idsOf(r15c)), JSON.stringify(HAUPT_CLUSTER), '15 A sieht weiter seinen Cluster');
  try { wsFake.close(); } catch { /* egal */ }

  console.log('--- 16) zweite eigene Sitzung entwertet die erste nicht ---');
  // Ein Gerät hält mehrere WS-Sitzungen gleichzeitig (Inbox-Verbindung,
  // Haus-Anruf, Netzwerk-Helfer). Abgelegt wird der Token in der App nur an
  // einer Stelle — als jede Anmeldung noch einen frischen ausstellte und den
  // vorherigen wegwarf, nahm die App sich selbst die Geräte-Liste weg (401 →
  // leere Liste → Nest-Abgleich, Byte-Transport, Geheimnis-Rotation und
  // Geräte-Roster pausieren). Also: ein Gerät, ein Token.
  let tokenA2 = null;
  const wsA2 = await online(TEST_PORT, A, { onAuthOk: (m) => { tokenA2 = m.session_token ?? null; } });
  assertEq(tokenA2, tokenA, '16 die zweite Sitzung bekommt denselben Token');
  const r16 = await post('/identity/list', { eudi_hash: HASH }, { 'x-session-token': tokenA });
  assertEq(r16.status, 200, '16 der zuerst abgelegte Token trägt weiter');
  assertEq(JSON.stringify(idsOf(r16)), JSON.stringify(HAUPT_CLUSTER), '16 und liefert denselben Cluster');
  // Und die Trennung hängt weiterhin nicht daran: S bleibt bei sich.
  const r16b = await post('/identity/list', { eudi_hash: HASH }, { 'x-session-token': tokenS });
  assertEq(JSON.stringify(idsOf(r16b)), JSON.stringify([S.id]), '16 S sieht weiter nur sich selbst');
  try { wsA2.close(); } catch { /* egal */ }

  console.log('\nALL PASS');
} catch (err) {
  failed = true;
  console.error(String(err && err.message ? err.message : err));
  for (const [k, v] of childOutput.slice(-25)) console.error(`[server ${k}] ${v.trim()}`);
} finally {
  child.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 200));
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
