// Korrektheits-Regression Aufgabe 1094b — Zwangstausch gesperrter AL-IDs im
// BESTAND (Card 2.1.19).
//
// Worum es geht: Die beiden Sperrlisten (2.1.14) griffen bisher nur beim
// VERGEBEN. Eine AL-ID kommt aber aus einem Zähler, und ob sie in einer der 27
// Sprachen ein Schimpfwort ist, kann bei der Vergabe niemand wissen (Aras,
// 1082d). Kommt das Wort später auf die Liste, muss die schon vergebene ID weg —
// die App ist ab FSK 0 offen. Der Träger kann nichts dafür, darum erfährt er
// beim nächsten nachgewiesenen Anmelden, welches Wort es war, aus welcher
// Sprache, was es dort heißt und wie seine AL-ID jetzt lautet.
//
// Der Auslöser ist der SERVER-START: dann werden die Listen neu eingelesen, also
// genau dann kann ein Wort dazugekommen sein. Dieser Test baut das nach — Konto
// anlegen, Server aus, im Bestand eine gesperrte AL-ID hinterlegen (das ist
// dasselbe, als wäre das Wort neu auf die Liste gekommen), Server an.
//
// Geprüft:
//   1. Der Nachlauf tauscht eine gesperrte Personen-AL-ID gegen eine frische aus
//      dem Zähler — und die neue ist nicht wieder gesperrt.
//   2. Die 24-h-Sperrfrist blockiert ihn NICHT (changed_at steht auf „gerade
//      eben"): sie bremst Nutzer-Wechsel, nicht uns.
//   3. Der Grund bleibt am Konto stehen (forced_word/forced_at) — die ALTE AL-ID
//      dagegen nirgends (keine Zuordnung alt→neu, S2).
//   4. Alle Geräte des Kontos tragen die neue AL-ID, und der Tausch passiert
//      genau EINMAL (kein zweiter Zug je Geschwister-Gerät).
//   5. Der Eigentümer bekommt die Meldung im auth_ok: Wort, Sprache, Bedeutung.
//   6. Ohne Eigentümer-Nachweis kommt sie NICHT — das Wort ist ein Stück seiner
//      alten AL-ID.
//   7. Ein Konto ohne App-Gerät (nur Anker) wird ebenfalls getauscht.
//   8. Eine RESERVIERTE AL-ID (AREGO) wird EBENFALLS getauscht (1094d) — mit
//      dem anderen Grund: der Name ist geschützt, kein Schimpfwort.
//   9. Eine HAUS-Adresse (kind='space') wird nicht getauscht (Einladungs-Links).
//   8b. Eine per GUTSCHEIN vergebene reservierte AL-ID bleibt beim Beschenkten —
//      die haben wir absichtlich vergeben (das ist der Zweck von Liste 2).
//  10. Nach der Frist (90 Tage) ist die Meldung weg.
//  11. Eine stehengebliebene Geräte-Zeile (Konto längst sauber) wird nur
//      geheilt — sie reißt dem Menschen keine unverfängliche AL-ID weg.
//  12. Ein FREIBRIEF (1099c) hält den Tausch auf: eine AL-ID, deren Name offiziell
//      eingetragen ist, bleibt stehen. Das Werkzeug dazu gibt keinen Freibrief
//      ohne Nachweis und keinen auf die Namen der Notfall-Hilfe (R3); nimmt man
//      ihn zurück, tauscht der Nachlauf dieselbe AL-ID sehr wohl.
//
// Lauf: node signaling-server/al-id-forced-swap.smoke.mjs

import { spawn, spawnSync } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from './websocket-client.js';
import Database from 'better-sqlite3';
import { makeIdentity, online } from './test-child-identity.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = '/tmp/aregoland-al-id-forced-smoke.db';
const TEST_PORT = '30975';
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

