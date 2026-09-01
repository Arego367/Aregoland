// Sicherheits-Regression Aufgabe 1253 — GET /directory gibt je KONTO eine Zeile,
// nicht je Gerät.
//
// Worum es geht: Eine einzelne Aregoland-ID ist öffentlich. Ihre GRUPPIERUNG zu
// einem Konto ist es nicht — „diese N Kennungen sind derselbe Mensch" ist genau
// das, was ein Mensch mit mehreren Geräten über getrennte Kontexte hinweg nicht
// preisgeben will. Die Verzeichnis-Suche lieferte diese Aussage frei Haus: eine
// Zeile je Gerät, jede mit ihrer AL-ID daneben — und alle nicht-abgespaltenen
// Geräte eines Kontos tragen dieselbe AL-ID (Anker `al_id_account_anchor`). Wer
// „öffentlich auffindbar" auf zwei Geräten anhatte, stand zweimal in derselben
// Antwort. Im Blätter-Modus (kein Suchbegriff, LIMIT 100) war das sogar über
// fremde Menschen hinweg abzulesen, ohne vorher eine einzige Kennung zu kennen.
//
// Was hier abgesichert wird:
//   1. Gegenprobe zuerst: der Server KENNT die Gruppierung (beide Geräte eines
//      Kontos bekommen von POST /directory dieselbe AL-ID zurück). Ohne diesen
//      Punkt bewiese der Rest nichts — ein Server ohne Daten gibt auch nichts her.
//   2. Trotzdem: genau EINE Zeile je Konto, und keine AL-ID doppelt. Das ist
//      zugleich der Beweis, dass VOR dem LIMIT zusammengefasst wird: 14 Konten mit
//      je 2 Geräten sind 28 Zeilen, die Tipp-Suche liefert 20. Wer erst begrenzt
//      und danach zusammenfasst, kommt bei 10 Konten heraus — das Blättern verlöre
//      still Menschen, und wie viele hinge daran, wer wie viele Geräte hat.
//   3. Die überlebende Zeile ist die mit der KLEINSTEN Kennung — und sie WANDERT
//      NICHT. Ein Verzeichnis-Heartbeat auf dem anderen Gerät (frisches
//      `updated_at`) darf sie nicht umlegen: sonst sähe wer denselben Menschen
//      zweimal sucht (Gerät A, AL-ID X) und später (Gerät B, AL-ID X) — die
//      Verknüpfung wäre zurück, nur über die Zeit verteilt statt in einer Antwort.
//      Das ist der Punkt, an dem ein „jüngstes updated_at gewinnt" still versagt.
//   4. Auch im Blätter-Modus (kein Suchbegriff, LIMIT 100) — das war der schwerste
//      Weg: eine Ernte über fremde Menschen hinweg, ohne vorher eine einzige
//      Kennung zu kennen.
//   5. `show_al_id = 0` ist KEINE Ausnahme: die AL-ID wird erst beim Ausliefern
//      genullt, zusammengefasst wird normal. Sonst stünde ausgerechnet der Mensch,
//      der seine AL-ID ausgeblendet hat, wieder mit zwei Zeilen da.
//   6. Kein Verschluss auf Dauer: fällt das kanonische Gerät aus dem Verzeichnis,
//      rückt das nächste nach — die Person bleibt auffindbar.
//
// NICHT abgedeckt, und zwar bewusst: Zeilen OHNE AL-ID dürfen nicht miteinander
// verschmelzen (über NULL gruppiert würden zwei fremde Menschen zu einer Zeile,
// und einer verschwände aus dem Verzeichnis, ohne dass es auffiele). Die Regel
// steht im SQL (`reg.al_id IS NULL OR …`), aber sie ist über die API nicht
// herstellbar: das einzige Personen-Gerät ohne AL-ID ist ein Speicher-Gerät
// (Nest), und POST /directory weist es bei FSK 0 vorher ab. Erreichbar ist der
// Zustand nur, wenn `assignAlIdIfAbsent` NACH dem Schreiben der Verzeichnis-Zeile
// scheitert (server.js: die Zeile steht da schon). Ein Test dafür bräuchte einen
// Schreibzugriff auf die DB, den ein Smoke hier nicht hat.
//
// Gegenproben am Code gemessen (jeweils zurückgedreht → wieder grün). Der Test
// bricht beim ersten Fehler ab, darum steht hier die Stelle, nicht eine Anzahl:
//   * Kanonische Bedingung ganz entfernt          → rot in 2 (20 Geräte-Zeilen statt 14 Konten)
//   * `MIN(ud2.device_id)` → `MAX(ud2.device_id)` → rot in 3 (die Zeile liegt beim falschen Gerät)
//
// Rein am Server, kein Browser, kein MLS.
// Lauf: node signaling-server/directory-account-collapse.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import {
  makeIdentity, online, signDirectory, signDirectoryRemoval, signDirectorySearchQuery,
  signEudiRegister, signIdentityLink,
} from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('directory-account-collapse-smoke.db');
// Horch-Port VERGEBEN statt ausgedacht (1254, signaling-server/test-port.mjs).
const TEST_PORT = String(await smokePort());
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch { /* egal */ }
}

