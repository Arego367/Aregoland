// Verwalter-Bestand heilen (Aufgabe 1046, Schritt B).
//
// Schritt A sorgt dafür, dass keine schiefen Verwalter-Zeilen mehr ENTSTEHEN.
// Die Konten, die schon schief stehen, bleiben es aber — und eines davon hält das
// Alters-Tor offen (FSK 18 UND weiter verwaltet). Der Server zieht sie beim Start
// gerade (`healAccountGuardians`, aufgerufen aus dem Backfill in der DB-Init) und
// hält die unzweideutige Richtung zusätzlich auf den Lese-Pfaden nach.
//
// Aufbau: Ein Server-Lauf legt die Konten über die echten Endpunkte an. Danach
// wird der Server gestoppt und die Datenbank von Hand schief gezogen — genau so
// sieht der Bestand aus, den es vor 1046 gab. Ein zweiter Start heilt, ein dritter
// darf nichts mehr ändern.
//
// Geprüft:
//   1. Halb gelöst (Verwalter nur noch auf EINER Zeile) → kontoweit entfernt.
//      Nicht nachgetragen: von außen ist nicht zu sehen, ob der Verwalter nie
//      nachgezogen wurde oder ein halbes Lösen stehengeblieben ist; ein zu Unrecht
//      entfernter Verwalter merkt es sofort, ein stehengelassener nie.
//   2. FSK 18 und trotzdem Verwalter → gelöst, wie `/fsk/eudi-upgrade` es getan
//      hätte. Das ist der Fall, der das Alters-Tor offen hält.
//   3. Gesundes Kind-Konto (alle Zeilen gleich) → unverändert.
//   4. Erwachsenen-Konto ohne Verwalter → unverändert.
//   5. Speicher-Gerät (Nest) mit Verwalter-Rest → geräumt; ein Nest ist kein Kind.
//   6. Zweiter Lauf ändert nichts mehr (idempotent).
//   7. Ohne Neustart: ein Konto, das sich per WS-Login auf FSK 18 meldet, wird
//      beim nächsten eigenen `/whoami` gelöst — der Handshake hebt die Stufe per
//      `MAX(...)`, ohne je durch die Loslösung zu laufen.
//
// Lauf: node signaling-server/guardian-heal-bestand.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import Database from 'better-sqlite3';
import {
  makeIdentity, signIdentityLink, signChildLink, signWhoamiQuery,
} from './test-child-identity.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = '/tmp/aregoland-guardian-heal-bestand-smoke.db';
// Eigener, mit keinem anderen Smoke geteilter Port (Gate-Wache in
// tests/core-flows-gate.sh) und unter 32768, damit er nicht mit einem
// Absender-Port kollidiert.
const TEST_PORT = '30974';
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

let child = null;
let childExit = null;
const childOutput = [];

