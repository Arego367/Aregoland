// Smoke-Test Aufgabe 1245 — die Verknüpfung „Geräte-ID → AL-ID" ist eine
// Eigentümer-Auskunft, keine offene.
//
// Hintergrund: Aufgabe 280 legte die sensiblen /whoami-Felder (guardian_1/2,
// is_child, linked_children) hinter einen Eigentümer-Nachweis. Die AL-ID kam
// erst mit 359 dazu und lief bei der Einordnung mit — sie stand in der
// unsensiblen Basis-Antwort. Wer eine Geräte-ID kannte, bekam die AL-ID dazu,
// auch die eines Kindes, das nie im Verzeichnis steht (R4). Genau diese Auskunft
// verbietet Card 1101a dem Server (S2): sie verriete, wer sich für wen
// interessiert. Dieselbe Tür stand im WS-`auth_ok` offen — ein `auth` ohne
// Nachweis ist ein alltäglicher Vorgang (space-helper.ts meldet sich absichtlich
// unsigniert an), und der bekam die AL-ID genauso.
//
// Erwartung nach Fix:
//   1. Signiertes /whoami (Eigentümer) → `al_id` kommt.
//   2. Unsigniertes /whoami → KEINE `al_id`. Seit 1276 auch keine Kind-Schalter
//      und kein `eudi_verified` — die liest jedes Gerät für sich selbst, mit
//      Nachweis (Fall 1). Und keine `fsk_stufe` (1276, R4).
//   3. /whoami mit der Signatur eines FREMDEN Schlüssels → keine `al_id`.
//   4. WS-auth OHNE Nachweis → `auth_ok` ohne `al_id`.
//   5. WS-auth MIT Nachweis → `auth_ok` mit derselben `al_id`.
//   6. Die Lazy-Vergabe schreibt nur noch für den Eigentümer: ein unsigniertes
//      /whoami auf ein Konto ohne AL-ID legt KEINE Zeile an; der signierte
//      Abruf desselben Kontos legt sie an.
//   7. Ein Kind (steht nie im Verzeichnis, weist sich über seinen selbst-
//      zertifizierenden Schlüssel aus, 1186d) bekommt seine EIGENE AL-ID
//      weiterhin — Fremde bekommen sie nicht.
//   8. /eudi/recover nennt die AL-ID des Recovery-Ziels (Nachweis dort ist der
//      Konto-Anker, nicht die Geräte-ID) — das ist der Ersatzweg für die
//      Geräte-Übernahme, die für ein fremdes Zielgerät nie signieren kann.
//
// Ein Rundlauf über ALLE Server-Antworten, die zu einer Geräte-ID eine AL-ID
// nennen, fand danach drei weitere Türen derselben Bauart. Die Fälle 9-11 halten
// sie zu:
//   9. `POST /identity/link` nannte `al_id` neben `linked_identities` — nur dass
//      die Liste am Nachweis hing (`linkCallerIsDevice`) und die AL-ID nicht. Der
//      Herzschlag-Zweig verlangt bewusst keine Signatur, und er nennt die AL-ID
//      des mitgeschickten, FREMDEN Geräts. Es ist die gerichtete Frage „welche
//      AL-ID hat DIESES Gerät?", nur mit einer Vorbedingung davor.
//  10. Zwei WS-Pushes tragen eine AL-ID (`al_id_changed`, `child_profile_self_edit`),
//      und `onlineUsers` ist nach der BEHAUPTETEN Geräte-ID geschlüsselt: `authOwner`
//      steuerte den INHALT von `auth_ok`, nie die ZUSTELLUNG. Wer eine fremde
//      Geräte-ID kannte, meldete sich unsigniert unter ihr an und las mit, ohne
//      dass der Inhaber etwas merkte (die Sockets sind ein Set).
//  11. Derselbe Weg beim Verwalter ist der R4-Fall: `child_profile_self_edit`
//      trägt Geräte-ID, AL-ID UND FSK-Stufe des KINDES — an jeden, der die
//      Geräte-ID eines Verwalters kennt. Das Kind steht nie im Verzeichnis.
//      Zustellung an eine bewiesene Sitzung; die unbewiesene bekommt nichts.
//      3023: ab 12 geht die Meldung an niemanden mehr (der AL-ID-Wechsel liegt
//      ab 12) — gemessen wird sie darum am Abspalten eines Geräts unter 12.
//
// Lauf: node signaling-server/al-id-owner-only.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from './websocket-client.js';
import Database from 'better-sqlite3';
import {
  makeIdentity, makeChildIdentity, signEudiRegister, signChildLink,
  whoamiOwnerRequest, signWsAuth, signIdentityLink, signAlIdChange, signIdentitySeparate,
} from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('al-id-owner-only-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}/ws-signal`;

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
function assertTrue(c, label) { if (!c) throw new Error(`FAIL ${label}`); console.log(`  ok: ${label}`); }

async function post(path, body) {
  const r = await fetch(`${BASE}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}
/** /whoami — `signer` fehlt = unsignierter (fremder) Abruf. */
async function whoami(deviceId, signer) {
  const init = signer ? await whoamiOwnerRequest(signer) : undefined;
  const r = await fetch(`${BASE}/whoami/${encodeURIComponent(deviceId)}`, init);
  return { status: r.status, json: await r.json().catch(() => null) };
}
/**
 * `/whoami` mit einer Signatur, die zu einer ANDEREN Identität gehört: Nachweis von
 * `signer` (POST-Body), Pfad auf `deviceId`. Der Server muss das genauso behandeln wie gar
 * keinen Nachweis — sonst zählte irgendeine gültige Signatur, statt der richtigen.
 */
async function whoamiWithForeignProof(deviceId, signer) {
  const init = await whoamiOwnerRequest(signer);
  const r = await fetch(`${BASE}/whoami/${encodeURIComponent(deviceId)}`, init);
  return { status: r.status, json: await r.json().catch(() => null) };
}
/** Einmal per WS anmelden und das `auth_ok` zurückgeben. `proof=false` = ohne Nachweis. */
async function authOnce(identity, { proof = true } = {}) {
  const ws = new WebSocket(WS_URL);
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
  // 2955bs: der Nachweis ist an DIESE Leitung gebunden (Nonce aus `auth_challenge`).
  const extra = proof ? await signWsAuth(identity, ws) : {};
  ws.send(JSON.stringify({
    type: 'auth', deviceId: identity.id, publicKeyJwk: identity.jwk,
    hideOnlineStatus: true, ...extra,
  }));
  // Grosszuegige Frist: im Sammellauf des Deploy-Gates laufen mehrere Smokes
  // parallel, und ein knapper Timeout waere ein Flaky, das jeden Deploy anhaelt.
  const msg = await new Promise((res) => {
    const t = setTimeout(() => res(null), 10_000);
    ws.on('message', (m) => {
      try {
        const parsed = JSON.parse(m.toString());
        if (parsed.type === 'auth_ok') { clearTimeout(t); res(parsed); }
      } catch {}
    });
  });
  ws.close();
  return msg;
}
/**
 * Meldet sich unter `claimId` an und BLEIBT offen, alles Empfangene wird
 * gesammelt. `proof` = die Identität, mit der signiert wird; `null` = gar kein
 * Nachweis (genau der Fall, den `onlineUsers` bisher nicht unterschied).
 */
async function listenAs(claimId, proof = null) {
  const ws = new WebSocket(WS_URL);
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
  const seen = [];
  let ready;
  const authOk = new Promise((res) => { ready = res; });
  ws.on('message', (m) => {
    try {
      const parsed = JSON.parse(m.toString());
      if (parsed.type === 'auth_ok') { ready(parsed); return; }
      seen.push(parsed);
    } catch {}
  });
  // 2955bs: an diese Leitung gebunden; `deviceId` bleibt die BEHAUPTETE Kennung.
  const extra = proof ? await signWsAuth(proof, ws) : {};
  ws.send(JSON.stringify({
    type: 'auth',
    ...(proof ? { publicKeyJwk: proof.jwk } : {}),
    hideOnlineStatus: true, ...extra, deviceId: claimId,
  }));
  await Promise.race([authOk, new Promise((r) => setTimeout(r, 10_000))]);
  return { ws, seen, close: () => { try { ws.close(); } catch {} } };
}
/** Kurz Luft lassen, damit ein ausgeloester Push wirklich ankaeme, wenn es ihn gaebe. */
const settle = () => new Promise((r) => setTimeout(r, 400));
function withDb(fn) {
  const sdb = new Database(TEST_DB);
  sdb.pragma('journal_mode = WAL');
  try { return fn(sdb); } finally { sdb.close(); }
}
/** Stufe direkt in der Server-Wahrheit setzen (der Login liest sie nur, 1056b). */
function setFsk(deviceId, stufe) {
  withDb((s) => s.prepare(
    `UPDATE user_auth SET fsk_stufe = ? WHERE device_id = ?`
  ).run(stufe, deviceId));
}
/** Liest die AL-ID-Zeile direkt aus der DB — beweist, ob VERGEBEN wurde. */
function alIdRow(deviceId) {
  return withDb((s) => s.prepare(
    `SELECT al_id FROM al_id_registry WHERE device_id = ? AND kind = 'person'`
  ).get(deviceId)?.al_id ?? null);
}

let failed = false;
try {
  await waitForReady();
  console.log('server ready');

  // ── Erwachsenen-Konto A einrichten ────────────────────────────────────────
  const a = await makeIdentity();
  const fremd = await makeIdentity();
  const regA = await post('/eudi/register', await signEudiRegister(a, 'eudi-hash-1245-a'));
  assertEq(regA.status, 200, '0 /eudi/register für A');

  // ── 1) Eigentümer sieht seine AL-ID ───────────────────────────────────────
  const eigen = await whoami(a.id, a);
  assertEq(eigen.status, 200, '1 signiertes /whoami → 200');
  const alIdA = eigen.json?.al_id;
  assertTrue(typeof alIdA === 'string' && alIdA.startsWith('AL-'),
    `1 Eigentümer bekommt seine AL-ID (${alIdA})`);

  // ── 2) Fremder bekommt sie nicht — Unsensibles bleibt ─────────────────────
  const fremdSicht = await whoami(a.id);
  const mitFremdemNachweisVorab = await whoamiWithForeignProof(a.id, fremd);
  assertEq(fremdSicht.status, 200, '2 unsigniertes /whoami → 200 (kein Fehler, nur weniger)');
  assertEq(fremdSicht.json?.al_id, undefined, '2 KEINE al_id ohne Eigentümer-Nachweis');
  // 1276: die Kind-Schalter und der Vertrauensstatus eines fremden Kontos nicht.
  for (const feld of ['fsk_stufe', 'calls_enabled', 'max_call_participants', 'nickname_self_edit', 'eudi_verified']) {
    assertEq(fremdSicht.json?.[feld], undefined, `2 KEIN ${feld} ohne Eigentümer-Nachweis (1276)`);
    assertEq(mitFremdemNachweisVorab.json?.[feld], undefined, `3 KEIN ${feld} mit fremdem Nachweis (1276)`);
    assertTrue(eigen.json?.[feld] !== undefined, `1 ${feld} kommt an den Eigentümer (1276)`);
  }

  // ── 3) Fremde Signatur zählt nicht ────────────────────────────────────────
  const mitFremdemNachweis = await whoamiWithForeignProof(a.id, fremd);
  assertEq(mitFremdemNachweis.json?.al_id, undefined,
    '3 Signatur eines fremden Schlüssels öffnet die Auskunft nicht');

  // ── 4/5) Dieselbe Grenze im WS-`auth_ok` ──────────────────────────────────
  const ohneNachweis = await authOnce(a, { proof: false });
  assertTrue(ohneNachweis !== null, '4 unsigniertes WS-auth wird trotzdem bestätigt (auth_ok kommt)');
  assertTrue(!ohneNachweis.al_id, '4 auth_ok ohne Nachweis trägt KEINE al_id');
  // 1314: Die Stufe kommt hier NICHT mehr mit — sie sagt, ob ein Kind hinter der
  // Kennung steht (R4), und stand bis dahin neben der gerade geschlossenen AL-ID
  // offen. Die Gegenprobe steht in ws-auth-leak.smoke.mjs.
  assertEq(ohneNachweis.fsk_stufe, undefined, '4 auth_ok ohne Nachweis trägt auch KEINE Stufe');

  const mitNachweis = await authOnce(a);
  assertEq(mitNachweis?.al_id, alIdA, '5 auth_ok mit Nachweis trägt dieselbe al_id');

  // ── 6) Die Lazy-Vergabe schreibt nur für den Eigentümer ───────────────────
  // Konto B existiert, hat aber noch keine AL-ID: die Vergabe hängt seit 1245
  // am Nachweis. Seit 2912v legt ein unsigniertes WS-auth keine user_auth-Zeile
  // mehr an — die Zeile wird hier direkt gesät.
  const b = await makeIdentity();
  await authOnce(b, { proof: false });
  withDb((s) => s.prepare(`INSERT OR IGNORE INTO user_auth (device_id, letzter_heartbeat) VALUES (?, ?)`).run(b.id, new Date().toISOString()));
  assertEq(alIdRow(b.id), null, '6 unsigniertes WS-auth vergibt keine AL-ID');
  const bFremd = await whoami(b.id);
  assertEq(bFremd.status, 200, '6 /whoami auf B existiert (Konto ist angelegt)');
  assertEq(alIdRow(b.id), null, '6 unsigniertes /whoami vergibt auch keine — kein Fremd-Schreiben');
  const bEigen = await whoami(b.id, b);
  assertTrue(typeof bEigen.json?.al_id === 'string' && bEigen.json.al_id.startsWith('AL-'),
    `6 der signierte Abruf vergibt sie (${bEigen.json?.al_id})`);
  assertEq(alIdRow(b.id), bEigen.json.al_id, '6 und schreibt genau diese Zeile');

  // ── 7) Kind: eigener Weg bleibt offen, fremder bleibt zu ──────────────────
  // Ein Kind steht NIE im Verzeichnis (R4/1186d) und weist sich über seinen
  // selbst-zertifizierenden Schlüssel aus — genau der Fall, der vorher offenlag.
  const kind = await makeChildIdentity();
  const link = await post('/child-link', await signChildLink(kind, a));
  assertEq(link.status, 200, '7 /child-link für das Kind');
  const kindEigen = await whoami(kind.id, kind);
  const alIdKind = kindEigen.json?.al_id;
  assertTrue(typeof alIdKind === 'string' && alIdKind.startsWith('AL-'),
    `7 das Kind bekommt seine eigene AL-ID (${alIdKind})`);
  const kindFremd = await whoami(kind.id);
  assertEq(kindFremd.json?.al_id, undefined,
    '7 wer nur die Geräte-ID des Kindes kennt, bekommt seine AL-ID NICHT');

  // ── 8) Ersatzweg für die Geräte-Übernahme ─────────────────────────────────
  // Sie zeigt die AL-ID des Ziel-Kontos in der Bestätigung, kann für das FREMDE
  // Zielgerät aber nie signieren. Nachweis dort ist der Konto-Anker.
  const recover = await post('/eudi/recover', { eudi_hash: 'eudi-hash-1245-a' });
  assertEq(recover.status, 200, '8 /eudi/recover → 200');
  assertEq(recover.json?.device_id, a.id, '8 findet das Recovery-Ziel');
  assertEq(recover.json?.al_id, alIdA, '8 und nennt dessen AL-ID');

  // ── 9) POST /identity/link nennt die AL-ID nur dem nachgewiesenen Gerät ────
  // Der Herzschlag-Zweig (Gerät hängt schon unter diesem Anker) verlangt bewusst
  // keine Signatur — und lief bis hierher trotzdem durch die Lazy-Vergabe und gab
  // die AL-ID heraus. Direkt daneben hängt `linked_identities` am Nachweis; die
  // AL-ID war schlicht mitgelaufen, wie im /whoami-Fall.
  const linkOhne = await post('/identity/link', { eudi_hash: 'eudi-hash-1245-a', device_id: a.id });
  assertEq(linkOhne.status, 200, '9 Herzschlag ohne Signatur bleibt erlaubt (er behauptet nichts)');
  assertTrue(!linkOhne.json?.al_id, '9 aber er nennt KEINE al_id mehr');
  assertEq(linkOhne.json?.linked_identities?.length, 0, '9 und wie gehabt keine Geräte-Liste');
  const linkMit = await post('/identity/link', await signIdentityLink(a, 'eudi-hash-1245-a'));
  assertEq(linkMit.status, 200, '9 mit Signatur → 200');
  assertEq(linkMit.json?.al_id, alIdA, '9 das nachgewiesene Gerät bekommt seine AL-ID (Heilung bleibt)');
  // 2941h: Der Herzschlag ohne Nachweis SCHREIBT auch nichts mehr. Konto C hängt
  // schon unter einem Anker, hat aber noch keine AL-ID-Zeile — ein Fremder, der
  // Anker und Geräte-ID kennt, legt ihm mit dem unsignierten Herzschlag keine an.
  const c = await makeIdentity();
  await authOnce(c, { proof: false });
  withDb((s) => s.prepare(`INSERT INTO eudi_identity_link (eudi_hash, device_id, is_separated, is_storage_device, created_at, last_seen_at)
                           VALUES (?, ?, 0, 0, ?, ?)`).run('eudi-hash-2941h-c', c.id, new Date().toISOString(), new Date().toISOString()));
  assertEq((await post('/identity/link', { eudi_hash: 'eudi-hash-2941h-c', device_id: c.id })).status, 200,
    '9 Herzschlag ohne Signatur auf Konto C → 200');
  assertEq(alIdRow(c.id), null, '9 und er vergibt dabei keine AL-ID (kein Fremd-Schreiben)');
  const linkMitC = await post('/identity/link', await signIdentityLink(c, 'eudi-hash-2941h-c'));
  assertTrue(typeof linkMitC.json?.al_id === 'string' && linkMitC.json.al_id.startsWith('AL-'),
    '9 der signierte Herzschlag vergibt sie (Heilung bleibt)');

  // ── 10) `al_id_changed` geht nur an eine BEWIESENE Sitzung ────────────────
  // Zweites Gerät ans selbe Konto, damit es überhaupt einen Push-Empfänger gibt.
  const a2 = await makeIdentity();
  assertEq((await post('/identity/link', await signIdentityLink(a2, 'eudi-hash-1245-a'))).status, 200,
    '10 Zweitgerät ans Konto gehängt');
  // Der Mithörer behauptet nur die Geräte-ID des Zweitgeräts — kein Schlüssel.
  const mithoerer = await listenAs(a2.id);
  const echt = await listenAs(a2.id, a2);
  setFsk(a.id, 12); // AL-ID wechseln ist ab 12 (Katalog); der Login liest die Stufe nur.
  const wechsel = await post('/identity/change-al-id', await signAlIdChange(a));
  assertEq(wechsel.status, 200, '10 AL-ID-Wechsel des Erstgeräts → 200');
  await settle();
  const neueAlId = wechsel.json?.al_id;
  assertTrue(!mithoerer.seen.some((m) => m.type === 'al_id_changed'),
    '10 die unbewiesene Sitzung bekommt KEIN al_id_changed');
  assertEq(echt.seen.find((m) => m.type === 'al_id_changed')?.al_id, neueAlId,
    '10 das echte Geschwister-Gerät bekommt es weiterhin');
  mithoerer.close(); echt.close();

  // ── 11) Dasselbe beim Verwalter — der R4-Fall ─────────────────────────────
  // `child_profile_self_edit` trägt Geräte-ID, AL-ID UND Stufe des KINDES. Wer
  // nur die Geräte-ID des Verwalters kennt, darf davon nichts bekommen.
  // 3023: Ab 12 bekommt sie gar niemand mehr — erst das, dann der Weg, auf dem
  // sie unter 12 noch entsteht (ein abgespaltenes Gerät zieht eine frische AL-ID).
  setFsk(kind.id, 12); // Kind darf ab 12 selbst wechseln.
  const verwalterMithoerer = await listenAs(a.id);
  const verwalterEcht = await listenAs(a.id, a);
  const kindWechsel = await post('/identity/change-al-id', await signAlIdChange(kind));
  assertEq(kindWechsel.status, 200, '11 das Kind wechselt seine AL-ID → 200');
  await settle();
  assertTrue(!verwalterEcht.seen.some((m) => m.type === 'child_profile_self_edit'),
    '11 ab 12 erfährt auch der echte Verwalter nichts davon (3023)');

  const EUDI_KIND = 'eudi-hash-3023-kind';
  assertEq((await post('/identity/link', await signIdentityLink(kind, EUDI_KIND))).status, 200,
    '11 das Kind-Konto bekommt seinen Anker');
  const kind2 = await makeChildIdentity();
  assertEq((await post('/identity/link', await signIdentityLink(kind2, EUDI_KIND))).status, 200,
    '11 und ein zweites Gerät, das den Verwalter erbt');
  setFsk(kind.id, 6);
  setFsk(kind2.id, 6);
  const abgespalten = await post('/identity/separate', await signIdentitySeparate(kind, EUDI_KIND, 'mark', kind2.id));
  assertEq(abgespalten.status, 200, '11 unter 12 spaltet das Kind ein Gerät ab → 200');
  await settle();
  assertTrue(!verwalterMithoerer.seen.some((m) => m.type === 'child_profile_self_edit'),
    '11 wer nur die Geräte-ID des Verwalters kennt, erfährt NICHTS über das Kind');
  const beimVerwalter = verwalterEcht.seen.find((m) => m.type === 'child_profile_self_edit');
  assertEq(beimVerwalter?.child_id, kind2.id, '11 der echte Verwalter bekommt die Meldung unter 12 weiterhin');
  assertEq(beimVerwalter?.profile?.alId, alIdRow(kind2.id), '11 mit der frischen AL-ID des abgespaltenen Geräts');
  verwalterMithoerer.close(); verwalterEcht.close();

  console.log('\nALLE CHECKS BESTANDEN ✓');
} catch (err) {
  failed = true;
  console.error('\n✗ ' + (err?.message || err));
  console.error('--- Server-Ausgabe ---');
  for (const [, line] of childOutput) process.stderr.write(line);
} finally {
  child.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 200));
  process.exit(failed ? 1 : 0);
}