// Mehr Konten als die Tipp-Suche an Zeilen ausliefert (LIMIT 20): 14 Konten mit je
// zwei Geräten sind 28 Zeilen. Wer erst begrenzt und danach zusammenfasst, kommt
// bei 10 heraus — der Unterschied ist der ganze Punkt 4.
const PAARE = 14;
// Gemeinsamer Namens-Teil, damit eine einzige Tipp-Suche alle Konten trifft.
const SUCHWORT = 'Zwillingsberg';

// 1056b: Identitäten VOR dem Server-Start — die Stufe kommt aus der hand-geprüften
// Freischalt-Liste, die der Server beim Start einliest, nicht aus einer Selbstauskunft.
const sucher = await makeIdentity();       // Erwachsener, sucht im 18er-Band

const konten = [];
for (let i = 0; i < PAARE; i++) {
  const x = await makeIdentity();
  const y = await makeIdentity();
  // „klein"/„groß" rein lexikalisch — genau so vergleicht auch MIN() in SQLite.
  const [klein, gross] = x.id < y.id ? [x, y] : [y, x];
  konten.push({
    klein, gross,
    hash: `eudi-hash-1253-collapse-${i}`,
    name: `${SUCHWORT} ${String(i).padStart(2, '0')}`,
  });
}

const fskListe = { [sucher.id]: 18 };
for (const k of konten) { fskListe[k.klein.id] = 18; fskListe[k.gross.id] = 18; }

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: {
    ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
    AREGOLAND_ACCOUNT_FSK: JSON.stringify(fskListe),
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const childOutput = [];
let childExit = null;
child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
child.on('exit', (code, signal) => { childExit = { code, signal }; });

async function waitForReady(timeoutMs = 10000) {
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
function assert(cond, label) {
  if (!cond) throw new Error(`FAIL ${label}`);
  console.log(`  ok: ${label}`);
}
async function post(path, body) {
  const r = await fetch(`${BASE}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}
async function suche(identity, q) {
  const r = await fetch(`${BASE}/directory${await signDirectorySearchQuery(identity, q)}`);
  const json = await r.json().catch(() => null);
  return { status: r.status, profile: json?.profiles ?? [] };
}

let failed = false;
const sockets = [];
try {
  await waitForReady();
  console.log('server ready');

  // ── Aufbau ────────────────────────────────────────────────────────────────
  // Ein Konto = ein Anker + zwei verknüpfte Geräte, beide angemeldet (der WS-Login
  // trägt die Stufe aus der Freischaltung in die Konto-Zeile), beide mit
  // Verzeichnis-Eintrag unter DEMSELBEN Namen — so wie ein Mensch, der auf Handy
  // und Tablet „öffentlich auffindbar" anhat.
  for (const k of konten) {
    assertEqQuiet((await post('/eudi/register', await signEudiRegister(k.klein, k.hash))).status, 200, `Anker ${k.name}`);
    assertEqQuiet((await post('/identity/link', await signIdentityLink(k.klein, k.hash, { device_name: 'Handy' }))).status, 200, `Link klein ${k.name}`);
    assertEqQuiet((await post('/identity/link', await signIdentityLink(k.gross, k.hash, { device_name: 'Tablet' }))).status, 200, `Link groß ${k.name}`);
    sockets.push(await online(TEST_PORT, k.klein));
    sockets.push(await online(TEST_PORT, k.gross));
    const a = await post('/directory', await signDirectory(k.klein, { displayName: k.name }));
    const b = await post('/directory', await signDirectory(k.gross, { displayName: k.name }));
    assertEqQuiet(a.status, 200, `Eintrag klein ${k.name}`);
    assertEqQuiet(b.status, 200, `Eintrag groß ${k.name}`);
    k.alIdKlein = a.json?.al_id ?? null;
    k.alIdGross = b.json?.al_id ?? null;
  }
  assertEqQuiet((await post('/eudi/register', await signEudiRegister(sucher, 'eudi-hash-1253-sucher'))).status, 200, 'Anker Sucher');
  sockets.push(await online(TEST_PORT, sucher));
  console.log(`Aufbau fertig: ${PAARE} Konten mit je 2 Geräten`);

  console.log('--- 1) Gegenprobe: der Server KENNT die Gruppierung ---');
  const einKonto = konten[0];
  assert(!!einKonto.alIdKlein, '1 das erste Gerät hat eine AL-ID');
  assertEq(einKonto.alIdGross, einKonto.alIdKlein, '1 beide Geräte desselben Kontos tragen dieselbe AL-ID');

  console.log('--- 2) trotzdem: eine Zeile je Konto, keine AL-ID doppelt ---');
  const alle = await suche(sucher, SUCHWORT);
  assertEq(alle.status, 200, '2 Suche Status');
  // 28 Geräte-Zeilen, die Tipp-Suche liefert 20 — kommen hier 14 heraus, ist VOR
  // dem LIMIT zusammengefasst worden. Danach wären es 10.
  assert(PAARE * 2 > 20, '2 Vorbedingung: mehr Geräte-Zeilen als die Suche ausliefert');
  assertEq(alle.profile.length, PAARE, '2 Treffer = Konten (nicht Geräte), kein Konto vom LIMIT gefressen');
  const alIds = alle.profile.map((p) => p.al_id);
  assertEq(new Set(alIds).size, PAARE, '2 jede AL-ID genau einmal');
  assert(alIds.every(Boolean), '2 jeder Treffer trägt eine AL-ID');

  console.log('--- 3) die überlebende Zeile ist die kleinste Kennung — und wandert nicht ---');
  const gefunden = new Map(alle.profile.map((p) => [p.al_id, p.deviceId]));
  assert(konten.every((k) => gefunden.get(k.alIdKlein) === k.klein.id),
    '3 überall gewinnt die kleinere Kennung');
  // Der eigentliche Punkt: ein Heartbeat auf dem ANDEREN Gerät schreibt dessen
  // `updated_at` fort (directory.ts frischt alle 2 Tage auf). Nach „jüngstes
  // gewinnt" läge die Zeile jetzt beim großen Gerät — und wer zweimal sucht,
  // hätte beide Kennungen desselben Menschen gesehen.
  assertEq((await post('/directory', await signDirectory(einKonto.gross, { displayName: einKonto.name }))).status,
    200, '3 Heartbeat auf dem großen Gerät');
  const nachHeartbeat = await suche(sucher, einKonto.name);
  assertEq(nachHeartbeat.profile.length, 1, '3 immer noch genau eine Zeile');
  assertEq(nachHeartbeat.profile[0].deviceId, einKonto.klein.id, '3 dieselbe Zeile wie vorher — sie wandert nicht');

  console.log('--- 4) dasselbe im Blätter-Modus (ohne Suchbegriff) ---');
  // Der schwerste der beiden Wege: kein Suchbegriff, LIMIT 100 — vorher standen
  // hier 100 fremde Profile samt AL-ID auf einen Schlag, Konto-Gruppen direkt
  // ablesbar, ohne vorher eine einzige Kennung zu kennen.
  const blaettern = await suche(sucher, '');
  assertEq(blaettern.status, 200, '4 Blättern Status');
  assertEq(blaettern.profile.length, PAARE, '4 auch beim Blättern eine Zeile je Konto');
  assertEq(new Set(blaettern.profile.map((p) => p.al_id)).size, PAARE, '4 keine AL-ID doppelt');

  console.log('--- 5) ausgeblendete AL-ID wird trotzdem zusammengefasst ---');
  // Der Mensch hat die kurze AL-ID abgeschaltet (367e). Die Zeile wird trotzdem
  // normal zusammengefasst — sonst stünde ausgerechnet er wieder doppelt da.
  const versteckt = konten[2];
  for (const g of [versteckt.klein, versteckt.gross]) {
    assertEqQuiet((await post('/directory', await signDirectory(g, { displayName: versteckt.name, showAlId: false }))).status,
      200, `AL-ID aus für ${g.id}`);
  }
  const ohneAlId = await suche(sucher, versteckt.name);
  assertEq(ohneAlId.profile.length, 1, '5 weiterhin genau eine Zeile');
  assertEq(ohneAlId.profile[0].al_id ?? null, null, '5 …und die AL-ID bleibt ausgeblendet');
  assertEq(ohneAlId.profile[0].deviceId, versteckt.klein.id, '5 …und es ist die kanonische Zeile');

  console.log('--- 6) kein Verschluss auf Dauer: das nächste Gerät rückt nach ---');
  const nachrueck = konten[3];
  const del = await fetch(`${BASE}/directory`, {
    method: 'DELETE', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(await signDirectoryRemoval(nachrueck.klein)),
  });
  assertEq(del.status, 200, '6 kanonisches Gerät aus dem Verzeichnis genommen');
  const danach = await suche(sucher, nachrueck.name);
  assertEq(danach.profile.length, 1, '6 die Person ist weiter auffindbar');
  assertEq(danach.profile[0].deviceId, nachrueck.gross.id, '6 …jetzt über das verbliebene Gerät');

  console.log('\nALL PASS');
} catch (err) {
  failed = true;
  console.error(`\n${err.message}`);
  if (childOutput.length) {
    console.error('--- Server-Ausgabe (letzte 20) ---');
    for (const [k, v] of childOutput.slice(-20)) console.error(`[${k}] ${v.trim()}`);
  }
} finally {
  for (const ws of sockets) { try { ws.close(); } catch { /* egal */ } }
  try { child.kill('SIGTERM'); } catch { /* egal */ }
  await new Promise((r) => setTimeout(r, 200));
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch { /* egal */ }
  }
  process.exit(failed ? 1 : 0);
}

// Aufbau-Prüfungen sind keine Aussage des Tests, sondern seine Vorbedingung — sie
// dürfen den Ausgabe-Block nicht zuschütten (14 Konten × 5 Zeilen). Fällt eine,
// bricht sie trotzdem sofort ab, und zwar mit Namen.
function assertEqQuiet(a, e, label) {
  if (a !== e) throw new Error(`FAIL Aufbau ${label}: expected ${JSON.stringify(e)}, got ${JSON.stringify(a)}`);
}
