// Regression Aufgabe 316e — Kollisionsprüfung beim Anlegen einer Aregoland-ID.
//
// Die Aregoland-ID ist nur ein 48-Bit-Fingerabdruck des Public-Keys
// (Geburtstagsparadoxon, Befund Audit 98/3.1). Ohne Prüfung beim Anlegen
// könnten zwei Nutzer dieselbe ID tragen. Der Client würfelt lokal eine ID und
// fragt `GET /identity/id-taken?device_id=…`; bei `{taken:true}` erzeugt er
// ein neues Schlüsselpaar. Diese Smoke prüft die Server-Seite des Endpoints.
//
// Geprüft:
//   1. Unbekannte ID → { taken: false }.
//   2. ID mit Konto (user_auth) → { taken: true }.
//   3. Das Personen-Verzeichnis ist keine Quelle mehr: es ist entfallen (2952jl),
//      und seine Tabelle `user_directory` wird beim Start gelöscht.
//   4. Tombstonete/gelöschte ID (deleted_device_ids) → { taken: true }.
//   5. Fehlender device_id-Parameter → 400.
//
// Aufgabe 374: Der frühere Schlüssel-Anker (identity_key_anchors) ist als Quelle
// entfallen — der Server hält keinen Krypto-Schlüssel mehr. user_auth deckt jede je
// registrierte Identität ab, daher bleibt die Kollisionsprüfung vollständig.
//
// Lauf: node signaling-server/id-collision-check.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import Database from 'better-sqlite3';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('id-collision-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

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
async function idTaken(id) {
  const r = await fetch(`${BASE}/identity/id-taken?device_id=${encodeURIComponent(id)}`);
  return { status: r.status, json: await r.json().catch(() => null) };
}
function openSeedDb() {
  const sdb = new Database(TEST_DB);
  sdb.pragma('journal_mode = WAL');
  return sdb;
}

let failed = false;
try {
  await waitForReady();
  console.log('server ready');
  const sdb = openSeedDb();
  const now = new Date().toISOString();

  // ── 1) Unbekannte ID → frei. ────────────────────────────────────────────────
  const fresh = await idTaken('AC-0000-DEADBEEF');
  assertEq(fresh.status, 200, '1 unbekannte ID Status 200');
  assertEq(fresh.json?.taken, false, '1 unbekannte ID nicht vergeben');

  // ── 2) Konto (user_auth) → vergeben. ─────────────────────────────────────────
  const account = 'AC-BBBB-22222222';
  sdb.prepare(
    `INSERT INTO user_auth (device_id, fsk_stufe, letzter_heartbeat) VALUES (?, 0, ?)`
  ).run(account, now);
  assertEq((await idTaken(account)).json?.taken, true, '2 Konto-ID vergeben');

  // ── 3) Verzeichnis entfallen: die Tabelle gibt es nicht mehr. ────────────────
  const directoryTable = sdb.prepare(
    `SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = 'user_directory'`
  ).get();
  assertEq(directoryTable.n, 0, '3 user_directory beim Start gelöscht');

  // ── 4) Tombstonete ID → vergeben. ────────────────────────────────────────────
  const tombstoned = 'AC-DDDD-44444444';
  sdb.prepare(
    `INSERT INTO deleted_device_ids (device_id, deleted_at) VALUES (?, ?)`
  ).run(tombstoned, now);
  assertEq((await idTaken(tombstoned)).json?.taken, true, '4 tombstonete ID vergeben');

  // ── 5) Fehlender Parameter → 400. ────────────────────────────────────────────
  const bad = await fetch(`${BASE}/identity/id-taken`);
  assertEq(bad.status, 400, '5 fehlender device_id → 400');

  sdb.close();
  console.log('\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.message || e));
  for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
} finally {
  child.kill('SIGKILL');
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
