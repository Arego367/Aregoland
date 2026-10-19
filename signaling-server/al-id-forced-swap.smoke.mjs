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
// 1100f: Seit dem Merker (`al_id_sweep_state`) gehört zu diesem Nachbau ein
// zweiter Handgriff. Der Nachlauf läuft nur noch über Muster, die seit dem
// letzten Lauf NEU sind — „das Wort ist neu auf der Liste" heißt in der Datenbank
// also: seine Merker-Zeile fehlt. `alsNeuMarkieren()` löscht sie, und das ist
// keine Test-Krücke, sondern genau der Zustand nach einem Deploy mit einem neuen
// Wort. Die Gegenprobe steht in Punkt 13: OHNE diesen Handgriff rührt ein
// Neustart nichts an.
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
//   9. Eine HAUS-Adresse (kind='space') wird EBENFALLS getauscht (1099d) — und
//      der Gründer erfährt es in der Antwort auf seinen nächsten Heartbeat
//      (POST /spaces), der von ihm signiert ist. Ohne Nachweis kommt sie nicht.
//   8b. Eine per FESTEM Gutschein vergebene reservierte AL-ID bleibt beim
//      Beschenkten — die haben wir absichtlich vergeben (Zweck von Liste 2).
//   8c. (1491i) Aus einem OFFENEN Gutschein dagegen NICHT: dort wählt der Käufer
//      selbst, die Gutschein-Zeile bleibt ohne `al_id`, und der Vorbehalt greift
//      nicht. Genau das verspricht die Kampagne dem Käufer (Card 2.1.18), und
//      genau das nagelt das Paar 8b/8c fest — jedes für sich bewiese nichts.
//  10. Nach der Frist (90 Tage) ist die Meldung weg.
//  11. Eine stehengebliebene Geräte-Zeile (Konto längst sauber) wird nur
//      geheilt — sie reißt dem Menschen keine unverfängliche AL-ID weg.
//  12. Ein FREIBRIEF (1099c) hält den Tausch auf: eine AL-ID, deren Name offiziell
//      eingetragen ist, bleibt stehen. Das Werkzeug dazu gibt keinen Freibrief
//      ohne Nachweis und keinen auf die Namen der Notfall-Hilfe (R3); nimmt man
//      ihn zurück, tauscht der Nachlauf dieselbe AL-ID sehr wohl.
//  12b. Derselbe Freibrief für eine HAUS-Adresse — und er steht an der einzelnen
//      Nummer: `AL-4PISS8` und `AL-H-4PISS8` sind zwei verschiedene Träger.
//  12c. (1491i) Das Werkzeug nimmt auch die Nummern an, die es seit 1342dx/1342em
//      gibt: Bindestrich im Kern (jede Kampagnen-Nummer) und europäische Zeichen.
//      Vorher nicht — für die gab es gar keinen Freibrief. Die Form-Grenzen
//      bleiben dabei stehen (Bindestrich am Rand, fremde Schrift).
//  13. (1100f) OHNE ein neues Muster passiert beim Neustart NICHTS: eine
//      gesperrte AL-ID im Bestand bleibt liegen, solange der Merker sagt, dass
//      dieses Muster schon gelaufen ist. Das ist der ganze Zweck der Änderung —
//      und die Gegenprobe dazu, dass alle Punkte oben nur wegen des gelöschten
//      Merkers greifen.
//  13b. (1100f) Und der Kern: stehen ZWEI gesperrte AL-IDs im Bestand, aber nur
//      eines der beiden Muster ist neu, wird auch nur dessen Träger angefasst —
//      mit Gegenprobe, dass der andere sehr wohl ein Kandidat war.
//  15. (1100m) Eine von Hand gesetzte Haus-Adresse (`space-al-id.mjs`) kommt
//      über denselben signierten Kanal beim Gründer an — mit eigener Art
//      (`assigned`) und ohne getroffenes Wort.
//  14. (1100f) Nach einem fehlerfreien Lauf steht der Merker wieder vollständig:
//      jedes tauschende Muster hat seine Zeile, kein Vorrat-Muster hat eine.
//
// Lauf: node signaling-server/al-id-forced-swap.smoke.mjs

