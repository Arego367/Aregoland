// Zweit-Anker an /eudi/register (Aufgabe 1162a) — Sperre + Bestands-Heilung.
//
// DAS LOCH: /identity/link fragt seit jeher „hängt dieses Gerät schon unter einem
// ANDEREN Anker?" und lehnt ab (409 device_id_already_linked_to_other_eudi).
// /eudi/register fragte es NICHT — dort wurde nur geprüft, ob der HASH schon
// einem anderen Gerät gehört. Ein längst verankertes Gerät konnte sich also mit
// einem frisch gewürfelten Hash einen ZWEITEN Anker holen: 200, zweite
// `eudi_identity_link`-Zeile, `user_auth.eudi_hash` auf den neuen Wert gedreht,
// alte Zeile stehengeblieben.
//
// WAS DARAN HING: Haus-Bann (1208) und Kontakt-Block (418b) spiegeln beim Setzen
// den Anker des Getroffenen mit — damit ein neues oder abgespaltenes Profil
// DESSELBEN Menschen ebenfalls hängenbleibt. Ein zweiter Anker streift diesen
// Spiegel ab: ein frisches Gerät darunter ist für beide Bann-Tabellen unbekannt,
// zieht sich über den Geräte-Abgleich aber die alten Daten. Zwei signierte
// Aufrufe, und ein permanenter Bann war weg. In der Oberfläche gab es den Weg
// nicht — nur roh am Endpunkt. Ein Schutz, der bloß nicht angeboten wird, ist
// keiner (S12).
//
// Geprüft — Lauf 1 (Sperre, gegen den laufenden Server):
//    1. Frisches Gerät, erster Anker                     → 200 (Erst-Weg offen).
//    2. Derselbe Anker noch einmal                       → 200 (Nachmelde-Weg).
//    3. Frisch gewürfelter ZWEITER Anker                 → 409.            [Kern]
//    4. Datenbank danach: eine Zeile, alter Anker, Spiegel unverändert.
//    5. Anker nur im Legacy-Spiegel (keine Link-Zeile)   → 409.
//    6. Zweitgerät per /identity/link                    → 200 (unberührt).
//    7. Zweitgerät versucht eigenen Anker                → 409.
//    8. Kontakt-Block: geblockt, zweites Profil ebenfalls geblockt, und der
//       Ausweg über den Zweit-Anker ist zu.
//    9. Unbeteiligter Dritter                            → 202 (kein Kollateral).
//
// Lauf 2 (Bestands-Heilung beim Start — die Sperre allein heilt nichts):
//   10. Doppelt verankertes Gerät → älteste Zeile bleibt, Zweit-Zeile weg,
//       Legacy-Spiegel zurück auf den behaltenen Anker.
//   11. Der Backfill legt keine Zweit-Zeile mehr nach, wenn der Legacy-Spiegel
//       auf etwas anderes zeigt als die Link-Zeile.
//   12. Geheiltes Gerät: alter Anker weiter 200, entfernter Zweit-Anker 409.
//   12b. 3409: ein Bestand mit der alten Spalte `device_name` (Klartext-
//        Gerätename) verliert sie beim Start samt Inhalt (Aras 661g).
//
// Lauf 3:
//   13. Zweiter Start ändert nichts mehr (idempotent, keine Heilungs-Zeile).
//
// Lauf: node signaling-server/eudi-second-anchor.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto } from 'crypto';
import Database from 'better-sqlite3';
import { makeIdentity, online, signEudiRegister, signIdentityLink } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

