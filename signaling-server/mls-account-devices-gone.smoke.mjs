// Sicherheits-Regression Aufgabe 1253 — `POST /mls/account-devices` ist WEG.
//
// Was der Endpunkt tat: eine Geräte-ID rein, alle Geschwister-Geräte desselben
// Kontos raus. Damit beantwortete der Server die Frage „welche Kennungen gehören
// derselben Person". Eine einzelne Aregoland-ID ist öffentlich (Verzeichnis,
// Kontakt, QR); ihre GRUPPIERUNG zu einem Konto ist es nicht — die gibt es sonst
// nirgends her.
//
// Warum nicht enger, sondern weg: 1171L hatte einen Ausweis davorgesetzt. Das
// war eine Zugriffsregel, kein Schutz — ein Konto entsteht selbst-zertifizierend
// auf dem Gerät, ein Wegwerf-Konto genügte, und der Endpunkt fragte nie, ob
// Fragender und Ziel etwas miteinander zu tun haben. S12 verlangt das Gegenteil:
// Schutz wird unmöglich gemacht, nicht verboten. Zumachen ohne Wegnehmen ginge
// nur über eine Beziehungs-Prüfung, die der Server nicht hat und nicht haben soll
// (S2 — die Mitgliedschaft privater Häuser liegt nicht auf dem Server).
//
// Was an seine Stelle trat: Jedes Mitglied stellt seine Geräte-Liste selbst aus
// und unterschreibt sie mit seinem Konto-Schlüssel (`SpaceMember.memberDevices`,
// 1221). Sie reist im verschlüsselten Haus-Sync mit; der MLS-Bootstrap liest sie
// lokal aus dem Roster (`src/app/lib/mls/member-device-resolution.ts`).
//
// Geprüft:
//   1. Der Server KENNT die Gruppierung nachweislich — `/identity/list` gibt sie
//      dem ausgewiesenen Eigentümer. Ohne diesen Punkt wäre der Rest wertlos:
//      eine leere Datenbank besteht jeden „gibt nichts her"-Test.
//   2. Ohne Ausweis: keine Auflösung (der frühere offene Weg).
//   3. MIT gültigem Ausweis: ebenfalls keine — genau das ist neu. Vorher kam
//      hier 200 samt Geschwister-Liste.
//   4. Auch ein ausgewiesenes ABGESPALTENES Profil bekommt nichts mehr. Das war
//      die bewusst offen gebliebene Hälfte aus 1171L.
//   5. Kein anderer Pfad unter /mls antwortet (kein Ausweichweg).
//   6. Keine Antwort im ganzen Lauf trug jemals ein `accounts`-Feld.
//
// Lauf: node signaling-server/mls-account-devices-gone.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import {
  makeIdentity, online, signEudiRegister, signIdentityLink, signIdentityList,
  signIdentitySeparate,
} from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('mls-account-devices-gone-smoke.db');
// Horch-Port VERGEBEN statt ausgedacht (1254). Der Vorgaenger dieses Smokes
// (mls-account-devices-auth.smoke.mjs, 1171L) hielt die feste 30829; die bleibt
// im eingefrorenen Bestand der Port-Wache stehen und stoert dort niemanden.
const TEST_PORT = String(await smokePort());
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch { /* egal */ }
}

// 1057c: Abspalten verlangt FSK 18 beim Aufrufer — die ID muss VOR dem Start in
// der Hand-Freischalt-Liste stehen, die der Server einliest.
const A = await makeIdentity();

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: {
    ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
    AREGOLAND_ACCOUNT_FSK: JSON.stringify({ [A.id]: 18 }),
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const childOutput = [];
let childExit = null;
child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
child.on('exit', (code, signal) => { childExit = { code, signal }; });

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code}, signal=${childExit.signal})`);
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) return; } catch { /* weiter */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not ready');
}
function assertEq(a, e, label) {
  if (a !== e) throw new Error(`FAIL ${label}: expected ${JSON.stringify(e)}, got ${JSON.stringify(a)}`);
  console.log(`  ok: ${label} = ${JSON.stringify(a)}`);
}

// Jede Antwort dieses Laufs kommt hier durch. `seenBodies` ist die Grundlage von
// Punkt 6: es soll NIRGENDS eine Konto→Geräte-Auflösung herausgefallen sein,
// auch nicht in einem Fehler-Body oder über einen Pfad, an den niemand dachte.
const seenBodies = [];
async function post(path, body, headers = {}) {
  const r = await fetch(`${BASE}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
  const text = await r.text();
  seenBodies.push({ path, status: r.status, text });
  let json = null;
  try { json = JSON.parse(text); } catch { /* leerer/nicht-JSON-Body ist erlaubt */ }
  return { status: r.status, json, text };
}
const sorted = (a) => (Array.isArray(a) ? [...a].sort() : a);

/** Trägt diese Antwort irgendwo eine Geschwister-Auflösung? */
function leaksGrouping(res, ids) {
  if (res.status === 200 && res.json && typeof res.json === 'object' && 'accounts' in res.json) return true;
  // Auch ohne das erwartete Feld: taucht eine FREMDE Geräte-ID im Körper auf,
  // hat irgendetwas die Gruppierung herausgegeben.
  return ids.some((id) => res.text.includes(id));
}

