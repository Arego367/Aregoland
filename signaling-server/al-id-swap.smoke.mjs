// Korrektheits-Regression Aufgabe 1491k — EINE AL-ID gezielt zurücknehmen
// (Card 2.1.19, Werkzeug `al-id-swap.mjs`, Tabelle `al_id_swap_orders`).
//
// Worum es geht: Der Zwangstausch-Nachlauf trifft ein WORT und damit jeden, der
// es trägt. Meldet sich jemand mit einem Namensrecht an genau einer Nummer, wäre
// „das Wort breit auf Liste 2" die falsche Antwort — sie nähme die ID auch allen
// anderen weg, die sie rechtmäßig gewählt haben. Die Kampagne verspricht dem
// zahlenden Käufer im Dankeschön-Text, auf der öffentlichen Regelseite und in der
// App vor dem Absenden, dass genau ER seine Nummer verliert, wenn eine fremde
// Marke sich meldet. Ein Ja der App muss wahr sein (P16).
//
// Der Kern, den nur dieser Lauf beweisen kann: die zurückgenommene Nummer steht
// auf KEINER der beiden Listen. Der Nachlauf würde sie also nie anfassen — was
// hier passiert, kann darum nichts anderes ausgelöst haben als der Auftrag.
//
// Geprüft:
//   1. Der Auftrag nimmt die Nummer zurück, obwohl sie auf keiner Liste steht —
//      und der Betroffene erfährt beim nächsten Anmelden, welche es war und warum.
//   2. GEGENPROBE: ein zweites Konto mit einer Nummer aus derselben Familie
//      bleibt unangetastet. Das ist der ganze Unterschied zum breiten Weg.
//   3. GEGENPROBE: OHNE Auftrag bleibt dieselbe Nummer stehen — sonst hieße
//      „getauscht" nur, dass irgendetwas anderes greift.
//   4. Alle Geräte des Kontos ziehen nach (der Tausch läuft über denselben
//      Schreibweg wie Wechsel, Wunsch, Gutschein und Nachlauf).
//   5. Ohne Grund kein Auftrag — er ist das Einzige, was dem Betroffenen den
//      Tausch erklärt.
//   6. Ein Notfall-Name wird abgelehnt (R3/G1) — vom Werkzeug UND vom Lauf.
//   7. Ein FREIBRIEF hält ihn auf, genau wie beim Nachlauf: ein offiziell
//      eingetragener Name wird nicht weggenommen (S2, ein Tausch ist endgültig).
//   8. Ein Auftrag trifft EXAKT (1431g): auf die gefaltet gleiche Schreibweise
//      des Nachbarn (`N0rdlicht` statt `Nordlicht`) nimmt er dem Nachbarn
//      nichts — seit von Hand `AL-I` neben `AL-1` stehen darf, sind das zwei
//      Träger. Das Werkzeug sagt beim Anlegen, dass niemand GENAU sie trägt.
//   9. `cancel` nimmt einen offenen Auftrag folgenlos zurück; nach dem Lauf nicht
//      mehr. Die erledigte Zeile bleibt stehen — sie ist der Beleg für den Grund.
//  10. Ein zweiter Start läuft denselben Auftrag NICHT noch einmal.
//  11. 2941h: Ist das ZUERST gekoppelte Gerät des Kontos ein Nest, läuft der
//      Tausch über das App-Gerät daneben (vorher: `storage_device`, bei jedem
//      Start erneut). Hat das Konto NUR ein Nest, wird die Nummer am Anker
//      zurückgenommen — der Auftrag läuft nicht für immer ins Leere.
//  12. 2941h: Der Tausch stellt die 24-h-Sperrfrist NICHT — wer gerade eine
//      Nummer verloren hat, darf sofort selbst wechseln.
//
// Lauf: node signaling-server/al-id-swap.smoke.mjs

import { spawn, spawnSync } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from './websocket-client.js';
import Database from 'better-sqlite3';
import { makeIdentity, online, signAlIdChange } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
// Jede Anfrage auf einer frischen Verbindung (1566). Dieser Smoke ruft ein
// Kommandozeilen-Werkzeug per `spawnSync` auf und haelt damit den Event-Loop an;
// eine liegende keep-alive-Verbindung kappt der Server derweil nach 5000 ms und
// die naechste Anfrage laeuft ins Leere (`TypeError: fetch failed`).
// Hier gemessen: groesste gemessene Luecke 5105 ms — ueber der 5000-ms-Frist des Servers, unter der gemessenen Kante.
// Der Import verdeckt das globale `fetch` fuer die ganze Datei — Mechanik,
// Messungen und Gegenproben stehen im Kopf von `test-fetch.mjs` und in Card 0.53.
import { fetch } from './test-fetch.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('al-id-swap-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

