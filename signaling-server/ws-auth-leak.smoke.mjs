// Smoke-Test Aufgabe 287 + 288 — WS-auth-Handshake: weder LESEN noch SCHREIBEN
// ohne Eigentümer-Nachweis.
//
// Hintergrund: Der /whoami-Fix (280) schloss das Datenleck über den HTTP-Weg.
// Über den WebSocket-auth-Handshake war dasselbe Leck weiter offen: das
// auth_ok-Paket lieferte linked_children (Kind-Klarnamen/Spitznamen), guardians
// und is_child OHNE echten Eigentümer-Nachweis (287, LESE-Seite). Dieselbe
// Schwäche auf der SCHREIB-Seite (288): der Handshake setzte den Verzeichnis-/
// Anker-Schlüssel einer ID ungeprüft (nur Klon-Monotonie) — ein Erst-Connect
// konnte so den Anker einer fremden ID besetzen (Identitäts-Übernahme, gleiche
// Klasse wie 282 über den WS-Pfad).
//
// Erwartung nach Fix:
//   1. Verbindung MIT gültigem Nachweis (2955bs: zeilengebunden, auth_v 3;
//      der alte `<id>auth<ts>` zählt seit 2955iq nicht mehr, 1b) → auth_ok enthält
//      is_child, guardians, linked_children (inkl. Kind C), family_contacts.
//   2. Verbindung OHNE Signatur → auth_ok enthält die sensiblen Felder NICHT.
//      Seit 1377 fehlt dort auch `statuses`/`keys` — eine Auskunft über ANDERE
//      gibt es ohne Nachweis nicht (presence-answer-gate.smoke.mjs) —, und seit
//      1314 auch `fsk_stufe`/`nickname_self_edit`: die beiden galten hier als
//      „unsensibel", und die Stufe sagt genau das eine, was ein Fremder nicht
//      erfahren darf — ob hinter dieser Kennung ein KIND steht (**R4**).
//   3. Verbindung mit fremdem Public-Key / falscher Signatur → ebenfalls keine
//      sensiblen Felder (Signatur passt nicht zur ID).
//   4. Kind C (selbst-zertifizierend) weist sich über den eigenen Key aus.
//   5. SCHREIB-Seite (288): unsigniertes WS-auth mit Key für eine FRISCHE ID
//      setzt KEINEN Anker-Schlüssel. Auch ein fremder Key + fremde Signatur
//      planzt nichts. Erst der signierte Connect des echten Inhabers etabliert
//      den Anker (legitime Erst-Registrierung bleibt funktionsfähig).
//
// Lauf: node signaling-server/ws-auth-leak.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from './websocket-client.js';
import Database from 'better-sqlite3';
import { webcrypto } from 'crypto';
import { makeChildIdentity, makeIdentity, signChildLink, signWsAuth } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('ws-auth-leak-smoke.db');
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

// Verbindet per WS, sendet die `auth`-Nachricht mit den übergebenen Zusatzfeldern
// und liefert das erste auth_ok zurück (oder null bei Timeout).
//
// `fsk` ist die vom Gerät gemeldete Stufe (Vorgabe 18 = Erwachsener). Ein KIND
// muss hier seine echte Stufe melden: der Handshake hebt `user_auth.fsk_stufe`
// per `MAX(...)` auf den gemeldeten Wert an, und ein Konto auf 18 mit Verwalter
// wird seit 1046 sofort aus der Aufsicht gelöst („FSK 18 löst automatisch",
// 555c) — ein Kind, das sich als 18 meldet, wäre danach keins mehr. Vorher lief
// dieselbe 18 für alle mit, weil der Wert nirgends Folgen hatte.
// 2955bs: `prove` (optional) builds the proof fields AFTER the line is open and
// ON this line (`(ws) => signWsAuth(identity, ws)`) — the proof is bound to the
// line's nonce (auth_v 3); a proof built for another line counts for nothing.
async function wsAuth(id, { fsk = 18, prove = null, ...extra } = {}) {
  const ws = new WebSocket(WS_URL);
  await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
  if (prove) Object.assign(extra, await prove(ws));
  const authOk = await new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), 1500);
    ws.on('message', (raw) => {
      let m; try { m = JSON.parse(raw.toString()); } catch { return; }
      if (m.type === 'auth_ok') { clearTimeout(timer); resolve(m); }
    });
    ws.send(JSON.stringify({ type: 'auth', deviceId: id, fsk_stufe: fsk, ...extra }));
  });
  try { ws.close(); } catch {}
  return authOk;
}