let failed = false;
const sockets = [];
try {
  await waitForReady();
  console.log('server ready');

  const HASH = 'eudi-hash-1253-keine-auflösung';
  const B = await makeIdentity();      // Geschwister-Gerät von A
  const S = await makeIdentity();      // abgespaltenes Profil
  const FREMD = await makeIdentity();  // steht unter keinem Anker

  assertEq((await post('/eudi/register', await signEudiRegister(A, HASH))).status, 200, 'setup: A registriert');
  assertEq((await post('/identity/link', await signIdentityLink(A, HASH, { device_name: 'Gerät A' }))).status, 200, 'setup: A verknüpft');
  assertEq((await post('/identity/link', await signIdentityLink(B, HASH, { device_name: 'Gerät B' }))).status, 200, 'setup: B verknüpft');

  // Die Hand-Freischaltung landet beim WS-Login in der Konto-Zeile.
  const aSocket = await online(TEST_PORT, A, {});
  sockets.push(aSocket);
  assertEq((await post('/identity/separate', await signIdentitySeparate(A, HASH, 'create', S.id, { device_name: 'Zweitprofil' }))).status, 200, 'setup: S abgespalten');

  console.log('--- 1) Gegenprobe: der Server KENNT die Gruppierung ---');
  // Ohne diesen Punkt bewiese der Rest nichts — ein Server ohne Daten gibt auch
  // nichts her. `/identity/list` ist der erlaubte Weg: eigener Cluster, gegen
  // den ausgewiesenen Eigentümer zugeschnitten (1171a).
  const own = await post('/identity/list', await signIdentityList(A, HASH));
  assertEq(own.status, 200, '1 eigene Cluster-Abfrage Status');
  const ownIds = sorted((own.json?.linked_identities ?? []).map((l) => l.device_id));
  assertEq(JSON.stringify(ownIds), JSON.stringify(sorted([A.id, B.id])), '1 A und B stehen nachweislich unter EINEM Anker');

  console.log('--- 2) ohne Ausweis: nichts ---');
  const r2 = await post('/mls/account-devices', { device_ids: [A.id] });
  assertEq(r2.status, 404, '2 ohne Token Status');
  assertEq(leaksGrouping(r2, [B.id]), false, '2 keine Auflösung im Körper');

  console.log('--- 3) MIT gültigem Ausweis: auch nichts (das ist das Neue) ---');
  let tokenB = null;
  sockets.push(await online(TEST_PORT, B, { onAuthOk: (m) => { tokenB = m.session_token ?? null; } }));
  assertEq(typeof tokenB === 'string' && tokenB.length > 0, true, '3 B hat einen Session-Token');
  const r3 = await post('/mls/account-devices', { device_ids: [A.id] }, { 'x-session-token': tokenB });
  assertEq(r3.status, 404, '3 mit Token Status');
  assertEq(leaksGrouping(r3, [B.id]), false, '3 keine Auflösung im Körper');

  console.log('--- 4) ausgewiesenes abgespaltenes Profil: auch nichts ---');
  // Das war die offen gebliebene Hälfte aus 1171L: es hat den Anker und wies sich
  // selbst aus, also bekam es die Gruppierung des Haupt-Kontos weiter. Vorbei.
  let tokenS = null;
  sockets.push(await online(TEST_PORT, S, { onAuthOk: (m) => { tokenS = m.session_token ?? null; } }));
  assertEq(typeof tokenS === 'string' && tokenS.length > 0, true, '4 S hat einen Session-Token');
  const r4 = await post('/mls/account-devices', { device_ids: [A.id] }, { 'x-session-token': tokenS });
  assertEq(r4.status, 404, '4 abgespaltenes Profil Status');
  assertEq(leaksGrouping(r4, [A.id, B.id]), false, '4 keine Auflösung im Körper');

  console.log('--- 5) kein Ausweichweg unter /mls ---');
  for (const path of ['/mls/account-devices/', '/mls/accountdevices', '/mls/keypackages', '/mls/welcome-relay', '/mls']) {
    const r = await post(path, { device_ids: [A.id, FREMD.id] }, { 'x-session-token': tokenB });
    assertEq(r.status, 404, `5 ${path} Status`);
    assertEq(leaksGrouping(r, [B.id]), false, `5 ${path} keine Auflösung`);
  }

  console.log('--- 6) im ganzen Lauf hat nichts eine `accounts`-Auflösung getragen ---');
  const withAccounts = seenBodies.filter((b) => b.text.includes('"accounts"'));
  assertEq(withAccounts.length, 0, '6 keine Antwort mit accounts-Feld');

  console.log('\nALL PASS');
} catch (err) {
  failed = true;
  console.error(String(err && err.message ? err.message : err));
  for (const [k, v] of childOutput.slice(-25)) console.error(`[server ${k}] ${v.trim()}`);
} finally {
  for (const s of sockets) { try { s.close(); } catch { /* egal */ } }
  child.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 200));
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch { /* egal */ }
  }
  process.exit(failed ? 1 : 0);
}