let child = null;
let childOutput = [];
let childExit = null;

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
  const dead = new Promise((res) => child.once('exit', res));
  child.kill('SIGKILL');
  await dead;
  child = null;
}

async function waitForReady(timeoutMs = 20000) {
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
function assertTrue(v, label) {
  if (!v) throw new Error(`FAIL ${label}: erwartet wahr, war ${JSON.stringify(v)}`);
  console.log(`  ok: ${label}`);
}

function withDb(fn) {
  const sdb = new Database(TEST_DB);
  sdb.pragma('journal_mode = WAL');
  try { return fn(sdb); } finally { sdb.close(); }
}

const regRow = (deviceId) => withDb((s) => s.prepare(
  `SELECT al_id, forced_word, forced_at, forced_kind FROM al_id_registry WHERE device_id = ?`).get(deviceId));
const auftrag = (alId) => withDb((s) => s.prepare(
  `SELECT al_id, note, done_at FROM al_id_swap_orders WHERE al_id = ?`).get(alId));

/** Ruft das Werkzeug genauso auf, wie es auf dem Server aufgerufen wird. */
function swapTool(...args) {
  const r = spawnSync(process.execPath, [resolve(__dirname, 'al-id-swap.mjs'), ...args], {
    env: { ...process.env, DB_PATH: TEST_DB }, encoding: 'utf8',
  });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
}
function freibriefTool(...args) {
  const r = spawnSync(process.execPath, [resolve(__dirname, 'al-id-exemption.mjs'), ...args], {
    env: { ...process.env, DB_PATH: TEST_DB }, encoding: 'utf8',
  });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
}

// Der Lauf startet NACH dem Öffnen des Ports in einem eigenen Tick — „Server
// bereit" heißt also nicht „Rücknahme durch".
async function warteAuf(pruefen, label, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (pruefen()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`FAIL ${label}: nach ${timeoutMs} ms nicht eingetreten`);
}

const offeneSockets = [];
async function anmelden(identity) {
  let authOk = null;
  const ws = await online(TEST_PORT, identity, { onAuthOk: (m) => { authOk = m; } });
  ws.on('error', () => {});
  offeneSockets.push(ws);
  await new Promise((r) => setTimeout(r, 300));
  try { ws.close(); } catch {}
  return authOk;
}

// Die Nummern stehen auf KEINER Liste — genau das macht den Lauf aussagekräftig.
const ZIEL      = 'AL-ST26-Nordwind';   // die beauftragte
const NACHBAR   = 'AL-ST26-Nordlicht';  // dieselbe Familie, nicht beauftragt
const MIT_BRIEF = 'AL-ST26-Suedwind';   // beauftragt, aber mit Freibrief
const OHNE      = 'AL-ST26-Ostwind';    // nie beauftragt
const NEST_ZUERST = 'AL-ST26-Westwind'; // Konto E: Nest zuerst gekoppelt, daneben ein App-Gerät
const NUR_NEST    = 'AL-ST26-Nebelwind'; // Konto F: nur noch ein Nest

let failed = false;
try {
  const a1 = await makeIdentity();   // Konto A, Gerät 1 — trägt ZIEL
  const a2 = await makeIdentity();   // Konto A, Gerät 2 — muss nachziehen
  const b  = await makeIdentity();   // Konto B — trägt NACHBAR, bleibt
  const c  = await makeIdentity();   // Konto C — trägt MIT_BRIEF
  const d  = await makeIdentity();   // Konto D — trägt OHNE, nie beauftragt
  const e1 = await makeIdentity();   // Konto E — App-Gerät, NACH dem Nest gekoppelt

  startServer();
  await waitForReady();
  for (const i of [a1, a2, b, c, d, e1]) assertTrue(!!(await anmelden(i))?.al_id, `0 ${i.id.slice(0, 6)}… hat eine AL-ID`);

  const eudiA = 'eudi-hash-1491k-konto-a';
  const eudiE = 'eudi-hash-2941h-konto-e';
  const eudiF = 'eudi-hash-2941h-konto-f';
  const nestE = '0-nest-2941h-konto-e'; // sortiert vor jeder echten Geräte-ID
  const nestF = 'nest-2941h-konto-f';
  const nowIso = new Date().toISOString();
  withDb((s) => {
    for (const id of [a1.id, a2.id]) {
      s.prepare(`INSERT OR REPLACE INTO eudi_identity_link (eudi_hash, device_id, is_separated, is_storage_device, created_at, last_seen_at)
                 VALUES (?, ?, 0, 0, ?, ?)`).run(eudiA, id, nowIso, nowIso);
    }
    s.prepare(`INSERT OR REPLACE INTO al_id_account_anchor (eudi_hash, al_id, seq, created_at, changed_at)
               VALUES (?, ?, 0, ?, ?)`).run(eudiA, ZIEL, nowIso, nowIso);
    s.prepare(`UPDATE al_id_registry SET al_id = ?, changed_at = ? WHERE device_id IN (?, ?)`)
      .run(ZIEL, nowIso, a1.id, a2.id);
    s.prepare(`UPDATE al_id_registry SET al_id = ? WHERE device_id = ?`).run(NACHBAR, b.id);
    s.prepare(`UPDATE al_id_registry SET al_id = ? WHERE device_id = ?`).run(MIT_BRIEF, c.id);
    s.prepare(`UPDATE al_id_registry SET al_id = ? WHERE device_id = ?`).run(OHNE, d.id);
    // 11) Konto E: das Nest steht ZUERST in der Link-Tabelle (älter, erste Zeile).
    const frueher = new Date(Date.now() - 86_400_000).toISOString();
    const vorZweiTagen = new Date(Date.now() - 2 * 86_400_000).toISOString();
    s.prepare(`INSERT OR REPLACE INTO eudi_identity_link (eudi_hash, device_id, is_separated, is_storage_device, created_at, last_seen_at)
               VALUES (?, ?, 0, 1, ?, ?)`).run(eudiE, nestE, frueher, frueher);
    s.prepare(`INSERT OR REPLACE INTO eudi_identity_link (eudi_hash, device_id, is_separated, is_storage_device, created_at, last_seen_at)
               VALUES (?, ?, 0, 0, ?, ?)`).run(eudiE, e1.id, nowIso, nowIso);
    // Der letzte eigene Wechsel liegt zwei Tage zurück — die Sperrfrist ist frei.
    s.prepare(`INSERT OR REPLACE INTO al_id_account_anchor (eudi_hash, al_id, seq, created_at, changed_at)
               VALUES (?, ?, 0, ?, ?)`).run(eudiE, NEST_ZUERST, nowIso, vorZweiTagen);
    s.prepare(`UPDATE al_id_registry SET al_id = ?, changed_at = ? WHERE device_id = ?`).run(NEST_ZUERST, vorZweiTagen, e1.id);
    s.prepare(`UPDATE user_auth SET fsk_stufe = 18 WHERE device_id = ?`).run(e1.id);
    // 11) Konto F: nur ein Nest, die Nummer lebt allein am Anker.
    s.prepare(`INSERT OR REPLACE INTO eudi_identity_link (eudi_hash, device_id, is_separated, is_storage_device, created_at, last_seen_at)
               VALUES (?, ?, 0, 1, ?, ?)`).run(eudiF, nestF, nowIso, nowIso);
    s.prepare(`INSERT OR REPLACE INTO al_id_account_anchor (eudi_hash, al_id, seq, created_at, changed_at)
               VALUES (?, ?, 0, ?, ?)`).run(eudiF, NUR_NEST, nowIso, nowIso);
  });

  // ── 5) Ohne Grund kein Auftrag. ───────────────────────────────────────────
  assertEq(swapTool('order', ZIEL).code, 1, '5 ohne Grund abgelehnt');
  assertEq(swapTool('order', ZIEL, 'kurz').code, 1, '5 ein Alibi-Satz genügt nicht');

  // ── 6) Notfall-Namen (R3/G1) — auch gegen uns. ────────────────────────────
  assertEq(swapTool('order', 'AL-NOTRUF1', 'Markeninhaber hat Rechte nachgewiesen').code, 1,
    '6 ein Notfall-Name bekommt keinen Auftrag');
  assertTrue(swapTool('order', 'AL-NOTRUF1', 'Markeninhaber hat Rechte nachgewiesen').out.includes('R3'),
    '6 und der Satz nennt den Grund');

  // ── 8) Ein Auftrag trifft exakt (1431g). ──────────────────────────────────
  const zwilling = swapTool('order', 'AL-ST26-N0rdlicht', 'Markeninhaber hat Rechte nachgewiesen');
  assertEq(zwilling.code, 0, '8 ein Auftrag auf die gefaltet gleiche Schreibweise lässt sich anlegen');
  assertTrue(zwilling.out.includes(NACHBAR), '8 aber das Werkzeug nennt den, der sie gefaltet trägt');
  assertEq(swapTool('order', 'AL--7', 'Markeninhaber hat Rechte nachgewiesen').code, 1,
    '8 eine unmögliche Kennung wird abgelehnt');

  // ── 9a) `cancel` vor dem Lauf: folgenlos. ─────────────────────────────────
  assertEq(swapTool('order', OHNE, 'Versehen, wird gleich zurückgenommen').code, 0, '9 Auftrag angelegt');
  assertEq(swapTool('cancel', OHNE).code, 0, '9 und wieder zurückgenommen');
  assertEq(auftrag(OHNE), undefined, '9 die Zeile ist weg');

  // ── Die beiden echten Aufträge. ───────────────────────────────────────────
  assertEq(swapTool('order', ZIEL, 'Markeninhaber hat Rechte nachgewiesen, Registerauszug lag vor').code, 0,
    '1 Auftrag für die beanstandete Nummer steht');
  assertEq(swapTool('order', ZIEL, 'noch ein Grund').code, 1,
    '1 ein zweiter Auftrag auf dieselbe Nummer wird abgelehnt');
  assertEq(swapTool('order', NEST_ZUERST, 'Markeninhaber hat Rechte nachgewiesen, Registerauszug lag vor').code, 0,
    '11 Auftrag für das Konto mit dem Nest zuerst steht');
  assertEq(swapTool('order', NUR_NEST, 'Markeninhaber hat Rechte nachgewiesen, Registerauszug lag vor').code, 0,
    '11 Auftrag für das Konto mit nur einem Nest steht');
  assertEq(swapTool('order', MIT_BRIEF, 'Markeninhaber hat Rechte nachgewiesen, Registerauszug lag vor').code, 0,
    '7 Auftrag für die Nummer mit Freibrief steht');
  assertEq(freibriefTool('create', MIT_BRIEF, 'eingetragene Firma Suedwind GmbH, Registerauszug lag vor').code, 0,
    '7 und der Freibrief darauf ebenfalls');

  await stopServer();
  startServer();
  await waitForReady();
  await warteAuf(() => regRow(a1.id)?.al_id !== ZIEL, '1 der Auftrag ist gelaufen');

  // ── 1) Die beauftragte Nummer ist weg — mit Grund beim Menschen. ──────────
  assertTrue(regRow(a1.id).al_id !== ZIEL, '1 die beanstandete Nummer ist zurückgenommen');
  assertEq(regRow(a1.id).forced_word, ZIEL, '1 der Grund steht am Konto und nennt die Nummer');
  assertEq(regRow(a1.id).forced_kind, 'reserved',
    '1 mit der Art „geschützter Name" — nie „Schimpfwort" (P11)');
  const authA = await anmelden(a1);
  assertEq(authA.al_id_forced?.word, ZIEL, '1 der Betroffene erfährt, welche Nummer es war');
  assertTrue(!!authA.al_id_forced?.note, '1 und warum — der Satz aus dem Auftrag');
  assertTrue(authA.al_id_forced.note.includes('Registerauszug'), '1 wortgleich mit dem Auftrag');

  // ── 4) Alle Geräte des Kontos ziehen nach. ────────────────────────────────
  assertEq(regRow(a2.id).al_id, regRow(a1.id).al_id, '4 das zweite Gerät trägt dieselbe neue Nummer');

  // ── 2) Und NUR der eine. Das ist der ganze Unterschied zum breiten Weg. ───
  assertEq(regRow(b.id).al_id, NACHBAR, '2 die Nummer aus derselben Familie bleibt unangetastet');
  assertEq(regRow(b.id).forced_word, null, '2 und trägt keinen Grund');
  assertEq((await anmelden(b)).al_id_forced, undefined, '2 ihr Träger bekommt keine Meldung');

  // ── 3) Gegenprobe: ohne Auftrag passiert nichts. ──────────────────────────
  // Ohne sie hieße „getauscht" nur, dass irgendetwas greift — die Nummern hier
  // stehen auf keiner Liste, der Nachlauf würde sie nie anfassen.
  assertEq(regRow(d.id).al_id, OHNE, '3 eine nie beauftragte Nummer bleibt stehen');
  assertEq(regRow(d.id).forced_word, null, '3 und trägt keinen Grund');

  // ── 7) Der Freibrief hält den Auftrag auf. ────────────────────────────────
  assertEq(regRow(c.id).al_id, MIT_BRIEF, '7 die Nummer mit Freibrief bleibt stehen');
  assertEq(regRow(c.id).forced_word, null, '7 und trägt keinen Grund');
  assertTrue(auftrag(MIT_BRIEF)?.done_at === null, '7 ihr Auftrag steht weiter offen');

  // ── 11) Nest zuerst / nur ein Nest (2941h). ─────────────────────────────
  await warteAuf(() => regRow(e1.id)?.al_id !== NEST_ZUERST, '11 der Auftrag für Konto E ist gelaufen');
  assertEq(regRow(e1.id).forced_word, NEST_ZUERST, '11 Nest zuerst: getauscht über das App-Gerät, mit Grund');
  assertTrue(!!auftrag(NEST_ZUERST)?.done_at, '11 Nest zuerst: der Auftrag ist abgehakt, nicht fehlgeschlagen');
  // 2941h: Der Tausch stellt die 24-h-Sperrfrist des Nutzers NICHT — sie ist
  // eine Bremse für ihn, nicht für uns. Er darf gleich selbst wechseln.
  const nachTausch = regRow(e1.id).al_id;
  const selbst = await fetch(`${BASE}/identity/change-al-id`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(await signAlIdChange(e1)),
  });
  assertEq(selbst.status, 200, '12 nach dem Tausch darf er gleich selbst wechseln (keine Sperrfrist)');
  assertTrue(regRow(e1.id).al_id !== nachTausch, '12 und bekommt eine neue Nummer');
  const ankerF = withDb((s) => s.prepare(
    `SELECT al_id, forced_word, forced_kind FROM al_id_account_anchor WHERE eudi_hash = ?`).get(eudiF));
  assertTrue(ankerF.al_id !== NUR_NEST, '11 nur ein Nest: die Nummer ist am Anker zurückgenommen');
  assertEq(ankerF.forced_word, NUR_NEST, '11 nur ein Nest: der Grund steht am Anker für das nächste Gerät');
  assertEq(ankerF.forced_kind, 'reserved', '11 nur ein Nest: als geschützter Name');
  assertTrue(!!auftrag(NUR_NEST)?.done_at, '11 nur ein Nest: der Auftrag ist abgehakt');

  // ── 9b/10) Abgehakt, Beleg bleibt, kein zweites Mal. ──────────────────────
  const erledigt = auftrag(ZIEL);
  assertTrue(!!erledigt?.done_at, '9 der gelaufene Auftrag ist abgehakt');
  assertTrue(erledigt.note.includes('Registerauszug'), '9 seine Zeile bleibt stehen — der Beleg für den Grund');
  assertEq(swapTool('cancel', ZIEL).code, 1, '9 nach dem Lauf lässt er sich nicht mehr zurücknehmen');
  assertTrue(swapTool('list').out.includes(ZIEL), '9 list zeigt ihn samt Grund');

  // Ein zweiter Start darf keinen zweiten Tausch auslösen. Ehrlich gesagt: den
  // hält `forcedExpect` schon auf (die Nummer aus dem Auftrag trägt jetzt
  // niemand mehr), nicht das Abhaken — gemessen, das Abhaken zu entfernen macht
  // diesen Fall NICHT rot, sondern Punkt 9. Der Fall bleibt trotzdem, weil er die
  // Zusicherung von außen misst, die dem Menschen gilt: einmal beauftragt heißt
  // einmal getauscht.
  const nachErstemLauf = regRow(a1.id).al_id;
  await stopServer();
  startServer();
  await waitForReady();
  await new Promise((r) => setTimeout(r, 1500));
  assertEq(regRow(a1.id).al_id, nachErstemLauf, '10 ein zweiter Start läuft denselben Auftrag nicht noch einmal');

  console.log('\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.message || e));
  for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
} finally {
  for (const ws of offeneSockets) { try { ws.close(); } catch {} }
  if (child) child.kill('SIGKILL');
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