// Liest den DB-Stand direkt — der Server hält die Datei in WAL offen, ein
// zweiter Leser/Schreiber ist genau der Fall, für den WAL da ist (db.js).
function withDb(fn) {
  const sdb = new Database(TEST_DB);
  sdb.pragma('journal_mode = WAL');
  try { return fn(sdb); } finally { sdb.close(); }
}
const regRow = (deviceId) => withDb((s) => s.prepare(
  `SELECT al_id, forced_word, forced_at, forced_kind FROM al_id_registry WHERE device_id = ?`).get(deviceId));
const anchorRow = (hash) => withDb((s) => s.prepare(
  `SELECT al_id, forced_word, forced_at, forced_kind FROM al_id_account_anchor WHERE eudi_hash = ?`).get(hash));

// 1099c: Ruft das Freibrief-Werkzeug genauso auf, wie Aras es auf dem Server
// aufruft (`docker exec … node al-id-exemption.mjs …`). Damit prüft der Smoke den
// echten Weg zum Freibrief mit, nicht nur ein INSERT von Hand.
function freibriefTool(...args) {
  const r = spawnSync(process.execPath, [resolve(__dirname, 'al-id-exemption.mjs'), ...args], {
    env: { ...process.env, DB_PATH: TEST_DB }, encoding: 'utf8',
  });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
}

// Wartet, bis der Nachlauf durch ist. Er läuft NACH dem Öffnen des Ports in einem
// eigenen Tick (damit der Gesundheits-Check nicht auf ihn wartet) — „Server
// bereit" heißt also nicht „Nachlauf fertig".
async function warteAufTausch(pruefen, label, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (pruefen()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`FAIL ${label}: Nachlauf hat nach ${timeoutMs} ms nichts getauscht`);
}

// Anmelden OHNE Eigentümer-Nachweis (keine Signatur). Der Server nimmt die
// Verbindung an — die sensiblen Felder bleiben aber aus.
async function onlineOhneNachweis(identity) {
  const ws = new WebSocket(`ws://127.0.0.1:${TEST_PORT}/ws-signal`);
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
  let authOk = null;
  const gotAuth = new Promise((res) => {
    const t = setTimeout(res, 2000);
    ws.on('message', (m) => {
      try {
        const msg = JSON.parse(m.toString());
        if (msg.type === 'auth_ok') { authOk = msg; clearTimeout(t); res(); }
      } catch {}
    });
  });
  // Ein error-Listener MUSS dran sein: eine Waise auf einem geteilten Port reißt
  // sonst den ganzen Lauf mit.
  ws.on('error', () => {});
  ws.send(JSON.stringify({ type: 'auth', deviceId: identity.id, watchIds: [], hideOnlineStatus: true, fsk_stufe: 18 }));
  await gotAuth;
  ws.close();
  return authOk;
}

const offeneSockets = [];
async function anmelden(identity) {
  let authOk = null;
  const ws = await online(TEST_PORT, identity, { onAuthOk: (m) => { authOk = m; } });
  ws.on('error', () => {});
  offeneSockets.push(ws);
  return authOk;
}