let failed = false;
try {
  await waitForReady();
  console.log('server ready');

  // Verwalter B (echtes Schlüsselpaar) verknüpft Kind C.
  const B = await makeIdentity();
  const childIdent = await makeChildIdentity();
  const C = childIdent.id;
  const link = await post('/child-link', await signChildLink(childIdent, B));
  assertEq(link.status, 200, 'child-link status');

  // 1. MIT gültiger Signatur → sensible Felder vorhanden.
  console.log('--- B verbindet MIT Eigentümer-Nachweis ---');
  const signed = await wsAuth(B.id, { prove: (ws) => signWsAuth(B, ws) });
  assertTrue(signed, 'auth_ok empfangen (signiert)');
  assertEq(signed.is_child, false, 'B (Verwalter) is_child=false');
  assertTrue(Array.isArray(signed.linked_children), 'signiert: linked_children ist Array');
  assertTrue(signed.linked_children.some((k) => k.child_id === C), 'signiert: C in linked_children');
  assertTrue(typeof signed.fsk_stufe === 'number', 'signiert: fsk_stufe vorhanden (unsensibel)');

  // 1b. 2955iq: der alte Nachweis (`<id>auth<ts>`, echter Schlüssel von B,
  //     frisch) zählt nicht mehr: Leitung unbewiesen, sensible Felder fehlen.
  console.log('--- B verbindet mit dem ALTEN Nachweis (<id>auth<ts>) ---');
  const legacyTs = Date.now().toString();
  const legacySig = Buffer.from(await webcrypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, B.priv, new TextEncoder().encode(B.id + 'auth' + legacyTs),
  )).toString('base64');
  const legacy = await wsAuth(B.id, { publicKeyJwk: B.jwk, signature: legacySig, timestamp: legacyTs });
  assertTrue(legacy, '2955iq: auth_ok empfangen (alter Nachweis)');
  assertEq(legacy.proven, false, '2955iq: legacy — Leitung NICHT bewiesen');
  assertEq(legacy.linked_children, undefined, '2955iq: legacy — KEINE linked_children');
  assertEq(legacy.guardians, undefined, '2955iq: legacy — KEINE guardians');

  // 2. OHNE Signatur → KEINE sensiblen Felder, unsensible bleiben.
  console.log('--- Angreifer verbindet OHNE Nachweis ---');
  const leak = await wsAuth(B.id);
  assertTrue(leak, 'auth_ok empfangen (unsigniert)');
  assertEq(leak.is_child, undefined, 'unsigniert: KEIN is_child');
  assertEq(leak.guardians, undefined, 'unsigniert: KEINE guardians');
  assertEq(leak.linked_children, undefined, 'unsigniert: KEINE linked_children (287)');
  assertEq(leak.family_contacts, undefined, 'unsigniert: KEINE family_contacts');
  // 1314: Hier stand „fsk_stufe bleibt (unsensibel)". Sie ist es nicht: eine
  // unsignierte Anmeldung auf eine fremde Kind-Kennung antwortete `12`, dieselbe
  // auf ein Erwachsenen-Konto `18` — wer eine Aregoland-ID kennt, erfuhr damit,
  // ob ein Kind dahinter steht, bei einem Konto, das nie im Verzeichnis auftaucht.
  assertEq(leak.fsk_stufe, undefined, 'unsigniert: KEINE fsk_stufe (1314, R4)');
  assertEq(leak.nickname_self_edit, undefined, 'unsigniert: KEIN nickname_self_edit (1314)');

  // 3. Signatur mit FREMDEM Schlüssel, OHNE publicKeyJwk → wird gegen B's
  //    Verzeichnis-Schlüssel geprüft, passt nicht → kein Nachweis. (Ohne Key
  //    greift die Klon-Erkennung nicht, der Handshake bleibt offen — genau der
  //    Pfad aus dem Befund: ID ohne publicKeyJwk verbinden.)
  console.log('--- Angreifer verbindet mit FREMDER Signatur, ohne Key ---');
  const attacker = await makeIdentity();
  // 2955bs: der gebundene Nachweis des Angreifers auf DIESER Leitung (Signatur
  // über attacker.id), umgehängt auf B.id und ohne publicKeyJwk.
  const forged = await wsAuth(B.id, {
    prove: async (ws) => {
      const { deviceId: _d, publicKeyJwk: _k, ...attackerProof } = await signWsAuth(attacker, ws);
      return attackerProof;
    },
  });
  assertTrue(forged, 'auth_ok empfangen (gefälscht)');
  assertEq(forged.linked_children, undefined, 'fremde Signatur: KEINE linked_children');
  assertEq(forged.is_child, undefined, 'fremde Signatur: KEIN is_child');

  // 4. Kind C selbst (selbst-zertifizierende ID, NICHT im Verzeichnis) weist sich
  //    über den mitgelieferten Public-Key aus (deriveDeviceIdFromJwk-Pfad) und
  //    sieht seinen eigenen is_child=true.
  console.log('--- Kind C verbindet MIT eigenem Schlüssel ---');
  // 1314: Die Stufe kommt seit 1056b ausschliesslich aus der Datenbank — der
  // Login liest sie, er meldet sie nicht. Also wird sie hier dort gesetzt, damit
  // die Gegenprobe unten einen Wert hat, der sich vom Fehlen unterscheidet.
  {
    const s1 = new Database(TEST_DB);
    s1.prepare(`UPDATE user_auth SET fsk_stufe = 12 WHERE device_id = ?`).run(C);
    s1.close();
  }
  const childAuth = await wsAuth(C, { fsk: 6, prove: (ws) => signWsAuth(childIdent, ws) });
  assertTrue(childAuth, 'auth_ok empfangen (Kind)');
  assertEq(childAuth.is_child, true, 'Kind signiert: is_child=true (Selbst-Zertifizierung)');
  assertTrue(Array.isArray(childAuth.guardians) && childAuth.guardians.includes(B.id),
    'Kind signiert: B in guardians');
  assertEq(childAuth.fsk_stufe, 12, 'Kind signiert: es sieht seine EIGENE Stufe (1314)');

  // 4b. 1314: Und derselbe Griff nach der Stufe des KINDES, von einer Sitzung,
  //     die dessen Kennung nur behauptet — der gemessene Fall aus 1314e. Ein Kind
  //     steht nie im Verzeichnis (**R4**); wer bloß seine Kennung kannte, erfuhr
  //     hier, dass ein Kind dahinter steht, und in welcher Stufe. Die Gegenprobe
  //     steht direkt darüber: derselbe Handshake mit Nachweis liefert die 6.
  console.log('--- Angreifer verbindet auf die KIND-Kennung, ohne Nachweis ---');
  const childLeak = await wsAuth(C, { fsk: 6 });
  assertTrue(childLeak, '4b auth_ok empfangen (unsigniert auf die Kind-Kennung)');
  assertEq(childLeak.fsk_stufe, undefined,
    '4b KEINE Stufe — die 12 von eben bleibt zu, und damit, dass ein Kind dahinter steht (R4)');
  assertEq(childLeak.is_child, undefined, '4b und wie gehabt kein is_child');

  // ── 374: SCHREIB-Seite — der Server hält KEINEN Schlüssel-Vorrat mehr ───────
  // Früher (283/288) setzte ein signierter Connect den persistenten Anker-
  // Schlüssel (identity_key_anchors). Mit 374 ist dieser letzte Vorrat weg: der
  // beim WS-Login bewiesene Schlüssel lebt NUR im Arbeitsspeicher, gebunden an die
  // offene Verbindung. Wir prüfen, dass auch nach einem signierten Eigentümer-
  // Connect KEINE Schlüssel-Tabelle existiert (Server speichert null Schlüssel).
  const T = await makeIdentity();
  const legit = await wsAuth(T.id, { prove: (ws) => signWsAuth(T, ws) });
  assertTrue(legit, '374: auth_ok für echten Inhaber (signiert)');
  const sdb = new Database(TEST_DB);
  const anchorTbl = sdb.prepare(
    `SELECT name FROM sqlite_master WHERE type='table' AND name='identity_key_anchors'`,
  ).get();
  sdb.close();
  assertEq(anchorTbl, undefined, '374: keine identity_key_anchors-Tabelle (Server hält keinen Schlüssel)');

  console.log('\nALL PASS');
} catch (err) {
  failed = true;
  console.error('\n' + (err?.stack || err));
  console.error('--- server output ---');
  for (const [k, v] of childOutput) process.stderr.write(`[${k}] ${v}`);
} finally {
  try { child.kill('SIGTERM'); } catch {}
  await new Promise((r) => setTimeout(r, 200));
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