// 3404o: a refused request answers 202 like a delivered one — what tells them
// apart is only whether the target got it. The target's line counts the frames.
function countRequests(ws) {
  const seen = { n: 0 };
  ws.on('message', (m) => { try { if (JSON.parse(m.toString()).type === 'contact_request') seen.n++; } catch { /* other frame */ } });
  return seen;
}
const settle = () => new Promise((r) => setTimeout(r, 300));

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('eudi-second-anchor-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

let checksOk = 0;
let checksFail = 0;
async function check(name, fn) {
  try {
    await fn();
    checksOk++;
    console.log(`✓ ${name}`);
  } catch (err) {
    checksFail++;
    console.error(`✗ ${name} — ${err?.message || err}`);
  }
}
function assertEq(actual, expected, label) {
  if (actual !== expected) throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

// Anker in der Bauart, die der Client würfelt (generateEudiHashCandidate):
// 32 Zufalls-Bytes als Hex.
function anchor() {
  return Buffer.from(webcrypto.getRandomValues(new Uint8Array(32))).toString('hex');
}

let child = null;
let childExit = null;
let childOutput = [];

function startServer() {
  childExit = null;
  childOutput = [];
  child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
  child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
  child.on('exit', (code, signal) => { childExit = { code, signal }; });
}

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    // Schnellabbruch: ist der Server schon tot, ist Weiterpollen sinnlos —
    // der echte Grund (z. B. EADDRINUSE) steht dann in childOutput.
    if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code}, signal=${childExit.signal})`);
    // Eigene Frist je Versuch: haelt ein fremder Prozess den Port und nimmt die
    // Verbindung an, ohne je zu antworten, haengt fetch sonst unbegrenzt.
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not ready');
}

async function stopServer() {
  if (!child) return;
  child.kill('SIGTERM');
  const deadline = Date.now() + 5000;
  while (!childExit && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
  child = null;
  // Der Port braucht einen Moment, bis er wieder frei ist.
  await new Promise((r) => setTimeout(r, 200));
}

function serverLog() {
  return childOutput.map(([, l]) => l).join('');
}

async function post(path, body) {
  const r = await fetch(`${BASE}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}

async function registerAnchor(identity, value) {
  return post('/eudi/register', await signEudiRegister(identity, value));
}

async function linkAnchor(identity, value, name) {
  return post('/identity/link', await signIdentityLink(identity, value, { device_name: name }));
}

