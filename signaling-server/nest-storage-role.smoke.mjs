// Sicherheits-/Korrektheits-Regression Aufgabe 611d — Ein Nest (Speicher-Gerät)
// wird NIE Konto-Anker und bootstrappt NIE ein Konto.
//
// Vorgeschichte (611a/611c): Das Nest koppelte über das ganz normale
// /identity/link OHNE Speicher-Kennzeichen; den Speicher-Modus setzte erst ein
// ZWEITER Aufruf danach. War der Hash auf dem Server noch leer, wurde das NEST
// das „erste Gerät" und damit Konto-Anker mit eigener AL-ID. Aras' Windows
// koppelte danach an genau dieses Nest-Konto.
//
// Fix (611d) + 717 (Welle B): /identity/link nimmt role:'storage' — das Nest wird
// eindeutig als Speicher-Gerät markiert (is_storage_device=1), bekommt KEINE
// Personen-AL-ID, kein eudi_verified, und der Speicher-Modus ist im SELBEN Aufruf
// gesetzt. Es darf sich nur an einen Hash hängen, der SCHON ein Personen-Gerät
// hat — sonst 409. Die Primär-Rolle (is_primary) ist mit 717 GANZ abgeschafft;
// die Identität hängt am EUDI-Hash, nicht mehr an einem Anker-Gerät. Damit ist
// die 611-Fehlerklasse strukturell weg (es gibt keinen Anker mehr, den ein Nest
// übernehmen könnte).
//
// Geprüft:
//   1. role:'storage' an einen Hash OHNE Personen-Gerät → 409
//      storage_requires_person_device (Nest bootstrappt nie ein Konto).
//   2. Ein Personen-Gerät koppelt zuerst → eigene AL-ID, kein Speicher-Gerät.
//   3. Danach role:'storage' an denselben Hash → 200, aber is_storage_device=1,
//      eudi_verified=0, cloud_device_mode='storage', KEINE AL-ID (al_id=null),
//      KEINE Zeile in al_id_registry.
//   2b. (5670b) Ohne Gutschein eines Personen-Geräts des Kontos → 403
//      storage_proof_required; fremdes Konto, alt, für ein anderes Gerät oder
//      von einem Speicher-Gerät zählt nicht.
//   3b. (5675) Ein Speicher-Gerät nimmt sich SELBST aus dem Konto (ein Gast-
//      Platz bei seiner Löschung) → 200; ein anderes Gerät (Person oder Nest)
//      darf es nicht werfen → 403 device_not_verified.
//   4. Auto-Promote nach Unlink des Personen-Geräts befördert das Nest NICHT —
//      es bleibt Speicher-Gerät (kein eudi_verified, keine AL-ID).
//
// Lauf: node signaling-server/nest-storage-role.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import Database from 'better-sqlite3';
import { makeIdentity, signIdentityLink, signStorageLink, signStorageVoucher, signIdentityUnlink } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('nest-storage-role-smoke.db');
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
  assertEq(r1.status, 409, '1 Nest ohne Personen-Gerät abgewiesen (Status)');
  assertEq(r1.json?.error, 'storage_requires_person_device', '1 Fehlercode storage_requires_person_device');

  // ── 2) Personen-Gerät koppelt zuerst → eigene AL-ID, kein Speicher-Gerät. ────
  const person = await makeIdentity();
  const r2 = await post('/identity/link', await signIdentityLink(person, EUDI, { device_name: 'Handy' }));
  assertEq(r2.status, 200, '2 Personen-Gerät akzeptiert (Status)');
  assertEq(typeof r2.json?.al_id === 'string' && r2.json.al_id.startsWith('AL-'), true, '2 Personen-Gerät bekommt AL-ID');

  // ── 2b) 5670b: a new storage link needs a person device's voucher. ──────────
  // The hash alone (a guest place's host holds the guest's) adds no storage row.
  const bare = await makeIdentity();
  const r2a = await post('/identity/link', await signIdentityLink(bare, EUDI, { role: 'storage' }));
  assertEq(r2a.status, 403, '2b Nest ohne Gutschein abgewiesen (Status)');
  assertEq(r2a.json?.error, 'storage_proof_required', '2b Fehlercode storage_proof_required');
  const stranger = await makeIdentity();
  await post('/identity/link', await signIdentityLink(stranger, 'eudi-hash-5670b-other', { device_name: 'Fremd' }));
  assertEq((await post('/identity/link', await signStorageLink(bare, EUDI, stranger))).status, 403,
    '2b Gutschein eines Geräts aus einem anderen Konto zählt nicht');
  const stale = await signIdentityLink(bare, EUDI, {
    role: 'storage',
    storage_proof: await signStorageVoucher(person, bare.id, EUDI, { timestamp: new Date(Date.now() - 31 * 60 * 1000).toISOString() }),
  });
  assertEq((await post('/identity/link', stale)).status, 403, '2b Gutschein älter als 30 min zählt nicht');
  const forOther = await signIdentityLink(bare, EUDI, {
    role: 'storage', storage_proof: await signStorageVoucher(person, stranger.id, EUDI),
  });
  assertEq((await post('/identity/link', forOther)).status, 403, '2b Gutschein für ein anderes Gerät zählt nicht');
  const firstNest = await makeIdentity();
  assertEq((await post('/identity/link', await signStorageLink(firstNest, EUDI, person))).status, 200, '2b Nest mit Gutschein verknüpft');
  assertEq((await post('/identity/link', await signStorageLink(bare, EUDI, firstNest))).status, 403,
    '2b ein Speicher-Gerät bürgt nicht für ein weiteres');

  // ── 3) Nest koppelt jetzt als Speicher-Gerät → 200, aber nie primär/Person. ──
  const nest = await makeIdentity();
  const r3 = await post('/identity/link', await signStorageLink(nest, EUDI, person, { device_name: 'Nest (AregoCloud)' }));
  assertEq(r3.status, 200, '3 Nest als Speicher-Gerät akzeptiert (Status)');
  assertEq(r3.json?.al_id, null, '3 Nest bekommt KEINE AL-ID');

  const sdb = new Database(TEST_DB);
  sdb.pragma('journal_mode = WAL');
  const nestRow = sdb.prepare(
    `SELECT eudi_verified, cloud_device_mode, is_storage_device FROM eudi_identity_link WHERE eudi_hash = ? AND device_id = ?`
  ).get(EUDI, nest.id);
  assertEq(nestRow?.eudi_verified, 0, '3 Nest eudi_verified=0');
  assertEq(nestRow?.cloud_device_mode, 'storage', '3 Nest cloud_device_mode=storage (im selben Aufruf)');
  assertEq(nestRow?.is_storage_device, 1, '3 Nest is_storage_device=1 (eindeutiger Nest-Marker)');

  const nestAlId = sdb.prepare(`SELECT al_id FROM al_id_registry WHERE device_id = ?`).get(nest.id);
  assertEq(nestAlId, undefined, '3 Nest hat KEINE Zeile in al_id_registry');

  // 717: Keine Primär-Spalte mehr — das Personen-Gerät ist einfach kein
  // Speicher-Gerät, das Nest schon.
  const personRow = sdb.prepare(
    `SELECT is_storage_device FROM eudi_identity_link WHERE eudi_hash = ? AND device_id = ?`
  ).get(EUDI, person.id);
  assertEq(personRow?.is_storage_device, 0, '3 Personen-Gerät ist KEIN Speicher-Gerät');
  sdb.close();

  // ── 3b) 5675: a storage device takes only itself out. ─────────────────────
  const leaving = await makeIdentity();
  assertEq((await post('/identity/link', await signStorageLink(leaving, EUDI, person))).status, 200, '3b zweites Nest verknüpft');
  const throwPerson = await post('/identity/unlink', await signIdentityUnlink(leaving, EUDI, person.id));
  assertEq(throwPerson.status, 403, '3b Nest wirft kein Personen-Gerät hinaus');
  assertEq(throwPerson.json?.error, 'device_not_verified', '3b Fehlercode device_not_verified');
  assertEq((await post('/identity/unlink', await signIdentityUnlink(leaving, EUDI, nest.id))).status, 403,
    '3b Nest wirft kein anderes Nest hinaus');
  const selfLeave = await post('/identity/unlink', await signIdentityUnlink(leaving, EUDI, leaving.id));
  assertEq(selfLeave.status, 200, '3b Nest nimmt sich selbst heraus');
  const sdb3 = new Database(TEST_DB);
  const leftRow = sdb3.prepare(`SELECT 1 AS x FROM eudi_identity_link WHERE device_id = ?`).get(leaving.id);
  assertEq(leftRow, undefined, '3b seine Verknüpfung ist weg');
  const nestStill = sdb3.prepare(`SELECT 1 AS x FROM eudi_identity_link WHERE device_id = ?`).get(nest.id);
  assertEq(nestStill?.x, 1, '3b das andere Nest bleibt');
  sdb3.close();

  // ── 4) Auto-Promote nach Unlink befördert das Nest NICHT zum Personen-Gerät. ─
  // Personen-Gerät entfernen → es bleibt nur das Nest. Es bleibt Speicher-Gerät
  // (kein eudi_verified, keine AL-ID) — es gibt keinen Anker mehr zu übernehmen.
  const unlinkBody = await signIdentityUnlink(person, EUDI, person.id);
  const r5 = await post('/identity/unlink', unlinkBody);
  assertEq(r5.status, 200, '4 Personen-Gerät entfernt (Status)');

  const sdb2 = new Database(TEST_DB);
  sdb2.pragma('journal_mode = WAL');
  const nestAfter = sdb2.prepare(
    `SELECT eudi_verified, is_storage_device FROM eudi_identity_link WHERE eudi_hash = ? AND device_id = ?`
  ).get(EUDI, nest.id);
  assertEq(nestAfter?.is_storage_device, 1, '4 Nest bleibt Speicher-Gerät (nicht befördert)');
  assertEq(nestAfter?.eudi_verified, 0, '4 Nest bleibt eudi_verified=0');
  const nestAlAfter = sdb2.prepare(`SELECT al_id FROM al_id_registry WHERE device_id = ?`).get(nest.id);
  assertEq(nestAlAfter, undefined, '4 Nest bekommt weiter KEINE AL-ID');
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
