// Sicherheits-/Korrektheits-Regression Aufgabe 611d — Ein Nest (Speicher-Gerät)
// wird NIE Konto-Anker und bootstrappt NIE ein Konto.
//
// Vorgeschichte (611a/611c): Das Nest koppelte über das ganz normale
// /identity/link OHNE Speicher-Kennzeichen; den Speicher-Modus setzte erst ein
// ZWEITER Aufruf danach. Im Moment der Primär-Entscheidung wusste der Server
// also nicht, dass es ein Nest ist — war der Hash auf dem Server noch anker-los,
// wurde das NEST das „erste Gerät" und damit is_primary=1, eudi_verified=1, eine
// eigene Konto-AL-ID. Aras' Windows koppelte danach an genau dieses Nest-Konto.
//
// Fix (611d): /identity/link nimmt role:'storage'. Damit wird das Nest hart
// nicht-primär, bekommt KEINE Personen-AL-ID, kein eudi_verified, und der
// Speicher-Modus ist im SELBEN Aufruf gesetzt. Außerdem darf ein Nest sich nur an
// einen Hash hängen, der SCHON ein primäres Personen-Gerät hat — sonst 409.
//
// Geprüft:
//   1. role:'storage' an einen Hash OHNE primäres Personen-Gerät → 409
//      storage_requires_primary_person (Nest bootstrappt nie ein Konto).
//   2. Ein Personen-Gerät koppelt zuerst → is_primary=1, eigene AL-ID.
//   3. Danach role:'storage' an denselben Hash → 200, aber is_primary=0,
//      eudi_verified=0, cloud_device_mode='storage', KEINE AL-ID (al_id=null),
//      KEINE Zeile in al_id_registry. Das Personen-Gerät bleibt einziger Primär.
//
// Lauf: node signaling-server/nest-storage-role.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import Database from 'better-sqlite3';
import { makeIdentity, signIdentityLink, signIdentityUnlink } from './test-child-identity.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = '/tmp/aregoland-nest-storage-role-smoke.db';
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
async function post(path, body) {
  const r = await fetch(`${BASE}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}

let failed = false;
try {
  await waitForReady();
  console.log('server ready');

  const EUDI = 'eudi-hash-611d-storage-test';

  // ── 1) Speicher-Gerät an einen anker-losen Hash → 409 (kein Bootstrap). ──────
  const lonelyNest = await makeIdentity();
  const r1 = await post('/identity/link', await signIdentityLink(lonelyNest, EUDI, { role: 'storage', device_name: 'Nest (AregoCloud)' }));
  assertEq(r1.status, 409, '1 Nest ohne Personen-Anker abgewiesen (Status)');
  assertEq(r1.json?.error, 'storage_requires_primary_person', '1 Fehlercode storage_requires_primary_person');

  // ── 2) Personen-Gerät koppelt zuerst → primär, eigene AL-ID. ────────────────
  const person = await makeIdentity();
  const r2 = await post('/identity/link', await signIdentityLink(person, EUDI, { device_name: 'Handy' }));
  assertEq(r2.status, 200, '2 Personen-Gerät akzeptiert (Status)');
  assertEq(typeof r2.json?.al_id === 'string' && r2.json.al_id.startsWith('AL-'), true, '2 Personen-Gerät bekommt AL-ID');

  // ── 3) Nest koppelt jetzt als Speicher-Gerät → 200, aber nie primär/Person. ──
  const nest = await makeIdentity();
  const r3 = await post('/identity/link', await signIdentityLink(nest, EUDI, { role: 'storage', device_name: 'Nest (AregoCloud)' }));
  assertEq(r3.status, 200, '3 Nest als Speicher-Gerät akzeptiert (Status)');
  assertEq(r3.json?.al_id, null, '3 Nest bekommt KEINE AL-ID');

  const sdb = new Database(TEST_DB);
  sdb.pragma('journal_mode = WAL');
  const nestRow = sdb.prepare(
    `SELECT is_primary, eudi_verified, cloud_device_mode, is_storage_device FROM eudi_identity_link WHERE eudi_hash = ? AND device_id = ?`
  ).get(EUDI, nest.id);
  assertEq(nestRow?.is_primary, 0, '3 Nest is_primary=0');
  assertEq(nestRow?.eudi_verified, 0, '3 Nest eudi_verified=0');
  assertEq(nestRow?.cloud_device_mode, 'storage', '3 Nest cloud_device_mode=storage (im selben Aufruf)');
  assertEq(nestRow?.is_storage_device, 1, '3 Nest is_storage_device=1 (eindeutiger Nest-Marker)');

  const nestAlId = sdb.prepare(`SELECT al_id FROM al_id_registry WHERE device_id = ?`).get(nest.id);
  assertEq(nestAlId, undefined, '3 Nest hat KEINE Zeile in al_id_registry');

  const primaryCount = sdb.prepare(
    `SELECT COUNT(*) AS n FROM eudi_identity_link WHERE eudi_hash = ? AND is_primary = 1 AND is_separated = 0`
  ).get(EUDI);
  assertEq(primaryCount?.n, 1, '3 genau ein Primär unter dem Hash (das Personen-Gerät)');
  const primaryDevice = sdb.prepare(
    `SELECT device_id FROM eudi_identity_link WHERE eudi_hash = ? AND is_primary = 1 AND is_separated = 0`
  ).get(EUDI);
  assertEq(primaryDevice?.device_id, person.id, '3 Primär ist das Personen-Gerät, nicht das Nest');
  sdb.close();

  // ── 4) /identity/set-primary kann das Nest NIE zum Anker machen. ─────────────
  const r4 = await post('/identity/set-primary', { eudi_hash: EUDI, device_id: person.id, target_device_id: nest.id });
  assertEq(r4.status, 400, '4 set-primary auf Nest abgewiesen (Status)');
  assertEq(r4.json?.error, 'cannot_set_storage_as_primary', '4 Fehlercode cannot_set_storage_as_primary');

  // ── 5) Auto-Promote nach Unlink befördert das Nest NICHT zum Anker. ──────────
  // Personen-Gerät (Primär) entfernen → es bleibt nur das Nest. Das Konto bleibt
  // ohne Primär, statt das Nest zu befördern.
  const unlinkBody = await signIdentityUnlink(person, EUDI, person.id);
  const r5 = await post('/identity/unlink', unlinkBody);
  assertEq(r5.status, 200, '5 Personen-Gerät entfernt (Status)');

  const sdb2 = new Database(TEST_DB);
  sdb2.pragma('journal_mode = WAL');
  const nestAfter = sdb2.prepare(
    `SELECT is_primary FROM eudi_identity_link WHERE eudi_hash = ? AND device_id = ?`
  ).get(EUDI, nest.id);
  assertEq(nestAfter?.is_primary, 0, '5 Nest NICHT zum Primär befördert');
  const primaryAfter = sdb2.prepare(
    `SELECT COUNT(*) AS n FROM eudi_identity_link WHERE eudi_hash = ? AND is_primary = 1 AND is_separated = 0`
  ).get(EUDI);
  assertEq(primaryAfter?.n, 0, '5 Konto ohne Primär (gültiger Zustand) statt Nest-Promote');
  sdb2.close();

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
