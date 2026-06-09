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
//   1. Verbindung MIT gültiger Signatur (`<id>auth<ts>`) → auth_ok enthält
//      is_child, guardians, linked_children (inkl. Kind C), family_contacts.
//   2. Verbindung OHNE Signatur → auth_ok enthält die sensiblen Felder NICHT,
//      aber weiterhin die unsensiblen (fsk_stufe, nickname_self_edit, statuses).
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
import { WebSocket } from 'ws';
import Database from 'better-sqlite3';
import { makeChildIdentity, makeIdentity, signChildLink, signWsAuth } from './test-child-identity.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = '/tmp/aregoland-ws-auth-leak-smoke.db';
const TEST_PORT = '33891';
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
child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try { const r = await fetch(`${BASE}/api/health`); if (r.ok) return; } catch {}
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
async function wsAuth(id, extra = {}) {
  const ws = new WebSocket(WS_URL);
  await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
  const authOk = await new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), 1500);
    ws.on('message', (raw) => {
      let m; try { m = JSON.parse(raw.toString()); } catch { return; }
      if (m.type === 'auth_ok') { clearTimeout(timer); resolve(m); }
    });
    ws.send(JSON.stringify({ type: 'auth', deviceId: id, fsk_stufe: 18, ...extra }));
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
  const link = await post('/child-link', await signChildLink(childIdent, B.id));
  assertEq(link.status, 200, 'child-link status');

  // 1. MIT gültiger Signatur → sensible Felder vorhanden.
  console.log('--- B verbindet MIT Eigentümer-Nachweis ---');
  const signed = await wsAuth(B.id, { publicKeyJwk: B.jwk, ...(await signWsAuth(B)) });
  assertTrue(signed, 'auth_ok empfangen (signiert)');
  assertEq(signed.is_child, false, 'B (Verwalter) is_child=false');
  assertTrue(Array.isArray(signed.linked_children), 'signiert: linked_children ist Array');
  assertTrue(signed.linked_children.some((k) => k.child_id === C), 'signiert: C in linked_children');
  assertTrue(typeof signed.fsk_stufe === 'number', 'signiert: fsk_stufe vorhanden (unsensibel)');

  // 2. OHNE Signatur → KEINE sensiblen Felder, unsensible bleiben.
  console.log('--- Angreifer verbindet OHNE Nachweis ---');
  const leak = await wsAuth(B.id);
  assertTrue(leak, 'auth_ok empfangen (unsigniert)');
  assertEq(leak.is_child, undefined, 'unsigniert: KEIN is_child');
  assertEq(leak.guardians, undefined, 'unsigniert: KEINE guardians');
  assertEq(leak.linked_children, undefined, 'unsigniert: KEINE linked_children (287)');
  assertEq(leak.family_contacts, undefined, 'unsigniert: KEINE family_contacts');
  assertTrue(typeof leak.fsk_stufe === 'number', 'unsigniert: fsk_stufe bleibt (unsensibel)');

  // 3. Signatur mit FREMDEM Schlüssel, OHNE publicKeyJwk → wird gegen B's
  //    Verzeichnis-Schlüssel geprüft, passt nicht → kein Nachweis. (Ohne Key
  //    greift die Klon-Erkennung nicht, der Handshake bleibt offen — genau der
  //    Pfad aus dem Befund: ID ohne publicKeyJwk verbinden.)
  console.log('--- Angreifer verbindet mit FREMDER Signatur, ohne Key ---');
  const attacker = await makeIdentity();
  const attackerProof = await signWsAuth(attacker); // Signatur über attacker.id, nicht B.id
  const forged = await wsAuth(B.id, { signature: attackerProof.signature, timestamp: attackerProof.timestamp });
  assertTrue(forged, 'auth_ok empfangen (gefälscht)');
  assertEq(forged.linked_children, undefined, 'fremde Signatur: KEINE linked_children');
  assertEq(forged.is_child, undefined, 'fremde Signatur: KEIN is_child');

  // 4. Kind C selbst (selbst-zertifizierende ID, NICHT im Verzeichnis) weist sich
  //    über den mitgelieferten Public-Key aus (deriveDeviceIdFromJwk-Pfad) und
  //    sieht seinen eigenen is_child=true.
  console.log('--- Kind C verbindet MIT eigenem Schlüssel ---');
  const childAuth = await wsAuth(C, { publicKeyJwk: childIdent.jwk, ...(await signWsAuth(childIdent)) });
  assertTrue(childAuth, 'auth_ok empfangen (Kind)');
  assertEq(childAuth.is_child, true, 'Kind signiert: is_child=true (Selbst-Zertifizierung)');
  assertTrue(Array.isArray(childAuth.guardians) && childAuth.guardians.includes(B.id),
    'Kind signiert: B in guardians');

  // ── 288: SCHREIB-Seite — Anker-Schlüssel nur mit Eigentümer-Nachweis ───────
  // 374 (Punkt 2/3): Den verankerten Schlüssel (identity_key_anchors, 283) liefert
  // KEIN Endpunkt mehr aus — das Verzeichnis hält nur Name + ID, der frühere
  // /directory/public-key ist entfernt. Den Anker lesen wir daher direkt aus der
  // Test-DB (oder null, wenn keiner gesetzt ist).
  function getDirKey(id) {
    const sdb = new Database(TEST_DB);
    try {
      const row = sdb.prepare(
        `SELECT public_key_jwk FROM identity_key_anchors WHERE device_id = ?`,
      ).get(id);
      return row?.public_key_jwk ? JSON.parse(row.public_key_jwk) : null;
    } catch {
      return null;
    } finally {
      sdb.close();
    }
  }

  // T = frische Ziel-ID, noch ohne Verzeichnis-Eintrag. Der Angreifer kennt nur
  // die ID (öffentlich geteilt), nicht den privaten Schlüssel.
  const T = await makeIdentity();
  const attacker2 = await makeIdentity();

  console.log('--- Angreifer planzt Anker-Key für FRISCHE ID, OHNE Signatur ---');
  await wsAuth(T.id, { publicKeyJwk: attacker2.jwk }); // kein signature/timestamp
  assertEq(await getDirKey(T.id), null, '288: unsigniert setzt KEINEN Anker-Key');

  console.log('--- Angreifer planzt mit FREMDEM Key + FREMDER Signatur ---');
  // attacker2 signiert korrekt — aber für die eigene ID; derived(Key)=attacker2.id≠T.
  await wsAuth(T.id, { publicKeyJwk: attacker2.jwk, ...(await signWsAuth(attacker2)) });
  assertEq(await getDirKey(T.id), null, '288: fremder Key+Signatur setzt KEINEN Anker-Key');

  console.log('--- Echter Inhaber von T verbindet signiert (Erst-Registrierung) ---');
  const legit = await wsAuth(T.id, { publicKeyJwk: T.jwk, ...(await signWsAuth(T)) });
  assertTrue(legit, '288: auth_ok für echten Inhaber');
  const planted = await getDirKey(T.id);
  assertTrue(planted && planted.x === T.jwk.x && planted.y === T.jwk.y,
    '288: signierter Inhaber etabliert seinen eigenen Anker-Key');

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