function startServer() {
  childExit = null;
  child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
  child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
  child.on('exit', (code, signal) => { childExit = { code, signal }; });
}
async function stopServer() {
  if (!child) return;
  const dead = new Promise((r) => child.once('exit', r));
  try { child.kill('SIGTERM'); } catch {}
  await Promise.race([dead, new Promise((r) => setTimeout(r, 3000))]);
  child = null;
  // Kurz Luft, damit SQLite die WAL-Datei freigibt, bevor wir sie anfassen.
  await new Promise((r) => setTimeout(r, 200));
}
async function waitForReady(timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code}, signal=${childExit.signal})`);
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not ready');
}
async function restart() {
  await stopServer();
  startServer();
  await waitForReady();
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
  const q = await signWhoamiQuery(identity);
  const r = await fetch(`${BASE}/whoami/${encodeURIComponent(identity.id)}${q}`);
  return r.json();
}
function withDb(fn) {
  const sdb = new Database(TEST_DB);
  sdb.pragma('journal_mode = WAL');
  try { return fn(sdb); } finally { sdb.close(); }
}
function zeile(deviceId) {
  return withDb((s) => s.prepare(
    `SELECT guardian_1 AS g1, guardian_2 AS g2, fsk_stufe AS fsk FROM user_auth WHERE device_id = ?`
  ).get(deviceId)) ?? { g1: null, g2: null, fsk: null };
}
function setzeZeile(deviceId, { g1 = null, g2 = null, fsk = null }) {
  withDb((s) => {
    s.prepare(`UPDATE user_auth SET guardian_1 = ?, guardian_2 = ? WHERE device_id = ?`).run(g1, g2, deviceId);
    if (fsk != null) s.prepare(`UPDATE user_auth SET fsk_stufe = ? WHERE device_id = ?`).run(fsk, deviceId);
  });
}
/** Momentaufnahme aller Verwalter-Zeilen — für die Idempotenz-Probe. */
function abzug(ids) {
  return JSON.stringify(ids.map((id) => [id, zeile(id)]));
}

const EUDI_V = 'eudi-1046b-verwalter';
const EUDI_HALB = 'eudi-1046b-halb-geloest';
const EUDI_18 = 'eudi-1046b-achtzehn';
const EUDI_GESUND = 'eudi-1046b-gesund';
const EUDI_ERW = 'eudi-1046b-erwachsen';
const EUDI_NEST = 'eudi-1046b-nest';

let failed = false;
try {
  startServer();
  await waitForReady();
  console.log('server ready');

  // ── Aufbau über die echten Endpunkte ────────────────────────────────────
  console.log('--- Konten anlegen ---');
  const verwalter = await makeIdentity();
  await post('/identity/link', await signIdentityLink(verwalter, EUDI_V, { device_name: 'Eltern-Handy' }));

  // Konto „halb gelöst": zwei Kind-Geräte mit Verwalter.
  const halb1 = await makeIdentity();
  const halb2 = await makeIdentity();
  await post('/identity/link', await signIdentityLink(halb1, EUDI_HALB, { device_name: 'Handy' }));
  await post('/identity/link', await signIdentityLink(halb2, EUDI_HALB, { device_name: 'Tablet' }));
  assertEq((await post('/child-link', await signChildLink(halb1, verwalter.id))).status, 200,
    'Aufbau: Konto „halb gelöst" verknüpft');

  // Konto „FSK 18 trotz Verwalter".
  const acht1 = await makeIdentity();
  const acht2 = await makeIdentity();
  await post('/identity/link', await signIdentityLink(acht1, EUDI_18, { device_name: 'Handy' }));
  await post('/identity/link', await signIdentityLink(acht2, EUDI_18, { device_name: 'Tablet' }));
  assertEq((await post('/child-link', await signChildLink(acht1, verwalter.id))).status, 200,
    'Aufbau: Konto „FSK 18" verknüpft');

  // Gesundes Kind-Konto.
  const ges1 = await makeIdentity();
  const ges2 = await makeIdentity();
  await post('/identity/link', await signIdentityLink(ges1, EUDI_GESUND, { device_name: 'Handy' }));
  await post('/identity/link', await signIdentityLink(ges2, EUDI_GESUND, { device_name: 'Tablet' }));
  assertEq((await post('/child-link', await signChildLink(ges1, verwalter.id))).status, 200,
    'Aufbau: gesundes Kind-Konto verknüpft');

  // Erwachsener ohne Verwalter.
  const erw = await makeIdentity();
  await post('/identity/link', await signIdentityLink(erw, EUDI_ERW, { device_name: 'Laptop' }));

  // Speicher-Gerät (Nest) — bekommt gleich einen Verwalter-Rest verpasst. Ein Nest
  // braucht ein Personen-Gerät am selben Hash, sonst weist /identity/link es ab.
  const nestHalter = await makeIdentity();
  await post('/identity/link', await signIdentityLink(nestHalter, EUDI_NEST, { device_name: 'Nest-Halter' }));
  const nest = await makeIdentity();
  assertEq((await post('/identity/link', await signIdentityLink(nest, EUDI_NEST, { device_name: 'Nest', role: 'storage' }))).status, 200,
    'Aufbau: Speicher-Gerät gekoppelt');

  // ── Bestand von Hand schief ziehen (so sah es vor 1046 aus) ─────────────
  console.log('--- Bestand schief ziehen ---');
  await stopServer();
  setzeZeile(halb2.id, { g1: null, g2: null });              // halbes Lösen
  setzeZeile(acht1.id, { g1: verwalter.id, fsk: 18 });       // volljährig UND verwaltet
  setzeZeile(acht2.id, { g1: verwalter.id, fsk: 18 });
  setzeZeile(ges2.id, { g1: verwalter.id, fsk: 6 });         // gesund, beide Zeilen gleich
  setzeZeile(ges1.id, { g1: verwalter.id, fsk: 6 });
  withDb((s) => s.prepare(
    `INSERT INTO user_auth (device_id, guardian_1, fsk_stufe, letzter_heartbeat) VALUES (?, ?, 6, ?)
       ON CONFLICT(device_id) DO UPDATE SET guardian_1 = excluded.guardian_1`
  ).run(nest.id, verwalter.id, new Date().toISOString()));
  assertEq(zeile(halb1.id).g1, verwalter.id, 'schief: „halb gelöst" trägt ihn nur auf Zeile 1');
  assertEq(zeile(halb2.id).g1, null, 'schief: Zeile 2 kennt ihn nicht');
  assertEq(zeile(acht1.id).fsk, 18, 'schief: „FSK 18" steht auf 18');
  assertEq(zeile(acht1.id).g1, verwalter.id, 'schief: … und trägt trotzdem einen Verwalter');
  assertEq(zeile(nest.id).g1, verwalter.id, 'schief: Speicher-Gerät trägt einen Verwalter-Rest');

  // ── Neustart heilt ──────────────────────────────────────────────────────
  console.log('--- Neustart: Backfill heilt ---');
  startServer();
  await waitForReady();

  assertEq(zeile(halb1.id).g1, null, '1 halb gelöst → kontoweit entfernt (Zeile 1)');
  assertEq(zeile(halb2.id).g1, null, '1 halb gelöst → kontoweit entfernt (Zeile 2)');
  assertEq((await whoami(halb1)).is_child, false, '1 das Konto gilt nicht mehr als verwaltet');

  assertEq(zeile(acht1.id).g1, null, '2 FSK 18 → Verwalter gelöst (Zeile 1)');
  assertEq(zeile(acht2.id).g1, null, '2 FSK 18 → Verwalter gelöst (Zeile 2)');
  assertEq(zeile(acht1.id).fsk, 18, '2 die Stufe selbst bleibt bei 18');
  assertEq((await whoami(acht2)).is_child, false, '2 das Alters-Tor ist zu');

  assertEq(zeile(ges1.id).g1, verwalter.id, '3 gesundes Konto: Verwalter steht (Zeile 1)');
  assertEq(zeile(ges2.id).g1, verwalter.id, '3 gesundes Konto: Verwalter steht (Zeile 2)');
  assertEq(zeile(ges1.id).fsk, 6, '3 gesundes Konto: Stufe unverändert');
  assertEq((await whoami(ges1)).is_child, true, '3 gesundes Konto bleibt verwaltet');

  assertEq(zeile(erw.id).g1, null, '4 Erwachsener: kein erfundener Verwalter');
  assertEq((await whoami(erw)).is_child, false, '4 Erwachsener bleibt kein Kind');

  assertEq(zeile(nest.id).g1, null, '5 Speicher-Gerät: Verwalter-Rest geräumt');

  // Der Verwalter sieht nur noch das gesunde Kind.
  const sicht = await whoami(verwalter);
  const kinder = (sicht.linked_children || []).map((k) => k.child_id);
  assertTrue(kinder.includes(ges1.id), '3 der Verwalter sieht das gesunde Kind weiter');
  assertTrue(!kinder.includes(halb1.id) && !kinder.includes(halb2.id),
    '1 das halb gelöste Kind ist aus seiner Liste weg');
  assertTrue(!kinder.includes(acht1.id) && !kinder.includes(acht2.id),
    '2 das volljährige Kind ist aus seiner Liste weg');
  assertTrue(!kinder.includes(nest.id), '5 das Speicher-Gerät steht nicht in der Familien-Liste');

  // ── Zweiter Lauf ändert nichts mehr ─────────────────────────────────────
  console.log('--- Zweiter Lauf: nichts mehr zu tun ---');
  const alleIds = [halb1.id, halb2.id, acht1.id, acht2.id, ges1.id, ges2.id, erw.id, nest.id];
  const vorher = abzug(alleIds);
  await restart();
  assertTrue(abzug(alleIds) === vorher, '6 zweiter Lauf lässt jede Zeile unverändert');

  // ── Ohne Neustart: FSK 18 aus dem WS-Login heilt beim nächsten /whoami ──
  // Der Handshake hebt `user_auth.fsk_stufe` per MAX(...) auf den vom Gerät
  // gemeldeten Wert, ohne je durch die Loslösung zu laufen. Genau dieser Zustand
  // wird hier am LAUFENDEN Server nachgestellt (nur EINE Zeile auf 18, der
  // Verwalter steht noch überall) — ein Neustart würde ihn ja schon selbst heilen.
  console.log('--- Ohne Neustart: /whoami heilt die FSK-18-Lage ---');
  setzeZeile(ges1.id, { g1: verwalter.id, fsk: 18 });
  assertEq(zeile(ges2.id).g1, verwalter.id, '7 Ausgangslage: Verwalter steht noch');
  const nachHeilung = await whoami(ges2);
  assertEq(nachHeilung.is_child, false, '7 /whoami vom Zweitgerät löst die Aufsicht');
  assertEq(zeile(ges1.id).g1, null, '7 und räumt beide Zeilen (Zeile 1)');
  assertEq(zeile(ges2.id).g1, null, '7 und räumt beide Zeilen (Zeile 2)');

  console.log('\nALL PASS');
} catch (err) {
  failed = true;
  console.error('\n' + (err?.stack || err));
  console.error('--- server output ---');
  for (const [k, v] of childOutput) process.stderr.write(`[${k}] ${v}`);
} finally {
  await stopServer();
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
