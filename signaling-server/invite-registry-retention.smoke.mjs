// Smoke-Test 1150 — Wann eine Einladungscode-Zeile weggeräumt wird.
//
// Hintergrund: Bis 1150 löschte `runMaintenanceTick` die Zeile, sobald der
// Aussteller 3 Tage lang keinen Heartbeat geschickt hatte — dieselbe Frist, die
// den Code auch unsichtbar macht. Solange der Heartbeat ungeprüft durchging,
// war das folgenlos. Seit er einen Eigentümer-Nachweis verlangt (1137), trifft
// es echte Nutzer: eine Hülle, die ihr OTA-Bundle noch nicht gezogen hat,
// bekommt 401 und schweigt — und nach drei Tagen waren die ausgestellten Codes
// nicht nur unsichtbar, sondern weg. Verteilte QR-Codes und Teilen-Links liefen
// für immer ins Leere, ohne dass der Aussteller etwas davon merkte.
//
// Jetzt sind es ZWEI Fristen mit verschiedenen Aufgaben:
//   * Unsichtbar nach 3 Tagen ohne Heartbeat — der Riegel aus 1130a, steckt in
//     der Nachschlage-Abfrage von `GET /invite/:code`. Unverändert.
//   * Gelöscht erst, wenn der Code ohnehin abgelaufen wäre. Dazwischen liegt
//     genau die Laufzeit, die der Aussteller selbst gewählt hat (R6 misst an
//     der Notwendigkeit, nicht an einer Zahl).
//
// Die stehenbleibende Zeile ist zugleich der Schutz gegen eine Übernahme:
// solange sie da ist, ist der Kurzcode belegt (409 für jeden anderen). Wäre sie
// weg, könnte ein Fremder denselben Code für SEIN Haus registrieren, und der
// schon verteilte QR-Code zeigte danach dorthin — Prüfung Ü hält das fest.
//
// Prüft (alle gegen den echten `runMaintenanceTick`, nicht gegen eine Kopie
// seiner SQL-Anweisungen):
//   A1. Code mit gültiger Laufzeit, 14 Tage kein Heartbeat → Tick löscht NICHT.
//   A2. …er ist in der Zwischenzeit unsichtbar (der Riegel aus 1130a wirkt).
//   A3. DER PRÜFSTEIN: Aussteller kommt zurück, ein Heartbeat — Code wirkt wieder.
//   B1. Code, dessen Laufzeit abgelaufen ist → Tick löscht.
//   C1. Code ohne Ablaufdatum, älter als 1 Jahr → Tick löscht (Deckel).
//   C2. Code ohne Ablaufdatum, jünger als 1 Jahr → bleibt.
//   Ü1. Solange die Zeile steht, kann ein Fremder den Kurzcode nicht übernehmen.
//
// Lauf: node signaling-server/invite-registry-retention.smoke.mjs

import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import Database from 'better-sqlite3';
import { makeIdentity, online, signInviteCreate, signInviteHeartbeat } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('invite-retention.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

// VOR dem Server-Start: die Hand-Stufe wird beim Start gelesen, und ohne die
// Stufe für `space:create` käme der Aussteller am Alters-Riegel nicht vorbei.
const founderIdent = await makeIdentity();
const strangerIdent = await makeIdentity();

process.env.DB_PATH = TEST_DB;
process.env.PORT = TEST_PORT;
process.env.NODE_ENV = 'test';
process.env.S3_BUCKET = '';
process.env.AREGOLAND_ACCOUNT_FSK = JSON.stringify({
  [founderIdent.id]: 18, [strangerIdent.id]: 18,
});

// In-Process laden, damit `runMaintenanceTick` echt aufgerufen werden kann
// (gleiche Bauform wie auto-cleanup.smoke.mjs mit runAutoCleanup1137c).
const { runMaintenanceTick } = await import(resolve(__dirname, 'server.js'));

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not ready');
}

function assertEq(a, e, label) {
  if (a !== e) throw new Error(`FAIL ${label}: expected ${JSON.stringify(e)}, got ${JSON.stringify(a)}`);
  console.log(`  ok: ${label} = ${JSON.stringify(a)}`);
}

const JSON_H = { 'Content-Type': 'application/json' };
const TAG = 24 * 60 * 60 * 1000;

async function postInvite(body) {
  const r = await fetch(`${BASE}/invite`, { method: 'POST', headers: JSON_H, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null) };
}
// 2945t: the lookup needs a proven session (the FSK gate must know who asks);
// the stranger (FSK 18, not the founder) looks up, as a redeemer would.
let lookupToken = null;
async function getInviteStatus(code) {
  const r = await fetch(`${BASE}/invite/${encodeURIComponent(code)}`, {
    headers: lookupToken ? { 'x-session-token': lookupToken } : {},
  });
  return r.status;
}
async function postHeartbeat(body) {
  const r = await fetch(`${BASE}/invite/heartbeat`, { method: 'POST', headers: JSON_H, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null) };
}