let failed = false;
try {
  // ── Vorbereitung: zwei Geräte an einem Konto + ein Einzelgerät. ────────────
  const a1 = await makeIdentity();   // Konto A, Gerät 1
  const a2 = await makeIdentity();   // Konto A, Gerät 2
  const b = await makeIdentity();    // Konto B (reservierter Name aus dem Zähler → Tausch)
  const g = await makeIdentity();    // Konto G (reservierter Name per Gutschein → bleibt)
  const f = await makeIdentity();    // Konto F (Schimpfwort, aber mit Freibrief → bleibt)

  startServer();
  await waitForReady();

  const authA1 = await anmelden(a1);
  const authA2 = await anmelden(a2);
  const authB = await anmelden(b);
  const authG = await anmelden(g);
  const authF = await anmelden(f);
  assertTrue(!!authA1?.al_id && !!authA2?.al_id && !!authB?.al_id && !!authG?.al_id && !!authF?.al_id,
    '0 alle fünf Geräte haben eine AL-ID');
  assertEq(authA1.al_id_forced, undefined, '0 ohne Zwangstausch kommt keine Meldung');

  // Konto A: beide Geräte an denselben EUDI-Hash hängen (Konto-Anker) — von Hand
  // in der DB, wie es /identity/link täte. Das ist der Normalfall: ein Mensch,
  // mehrere Geräte, EINE AL-ID.
  const eudiA = 'eudi-hash-1094b-konto-a';
  const nowIso = new Date().toISOString();
  withDb((s) => {
    for (const id of [a1.id, a2.id]) {
      s.prepare(`INSERT OR REPLACE INTO eudi_identity_link (eudi_hash, device_id, is_separated, is_storage_device, created_at, last_seen_at)
                 VALUES (?, ?, 0, 0, ?, ?)`).run(eudiA, id, nowIso, nowIso);
    }
    s.prepare(`INSERT OR REPLACE INTO al_id_account_anchor (eudi_hash, al_id, seq, created_at, changed_at)
               VALUES (?, ?, ?, ?, ?)`).run(eudiA, 'AL-9FUCK2', 0, nowIso, nowIso);
    // Beide Geräte-Zeilen auf die gesperrte AL-ID — genau der Zustand, den ein
    // neu aufgenommenes Wort hinterlässt. `changed_at` = jetzt: die 24-h-Sperrfrist
    // stünde einem normalen Wechsel im Weg.
    s.prepare(`UPDATE al_id_registry SET al_id = 'AL-9FUCK2', changed_at = ? WHERE device_id IN (?, ?)`)
      .run(nowIso, a1.id, a2.id);
    // Konto B trägt eine RESERVIERTE AL-ID (AREGO) — die haben wir vergeben.
    s.prepare(`UPDATE al_id_registry SET al_id = 'AL-AREGO7' WHERE device_id = ?`).run(b.id);
    // Ein Konto ganz ohne App-Gerät: nur ein Anker, keine eudi_identity_link-Zeile.
    s.prepare(`INSERT OR REPLACE INTO al_id_account_anchor (eudi_hash, al_id, seq, created_at, changed_at)
               VALUES (?, ?, ?, ?, NULL)`).run('eudi-hash-1094b-nur-anker', 'AL-7HURE3', 0, nowIso);
    // Eine HAUS-Adresse mit gesperrtem Wort.
    s.prepare(`INSERT OR REPLACE INTO al_id_registry (device_id, al_id, kind, seq, created_at)
               VALUES (?, ?, 'space', ?, ?)`).run('haus-1094b', 'AL-H-SHIT9', 0, nowIso);
    // 1094d: Konto G trägt eine reservierte AL-ID, die es per GUTSCHEIN von uns
    // bekommen hat (eingelöst, seq 0 wie beim echten Einlösen). Die darf der
    // Nachlauf ihm nicht wieder wegnehmen.
    s.prepare(`UPDATE al_id_registry SET al_id = 'AL-Arego', seq = 0 WHERE device_id = ?`).run(g.id);
    s.prepare(`INSERT OR REPLACE INTO al_id_vouchers (code, al_id, created_at, redeemed_at)
               VALUES (?, ?, ?, ?)`).run('CODE1094DTEST', 'AL-Arego', nowIso, nowIso);
    // 1099c: Konto F trägt eine AL-ID mit einem Wort von Liste 1 — und einen
    // FREIBRIEF darauf (der eingetragene Name eines Unternehmens). Die bleibt.
    s.prepare(`UPDATE al_id_registry SET al_id = 'AL-4PISS8' WHERE device_id = ?`).run(f.id);
  });
  // Den Freibrief legt das echte Werkzeug an, nicht ein INSERT von Hand — dann
  // prüft der Smoke den ganzen Weg mit, so wie ihn Aras auf dem Server geht.
  assertEq(freibriefTool('create', 'AL-4PISS8', 'eingetragene Firma, Registerauszug lag vor').code, 0,
    '12 Freibrief für die gesperrte AL-ID eingetragen');

  // ── Neustart = die Liste wird neu eingelesen = der Nachlauf greift. ────────
  await stopServer();
  childOutput = [];
  startServer();
  await waitForReady();
  await warteAufTausch(() => regRow(a1.id)?.al_id !== 'AL-9FUCK2', '1 Nachlauf tauscht');

  // ── 1) Getauscht, und die neue ist sauber. ────────────────────────────────
  const neu = regRow(a1.id).al_id;
  assertTrue(neu !== 'AL-9FUCK2', '1 die gesperrte AL-ID ist weg');
  assertTrue(!/FUCK/i.test(neu), '1 die neue AL-ID trägt das Wort nicht mehr');
  assertTrue(/^AL-[0-9A-Z]{5,}$/.test(neu), `1 die neue AL-ID kommt aus dem Zähler (${neu})`);

  // ── 2/3) Sperrfrist war kein Hindernis, der Grund steht am Konto. ─────────
  assertEq(regRow(a1.id).forced_word, 'FUCK', '3 der Grund steht am Konto');
  assertTrue(!!regRow(a1.id).forced_at, '3 mit Zeitpunkt (Startpunkt der Frist)');
  assertEq(withDb((s) => s.prepare(
    `SELECT COUNT(*) AS n FROM al_id_registry WHERE al_id = 'AL-9FUCK2'`).get()?.n), 0,
    '3 die alte AL-ID steht nirgends mehr (keine Zuordnung alt→neu)');
  assertEq(anchorRow(eudiA).al_id, neu, '3 der Konto-Anker ist mitgeschwenkt');
  assertEq(anchorRow(eudiA).forced_word, 'FUCK', '3 und trägt den Grund ebenfalls');

  // ── 4) Beide Geräte, genau ein Zug. ───────────────────────────────────────
  // Beide Geräte tragen DIESELBE neue Nummer — hätte der Nachlauf je Geräte-Zeile
  // einmal getauscht, stünden hier zwei verschiedene (und eine Nummer wäre aus dem
  // Zähler gefallen, ohne dass sie je jemand getragen hat).
  assertEq(regRow(a2.id).al_id, neu, '4 das zweite Gerät desselben Kontos trägt dieselbe neue AL-ID');
  assertEq(regRow(a1.id).forced_at, regRow(a2.id).forced_at, '4 aus einem Zug (gleicher Zeitpunkt), nicht zwei');

  // ── 5) Der Eigentümer erfährt es beim Anmelden. ───────────────────────────
  const authNeu = await anmelden(a1);
  assertEq(authNeu.al_id, neu, '5 das auth_ok trägt die neue AL-ID');
  assertTrue(!!authNeu.al_id_forced, '5 und die Meldung zum Zwangstausch');
  assertEq(authNeu.al_id_forced.word, 'FUCK', '5 sie nennt das Wort');
  assertEq(authNeu.al_id_forced.lang, 'en', '5 sie nennt die Sprache');
  assertEq(authNeu.al_id_forced.meaning, 'derbes Wort für Geschlechtsverkehr', '5 sie nennt die Bedeutung');
  assertTrue(!!authNeu.al_id_forced.at, '5 und wann es war');
  // Auch das zweite Gerät bekommt sie — es hat sie noch nie gesehen.
  const authZweit = await anmelden(a2);
  assertEq(authZweit.al_id_forced?.word, 'FUCK', '5 das zweite Gerät bekommt sie auch');

  // ── 6) Ohne Nachweis nicht. ───────────────────────────────────────────────
  const ohne = await onlineOhneNachweis(a1);
  assertTrue(!!ohne, '6 auch ohne Nachweis kommt ein auth_ok');
  assertEq(ohne.al_id_forced, undefined, '6 aber ohne die Meldung (das Wort geht nur den Träger etwas an)');
  assertEq(ohne.is_child, undefined, '6 (Gegenprobe: auch die anderen sensiblen Felder fehlen)');

  // ── 7) Konto ohne App-Gerät. ──────────────────────────────────────────────
  const nurAnker = anchorRow('eudi-hash-1094b-nur-anker');
  assertTrue(nurAnker.al_id !== 'AL-7HURE3', '7 auch ein Konto ohne App-Gerät wird getauscht');
  assertEq(nurAnker.forced_word, 'HURE', '7 und trägt den Grund für das nächste Gerät');

  // ── 8) Reserviert wird auch getauscht — mit dem anderen Grund (1094d). ────
  // Anlassfall: ein Künstler weist seinen Namensschutz nach, wir tragen den Namen
  // in Liste 2 ein. Trägt ihn gerade jemand, muss er ihn abgeben — sonst brächte
  // die Reservierung nichts. Der Mensch bekommt aber NICHT den Schimpfwort-Satz.
  assertTrue(regRow(b.id).al_id !== 'AL-AREGO7', '8 eine reservierte AL-ID wird ebenfalls getauscht');
  assertEq(regRow(b.id).forced_word, 'AREGO', '8 mit dem geschützten Namen als Grund');
  assertEq(regRow(b.id).forced_kind, 'reserved', '8 und der richtigen Art');
  const authB2 = await anmelden(b);
  assertEq(authB2.al_id_forced?.kind, 'reserved', '8 die Meldung sagt: geschützter Name');
  assertEq(authB2.al_id_forced?.word, 'AREGO', '8 sie nennt den Namen');
  assertTrue(!!authB2.al_id_forced?.note, '8 und warum er geschützt ist');
  assertEq(authB2.al_id_forced?.lang, undefined, '8 keine Sprache — es ist kein Schimpfwort');
  assertEq(authNeu.al_id_forced.kind, 'blocked', '8 (Gegenprobe: der Schimpfwort-Fall trägt die andere Art)');

  // ── 8b) Was wir selbst vergeben haben, bleibt (1094d). ────────────────────
  assertEq(regRow(g.id).al_id, 'AL-Arego', '8b eine per Gutschein vergebene reservierte AL-ID bleibt');
  assertEq(regRow(g.id).forced_word, null, '8b und trägt keinen Grund');

  // ── 9) Häuser bleiben. ────────────────────────────────────────────────────
  assertEq(regRow('haus-1094b').al_id, 'AL-H-SHIT9', '9 eine Haus-Adresse wird nicht getauscht');
  assertTrue(childOutput.some(([, l]) => l.includes('HAUS-Adresse')), '9 sie wird aber gemeldet, nicht verschwiegen');

  // ── 10) Nach der Frist ist die Meldung weg. ───────────────────────────────
  const alt = new Date(Date.now() - 91 * 24 * 60 * 60 * 1000).toISOString();
  withDb((s) => s.prepare(`UPDATE al_id_registry SET forced_at = ? WHERE device_id IN (?, ?)`).run(alt, a1.id, a2.id));
  withDb((s) => s.prepare(`UPDATE al_id_account_anchor SET forced_at = ? WHERE eudi_hash = ?`).run(alt, eudiA));
  const authAlt = await anmelden(a1);
  assertEq(authAlt.al_id_forced, undefined, '10 eine abgelaufene Meldung wird nicht mehr ausgeliefert');

  // ── 11) Eine STEHENGEBLIEBENE Geräte-Zeile reißt dem Konto nichts weg. ────
  // Ein Gerät, das eine Weile weg war, trägt noch die alte (gesperrte) AL-ID,
  // während der Konto-Anker längst eine saubere hat. Der Nachlauf findet die
  // Zeile — tauschen darf er deswegen aber NICHT: er zöge dem Menschen eine
  // völlig unverfängliche AL-ID weg. Die Zeile wird nur geheilt.
  withDb((s) => s.prepare(`UPDATE al_id_registry SET al_id = 'AL-9FUCK2' WHERE device_id = ?`).run(a2.id));
  const forcedVorher = regRow(a2.id).forced_at;
  await stopServer();
  startServer();
  await waitForReady();
  await warteAufTausch(() => regRow(a2.id)?.al_id !== 'AL-9FUCK2', '11 stehengebliebene Zeile wird geheilt');
  assertEq(regRow(a2.id).al_id, neu, '11 die stehengebliebene Zeile zieht auf die Konto-AL-ID');
  assertEq(anchorRow(eudiA).al_id, neu, '11 der Anker bleibt unangetastet');
  assertEq(regRow(a1.id).al_id, neu, '11 und das andere Gerät auch');
  assertEq(regRow(a2.id).forced_at, forcedVorher, '11 kein zweiter Zwangstausch (kein neuer Grund)');

  // ── 12) Freibrief: ein offiziell eingetragener Name bleibt stehen (1099c). ─
  // Aras' Auflage (1099b): „wenn es ein Unternehmen oder egal wer auch immer
  // offiziell in ein Land Eingetragen ist und ist da, dürfen wir es nicht
  // rausnehmen weil es in einem anderen Land ein Schimpfwort bedeuten würde."
  // Konto F trägt `AL-4PISS8` — Liste 1 trifft, aber ein Freibrief steht darauf.
  // Der Nachlauf ist zu diesem Zeitpunkt schon dreimal gelaufen.
  assertEq(regRow(f.id).al_id, 'AL-4PISS8', '12 die AL-ID mit Freibrief bleibt stehen');
  assertEq(regRow(f.id).forced_word, null, '12 und trägt keinen Grund (es gab keinen Tausch)');
  assertEq((await anmelden(f)).al_id_forced, undefined, '12 der Träger bekommt keine Meldung');

  // Ohne Nachweis kein Freibrief, und die Notfall-Namen hebt er nie auf (R3).
  assertEq(freibriefTool('create', 'AL-XYZ99', '').code, 1, '12 ohne Nachweis-Satz abgelehnt');
  assertEq(freibriefTool('create', 'AL-XYZ99', 'kurz').code, 1, '12 ein Alibi-Satz genügt nicht');
  assertEq(freibriefTool('create', 'AL-NOTRUF1', 'eingetragene Firma, Registerauszug lag vor').code, 1,
    '12 ein Name der Notfall-Hilfe bekommt keinen Freibrief (R3)');
  assertEq(freibriefTool('create', 'AL-4PISS8', 'noch ein Nachweis').code, 1,
    '12 zweiter Freibrief auf dieselbe AL-ID abgelehnt');
  assertEq(freibriefTool('create', 'MEIN-ID', 'eingetragene Firma, Registerauszug lag vor').code, 1,
    '12 unmögliche AL-ID abgelehnt');
  assertTrue(freibriefTool('list').out.includes('AL-4PISS8'), '12 list zeigt den Freibrief samt Nachweis');

  // Und die Gegenprobe, die den Test überhaupt aussagekräftig macht: OHNE
  // Freibrief tauscht der Nachlauf dieselbe AL-ID sehr wohl. Sonst bliebe offen,
  // ob `AL-4PISS8` einfach nie ein Kandidat war.
  assertEq(freibriefTool('remove', 'AL-4PISS8').code, 0, '12 Freibrief zurückgenommen');
  await stopServer();
  startServer();
  await waitForReady();
  await warteAufTausch(() => regRow(f.id)?.al_id !== 'AL-4PISS8', '12 ohne Freibrief wird getauscht');
  assertTrue(regRow(f.id).al_id !== 'AL-4PISS8', '12 ohne Freibrief ist die gesperrte AL-ID weg');
  assertEq(regRow(f.id).forced_word, 'PISS', '12 und der Grund steht am Konto');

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
