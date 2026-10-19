// Ein Verwalter gehört zum KONTO, nicht zur Geräte-Zeile (Aufgabe 1046).
//
// `guardian_1/2` stehen als Spalten in `user_auth`, also pro Gerät. Wer sie auf
// der Zeile des gerade aufrufenden Geräts las oder schrieb, traf nur eines von
// mehreren Geräten desselben Menschen. Daraus entstanden zwei Löcher:
//
//   * Lesen — das Alters-Tor ging auf. `/fsk/eudi-upgrade` prüfte „hat Verwalter?"
//     auf der Zeile des aufrufenden Geräts. Trug die keinen, blieb die
//     FSK-18-Loslösung aus: das Konto stand danach auf 18 UND weiter verwaltet.
//   * Schreiben — „entfernt" war nicht entfernt. `/child-unlink` und „Verwalter
//     entfernen" leerten nur die übergebene Zeile; über das Zweitgerät des Kindes
//     sah der gelöste Verwalter es weiter in seiner Familien-Liste — und bekam
//     seit 1042f auch dessen neue AL-ID gemeldet.
//
// Geprüft:
//   1. Verknüpfen ist kontoweit: koppelt das Kind sein zweites Gerät, BEVOR ein
//      Verwalter dazukommt, trägt danach trotzdem JEDE Zeile den Verwalter.
//   2. Das Alters-Tor: FSK 18 vom Zweitgerät löst die Aufsicht — auf allen
//      Geräten, und der Verwalter sieht das Kind nirgends mehr. Auch dann, wenn
//      die Zeile des Zweitgeräts von Hand schief gezogen wurde (2b) — so sieht der
//      Bestand aus, den Schritt B geraderückt, und daran hängt der LESE-Teil.
//   3. Lösen ist kontoweit: `/child-unlink` vom Erstgerät räumt den Verwalter
//      auch aus der Zeile des Zweitgeräts; er sieht das Kind nirgends mehr und
//      bekommt keine AL-ID-Meldung mehr.
//   4. Dasselbe für „Verwalter entfernen" (`/child-settings/remove-guardian`),
//      den Weg, den das Kind selbst geht.
//   5. Der zweite Verwalter-Platz zählt kontoweit: ein dritter Mensch prallt mit
//      `max_parents` ab, auch wenn er es über das Zweitgerät versucht.
//   6. Gegenprobe: ein Erwachsenen-Konto ohne Verwalter bleibt unberührt — kein
//      erfundener Verwalter, `is_child` bleibt falsch, FSK 18 geht durch, ohne
//      etwas zu lösen.
//
// Lauf: node signaling-server/guardian-account-wide.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from './websocket-client.js';
import Database from 'better-sqlite3';
import {
  makeIdentity, signIdentityLink, signChildLink, signChildUnlink,
  whoamiOwnerRequest, signWsAuth, signRemoveGuardian, signAlIdChange, signDeviceConfirm,
} from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('guardian-account-wide-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const childOutput = [];
let child = null;
let childExit = null;

// 1056b: Die FSK-Stufe kommt nicht mehr aus einer Selbstauskunft, sondern aus der
// hand-geprüften Freischalt-Liste — und die liest der Server beim START ein. Der
// Test startet ihn darum mehrfach neu (auf derselben Datenbank), genau wie es in
// Produktion läuft: Eintrag in die Liste, Deploy, nächster Login des Kontos.
function startServer(grants = null) {
  childExit = null;
  child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: {
      ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
      ...(grants ? { AREGOLAND_ACCOUNT_FSK: JSON.stringify(grants) } : {}),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
  child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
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
async function whoami(identity) {
  const init = await whoamiOwnerRequest(identity);
  const r = await fetch(`${BASE}/whoami/${encodeURIComponent(identity.id)}`, init);
  return r.json();
}
function withDb(fn) {
  const sdb = new Database(TEST_DB);
  sdb.pragma('journal_mode = WAL');
  try { return fn(sdb); } finally { sdb.close(); }
}
// Was WIRKLICH in der Zeile dieses Geräts steht — die Antwort von /whoami ist
// seit 1046 die kontoweite Sicht und würde eine schiefe Zeile gerade verdecken.
function zeile(deviceId) {
  return withDb((s) => s.prepare(
    `SELECT guardian_1 AS g1, guardian_2 AS g2, fsk_stufe AS fsk FROM user_auth WHERE device_id = ?`
  ).get(deviceId)) ?? { g1: null, g2: null, fsk: null };
}
function sperrfristAufheben(eudiHash) {
  const longAgo = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
  withDb((s) => {
    s.prepare(`UPDATE al_id_account_anchor SET changed_at = ? WHERE eudi_hash = ?`).run(longAgo, eudiHash);
    s.prepare(`UPDATE al_id_registry SET changed_at = ?`).run(longAgo);
  });
}

// Ein per WS angemeldetes Gerät, das alle Nachrichten mitschreibt.
class Device {
  constructor(ident) { this.ident = ident; this.id = ident.id; this.events = []; this.ws = null; }
  async connect(fsk) {
    this.ws = new WebSocket(`ws://127.0.0.1:${TEST_PORT}/ws-signal`);
    await new Promise((r, j) => { this.ws.once('open', r); this.ws.once('error', j); });
    this.ws.on('message', (raw) => { try { this.events.push(JSON.parse(raw.toString())); } catch {} });
    // 2955bs: Nachweis an DIESE Leitung gebunden (signWsAuth braucht die ws).
    const auth = await signWsAuth(this.ident, this.ws);
    this.ws.send(JSON.stringify({
      type: 'auth', deviceId: this.id, publicKeyJwk: this.ident.jwk, fsk_stufe: fsk, ...auth,
    }));
    await new Promise((r) => setTimeout(r, 250));
    return this;
  }
  disconnect() { try { this.ws?.close(); } catch {} this.ws = null; }
  /** Nach einem Server-Neustart erneut anmelden — gleiche Identität, gleiches Objekt. */
  async reconnect() { this.disconnect(); return this.connect(0); }
  alIdMeldungen(childId) {
    return this.events.filter((e) => e.type === 'child_profile_self_edit' && e.child_id === childId);
  }
}

const EUDI_V1 = 'eudi-1046-verwalter-eins';
const EUDI_V2 = 'eudi-1046-verwalter-zwei';
const EUDI_V3 = 'eudi-1046-verwalter-drei';
const EUDI_K1 = 'eudi-1046-kind-eins';
const EUDI_K2 = 'eudi-1046-kind-zwei';
const EUDI_K3 = 'eudi-1046-kind-drei';
const EUDI_KS = 'eudi-1046-kind-schief';
const EUDI_ERW = 'eudi-1046-erwachsen';

let failed = false;
const offen = [];

/**
 * Server mit einer geprüften Hand-Freischaltung neu starten und alle offenen
 * Geräte erneut anmelden. Die Stufe greift beim Login (applyManualAccountFsk) —
 * danach steht sie kontoweit in der Datenbank.
 */
async function neustartMitFreischaltung(grants) {
  for (const d of offen) d.disconnect();
  try { child.kill('SIGKILL'); } catch {}
  await new Promise((r) => setTimeout(r, 300));
  startServer(grants);
  await waitForReady();
  for (const d of offen) await d.reconnect();
  await new Promise((r) => setTimeout(r, 200));
}

try {
  await waitForReady();
  console.log('server ready');

  // ── 1) Verknüpfen ist kontoweit ─────────────────────────────────────────
  // Das Kind koppelt BEIDE Geräte, bevor ein Verwalter dazukommt — genau die
  // Lage, in der `/child-link` früher nur die Zeile des scannenden Geräts traf.
  console.log('--- 1) Verknüpfen trifft alle Geräte-Zeilen ---');
  const verwalter = await makeIdentity();
  const kind1 = await makeIdentity();
  const kind2 = await makeIdentity();
  assertEq((await post('/identity/link', await signIdentityLink(verwalter, EUDI_V1, { device_name: 'Eltern-Handy' }))).status, 200,
    '1 Verwalter-Gerät gekoppelt');
  assertEq((await post('/identity/link', await signIdentityLink(kind1, EUDI_K1, { device_name: 'Kind-Handy' }))).status, 200,
    '1 Kind-Erstgerät gekoppelt');
  assertEq((await post('/identity/link', await signIdentityLink(kind2, EUDI_K1, { device_name: 'Kind-Tablet' }))).status, 200,
    '1 Kind-Zweitgerät gekoppelt (noch OHNE Verwalter)');
  const devV = await new Device(verwalter).connect(18); offen.push(devV);
  const devK1 = await new Device(kind1).connect(6); offen.push(devK1);
  const devK2 = await new Device(kind2).connect(6); offen.push(devK2);

  assertEq((await post('/child-link', await signChildLink(kind1, verwalter))).status, 200,
    '1 Verwalter verknüpft das Kind über dessen Erstgerät');
  // Der Kern: die Zeile des ZWEITGERÄTS trägt den Verwalter jetzt auch.
  assertEq(zeile(kind2.id).g1, verwalter.id, '1 Zweitgerät-Zeile trägt den Verwalter');
  assertEq(zeile(kind1.id).g1, verwalter.id, '1 Erstgerät-Zeile ebenso');
  assertEq((await whoami(kind2)).is_child, true, '1 Zweitgerät meldet sich als Kind');

  // ── 5) Der zweite Platz zählt kontoweit ─────────────────────────────────
  // Ein zweiter Verwalter über das Zweitgerät belegt Platz 2 — und ein dritter
  // prallt ab, obwohl die Zeile des Zweitgeräts früher noch „frei" ausgesehen hätte.
  console.log('--- 5) Verwalter-Plätze zählen kontoweit ---');
  const verwalter2 = await makeIdentity();
  const verwalter3 = await makeIdentity();
  await post('/identity/link', await signIdentityLink(verwalter2, EUDI_V2, { device_name: 'Zweiter Verwalter' }));
  await post('/identity/link', await signIdentityLink(verwalter3, EUDI_V3, { device_name: 'Dritter Verwalter' }));
  // 1586: zweiter Platz nur mit Zustimmung des ersten (`verwalter`, Schritt 1).
  assertEq((await post('/child-link', await signChildLink(kind2, verwalter2, { consentFrom: verwalter }))).status, 200,
    '5 zweiter Verwalter über das Zweitgerät verknüpft');
  assertEq(zeile(kind1.id).g2, verwalter2.id, '5 und steht auch auf der Erstgerät-Zeile');
  const dritter = await post('/child-link', await signChildLink(kind2, verwalter3));
  assertEq(dritter.status, 409, '5 dritter Verwalter wird abgewiesen');
  assertEq(dritter.json?.error, 'max_parents', '5 mit max_parents (Plätze kontoweit gezählt)');

  // ── 2) Das Alters-Tor: FSK 18 vom Zweitgerät löst ───────────────────────
  console.log('--- 2) FSK 18 vom Zweitgerät löst die Aufsicht ---');
  await neustartMitFreischaltung({ [kind2.id]: 18 });
  assertEq(zeile(kind2.id).fsk, 18, '2 Hand-Freischaltung setzt FSK 18');
  assertEq(zeile(kind2.id).g1, null, '2 Zweitgerät-Zeile ohne Verwalter');
  assertEq(zeile(kind1.id).g1, null, '2 Erstgerät-Zeile ebenso');
  assertEq(zeile(kind1.id).g2, null, '2 auch der zweite Platz ist frei');
  assertEq((await whoami(kind1)).is_child, false, '2 Erstgerät ist nicht mehr verwaltet');
  assertEq((await whoami(kind2)).is_child, false, '2 Zweitgerät ist nicht mehr verwaltet');
  await new Promise((r) => setTimeout(r, 200));
  const sichtV = await whoami(verwalter);
  assertTrue(!(sichtV.linked_children || []).some((k) => k.child_id === kind1.id || k.child_id === kind2.id),
    '2 der Verwalter sieht das Kind auf keinem Gerät mehr');

  // ── 2b) Dasselbe an einer SCHIEFEN Zeile ────────────────────────────────
  // Seit dieser Aufgabe entsteht so eine Lage nicht mehr von selbst — im Bestand
  // liegt sie aber (jedes Konto, das vor 1046 ein zweites Gerät gekoppelt hat).
  // Also nachgestellt: Verwalter NUR an der Erstgerät-Zeile. Das Alters-Tor muss
  // trotzdem greifen, denn der Leser fragt das KONTO, nicht die Zeile.
  console.log('--- 2b) Alters-Tor an einer schiefen Bestands-Zeile ---');
  const kindS1 = await makeIdentity();
  const kindS2 = await makeIdentity();
  await post('/identity/link', await signIdentityLink(kindS1, EUDI_KS, { device_name: 'Kind-S-Handy' }));
  await post('/identity/link', await signIdentityLink(kindS2, EUDI_KS, { device_name: 'Kind-S-Tablet' }));
  assertEq((await post('/child-link', await signChildLink(kindS1, verwalter))).status, 200,
    '2b Kind S verknüpft');
  const devKS2 = await new Device(kindS2).connect(6); offen.push(devKS2);
  // Von Hand schief ziehen — genau der Alt-Zustand.
  withDb((s) => s.prepare(`UPDATE user_auth SET guardian_1 = NULL, guardian_2 = NULL WHERE device_id = ?`)
    .run(kindS2.id));
  assertEq(zeile(kindS2.id).g1, null, '2b Zweitgerät-Zeile trägt (wie im Bestand) keinen Verwalter');
  assertEq(zeile(kindS1.id).g1, verwalter.id, '2b nur die Erstgerät-Zeile trägt ihn');
  assertEq((await whoami(kindS2)).is_child, true, '2b das KONTO gilt trotzdem als verwaltet');

  await neustartMitFreischaltung({ [kindS2.id]: 18 });
  assertEq(zeile(kindS2.id).fsk, 18, '2b Freischaltung greift auch am Zweitgerät');
  assertEq(zeile(kindS1.id).g1, null, '2b und räumt die Erstgerät-Zeile mit');
  assertEq((await whoami(kindS1)).is_child, false, '2b das Konto ist nicht mehr verwaltet');

  // ── 3) `/child-unlink` räumt alle Zeilen ────────────────────────────────
  // Zweites Kind-Konto: Erstgerät wird verknüpft, DANN kommt das Zweitgerät dazu
  // (es erbt den Verwalter über /identity/link). Der Verwalter löst über das
  // Erstgerät — und muss danach auch am Zweitgerät weg sein.
  console.log('--- 3) Lösen durch den Verwalter räumt alle Zeilen ---');
  const kindB1 = await makeIdentity();
  const kindB2 = await makeIdentity();
  await post('/identity/link', await signIdentityLink(kindB1, EUDI_K2, { device_name: 'Kind-B-Handy' }));
  assertEq((await post('/child-link', await signChildLink(kindB1, verwalter))).status, 200,
    '3 Kind B verknüpft');
  await post('/identity/link', await signIdentityLink(kindB2, EUDI_K2, { device_name: 'Kind-B-Tablet' }));
  assertEq(zeile(kindB2.id).g1, verwalter.id, '3 Zweitgerät erbt den Verwalter beim Koppeln');
  const devKB2 = await new Device(kindB2).connect(6); offen.push(devKB2);

  const geloest = await post('/child-unlink', await signChildUnlink(verwalter, kindB1.id));
  assertEq(geloest.status, 200, '3 Verwalter löst über das Erstgerät');
  assertEq(zeile(kindB1.id).g1, null, '3 Erstgerät-Zeile ist frei');
  assertEq(zeile(kindB2.id).g1, null, '3 Zweitgerät-Zeile ist AUCH frei („entfernt" ist entfernt)');
  await new Promise((r) => setTimeout(r, 200));
  const sichtNachUnlink = await whoami(verwalter);
  assertTrue(!(sichtNachUnlink.linked_children || []).some((k) => k.child_id === kindB2.id),
    '3 das Zweitgerät ist aus der Familien-Liste verschwunden');

  // Und keine AL-ID-Meldung mehr: das war der Weg, über den der gelöste Verwalter
  // in 1042f die neue Nummer des Kindes erfuhr.
  const vorher = devV.alIdMeldungen(kindB2.id).length;
  sperrfristAufheben(EUDI_K2);
  // 1057c: „AL-ID wechseln" liegt bei FSK 12. Kind B steht auf 12 statt auf 6 —
  // die geprüfte Sache bleibt dieselbe (der gelöste Verwalter erfährt die neue
  // Nummer NICHT mehr); ein FSK-6-Konto könnte nach dem Katalog gar nicht mehr
  // wechseln und der Fall wäre nicht mehr prüfbar.
  withDb((s) => s.prepare(`UPDATE user_auth SET fsk_stufe = 12 WHERE device_id = ?`).run(kindB2.id));
  assertEq((await post('/identity/change-al-id', await signAlIdChange(kindB2))).status, 200,
    '3 Kind B wechselt seine AL-ID');
  await new Promise((r) => setTimeout(r, 600));
  assertEq(devV.alIdMeldungen(kindB2.id).length, vorher, '3 der gelöste Verwalter bekommt KEINE Meldung');

  // ── 4) „Verwalter entfernen" räumt alle Zeilen ──────────────────────────
  // Derselbe Beweis für den Weg, den das Kind selbst geht (ab FSK 12).
  console.log('--- 4) „Verwalter entfernen" räumt alle Zeilen ---');
  const kindC1 = await makeIdentity();
  const kindC2 = await makeIdentity();
  await post('/identity/link', await signIdentityLink(kindC1, EUDI_K3, { device_name: 'Kind-C-Handy' }));
  assertEq((await post('/child-link', await signChildLink(kindC1, verwalter))).status, 200,
    '4 Kind C verknüpft');
  await post('/identity/link', await signIdentityLink(kindC2, EUDI_K3, { device_name: 'Kind-C-Tablet' }));
  const devKC2 = await new Device(kindC2).connect(12); offen.push(devKC2);
  // Ab 12 bestimmt das Kind selbst (987). Die 12 wird hier direkt in die
  // Datenbank geschrieben — der Test prüft die Verwalter-Logik, nicht den Weg,
  // auf dem eine Stufe entsteht (1056b: das ist die Hand-Freischaltung).
  withDb((s) => s.prepare(`UPDATE user_auth SET fsk_stufe = 12 WHERE device_id IN (?, ?)`)
    .run(kindC1.id, kindC2.id));
  assertEq(zeile(kindC2.id).g1, verwalter.id, '4 Zweitgerät trägt den Verwalter');

  const entfernt = await post('/child-settings/remove-guardian',
    await signRemoveGuardian(kindC2, verwalter.id));
  assertEq(entfernt.status, 200, '4 das Kind entfernt den Verwalter vom Zweitgerät aus');
  assertEq(zeile(kindC2.id).g1, null, '4 Zweitgerät-Zeile ist frei');
  assertEq(zeile(kindC1.id).g1, null, '4 Erstgerät-Zeile ist AUCH frei');
  await new Promise((r) => setTimeout(r, 200));
  const sichtNachRemove = await whoami(verwalter);
  assertTrue(!(sichtNachRemove.linked_children || []).some((k) => k.child_id === kindC1.id || k.child_id === kindC2.id),
    '4 der Verwalter sieht Kind C nirgends mehr');

  // ── 6) Gegenprobe: Erwachsenen-Konto ohne Verwalter ─────────────────────
  console.log('--- 6) Gegenprobe: Erwachsener ohne Verwalter ---');
  const erw1 = await makeIdentity();
  const erw2 = await makeIdentity();
  await post('/identity/link', await signIdentityLink(erw1, EUDI_ERW, { device_name: 'Laptop' }));
  await post('/identity/link', await signIdentityLink(erw2, EUDI_ERW, { device_name: 'Handy' }));
  assertEq((await post('/identity/confirm-device', await signDeviceConfirm(erw2, EUDI_ERW))).status, 200,
    '6 Zweitgerät des Erwachsenen bestätigt');
  const devE1 = await new Device(erw1).connect(16); offen.push(devE1);
  const devE2 = await new Device(erw2).connect(16); offen.push(devE2);
  assertEq((await whoami(erw1)).is_child, false, '6 kein Kind');
  assertEq(zeile(erw1.id).g1, null, '6 kein erfundener Verwalter auf der Zeile');
  assertEq(zeile(erw2.id).g1, null, '6 auch nicht auf dem Zweitgerät');
  await neustartMitFreischaltung({ [erw2.id]: 18 });
  assertEq(zeile(erw2.id).fsk, 18, '6 Freischaltung auf 18 geht durch');
  assertEq(zeile(erw1.id).g1, null, '6 löst aber nichts — es gab nichts zu lösen');
  assertEq((await whoami(erw1)).fsk_stufe, 18, '6 die Stufe steht kontoweit');
  assertEq((await whoami(erw1)).is_child, false, '6 und bleibt kein Kind');

  console.log('\nALL PASS');
} catch (err) {
  failed = true;
  console.error('\n' + (err?.stack || err));
  console.error('--- server output ---');
  for (const [k, v] of childOutput) process.stderr.write(`[${k}] ${v}`);
} finally {
  for (const d of offen) d.disconnect();
  try { child.kill('SIGTERM'); } catch {}
  await new Promise((r) => setTimeout(r, 200));
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