let db = null;
let founderSocket = null;
let strangerSocket = null;
let failed = false;
try {
  await waitForReady();
  console.log('server gestartet');
  // Beide anmelden — die Hand-Stufe wandert erst dabei in die Konto-Zeile
  // (1130a). Ohne das läse der Alters-Riegel für den Fremden eine 0, und
  // Prüfung Ü käme mit 403 zurück, bevor der Kollisions-Schutz überhaupt dran ist.
  founderSocket = await online(TEST_PORT, founderIdent);
  strangerSocket = await online(TEST_PORT, strangerIdent, { onAuthOk: (m) => { lookupToken = m.session_token ?? null; } });
  if (!lookupToken) throw new Error('kein session_token aus auth_ok — Testaufbau kaputt');

  db = new Database(TEST_DB);
  db.pragma('busy_timeout = 5000');
  const exists = (code) =>
    db.prepare(`SELECT COUNT(*) AS n FROM invite_registry WHERE short_code = ?`).get(code).n === 1;
  // Zeilen direkt setzen: nur so lassen sich Alter und Laufzeit stellen, ohne
  // den Test tagelang laufen zu lassen. Der geprüfte Teil — was der Tick damit
  // macht — bleibt echt.
  const setzeZeile = (code, { alterTage, heartbeatVorTagen, laufzeitTage }) => {
    db.prepare(
      `INSERT INTO invite_registry (short_code, space_id, space_name, role, founder_id, founder_name, created_at, last_heartbeat, expires_at, single_use, sealed, join_identity)
       VALUES (?, 'space-retention', '', 'member', ?, '', ?, ?, ?, 0, NULL, 'displayName')`
    ).run(
      code, founderIdent.id,
      new Date(Date.now() - alterTage * TAG).toISOString(),
      new Date(Date.now() - heartbeatVorTagen * TAG).toISOString(),
      laufzeitTage === null ? null : new Date(Date.now() + laufzeitTage * TAG).toISOString(),
    );
  };

  // ── (A) Der Aussteller schweigt, sein Code läuft aber noch ────────────────
  console.log('\nA — schweigende Hülle, Code noch gültig');

  // 14 Tage kein Heartbeat (Hülle ohne OTA-Bundle), Laufzeit noch 30 Tage.
  setzeZeile('AAAAAA', { alterTage: 20, heartbeatVorTagen: 14, laufzeitTage: 30 });
  runMaintenanceTick();
  assertEq(exists('AAAAAA'), true, 'A1 Tick löscht die Zeile NICHT');
  assertEq(await getInviteStatus('AAAAAA'), 404, 'A2 unsichtbar (Riegel 1130a wirkt weiter)');

  // DER PRÜFSTEIN: zwei Wochen weg, App aktualisiert, ein Heartbeat.
  const hb = await postHeartbeat(await signInviteHeartbeat(founderIdent));
  assertEq(hb.status, 200, 'A3 Heartbeat nach der Rückkehr → 200');
  assertEq(await getInviteStatus('AAAAAA'), 200, 'A3 verteilte QR-Codes wirken WIEDER');

  // ── (B) Der Code selbst ist abgelaufen ────────────────────────────────────
  console.log('\nB — abgelaufener Code');

  setzeZeile('BBBBBB', { alterTage: 40, heartbeatVorTagen: 0, laufzeitTage: -1 });
  runMaintenanceTick();
  assertEq(exists('BBBBBB'), false, 'B1 abgelaufener Code wird gelöscht');

  // ── (C) Codes ohne Ablaufdatum — der 1-Jahres-Deckel ──────────────────────
  //
  // Der Client schickt `expiresAt = null`, sobald die gewählte Laufzeit 1 Jahr
  // erreicht („unbegrenzt" im Panel). Ohne Deckel bliebe die Zeile ewig; 1 Jahr
  // ist dieselbe Frist, nach der ein ruhendes Konto MIT EUDI-Hash gelöscht wird.
  console.log('\nC — Codes ohne Ablaufdatum (Deckel 1 Jahr)');

  setzeZeile('CCCCCC', { alterTage: 366, heartbeatVorTagen: 0, laufzeitTage: null });
  setzeZeile('DDDDDD', { alterTage: 364, heartbeatVorTagen: 0, laufzeitTage: null });
  runMaintenanceTick();
  assertEq(exists('CCCCCC'), false, 'C1 älter als 1 Jahr → gelöscht');
  assertEq(exists('DDDDDD'), true, 'C2 jünger als 1 Jahr → bleibt');

  // ── (Ü) Die stehende Zeile schützt vor Übernahme ──────────────────────────
  //
  // Der Grund, warum der Bestand hier liegt und nicht auf dem Gerät: solange die
  // Zeile steht, ist der Kurzcode belegt. Wäre sie weg, könnte ein Fremder ihn
  // für SEIN Haus registrieren — der verteilte QR-Code zeigte dann dorthin, und
  // ein zurückkehrendes Gerät bekäme seinen eigenen Code nicht wieder.
  console.log('\nÜ — Übernahme-Schutz');

  const uebernahme = await postInvite(
    await signInviteCreate(strangerIdent, 'haus-des-fremden', { code: 'AAAAAA' })
  );
  assertEq(uebernahme.status, 409, 'Ü1 Fremder kann den belegten Kurzcode nicht übernehmen');
  const nachUebernahme = await fetch(`${BASE}/invite/AAAAAA`, { headers: { 'x-session-token': lookupToken } }).then((r) => r.json());
  assertEq(nachUebernahme.spaceId, 'space-retention', 'Ü1 der Code zeigt weiter auf das richtige Haus');

  console.log('\nPASS: Gelöscht wird am Ablauf des Codes, nicht am Schweigen des Ausstellers — wer zurückkommt, dessen Codes wirken wieder.');
} catch (err) {
  failed = true;
  console.error('\n' + err.message);
} finally {
  try { db?.close(); } catch {}
  try { founderSocket?.close(); } catch {}
  try { strangerSocket?.close(); } catch {}
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
