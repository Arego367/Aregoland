// Sicherheits-Regression Deckblatt 1346 — Verwalter sein darf nur ein
// BESTÄTIGTER Erwachsener.
//
// Aras (1346): „jeder FSK 18 der sein Kind anlegt und sagt FSK 6, darf dennoch
// kein Welt bzw. andere Kinder zuschauen ohne EUDI Bestätigung." Im Katalog
// (former catalogue text, removed in 2608bz): „In ein Haus kommt nur, wer selbst bestätigt
// ist oder einen bestätigten Verwalter hat."
//
// DAS LOCH (gemessen 1345d): Zwei frische Konten hoben sich GEGENSEITIG über die
// Mauer. `POST /child-link` prüfte am künftigen Verwalter nichts — signiert war
// nur das Kind —, und `POST /child-settings/update` prüfte die Verwalter-
// Signatur, aber nicht dessen Stufe. Also erklärte A den B zu seinem Verwalter,
// und B (FSK 0, unbestätigt) setzte A auf FSK 6. FSK 6 heißt im Client
// `verified: true`, damit fiel die harte Mauer (441i). Eine Person mit zwei
// Geräten reichte; Nachweis: keiner. Der Sache nach war das die Selbstauskunft,
// die 1056 abgeschafft hat — nur auf zwei Konten verteilt.
//
// Geprüft wird, dass der SERVER die Regel durchsetzt (**S12** — Ausblenden ist
// Höflichkeit, kein Schutz):
//   1. Bestätigter Verwalter (FSK 18) setzt 6 und wieder 0        → 200/200.
//      Die Gegenprobe ist so wichtig wie der Riegel: geht der echte
//      Eltern-Ablauf kaputt, ist die Reparatur schlimmer als der Befund.
//   2. Unbestätigtes Konto als Verwalter                          → 403
//      guardian_not_confirmed, Stufe bleibt 0. In BEIDE Richtungen.
//   3. Der zweite Verwalter-Platz, belegt mit dem eigenen Zweitkonto → wirkungslos.
//   4. Die drei Freigaben (Kontakt, Kalender-Abo, Haus-Beitritt)   → 403 für den
//      unbestätigten, 200 für den bestätigten Verwalter.
//   5. Bestand („der Zugang endet, die Stufe bleibt"): Ein Kind, das auf 6 steht
//      und nur noch einen unbestätigten Verwalter hat, behält die 6 — der Weg
//      ins Haus ist zu, und zwar als `join_no_guardian` (nicht als
//      „warte auf deinen Verwalter", das käme nie zum Ziel).
//   6. KEINE Alters-Auskunft über Dritte: Bei falscher Signatur und bei einem
//      Nicht-Verwalter antwortet der Endpunkt gleich, egal welche Stufe die
//      genannte Kennung hat. Der Nachweis kommt vor der Stufe (Katalog-Regel 3,
//      gemessen in 1150) — sonst wäre der Riegel eine Auskunftsstelle.
//   7. `/child-link` bleibt mit ABSICHT offen (200). Eine Absage dort hinge an
//      der Stufe einer MITGESCHICKTEN Kennung und sagte jedem Fremden, ob der
//      Mensch dahinter volljährig ist (**R4**; dieselbe Falle steht bei
//      `founderFskLevels` in server.js). Die Verknüpfung entsteht, trägt aber
//      keine Vollmacht — und lebt von selbst auf, sobald das Konto bestätigt
//      wird (kein erneutes Verknüpfen nötig, geprüft in Schritt 8).
//   8. Ein unbestätigter Verwalter darf sein Kind weiter EINSCHRÄNKEN (die
//      übrigen Kategorien) — ihm das zu nehmen machte das Kind freier, das
//      Gegenteil von **R1**.
//   9. Der Weg, auf dem ein Verwalter heute überhaupt bestätigt wird: die
//      Hand-Freischaltung über die **AL-ID** (bis EUDI die einzige Tür zur
//      Verwalterschaft). Bisher testete jeder Smoke nur den Geräte-ID-Weg.
//
// WO ER LÄUFT: im Deploy-Gate, Phase 1b (`tests/core-flows-gate.sh` sammelt
// `signaling-server/*.smoke.mjs` per Glob — kein Eintrag nötig, ein neuer Smoke
// hier ist automatisch im Netz).
//
// GEMESSEN, nicht geschätzt (1346). Drei Riegel, die NICHT aneinander hängen —
// darum wird jeder für sich mutiert:
//   * Gegen den heilen Stand: 8 von 8 Läufen grün — er wird nicht falsch rot.
//   * `denyIfGuardianUnconfirmed` → `if (true || …) return false`: 8 von 8 Läufen
//     rot, Abbruch bei „2b A (FSK 0) setzt B NICHT auf 6".
//   * `hasConfirmedGuardian` → jede Verknüpfung zählt (`guardians.length > 0 ||
//     …`): rot bei „2e Verwalterschaft trägt nicht" (Bestands-Teil).
//   * `applyManualAccountFsk` → AL-ID-Zweig aus (`if (alId && false)`): 3 von 3
//     Läufen rot, Abbruch bei „9d Hand-Freischaltung über die AL-ID greift".
//     (Seit 1431g greift 9d nur mit der genauen Schreibweise; die klein
//     geschriebene hebt nichts und steht im Start-Protokoll.)
//
// Lauf: node signaling-server/guardian-confirmed.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import {
  makeIdentity, makeChildIdentity, signChildLink, signChildUnlink,
  signGuardianSettingUpdate, signApproveContact, signApproveCalendarSub,
  signApproveSpaceJoin, whoamiOwnerRequest, online,
} from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('guardian-confirmed-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const JSON_H = { 'Content-Type': 'application/json' };
// Ein PRIVATES Haus (nicht im Verzeichnis): der Server kennt dazu keine Stufe,
// der Alters-Riegel aus 1057c greift also nicht — geprüft wird hier allein die
// Verwalter-Grenze.
const SPACE = 'space-1346-privat';

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

// Die Identitäten entstehen VOR dem Server-Start: die Hand-Freischalt-Liste
// liest der Server beim Start ein, ihre IDs müssen also schon existieren.
const founder = await makeIdentity();      // Gründer des Test-Hauses (FSK 18)
const bestaetigt = await makeIdentity();   // bestätigter Verwalter (FSK 18)
const fremder = await makeIdentity();      // bestätigt, aber NICHT Verwalter
const a = await makeChildIdentity();       // frisches Konto, FSK 0
const b = await makeChildIdentity();       // frisches Konto, FSK 0
const kind = await makeChildIdentity();    // Kind des bestätigten Verwalters
const zweitkonto = await makeChildIdentity(); // Zweitkonto desselben Menschen
const kontakt = await makeChildIdentity();  // Kontakt für die Freigabe-Probe
const nachtrag = await makeIdentity();      // wird erst per AL-ID freigeschaltet (Schritt 9)
const kindB = await makeChildIdentity();    // sein Kind

const BASE_FSK = { [founder.id]: 18, [bestaetigt.id]: 18, [fremder.id]: 18 };

const childOutput = [];
let child = null;
let childExit = null;

// Der Server wird ZWEIMAL gestartet: die Hand-Freischalt-Liste liest er beim
// Start ein, und Schritt 9 braucht darin eine AL-ID, die es vor dem ersten Start
// noch nicht gibt (der Server vergibt sie). Genau so läuft es in Produktion —
// der Mensch nennt uns seine AL-ID, wir tragen sie ein, beim nächsten Login
// greift sie. Gleiche Bauform wie `child-self-determination.smoke.mjs`.
function startServer(accountFsk = BASE_FSK) {
  childExit = null;
  child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: {
      ...process.env, DB_PATH: TEST_DB, PORT: String(TEST_PORT), NODE_ENV: 'test', S3_BUCKET: '',
      AREGOLAND_ACCOUNT_FSK: JSON.stringify(accountFsk),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (b2) => childOutput.push(['out', b2.toString()]));
  child.stderr.on('data', (b2) => childOutput.push(['err', b2.toString()]));
  child.on('exit', (code, signal) => { childExit = { code, signal }; });
}
startServer();

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code}, signal=${childExit.signal})`);
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not ready');
}
function assertEq(actual, expected, label) {
  if (actual !== expected) throw new Error(`FAIL ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  console.log(`  ok: ${label} = ${JSON.stringify(actual)}`);
}
async function post(path, body) {
  const r = await fetch(`${BASE}${path}`, { method: 'POST', headers: JSON_H, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null) };
}
async function whoami(identity) {
  const r = await fetch(`${BASE}/whoami/${encodeURIComponent(identity.id)}`, await whoamiOwnerRequest(identity));
  return { status: r.status, json: await r.json().catch(() => null) };
}
async function signCanonical(priv, data) {
  const sig = await globalThis.crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, priv, new TextEncoder().encode(data),
  );
  return Buffer.from(sig).toString('base64');
}
/** Beitrittsanfrage im eigenen Namen — mit Eigentümer-Nachweis (1157). */
async function joinRequest(identity) {
  const timestamp = Date.now();
  const signature = await signCanonical(
    identity.priv, `join-request|${identity.id}|${SPACE}|${founder.id}|${timestamp}`,
  );
  return post('/join-request', {
    user_id: identity.id, user_name: '', space_id: SPACE, gruender_id: founder.id,
    signature, timestamp, user_public_key_jwk: identity.jwk,
  });
}
/** Setzt die Stufe des Kindes im Namen von `guardian`. */
async function setFsk(guardian, childIdent, level) {
  return post('/child-settings/update',
    await signGuardianSettingUpdate(guardian, childIdent.id, 'fsk', { fsk_level: level }));
}