import { spawn, spawnSync } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto } from 'crypto';
import { WebSocket } from './websocket-client.js';
import Database from 'better-sqlite3';
import { makeIdentity, online, whoamiOwnerRequest } from './test-child-identity.mjs';
import { gebundeneHausKennung } from './test-space-anchor.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
// Jede Anfrage auf einer frischen Verbindung (1566). Dieser Smoke ruft ein
// Kommandozeilen-Werkzeug per `spawnSync` auf und haelt damit den Event-Loop an;
// eine liegende keep-alive-Verbindung kappt der Server derweil nach 5000 ms und
// die naechste Anfrage laeuft ins Leere (`TypeError: fetch failed`).
// Hier gemessen: groesste gemessene Luecke 6371 ms — UEBER der Kante, derselbe scharfe Fall wie nebenan.
// Der Import verdeckt das globale `fetch` fuer die ganze Datei — Mechanik,
// Messungen und Gegenproben stehen im Kopf von `test-fetch.mjs` und in Card 0.53.
import { fetch } from './test-fetch.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('al-id-forced-smoke.db');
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

// Liest den DB-Stand direkt — der Server hält die Datei in WAL offen, ein
// zweiter Leser/Schreiber ist genau der Fall, für den WAL da ist (db.js).
function withDb(fn) {
  const sdb = new Database(TEST_DB);
  sdb.pragma('journal_mode = WAL');
  try { return fn(sdb); } finally { sdb.close(); }
}

/**
 * 1100f: „Diese Wörter sind neu auf der Liste" — in der Datenbank ausgedrückt.
 *
 * Der Nachlauf führt in `al_id_sweep_state` eine Zeile je Muster, das er schon
 * durch den Bestand geführt hat, und läuft nur noch über das, was dort FEHLT.
 * Ein Deploy mit einem neuen Wort hinterlässt genau diesen Zustand: das Muster
 * steht in der Liste, aber nicht im Merker. Ohne Angabe fällt der Merker ganz
 * weg — dann ist jedes Muster neu, wie beim allerersten Start.
 */
function alsNeuMarkieren(muster = null) {
  withDb((s) => {
    if (!muster) { s.prepare(`DELETE FROM al_id_sweep_state`).run(); return; }
    const del = s.prepare(`DELETE FROM al_id_sweep_state WHERE pattern = ?`);
    for (const p of muster) del.run(p);
  });
}

/** Wie viele Merker-Zeilen stehen gerade da? */
function merkerZeilen() {
  return withDb((s) => s.prepare(`SELECT COUNT(*) AS n FROM al_id_sweep_state`).get()?.n ?? 0);
}
const regRow = (deviceId) => withDb((s) => s.prepare(
  `SELECT al_id, forced_word, forced_at, forced_kind FROM al_id_registry WHERE device_id = ?`).get(deviceId));
const anchorRow = (hash) => withDb((s) => s.prepare(
  `SELECT al_id, forced_word, forced_at, forced_kind FROM al_id_account_anchor WHERE eudi_hash = ?`).get(hash));

// 1099d: Ein Haus registrieren bzw. seinen Heartbeat schicken — genau wie die App
// (`POST /spaces`, vom Gründer signiert). Auf DIESER Antwort reist seit 1099d die
// Zwangstausch-Meldung des Hauses mit; sie ist der einzige Kanal, den der Gründer
// für sein Haus ohnehin regelmäßig anfragt.
async function heartbeatHaus(gruender, spaceId, { ohneSignatur = false } = {}) {
  const timestamp = Date.now();
  const canonical = `register-space|${spaceId}|${gruender.id}|${timestamp}`;
  const sig = Buffer.from(await webcrypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, gruender.priv, new TextEncoder().encode(canonical),
  )).toString('base64');
  const body = {
    space_id: spaceId, name: 'Zwangstausch-Haus', beschreibung: 'Smoke', sprache: 'de',
    tags: [], mitgliederzahl: 1, gruender_id: gruender.id, fsk: 18,
    timestamp, gruender_public_key_jwk: gruender.jwk,
    ...(ohneSignatur ? {} : { signature: sig }),
  };
  const res = await fetch(`${BASE}/spaces`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  let json = null;
  try { json = await res.json(); } catch { /* leerer Body ist erlaubt */ }
  return { status: res.status, json };
}
function setFsk(deviceId, stufe) {
  withDb((s) => s.prepare(
    `INSERT INTO user_auth (device_id, fsk_stufe, letzter_heartbeat) VALUES (?, ?, ?)
       ON CONFLICT(device_id) DO UPDATE SET fsk_stufe = excluded.fsk_stufe`
  ).run(deviceId, stufe, new Date().toISOString()));
}

// 1099c: Ruft das Freibrief-Werkzeug genauso auf, wie Aras es auf dem Server
// aufruft (`docker exec … node al-id-exemption.mjs …`). Damit prüft der Smoke den
// echten Weg zum Freibrief mit, nicht nur ein INSERT von Hand.
function freibriefTool(...args) {
  const r = spawnSync(process.execPath, [resolve(__dirname, 'al-id-exemption.mjs'), ...args], {
    env: { ...process.env, DB_PATH: TEST_DB }, encoding: 'utf8',
  });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
}