// ── Kontakt-Block (418b) — Signaturen wie in contact-ban-eudi.smoke.mjs ──────
async function signCanonical(priv, data) {
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, priv, new TextEncoder().encode(data));
  return Buffer.from(sig).toString('base64');
}
function encodeSharePayload(id) {
  const share = {
    v: 1, deviceId: id.id, displayName: 'Smoke',
    publicKeyJwk: id.jwk, exp: Date.now() + 86_400_000, n: `smoke-${id.id}`,
  };
  return Buffer.from(JSON.stringify(share)).toString('base64');
}
async function setContactBan(blocker, targetId) {
  const ts = Date.now();
  const signature = await signCanonical(blocker.priv, `contact-ban-set|${blocker.id}|${targetId}|${ts}`);
  const res = await fetch(`${BASE}/contact-ban`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-aregoland-id': blocker.id },
    body: JSON.stringify({ target_id: targetId, timestamp: ts, signature, blocker_public_key_jwk: blocker.jwk }),
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}
async function sendContactRequest(sender, targetId) {
  const ts = Date.now();
  const sig = await signCanonical(sender.priv, `contact-request|${sender.id}|${targetId}|${ts}`);
  const res = await fetch(`${BASE}/contact-request/${encodeURIComponent(targetId)}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ payload: encodeSharePayload(sender), signature: sig, timestamp: ts }),
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

// ── Datenbank-Blick (der Server läuft dabei; WAL erlaubt N Reader) ───────────
function withDb(fn) {
  const raw = new Database(TEST_DB);
  try {
    raw.pragma('journal_mode = WAL');
    raw.pragma('busy_timeout = 5000');
    return fn(raw);
  } finally {
    raw.close();
  }
}
function ankerVon(deviceId) {
  return withDb((raw) =>
    raw.prepare(`SELECT eudi_hash FROM eudi_identity_link WHERE device_id = ? ORDER BY created_at ASC, rowid ASC`)
      .all(deviceId).map((r) => r.eudi_hash)
  );
}
function spiegelVon(deviceId) {
  return withDb((raw) => raw.prepare(`SELECT eudi_hash FROM user_auth WHERE device_id = ?`).get(deviceId)?.eudi_hash ?? null);
}

const sockets = [];

async function run() {
  // ════ Lauf 1 — die Sperre ═════════════════════════════════════════════════
  startServer();
  await waitForReady();
  console.log('server ready (Lauf 1)\n');

  const t1 = await makeIdentity();
  const ankerA = anchor();
  const ankerB = anchor();

  await check('1. Frisches Gerät, erster Anker → 200', async () => {
    const { status, json } = await registerAnchor(t1, ankerA);
    assertEq(status, 200, 'status');
    assertEq(json?.ok, true, 'ok');
  });

  await check('2. Derselbe Anker noch einmal → 200 (Nachmelde-Weg)', async () => {
    const { status } = await registerAnchor(t1, ankerA);
    assertEq(status, 200, 'status');
  });

  await check('3. Zweiter, frisch gewürfelter Anker → 409 [Kern]', async () => {
    const { status, json } = await registerAnchor(t1, ankerB);
    assertEq(status, 409, 'status');
    assertEq(json?.error, 'device_id_already_linked_to_other_eudi', 'error');
  });

  await check('4. Datenbank: eine Zeile mit dem ERSTEN Anker, Spiegel unverändert', async () => {
    assertEq(ankerVon(t1.id).length, 1, 'Anzahl Link-Zeilen');
    assertEq(ankerVon(t1.id)[0], ankerA, 'Anker der Link-Zeile');
    assertEq(spiegelVon(t1.id), ankerA, 'user_auth.eudi_hash');
  });

  // Der Anker eines Geräts kann auch NUR im Legacy-Spiegel stehen (Datenbanken
  // aus der Zeit vor der Link-Tabelle). Ohne diesen zweiten Blick gälte so ein
  // Gerät als „ankerlos" und bekäme genau den Zweit-Anker, den die Sperre
  // verhindern soll. Der Zustand wird hier von Hand gesetzt, weil ihn die App
  // heute nicht mehr erzeugt — geprüft wird der Zweig, nicht der Weg dorthin.
  const legacy = await makeIdentity();
  const ankerL = anchor();
  await check('5. Anker nur im Legacy-Spiegel → 409, nichts angelegt', async () => {
    withDb((raw) => {
      raw.prepare(`INSERT INTO user_auth (device_id, eudi_hash, letzter_heartbeat) VALUES (?, ?, ?)`)
        .run(legacy.id, ankerL, new Date().toISOString());
    });
    const { status, json } = await registerAnchor(legacy, anchor());
    assertEq(status, 409, 'status');
    assertEq(json?.error, 'device_id_already_linked_to_other_eudi', 'error');
    assertEq(ankerVon(legacy.id).length, 0, 'Anzahl Link-Zeilen');
    assertEq(spiegelVon(legacy.id), ankerL, 'user_auth.eudi_hash');
  });

  const t2 = await makeIdentity();
  await check('6. Zweitgerät per /identity/link unter denselben Anker → 200', async () => {
    const { status } = await linkAnchor(t2, ankerA, 'Zweitgerät');
    assertEq(status, 200, 'status');
    assertEq(ankerVon(t2.id).length, 1, 'Anzahl Link-Zeilen');
  });

  await check('7. Zweitgerät versucht einen eigenen Anker → 409', async () => {
    const { status, json } = await registerAnchor(t2, anchor());
    assertEq(status, 409, 'status');
    assertEq(json?.error, 'device_id_already_linked_to_other_eudi', 'error');
    assertEq(ankerVon(t2.id).length, 1, 'Anzahl Link-Zeilen');
  });

  // ── Der Bann von Ende zu Ende ──────────────────────────────────────────────
  const victim = await makeIdentity();   // blockt; bleibt offline (Ziel der Anfrage)
  const alice = await makeIdentity();    // Profil 1 der geblockten Person
  const alice2 = await makeIdentity();   // Profil 2 derselben Person (gleicher Anker)
  const mallory = await makeIdentity();  // Unbeteiligter
  const ankerAlice = anchor();

  await registerAnchor(alice, ankerAlice);
  await linkAnchor(alice2, ankerAlice, 'Alice 2');
  sockets.push(await online(TEST_PORT, alice, { fsk: 18 }));
  sockets.push(await online(TEST_PORT, alice2, { fsk: 18 }));
  sockets.push(await online(TEST_PORT, mallory, { fsk: 18 }));

  // 3404o: a refused request answers 202 like a delivery; the victim, live at
  // 6 (so strangers' requests are taken at all), counts what reaches it.
  const victimSocket = await online(TEST_PORT, victim, { fsk: 6 });
  sockets.push(victimSocket);
  const reached = countRequests(victimSocket);

  await check('8a. Block gesetzt → alice → victim → 202, kommt nicht an', async () => {
    const gesetzt = await setContactBan(victim, alice.id);
    assertEq(gesetzt.status, 200, 'Block-Status');
    const { status } = await sendContactRequest(alice, victim.id);
    assertEq(status, 202, 'status');
    await settle();
    assertEq(reached.n, 0, 'frames at the victim');
  });

  await check('8b. Zweites Profil derselben Person → 202, kommt nicht an (Anker-Spiegel greift)', async () => {
    const { status } = await sendContactRequest(alice2, victim.id);
    assertEq(status, 202, 'status');
    await settle();
    assertEq(reached.n, 0, 'frames at the victim');
  });

  await check('8c. Ausweg über den Zweit-Anker → 409, Block bleibt [Kern]', async () => {
    const { status, json } = await registerAnchor(alice, anchor());
    assertEq(status, 409, 'status');
    assertEq(json?.error, 'device_id_already_linked_to_other_eudi', 'error');
    assertEq(ankerVon(alice.id).length, 1, 'Anzahl Link-Zeilen');
    await sendContactRequest(alice, victim.id);
    await settle();
    assertEq(reached.n, 0, 'frames at the victim after the attempt');
  });

  await check('9. Unbeteiligter Dritter → 202 und kommt an (nicht mitgeblockt)', async () => {
    const { status } = await sendContactRequest(mallory, victim.id);
    assertEq(status, 202, 'status');
    await settle();
    assertEq(reached.n, 1, 'frames at the victim');
  });

  // Eigenes Gerät für die Heilung — ohne Geschwister. Ein Anker, an dem ein
  // zweites Gerät hängt, läuft bei /eudi/register in den ÄLTEREN Riegel
  // `eudi_hash_conflict` (der Hash gehört schon einem anderen Gerät); dann sagt
  // die Antwort nichts mehr über die Heilung aus.
  const d1 = await makeIdentity();
  const ankerD = anchor();
  await check('9b. Einzelgerät für die Heilung angelegt → 200', async () => {
    assertEq((await registerAnchor(d1, ankerD)).status, 200, 'status');
    assertEq(ankerVon(d1.id).length, 1, 'Anzahl Link-Zeilen');
  });

  // ════ Lauf 2 — Bestands-Heilung ═══════════════════════════════════════════
  // Der Doppel-Zustand wird von Hand gebaut, genau wie ihn die Lücke hinterließ:
  // zweite Link-Zeile mit späterem created_at, Legacy-Spiegel auf den neuen Wert
  // gedreht, alte Zeile stehengeblieben.
  for (const s of sockets.splice(0)) { try { s.close(); } catch {} }
  await stopServer();

  const ankerZweit = anchor();
  const ankerFremd = anchor();
  withDb((raw) => {
    // 3409: der Bestand von vor 3409 trug den Gerätenamen im Klartext.
    raw.exec(`ALTER TABLE eudi_identity_link ADD COLUMN device_name TEXT DEFAULT NULL`);
    raw.prepare(`UPDATE eudi_identity_link SET device_name = 'Handy von Lena'`).run();
    raw.prepare(
      `INSERT INTO eudi_identity_link (eudi_hash, device_id, is_separated, created_at, last_seen_at)
       VALUES (?, ?, 0, ?, ?)`
    ).run(ankerZweit, d1.id, '2099-01-01T00:00:00.000Z', '2099-01-01T00:00:00.000Z');
    raw.prepare(`UPDATE user_auth SET eudi_hash = ? WHERE device_id = ?`).run(ankerZweit, d1.id);
    // t2 bekommt KEINE zweite Link-Zeile — nur einen Spiegel, der woanders
    // hinzeigt, und einen uralten Heartbeat (ein lange stilles Gerät). Der alte
    // Backfill glich über das Paar Gerät+Hash ab statt über das Gerät und hätte
    // daraus beim Start eine zweite Zeile gemacht — mit `created_at` aus dem
    // Heartbeat, also ÄLTER als die echte. Die Heilung behält die älteste und
    // hätte damit die falsche behalten und die echte weggeräumt: das Gerät säße
    // danach auf einem Anker, unter dem es nie war.
    raw.prepare(`UPDATE user_auth SET eudi_hash = ?, letzter_heartbeat = ? WHERE device_id = ?`)
      .run(ankerFremd, '1999-01-01T00:00:00.000Z', t2.id);
  });

  startServer();
  await waitForReady();
  console.log('\nserver ready (Lauf 2 — Heilung)\n');

  await check('10. Doppel-Anker geheilt: älteste Zeile bleibt, Spiegel zurückgesetzt', async () => {
    const zeilen = ankerVon(d1.id);
    assertEq(zeilen.length, 1, 'Anzahl Link-Zeilen');
    assertEq(zeilen[0], ankerD, 'behaltener Anker');
    assertEq(spiegelVon(d1.id), ankerD, 'user_auth.eudi_hash');
    if (!/\[1162\] Doppel-Anker geheilt: 1 Gerät/.test(serverLog())) {
      throw new Error(`Heilungs-Zeile fehlt im Server-Log:\n${serverLog().slice(-800)}`);
    }
  });

  await check('11. Backfill legt keine Zweit-Zeile nach (Spiegel zeigt woanders hin)', async () => {
    const zeilen = ankerVon(t2.id);
    assertEq(zeilen.length, 1, 'Anzahl Link-Zeilen');
    assertEq(zeilen[0], ankerA, 'Anker der Link-Zeile');
    assertEq(spiegelVon(t2.id), ankerA, 'Legacy-Spiegel auf die Link-Zeile gezogen');
  });

  await check('12. Geheiltes Gerät: alter Anker 200, entfernter Zweit-Anker 409', async () => {
    assertEq((await registerAnchor(d1, ankerD)).status, 200, 'alter Anker');
    const zweit = await registerAnchor(d1, ankerZweit);
    assertEq(zweit.status, 409, 'entfernter Zweit-Anker');
    assertEq(zweit.json?.error, 'device_id_already_linked_to_other_eudi', 'Fehlercode');
    assertEq(ankerVon(d1.id).length, 1, 'Anzahl Link-Zeilen');
  });

  await check('12b. 3409: die Spalte device_name ist beim Start samt Inhalt weg', async () => {
    const spalten = withDb((raw) => raw.prepare(`PRAGMA table_info(eudi_identity_link)`).all().map((c) => c.name));
    assertEq(spalten.includes('device_name'), false, 'Spalte device_name');
    assertEq(spalten.includes('device_id'), true, 'übrige Spalten stehen');
  });

  // ════ Lauf 3 — idempotent ═════════════════════════════════════════════════
  await stopServer();
  startServer();
  await waitForReady();
  console.log('\nserver ready (Lauf 3 — Gegenprobe)\n');

  await check('13. Zweiter Start ändert nichts mehr', async () => {
    assertEq(ankerVon(d1.id).length, 1, 'Anzahl Link-Zeilen d1');
    assertEq(ankerVon(d1.id)[0], ankerD, 'Anker d1');
    assertEq(spiegelVon(d1.id), ankerD, 'user_auth.eudi_hash d1');
    assertEq(ankerVon(t1.id).length, 1, 'Anzahl Link-Zeilen t1');
    assertEq(ankerVon(t2.id).length, 1, 'Anzahl Link-Zeilen t2');
    if (/\[1162\] Doppel-Anker geheilt/.test(serverLog())) {
      throw new Error('Heilung lief ein zweites Mal — nicht idempotent');
    }
  });
}

try {
  await run();
} catch (err) {
  checksFail++;
  console.error('\n' + (err?.message || err));
  for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
} finally {
  for (const s of sockets) { try { s.close(); } catch {} }
  await stopServer();
}

console.log(`\n${checksOk} checks passed, ${checksFail} failed.`);
process.exit(checksFail === 0 ? 0 : 1);
