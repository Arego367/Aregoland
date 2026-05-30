// Regression Aufgabe 316e — Kollisionsprüfung beim Anlegen einer Aregoland-ID.
//
// Die Aregoland-ID ist nur ein 48-Bit-Fingerabdruck des Public-Keys
// (Geburtstagsparadoxon, Befund Audit 98/3.1). Ohne Prüfung beim Anlegen
// könnten zwei Nutzer dieselbe ID tragen. Der Client würfelt lokal eine ID und
// fragt `GET /identity/id-taken?aregoland_id=…`; bei `{taken:true}` erzeugt er
// ein neues Schlüsselpaar. Diese Smoke prüft die Server-Seite des Endpoints.
//
// Geprüft:
//   1. Unbekannte ID → { taken: false }.
//   2. ID mit Anker (identity_key_anchors) → { taken: true }.
//   3. ID mit Konto (user_auth) → { taken: true }.
//   4. ID im Verzeichnis (user_directory) → { taken: true }.
//   5. Tombstonete/gelöschte ID (deleted_aregoland_ids) → { taken: true }.
//   6. Fehlender aregoland_id-Parameter → 400.
//
// Lauf: node signaling-server/id-collision-check.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import Database from 'better-sqlite3';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = '/tmp/aregoland-id-collision-smoke.db';
const TEST_PORT = '33891';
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
async function idTaken(id) {
  const r = await fetch(`${BASE}/identity/id-taken?aregoland_id=${encodeURIComponent(id)}`);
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

  // ── 2) Anker → vergeben. ─────────────────────────────────────────────────────
  const anchored = 'AC-AAAA-11111111';
  sdb.prepare(
    `INSERT INTO identity_key_anchors (aregoland_id, public_key_jwk, created_at) VALUES (?, ?, ?)`
  ).run(anchored, JSON.stringify({ kty: 'EC', crv: 'P-256', x: 'a', y: 'b' }), now);
  assertEq((await idTaken(anchored)).json?.taken, true, '2 verankerte ID vergeben');

  // ── 3) Konto (user_auth) → vergeben. ─────────────────────────────────────────
  const account = 'AC-BBBB-22222222';
  sdb.prepare(
    `INSERT INTO user_auth (aregoland_id, fsk_stufe, letzter_heartbeat) VALUES (?, 0, ?)`
  ).run(account, now);
  assertEq((await idTaken(account)).json?.taken, true, '3 Konto-ID vergeben');

  // ── 4) Verzeichnis (user_directory) → vergeben. ──────────────────────────────
  const directory = 'AC-CCCC-33333333';
  sdb.prepare(
    `INSERT INTO user_directory (aregoland_id, updated_at) VALUES (?, ?)`
  ).run(directory, now);
  assertEq((await idTaken(directory)).json?.taken, true, '4 Verzeichnis-ID vergeben');

  // ── 5) Tombstonete ID → vergeben. ────────────────────────────────────────────
  const tombstoned = 'AC-DDDD-44444444';
  sdb.prepare(
    `INSERT INTO deleted_aregoland_ids (aregoland_id, deleted_at) VALUES (?, ?)`
  ).run(tombstoned, now);
  assertEq((await idTaken(tombstoned)).json?.taken, true, '5 tombstonete ID vergeben');

  // ── 6) Fehlender Parameter → 400. ────────────────────────────────────────────
  const bad = await fetch(`${BASE}/identity/id-taken`);
  assertEq(bad.status, 400, '6 fehlender aregoland_id → 400');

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