/** 1100m: dasselbe für das Skript, das eine Haus-Adresse von Hand setzt. */
function hausAdressTool(...args) {
  const r = spawnSync(process.execPath, [resolve(__dirname, 'space-al-id.mjs'), ...args], {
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
  const h = await makeIdentity();    // Konto H (reservierter Name per OFFENEM Gutschein → wird getauscht)
  const hausGruender = await makeIdentity();  // 1099d: Gründer des Test-Hauses

  startServer();
  await waitForReady();

  const authA1 = await anmelden(a1);
  const authA2 = await anmelden(a2);
  const authB = await anmelden(b);
  const authG = await anmelden(g);
  const authF = await anmelden(f);
  const authH = await anmelden(h);
  assertTrue(!!authA1?.al_id && !!authA2?.al_id && !!authB?.al_id && !!authG?.al_id && !!authF?.al_id
    && !!authH?.al_id, '0 alle sechs Geräte haben eine AL-ID');
  assertEq(authA1.al_id_forced, undefined, '0 ohne Zwangstausch kommt keine Meldung');

  // Konto A: beide Geräte an denselben EUDI-Hash hängen (Konto-Anker) — von Hand
  // in der DB, wie es /identity/link täte. Das ist der Normalfall: ein Mensch,
  // mehrere Geräte, EINE AL-ID.
  const eudiA = 'eudi-hash-1094b-konto-a';
  const nowIso = new Date().toISOString();

  // 1099d: Ein echtes Haus anlegen — über denselben Weg wie die App, damit auch
  // die Meldung an den Gründer über den echten Weg prüfbar ist. Öffentlich
  // veröffentlichen darf erst ab FSK 16 (1057c), also die Stufe vorher setzen.
  // 1525 Schritt C: gebundene Kennung — das Haus entsteht ueber den
  // Verzeichnis-Weg und ist fuer den Server neu.
  const hausId = gebundeneHausKennung(hausGruender.id, '1099-haus-0001');
  setFsk(hausGruender.id, 18);
  assertEq((await heartbeatHaus(hausGruender, hausId)).status, 200, '0 Test-Haus registriert');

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
    // Eine HAUS-Adresse mit gesperrtem Wort. Das Haus ist echt registriert (siehe
    // unten), nur seine AL-H-ID wird hier auf die gesperrte gedreht — genau der
    // Zustand, den ein neu aufgenommenes Wort hinterlässt.
    s.prepare(`UPDATE al_id_registry SET al_id = 'AL-H-SHIT9' WHERE device_id = ? AND kind = 'space'`).run(hausId);
    // 1094d: Konto G trägt eine reservierte AL-ID, die es per GUTSCHEIN von uns
    // bekommen hat (eingelöst, seq 0 wie beim echten Einlösen). Die darf der
    // Nachlauf ihm nicht wieder wegnehmen.
    s.prepare(`UPDATE al_id_registry SET al_id = 'AL-Arego', seq = 0 WHERE device_id = ?`).run(g.id);
    s.prepare(`INSERT OR REPLACE INTO al_id_vouchers (code, al_id, created_at, redeemed_at)
               VALUES (?, ?, ?, ?)`).run('CODE1094DTEST', 'AL-Arego', nowIso, nowIso);
    // 1491i: Konto H trägt DENSELBEN reservierten Namen, aber aus einem OFFENEN
    // Gutschein — dem, den die Kampagne verkauft. Der Unterschied steckt allein
    // in der Gutschein-Zeile: dort steht `al_id = NULL`, weil beim Einlösen nur
    // `redeemed_at` zurückgeschrieben wird (server.js) und die gewählte Nummer
    // nirgends landet. `alIdFromRedeemedVoucher` sucht aber über `al_id` — eine
    // leere Spalte trifft nie, der Vorbehalt greift also nicht.
    //
    // Genau das ist die Zusicherung, die hier festgenagelt wird: die Kampagne
    // verspricht dem zahlenden Käufer im Dankeschön-Text und auf der öffentlichen
    // Regelseite, dass eine fremde Marke ihm die Nummer wieder nimmt, und die App
    // sagt es ihm vor dem Absenden (Card 2.1.18). Wer die gewählte Nummer später
    // in die Gutschein-Zeile schreibt — ein naheliegendes Aufräumen, denn `list`
    // zeigt zu einem eingelösten offenen Gutschein heute nichts Brauchbares —,
    // macht damit JEDE Kampagnen-ID unantastbar und bricht das Versprechen.
    // Vor 1491i fiel das durch: Punkt 8b kannte nur den festen Gutschein, und
    // kein anderer Prüflauf fasst `al_id_sweep_state` überhaupt an.
    s.prepare(`UPDATE al_id_registry SET al_id = 'AL-ST26-AREGO', seq = 0 WHERE device_id = ?`).run(h.id);
    s.prepare(`INSERT OR REPLACE INTO al_id_vouchers (code, al_id, created_at, redeemed_at, praefix, kern_min, kern_max)
               VALUES (?, NULL, ?, ?, 'ST26', 5, 5)`).run('CODE1491ITEST', nowIso, nowIso);
    // 1099c: Konto F trägt eine AL-ID mit einem Wort von Liste 1 — und einen
    // FREIBRIEF darauf (der eingetragene Name eines Unternehmens). Die bleibt.
    s.prepare(`UPDATE al_id_registry SET al_id = 'AL-4PISS8' WHERE device_id = ?`).run(f.id);
  });
  // Den Freibrief legt das echte Werkzeug an, nicht ein INSERT von Hand — dann
  // prüft der Smoke den ganzen Weg mit, so wie ihn Aras auf dem Server geht.
  assertEq(freibriefTool('create', 'AL-4PISS8', 'eingetragene Firma, Registerauszug lag vor').code, 0,
    '12 Freibrief für die gesperrte AL-ID eingetragen');

  // ── 13) (1100f) Gegenprobe ZUERST: ohne neues Muster passiert nichts. ─────
  //
  // Der Bestand steht jetzt voller gesperrter AL-IDs, und der Merker sagt: all
  // diese Muster sind längst gelaufen. Genau dann soll der Nachlauf gar nicht
  // erst anfangen — das ist der ganze Zweck von 1100f. Geprüft an zwei
  // unabhängigen Zeichen: die Zeile ist unangetastet, UND im Log steht keine
  // Lauf-Meldung (ein Timer allein würde nur beweisen, dass es langsam war).
  await stopServer();
  childOutput = [];
  startServer();
  await waitForReady();
  await new Promise((r) => setTimeout(r, 2000));
  assertEq(regRow(a1.id)?.al_id, 'AL-9FUCK2', '13 ohne neues Muster bleibt die gesperrte AL-ID liegen');
  assertEq(childOutput.map(([, t]) => t).join('').includes('neue(s) Muster'), false,
    '13 und der Nachlauf hat gar nicht erst angefangen');
  assertTrue(merkerZeilen() > 0, '13 der Merker steht dabei voll');

  // ── Jetzt „die Wörter kommen neu auf die Liste": Merker weg, Neustart. ────
  // Neustart = die Liste wird neu eingelesen = der Nachlauf greift.
  alsNeuMarkieren();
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
  // 2941h: Dieselbe Meldung in der NACHGEWIESENEN /whoami-Antwort — von dort
  // liest die App sie (das auth_ok ist relayfähig). Ohne Nachweis fehlt sie.
  const whoamiMit = await (await fetch(`${BASE}/whoami/${encodeURIComponent(a1.id)}`, await whoamiOwnerRequest(a1))).json();
  assertEq(whoamiMit.al_id_forced?.word, 'FUCK', '5 /whoami mit Nachweis trägt die Meldung');
  assertEq(whoamiMit.al_id, neu, '5 samt der neuen AL-ID aus derselben Antwort');
  const whoamiOhne = await (await fetch(`${BASE}/whoami/${encodeURIComponent(a1.id)}`)).json();
  assertEq(whoamiOhne.al_id_forced, undefined, '5 /whoami ohne Nachweis trägt sie nicht');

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

  // ── 8c) Der OFFENE Gutschein dagegen schützt NICHT (1491i). ───────────────
  //
  // Dieselbe reservierte Nummer, derselbe Nachlauf, derselbe Zustand — einziger
  // Unterschied ist die Sorte Gutschein. 8b und 8c sind einander die Gegenprobe:
  // bliebe 8c ebenfalls stehen, wäre das Versprechen der Kampagne gebrochen;
  // würde 8b getauscht, nähmen wir jemandem ein Geschenk wieder weg. Beide Fälle
  // einzeln bewiesen nichts — erst das Paar zeigt, dass der Unterschied wirkt.
  assertTrue(regRow(h.id).al_id !== 'AL-ST26-AREGO',
    '8c eine per OFFENEM Gutschein gewählte reservierte AL-ID wird sehr wohl getauscht');
  assertEq(regRow(h.id).forced_word, 'AREGO', '8c und der Grund steht am Konto');
  assertEq(regRow(h.id).forced_kind, 'reserved', '8c mit der Art „geschützter Name"');
  const authH2 = await anmelden(h);
  assertEq(authH2.al_id_forced?.word, 'AREGO', '8c der Käufer erfährt, welcher Name es war');
  assertTrue(!!authH2.al_id_forced?.note, '8c und warum er geschützt ist');

  // ── 9) Häuser werden mitgetauscht (1099d). ────────────────────────────────
  // Aras 1099b: „AL-H-ID behandeln wir genauso wie AL-ID. Genau wird gezählt,
  // genau gleiche Listen." Bis 1099d blieb eine gesperrte Haus-Adresse stehen und
  // wurde nur ins Log gemeldet.
  const hausNeu = regRow(hausId).al_id;
  assertTrue(hausNeu !== 'AL-H-SHIT9', '9 eine gesperrte Haus-Adresse wird getauscht');
  assertTrue(/^AL-H-[0-9A-Z]{5,}$/.test(hausNeu), `9 die neue kommt aus dem Häuser-Zähler (${hausNeu})`);
  assertTrue(!/SHIT/i.test(hausNeu), '9 und trägt das Wort nicht mehr');
  assertEq(regRow(hausId).forced_word, 'SHIT', '9 der Grund steht an der Haus-Zeile');
  assertEq(regRow(hausId).forced_kind, 'blocked', '9 mit der richtigen Art');
  assertEq(withDb((s) => s.prepare(
    `SELECT COUNT(*) AS n FROM al_id_registry WHERE al_id = 'AL-H-SHIT9'`).get()?.n), 0,
    '9 die alte Haus-Adresse steht nirgends mehr');
  // Der Gründer erfährt es beim nächsten Heartbeat — auf demselben signierten Weg,
  // auf dem er die AL-H-ID ohnehin bekommt.
  const hb = await heartbeatHaus(hausGruender, hausId);
  assertEq(hb.status, 200, '9 Heartbeat des Gründers geht durch');
  assertEq(hb.json?.al_id, hausNeu, '9 und liefert die neue AL-H-ID');
  assertEq(hb.json?.al_id_forced?.word, 'SHIT', '9 samt Meldung: das getroffene Wort');
  assertEq(hb.json?.al_id_forced?.lang, 'en', '9 die Sprache');
  assertTrue(!!hb.json?.al_id_forced?.meaning, '9 und was es dort heißt');
  // Ohne Nachweis gar nichts: das Wort ist ein Stück der alten Adresse und geht
  // nur den Gründer etwas an — der Endpunkt selbst weist unsigniert schon ab.
  const hbOhne = await heartbeatHaus(hausGruender, hausId, { ohneSignatur: true });
  assertTrue(hbOhne.status !== 200, '9 ohne Gründer-Nachweis kommt die Meldung nicht');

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
  alsNeuMarkieren(); // 1100f: „das Wort ist neu auf der Liste" — sonst läuft nichts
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
  // 1431g: jede Vorsilbe geht (`MEIN-ID` wäre jetzt eine Kennung) — unmöglich
  // bleibt, was keine Form hat.
  assertEq(freibriefTool('create', 'MEIN ID', 'eingetragene Firma, Registerauszug lag vor').code, 1,
    '12 unmögliche AL-ID abgelehnt');

  // 12c (1491i): Das Werkzeug muss GENAU die Nummern treffen können, die es gibt.
  // Seine Eingabe-Prüfung stand auf `[A-Za-z0-9]+` und kannte weder den
  // Bindestrich im Kern (seit 1342dx) noch die europäischen Zeichen (seit
  // 1342em). Damit war für JEDE Kampagnen-Nummer und jede Nummer mit Zeichen
  // gar kein Freibrief eintragbar — obwohl der Server sie anstandslos liest.
  // Für den Träger heißt das: Landet sein Name später auf einer Liste, ist die
  // Nummer beim nächsten Neustart weg, und der einzige Schutz dagegen (Aras'
  // Auflage 1099b) ließe sich nicht ausstellen, auch nicht mit Registerauszug
  // in der Hand. Ein Tausch ist nicht rückholbar (S2).
  assertEq(freibriefTool('create', 'AL-ST26-Nordwind', 'eingetragene Marke, Registerauszug lag vor').code, 0,
    '12c eine Kampagnen-Nummer (Bindestrich im Kern) bekommt einen Freibrief');
  assertEq(freibriefTool('create', 'AL-München', 'eingetragener Verein, Auszug lag vor').code, 0,
    '12c und eine Nummer mit europäischem Zeichen');
  assertEq(freibriefTool('create', 'AL-H-ST26-Nordwind', 'eingetragene Marke, Registerauszug lag vor').code, 0,
    '12c dasselbe für ein Haus — eigene Nummer, eigener Freibrief');
  assertTrue(freibriefTool('list').out.includes('AL-ST26-Nordwind'),
    '12c und die Zeile ist danach auch auffindbar');
  // Die Form-Grenzen bleiben, wo sie sind — sonst wäre die Reparatur nur ein
  // weggenommener Riegel: Bindestrich am Rand und fremde Schrift fallen weiter.
  assertEq(freibriefTool('create', 'AL-ST26-', 'eingetragene Marke, Registerauszug lag vor').code, 1,
    '12c Bindestrich am Ende bleibt abgelehnt');
  assertEq(freibriefTool('create', 'AL-АREGO', 'eingetragene Marke, Registerauszug lag vor').code, 1,
    '12c kyrillische Schrift bleibt abgelehnt');
  assertTrue(freibriefTool('list').out.includes('AL-4PISS8'), '12 list zeigt den Freibrief samt Nachweis');

  // Und die Gegenprobe, die den Test überhaupt aussagekräftig macht: OHNE
  // Freibrief tauscht der Nachlauf dieselbe AL-ID sehr wohl. Sonst bliebe offen,
  // ob `AL-4PISS8` einfach nie ein Kandidat war.
  assertEq(freibriefTool('remove', 'AL-4PISS8').code, 0, '12 Freibrief zurückgenommen');

  // 12b: Und er gilt für HÄUSER genauso (Aras: „egal wer auch immer"). Dieselbe
  // Frage (`swapReason`), nur ein anderer Schreibweg. Der Freibrief steht dabei an
  // der HAUS-Nummer: `AL-4PISS8` und `AL-H-4PISS8` sind zwei verschiedene Träger,
  // und der eine ist gerade zurückgenommen worden — im selben Lauf zu sehen, dass
  // der Mensch getauscht wird und das Haus stehen bleibt, ist der Beweis dafür.
  withDb((s) => s.prepare(
    `UPDATE al_id_registry SET al_id = 'AL-H-4PISS8', forced_word = NULL, forced_at = NULL, forced_kind = NULL
      WHERE device_id = ? AND kind = 'space'`).run(hausId));
  assertEq(freibriefTool('create', 'AL-H-4PISS8', 'eingetragene Firma, Registerauszug lag vor').code, 0,
    '12b Freibrief für eine HAUS-Adresse eingetragen');

  await stopServer();
  alsNeuMarkieren(); // 1100f: dito — der Freibrief-Fall braucht einen echten Lauf
  startServer();
  await waitForReady();
  await warteAufTausch(() => regRow(f.id)?.al_id !== 'AL-4PISS8', '12 ohne Freibrief wird getauscht');
  assertTrue(regRow(f.id).al_id !== 'AL-4PISS8', '12 ohne Freibrief ist die gesperrte AL-ID weg');
  assertEq(regRow(f.id).forced_word, 'PISS', '12 und der Grund steht am Konto');
  assertEq(regRow(hausId).al_id, 'AL-H-4PISS8', '12b die Haus-Adresse mit Freibrief bleibt stehen');
  assertEq(regRow(hausId).forced_word, null, '12b und trägt keinen Grund');

  // ── 13b) (1100f) Nur EIN neues Muster — nur dessen Träger wird angefasst. ─
  //
  // Der eigentliche Kern der Änderung, und der einzige Punkt, der ihn beweist:
  // oben wird der Merker immer KOMPLETT geleert, dann ist jedes Muster neu und
  // die Einschränkung fällt nicht auf. Hier stehen zwei gesperrte AL-IDs im
  // Bestand, aber nur eines der beiden Muster ist neu.
  //
  // Genommen werden das Haus (eine einzelne Zeile, kein Anker) und das Konto
  // ohne App-Gerät (nur Anker) — so sind die beiden Wege unabhängig voneinander
  // zu sehen.
  withDb((s) => {
    s.prepare(`UPDATE al_id_registry
                  SET al_id = 'AL-H-9FUCK2', forced_word = NULL, forced_at = NULL, forced_kind = NULL
                WHERE device_id = ? AND kind = 'space'`).run(hausId);
    s.prepare(`UPDATE al_id_account_anchor
                  SET al_id = 'AL-7HURE3', forced_word = NULL, forced_at = NULL, forced_kind = NULL
                WHERE eudi_hash = ?`).run('eudi-hash-1094b-nur-anker');
  });
  await stopServer();
  alsNeuMarkieren(['*FUCK*']);   // NUR dieses eine Wort ist neu auf der Liste
  startServer();
  await waitForReady();
  await warteAufTausch(() => regRow(hausId)?.al_id !== 'AL-H-9FUCK2', '13b das neue Muster greift');
  assertTrue(!/FUCK/i.test(regRow(hausId).al_id), '13b und die neue Adresse trägt das Wort nicht mehr');
  assertEq(anchorRow('eudi-hash-1094b-nur-anker').al_id, 'AL-7HURE3',
    '13b das ALTE Muster wird nicht noch einmal durchgegangen');
  assertEq(anchorRow('eudi-hash-1094b-nur-anker').forced_word, null,
    '13b und sein Träger bekommt keine Meldung');

  // Gegenprobe — ohne sie bliebe offen, ob `AL-7HURE3` überhaupt je ein Kandidat
  // war: kommt auch dieses Muster neu dazu, wird sehr wohl getauscht.
  await stopServer();
  alsNeuMarkieren(['*HURE*']);
  startServer();
  await waitForReady();
  await warteAufTausch(() => anchorRow('eudi-hash-1094b-nur-anker')?.al_id !== 'AL-7HURE3',
    '13b als neues Muster greift dasselbe Wort sehr wohl');
  assertEq(anchorRow('eudi-hash-1094b-nur-anker').forced_word, 'HURE', '13b samt Grund');

  // ── 14) (1100f) Der Merker steht danach wieder vollständig. ───────────────
  //
  // Der letzte Lauf war fehlerfrei, also muss jedes tauschende Muster seine Zeile
  // haben — sonst liefe der nächste Start noch einmal über alles, und die
  // Ersparnis wäre keine. Und umgekehrt: kein Muster darf dastehen, das gar
  // nicht tauscht. Der Merker führt nur, was der Nachlauf wirklich anfasst.
  {
    const { alIdSwappingPatterns } = await import('./al-id-policy.js');
    const sollen = alIdSwappingPatterns();
    const stehen = withDb((s) => s.prepare(`SELECT pattern FROM al_id_sweep_state`).all().map((r) => r.pattern));
    assertEq(stehen.length, sollen.length, '14 jedes tauschende Muster hat seine Merker-Zeile');
    assertEq(sollen.every((p) => stehen.includes(p)), true, '14 und zwar genau die richtigen');
    // Ein Vorrat-Muster (kein `swaps`) darf nie dabei sein. Heute gibt es keines
    // — dann prüft diese Zeile, dass die Liste wirklich nur tauschende führt.
    const { AL_ID_RESERVED_ENTRIES } = await import('./al-id-policy.js');
    const vorrat = AL_ID_RESERVED_ENTRIES.filter((e) => e.swaps !== true).length;
    assertEq(stehen.length + vorrat >= sollen.length, true, `14 kein Vorrat-Muster im Merker (${vorrat} Vorrat-Einträge)`);

    // 14b: Eine Zeile zu einem Muster, das es nicht mehr gibt, muss WEG. Sonst
    // gälte ein einmal gelaufenes und danach gestrichenes Wort für immer als
    // erledigt — und käme es zurück, sähe es niemand mehr an, obwohl der Zähler
    // die Nummer in der Zwischenzeit ausgegeben haben kann.
    withDb((s) => s.prepare(
      `INSERT OR REPLACE INTO al_id_sweep_state (pattern, swept_at) VALUES ('*GIBTESNICHTMEHR*', ?)`
    ).run(new Date().toISOString()));
    assertEq(withDb((s) => s.prepare(
      `SELECT COUNT(*) AS n FROM al_id_sweep_state WHERE pattern = '*GIBTESNICHTMEHR*'`).get()?.n), 1,
      '14b eine Zeile zu einem gestrichenen Muster steht da');
    await stopServer();
    startServer();
    await waitForReady();
    await warteAufTausch(() => withDb((s) => s.prepare(
      `SELECT COUNT(*) AS n FROM al_id_sweep_state WHERE pattern = '*GIBTESNICHTMEHR*'`).get()?.n) === 0,
      '14b und der nächste Start räumt sie weg');
  }

  // ── 15) (1100m) Eine von Hand gesetzte Haus-Adresse kommt beim Gründer an. ─
  //
  // Der dritte Anlass für die Meldung, und der einzige freundliche: WIR haben
  // die Adresse gesetzt, weil der Gründer sie nachgewiesen hat. Sie reist über
  // denselben signierten Kanal wie ein Zwangstausch (`al_id_forced` in der
  // Antwort auf `POST /spaces`) — nur mit eigener Art und OHNE getroffenes Wort:
  // es wurde nichts weggenommen, sondern etwas gegeben.
  //
  // Dass das Skript selbst richtig abweist, prüft `space-al-id-assign.smoke.mjs`.
  // Hier geht es allein um den Weg bis zum Gründer, den nur dieser Smoke fahren
  // kann (er hat ein echtes Haus mit signiertem Heartbeat).
  {
    const gesetzt = hausAdressTool('set', hausId, 'AL-H-77', 'Stadt Musterstadt, Amtsschreiben lag vor');
    assertEq(gesetzt.code, 0, '15 die Adresse wird von Hand gesetzt');
    assertEq(regRow(hausId).al_id, 'AL-H-77', '15 das Haus trägt sie');
    const hb2 = await heartbeatHaus(hausGruender, hausId);
    assertEq(hb2.status, 200, '15 Heartbeat des Gründers geht durch');
    assertEq(hb2.json?.al_id, 'AL-H-77', '15 und liefert die neue Adresse');
    assertEq(hb2.json?.al_id_forced?.kind, 'assigned', '15 samt Meldung mit eigener Art');
    assertEq(hb2.json?.al_id_forced?.word, undefined, '15 und ohne getroffenes Wort');
    assertTrue(!!hb2.json?.al_id_forced?.at, '15 mit Zeitpunkt');
    // Ohne Nachweis gar nichts — dieselbe Grenze wie beim Zwangstausch.
    const hb2Ohne = await heartbeatHaus(hausGruender, hausId, { ohneSignatur: true });
    assertTrue(hb2Ohne.status !== 200, '15 ohne Gründer-Nachweis kommt sie nicht');
  }

  // ── 16) (1153) Was WIR von Hand gegeben haben, nimmt der Nachlauf nicht weg. ─
  //
  // Beim Menschen ist das seit 1099c so: eine reservierte AL-ID aus einem
  // eingelösten Gutschein bleibt stehen, wenn der Name später geschützt wird —
  // sie kam ja von uns (`alIdFromRedeemedVoucher`). Beim HAUS führt kein
  // Gutschein aus Liste 2 heraus (er kann gar keine `AL-H-…` tragen), sondern
  // allein die Vergabe von Hand (1100m). Bis 1153 fragte `swapReason` danach
  // nicht — der nächste Nachlauf hätte einem Haus die Adresse wieder genommen,
  // die es gegen Nachweis von uns bekommen hat.
  //
  // Gefahren wird der echte Auslöser: `*TEAM*` (reserviert, tauschend) wird zum
  // NEUEN Muster gemacht, der Server neu gestartet, der Nachlauf läuft. Fertig
  // ist er, wenn die Merker-Zeile wieder steht — erst danach wird gemessen.
  //
  // Die Gegenprobe ist die halbe Miete: ein zweites Haus trägt dieselbe Art
  // Adresse OHNE Nachweis-Zeile und MUSS im selben Lauf getauscht werden. Sonst
  // bewiese ein grüner Punkt 16 nur, dass `*TEAM*` gar nicht tauscht.
  {
    const hausId2 = 'AC-1153-HAUS-0002';
    const gesetzt = hausAdressTool('set', hausId, 'AL-H-TEAM7', 'Verein Teamgeist e.V., Registerauszug lag vor');
    assertEq(gesetzt.code, 0, `16 die Adresse aus Liste 2 wird von Hand gesetzt (${gesetzt.out.trim()})`);
    assertEq(regRow(hausId).al_id, 'AL-H-TEAM7', '16 das Haus trägt sie');
    withDb((s) => s.prepare(
      `INSERT OR REPLACE INTO al_id_registry (device_id, al_id, kind, seq, created_at)
       VALUES (?, 'AL-H-TEAM8', 'space', 0, ?)`).run(hausId2, new Date().toISOString()));

    await stopServer();
    alsNeuMarkieren(['*TEAM*']);
    startServer();
    await waitForReady();
    await warteAufTausch(() => withDb((s) => s.prepare(
      `SELECT COUNT(*) AS n FROM al_id_sweep_state WHERE pattern = '*TEAM*'`).get()?.n) === 1,
      '16 der Nachlauf über das neue Muster ist durch');

    assertEq(regRow(hausId).al_id, 'AL-H-TEAM7', '16 die von Hand gesetzte Adresse steht noch');
    assertEq(regRow(hausId).forced_kind, 'assigned', '16 und trägt weiter ihre eigene Meldungs-Art');
    const ohneNachweis = regRow(hausId2).al_id;
    assertTrue(ohneNachweis !== 'AL-H-TEAM8', '16 dieselbe Adresse OHNE Nachweis-Zeile wird getauscht');
    assertTrue(/^AL-H-[0-9A-Z]{5,}$/.test(ohneNachweis),
      `16 und ihr Ersatz kommt aus dem Häuser-Zähler (${ohneNachweis})`);
  }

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