let failed = false;
const sockets = [];
try {
  await waitForReady();
  console.log('server ready');

  // 374: Wer signiert, muss online sein und bleiben — der Server hält keinen
  // Schlüssel-Vorrat, er prüft gegen den live im WS-Login bewiesenen Schlüssel.
  for (const i of [founder, bestaetigt, fremder, a, b, kind, zweitkonto, kontakt, nachtrag, kindB]) {
    sockets.push(await online(TEST_PORT, i));
  }
  assertEq((await whoami(bestaetigt)).json?.fsk_stufe, 18, '0a bestätigter Verwalter steht auf 18');
  assertEq((await whoami(a)).json?.fsk_stufe, 0, '0b frisches Konto A steht auf 0');
  assertEq((await whoami(b)).json?.fsk_stufe, 0, '0c frisches Konto B steht auf 0');

  // ── 1) Gegenprobe: der ECHTE Eltern-Ablauf läuft unverändert ───────────────
  // Das Kind scannt den QR des Elternteils und signiert die Verknüpfung selbst
  // (der Elternteil unterschreibt dabei nichts — er ist beim Scan nicht am
  // Gerät). Danach setzt der bestätigte Verwalter die Stufe, hoch UND runter.
  assertEq((await post('/child-link', await signChildLink(kind, bestaetigt))).status, 200,
    '1a Kind verknüpft sich mit dem bestätigten Verwalter');
  assertEq((await setFsk(bestaetigt, kind, 6)).status, 200, '1b bestätigter Verwalter setzt FSK 6');
  assertEq((await whoami(kind)).json?.fsk_stufe, 6, '1c Kind steht auf 6');
  assertEq((await setFsk(bestaetigt, kind, 0)).status, 200, '1d und wieder auf 0');
  assertEq((await whoami(kind)).json?.fsk_stufe, 0, '1e Kind steht auf 0');
  assertEq((await setFsk(bestaetigt, kind, 6)).status, 200, '1f zurück auf 6 (Ausgangslage für 4)');
  assertEq((await whoami(kind)).json?.guardian_confirmed, true, '1g Verwalterschaft trägt');

  // ── 2) Das gemessene Loch: zwei frische Konten, in beide Richtungen ────────
  assertEq((await post('/child-link', await signChildLink(b, a))).status, 200,
    '2a B erklärt A zu seinem Verwalter (Verknüpfung entsteht, siehe Kopf)');
  const versuch = await setFsk(a, b, 6);
  assertEq(versuch.status, 403, '2b A (FSK 0) setzt B NICHT auf 6');
  assertEq(versuch.json?.error, 'guardian_not_confirmed', '2c → guardian_not_confirmed');
  assertEq((await whoami(b)).json?.fsk_stufe, 0, '2d B bleibt auf FSK 0');
  assertEq((await whoami(b)).json?.guardian_confirmed, false, '2e Verwalterschaft trägt nicht');

  assertEq((await post('/child-link', await signChildLink(a, b))).status, 200,
    '2f Gegenrichtung: A erklärt B zu seinem Verwalter');
  assertEq((await setFsk(b, a, 6)).status, 403, '2g Gegenrichtung ebenfalls abgewiesen');
  assertEq((await whoami(a)).json?.fsk_stufe, 0, '2h A bleibt auf FSK 0');

  // ── 3) Der zweite Verwalter-Platz, belegt mit dem eigenen Zweitkonto ───────
  // Das Kind hat schon einen bestätigten Verwalter (Schritt 1). Sein eigenes
  // Zweitkonto in den freien Platz zu setzen ist erlaubt — es soll daraus nur
  // keine Vollmacht entstehen.
  // 1586: Der zweite Platz entsteht nur mit Zustimmung des vorhandenen
  // Verwalters (`bestaetigt`, Schritt 1). Am Neuen prüft `/child-link` weiter
  // keine Stufe — das misst dieser Fall, und daran ändert die Zustimmung nichts.
  assertEq((await post('/child-link', await signChildLink(kind, zweitkonto, { consentFrom: bestaetigt }))).status, 200,
    '3a Zweitkonto belegt den zweiten Platz');
  // Jede neue Verknüpfung setzt die Stufe kontoweit auf 0 zurück — das tut
  // `/child-link` seit 1046 von sich aus, unabhängig von 1346. Wer sich also
  // selbst einen zweiten „Verwalter" holt, steht danach erst mal wieder auf 0.
  assertEq((await whoami(kind)).json?.fsk_stufe, 0, '3b Verknüpfung setzt die Stufe auf 0 zurück');
  const zweit = await setFsk(zweitkonto, kind, 6);
  assertEq(zweit.status, 403, '3c Zweitkonto hebt sie NICHT wieder an');
  assertEq(zweit.json?.error, 'guardian_not_confirmed', '3d → guardian_not_confirmed');
  assertEq((await whoami(kind)).json?.fsk_stufe, 0, '3e Kind bleibt auf 0');
  // Der bestätigte Verwalter kann es — Ausgangslage für 4 und 5.
  assertEq((await setFsk(bestaetigt, kind, 6)).status, 200, '3f bestätigter Verwalter setzt wieder 6');

  // ── 4) Die drei Freigaben ──────────────────────────────────────────────────
  // Erst der unbestätigte Verwalter (das Zweitkonto aus Schritt 3), dann der
  // bestätigte — dieselben Aufrufe, derselbe Zustand, nur ein anderer Absender.
  for (const [pfad, body, name] of [
    ['/child-settings/approve-contact', await signApproveContact(zweitkonto, kind.id, kontakt.id), 'Kontakt'],
    ['/child-settings/approve-calendar-subscription', await signApproveCalendarSub(zweitkonto, kind.id, SPACE), 'Kalender-Abo'],
    ['/child-settings/approve-space-join', await signApproveSpaceJoin(zweitkonto, kind.id, SPACE, founder.id), 'Haus-Beitritt'],
  ]) {
    const r = await post(pfad, body);
    assertEq(r.status, 403, `4a ${name}: unbestätigter Verwalter abgewiesen`);
    assertEq(r.json?.error, 'guardian_not_confirmed', `4b ${name}: → guardian_not_confirmed`);
  }
  for (const [pfad, body, name] of [
    ['/child-settings/approve-contact', await signApproveContact(bestaetigt, kind.id, kontakt.id), 'Kontakt'],
    ['/child-settings/approve-calendar-subscription', await signApproveCalendarSub(bestaetigt, kind.id, SPACE), 'Kalender-Abo'],
    ['/child-settings/approve-space-join', await signApproveSpaceJoin(bestaetigt, kind.id, SPACE, founder.id), 'Haus-Beitritt'],
  ]) {
    assertEq((await post(pfad, body)).status, 200, `4c ${name}: bestätigter Verwalter kommt durch`);
  }

  // ── 5) Bestand: der Zugang endet, die Stufe bleibt ────────────────────────
  // Aufgebaut ohne Handgriff an der Datenbank: das Kind steht auf 6 (von seinem
  // bestätigten Verwalter gesetzt), und dieser löst die Verknüpfung. Übrig
  // bleibt der unbestätigte Verwalter — genau der Bestands-Zustand aus
  // former catalogue text, removed in 2608bz. Die Stufe bleibt (kein Herabstufen, 1056), aber der
  // Weg ins Haus ist zu.
  assertEq((await post('/child-unlink', await signChildUnlink(bestaetigt, kind.id))).status, 200,
    '5a bestätigter Verwalter löst die Verknüpfung');
  assertEq((await whoami(kind)).json?.fsk_stufe, 6, '5b Stufe bleibt 6 — niemand wird herabgestuft');
  assertEq((await whoami(kind)).json?.guardian_confirmed, false, '5c Verwalterschaft trägt nicht mehr');
  const bestandJoin = await joinRequest(kind);
  assertEq(bestandJoin.status, 403, '5d Beitritt abgewiesen');
  // `join_no_guardian` statt `join_needs_guardian`: es gibt niemanden, der
  // zustimmen KÖNNTE. Die App versteckt das Haus für so ein Konto ganz — ein Weg,
  // der nie zu etwas führt, ist keine Höflichkeit. Und in der Antwort steht kein
  // Grund, der eine Stufe nennt (Katalog: keine Alters-Begründung nach außen).
  assertEq(bestandJoin.json?.error, 'join_no_guardian', '5e → join_no_guardian');
  assertEq(JSON.stringify(bestandJoin.json), '{"error":"join_no_guardian"}',
    '5f kein weiteres Wort in der Antwort — keine Alters-Begründung');

  // ── 6) Keine Alters-Auskunft über Dritte ──────────────────────────────────
  // Der Riegel steht HINTER dem Eigentümer-Nachweis. Sonst hinge eine Absage an
  // der Stufe einer mitgeschickten Kennung — und jeder Fremde könnte ablesen, ob
  // der Mensch dahinter volljährig ist. Also müssen beide Fälle GLEICH
  // antworten: falsche Signatur bleibt falsche Signatur, egal welche Stufe die
  // genannte Kennung hat.
  const fremdSigniert = await signGuardianSettingUpdate(zweitkonto, kind.id, 'fsk', { fsk_level: 6 });
  const gefaelschtUnbestaetigt = await post('/child-settings/update',
    { ...fremdSigniert, guardian_id: zweitkonto.id, signature: (await signGuardianSettingUpdate(kontakt, kind.id, 'fsk')).signature });
  assertEq(gefaelschtUnbestaetigt.json?.error, 'invalid_signature',
    '6a unbestätigt + falsche Signatur → invalid_signature (nicht die Stufe)');
  const gefaelschtBestaetigt = await post('/child-settings/update',
    { ...fremdSigniert, guardian_id: bestaetigt.id, signature: (await signGuardianSettingUpdate(kontakt, kind.id, 'fsk')).signature });
  assertEq(gefaelschtBestaetigt.json?.error, 'invalid_signature',
    '6b bestätigt + falsche Signatur → dieselbe Antwort');
  // Und ein Nicht-Verwalter erfährt ebenfalls nur, dass er keiner ist — auch
  // wenn er selbst bestätigt ist.
  const keinVerwalter = await post('/child-settings/update',
    await signGuardianSettingUpdate(fremder, kind.id, 'fsk', { fsk_level: 6 }));
  assertEq(keinVerwalter.json?.error, 'not_guardian',
    '6c bestätigter Nicht-Verwalter → not_guardian (die Stufe kommt danach)');

  // ── 7) `guardian_confirmed` ist eine Auskunft über das EIGENE Konto ────────
  // Ohne Eigentümer-Nachweis fehlt das Feld — wie is_child und guardian_1/2
  // (280). Sonst wäre es genau die Alters-Auskunft über Dritte aus Schritt 6,
  // nur bequemer abzufragen.
  const ohneNachweis = await fetch(`${BASE}/whoami/${encodeURIComponent(kind.id)}`);
  const offen = await ohneNachweis.json().catch(() => null);
  assertEq(offen?.guardian_confirmed, undefined, '7 ohne Nachweis kein guardian_confirmed');

  // ── 8) Einschränken bleibt erlaubt, und die Vollmacht lebt auf ─────────────
  // Die zehn übrigen Kategorien öffnen dem Kind nichts — sie stellen es enger.
  // Sie einem unbestätigten Verwalter zu nehmen machte sein Kind FREIER, das
  // Gegenteil von R1.
  assertEq((await post('/child-settings/update',
    await signGuardianSettingUpdate(zweitkonto, kind.id, 'world'))).status, 200,
    '8a unbestätigter Verwalter darf weiter einschränken (Kategorie „world")');
  // Und die Verknüpfung von Schritt 2 lebt auf, sobald das Konto bestätigt wird:
  // B hat A als Verwalter (Schritt 2f). A ist unbestätigt — aber `bestaetigt`
  // ist es, und derselbe Aufruf, der oben abgewiesen wurde, geht für ihn durch,
  // ohne dass jemand neu verknüpfen musste.
  // 1586: A hat seit Schritt 2f B als Verwalter — der zweite Platz braucht
  // dessen Zustimmung.
  assertEq((await post('/child-link', await signChildLink(a, bestaetigt, { consentFrom: b }))).status, 200,
    '8b A holt sich zusätzlich einen bestätigten Verwalter');
  assertEq((await setFsk(bestaetigt, a, 6)).status, 200, '8c derselbe Aufruf kommt jetzt durch');
  assertEq((await whoami(a)).json?.fsk_stufe, 6, '8d A steht auf 6');
  assertEq((await whoami(a)).json?.guardian_confirmed, true, '8e Verwalterschaft trägt');

  // ── 9) Der Weg, auf dem ein Verwalter heute überhaupt bestätigt wird ──────
  // Bis EUDI ist die Hand-Freischaltung die EINZIGE Quelle für eine 18, also die
  // einzige Tür zur Verwalterschaft. Sie trifft ein Konto auf zwei Wegen: über
  // die Geräte-ID ODER über seine AL-ID — und die AL-ID ist der Weg der Praxis
  // (der Mensch kann uns nur sie nennen). Getestet war bisher NUR der
  // Geräte-ID-Weg: alle bestehenden Smokes schlüsseln die Liste so. Fiele der
  // AL-ID-Zweig aus `applyManualAccountFsk` bei einem Umbau weg, blieben sie
  // grün, und in Produktion könnte niemand mehr Verwalter werden — lautlos.
  const alIdVorher = (await whoami(nachtrag)).json?.al_id;
  if (!alIdVorher) throw new Error('FAIL 9: keine AL-ID für den Nachtrag-Verwalter');
  assertEq((await whoami(nachtrag)).json?.fsk_stufe, 0, '9a Nachtrag-Verwalter startet auf 0');
  assertEq((await post('/child-link', await signChildLink(kindB, nachtrag))).status, 200,
    '9b sein Kind verknüpft sich');
  assertEq((await setFsk(nachtrag, kindB, 6)).status, 403, '9c ohne Freischaltung: kein Stufen-Setzen');

  // 1431g: Die Liste trifft nur die GENAUE Schreibweise. Bis dahin faltete sie
  // (klein, O wie 0, I/L wie 1) — aber seit von Hand `AL-I` neben `AL-1` stehen
  // darf, erbte gefaltet der eine die geprüfte Stufe des anderen. Damit ein
  // klein getippter Eintrag kein STILLER Blindgänger wird, sagt der Server es
  // beim Start (`warnFoldOnlyAccountFskKeys`).
  for (const ws of sockets.splice(0)) { try { ws.close(); } catch {} }
  child.kill('SIGKILL');
  await new Promise((r) => setTimeout(r, 300));
  childOutput.length = 0;
  startServer({ ...BASE_FSK, [String(alIdVorher).toLowerCase()]: 18 });
  await waitForReady();
  sockets.push(await online(TEST_PORT, nachtrag));
  sockets.push(await online(TEST_PORT, kindB));
  assertEq((await whoami(nachtrag)).json?.fsk_stufe, 0,
    '9d ein klein geschriebener Eintrag hebt nichts (nur die genaue Schreibweise zählt)');
  assertEq(childOutput.some(([, t]) => t.includes('trifft niemanden in genau dieser Schreibweise') && t.includes(alIdVorher)), true,
    '9d und der Server sagt beim Start, welche gemeint sein dürfte');
  for (const ws of sockets.splice(0)) { try { ws.close(); } catch {} }
  child.kill('SIGKILL');
  await new Promise((r) => setTimeout(r, 300));
  startServer({ ...BASE_FSK, [String(alIdVorher)]: 18 });
  await waitForReady();
  sockets.push(await online(TEST_PORT, nachtrag));
  sockets.push(await online(TEST_PORT, kindB));
  assertEq((await whoami(nachtrag)).json?.fsk_stufe, 18,
    '9d Hand-Freischaltung über die AL-ID greift (genaue Schreibweise)');
  assertEq((await whoami(nachtrag)).json?.al_id, alIdVorher, '9e AL-ID unverändert');
  // Und damit ist er wirklich Verwalter: derselbe Aufruf wie in 9c.
  assertEq((await setFsk(nachtrag, kindB, 6)).status, 200, '9f jetzt setzt er die Stufe');
  assertEq((await whoami(kindB)).json?.fsk_stufe, 6, '9g sein Kind steht auf 6');
  assertEq((await whoami(kindB)).json?.guardian_confirmed, true, '9h Verwalterschaft trägt');

  console.log('\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.message || e));
  for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
} finally {
  for (const ws of sockets) { try { ws.close(); } catch {} }
  child.kill('SIGKILL');
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
