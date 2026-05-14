// Smoke-Test für Aufgabe 1137c (Auto-Cleanup-Cron 14/90).
//
// Importiert den echten Server in einem Test-DB-Pfad + Random-Port, seedet
// User-Rows mit künstlichen Heartbeats, ruft runAutoCleanup1137c, prüft den
// Endzustand: Tag-14 → Abo expired, Tag-90 → ID gelöscht + Tombstone, EUDI-
// Gruppen → Schutz/Cleanup auf Gruppen-Ebene. Lauf: `node signaling-server/auto-cleanup.smoke.mjs`.

import { unlinkSync, existsSync } from 'fs';

const TEST_DB = '/tmp/aregoland-cleanup-smoke.db';
for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

process.env.DB_PATH = TEST_DB;
process.env.PORT = '0';

const { runAutoCleanup1137c } = await import('./server.js');
const { openDb } = await import('./db.js');

const db = openDb(TEST_DB);

const now = Date.now();
const iso = (ms) => new Date(now - ms).toISOString();
const D = 24 * 60 * 60 * 1000;

const seedRow = (id, hb, abo = 'active', eudiHash = null) => {
  db.run(
    `INSERT INTO user_auth (aregoland_id, abo_status, fsk_stufe, letzter_heartbeat, eudi_hash)
     VALUES (?, ?, 18, ?, ?)`,
    [id, abo, hb, eudiHash]
  );
};

// Szenario A: Single-ID ohne EUDI, 5 Tage alt — bleibt unangetastet
seedRow('AC-SOLO-FRESH', iso(5 * D));

// Szenario B: Single-ID ohne EUDI, 20 Tage alt — Tag-14-Cancel
seedRow('AC-SOLO-T14', iso(20 * D));

// Szenario C: Single-ID ohne EUDI, 95 Tage alt — Tag-90-Löschung
seedRow('AC-SOLO-T90', iso(95 * D));

// Szenario D: EUDI-Gruppe, eine ID 100 Tage alt + eine 3 Tage alt
// → Gruppen-Max = 3 Tage → Schutz greift, beide bleiben aktiv
const eudiD = 'a'.repeat(64);
seedRow('AC-EUDI-FRESH-A', iso(100 * D), 'active', eudiD);
seedRow('AC-EUDI-FRESH-B', iso(3 * D), 'active', eudiD);

// Szenario E: EUDI-Gruppe, beide 20–22 Tage alt
// → Gruppen-Max = 20 Tage → Tag-14, kein Tag-90 → beide Abos auf 'expired'
const eudiE = 'b'.repeat(64);
seedRow('AC-EUDI-T14-A', iso(22 * D), 'active', eudiE);
seedRow('AC-EUDI-T14-B', iso(20 * D), 'active', eudiE);

// Szenario F: EUDI-Gruppe, beide > 90 Tage alt
// → Gruppen-Max = 95 Tage → beide gelöscht
const eudiF = 'c'.repeat(64);
seedRow('AC-EUDI-T90-A', iso(100 * D), 'active', eudiF);
seedRow('AC-EUDI-T90-B', iso(95 * D), 'active', eudiF);

console.log('--- Vor dem Cron-Run ---');
const before = db.exec(
  `SELECT aregoland_id, abo_status, eudi_hash, letzter_heartbeat
   FROM user_auth ORDER BY aregoland_id`
);
console.table(before[0]?.values || []);

const result = await runAutoCleanup1137c();
console.log('--- runAutoCleanup1137c result ---', result);

const after = db.exec(`SELECT aregoland_id, abo_status FROM user_auth ORDER BY aregoland_id`);
const survivors = new Map((after[0]?.values || []).map(([id, abo]) => [id, abo]));
console.log('--- Nach dem Cron-Run ---');
console.table(Array.from(survivors.entries()));

const tombs = db.exec(`SELECT aregoland_id FROM deleted_aregoland_ids ORDER BY aregoland_id`);
const tombSet = new Set((tombs[0]?.values || []).map((r) => r[0]));

let failed = 0;
const expect = (cond, label) => {
  console.log(`${cond ? '✓' : '✗'} ${label}`);
  if (!cond) failed += 1;
};

expect(survivors.get('AC-SOLO-FRESH') === 'active', 'AC-SOLO-FRESH: lebt + Abo aktiv');
expect(survivors.get('AC-SOLO-T14') === 'expired', 'AC-SOLO-T14: lebt + Abo expired (T14-Cancel)');
expect(!survivors.has('AC-SOLO-T90'), 'AC-SOLO-T90: gelöscht (T90)');
expect(survivors.get('AC-EUDI-FRESH-A') === 'active', 'AC-EUDI-FRESH-A: durch Gruppen-Heartbeat geschützt');
expect(survivors.get('AC-EUDI-FRESH-B') === 'active', 'AC-EUDI-FRESH-B: aktiv');
expect(survivors.get('AC-EUDI-T14-A') === 'expired', 'AC-EUDI-T14-A: Gruppen-T14 → expired');
expect(survivors.get('AC-EUDI-T14-B') === 'expired', 'AC-EUDI-T14-B: Gruppen-T14 → expired');
expect(!survivors.has('AC-EUDI-T90-A'), 'AC-EUDI-T90-A: Gruppen-T90 → gelöscht');
expect(!survivors.has('AC-EUDI-T90-B'), 'AC-EUDI-T90-B: Gruppen-T90 → gelöscht');
expect(tombSet.has('AC-SOLO-T90'), 'AC-SOLO-T90: Tombstone gesetzt');
expect(tombSet.has('AC-EUDI-T90-A'), 'AC-EUDI-T90-A: Tombstone gesetzt');
expect(tombSet.has('AC-EUDI-T90-B'), 'AC-EUDI-T90-B: Tombstone gesetzt');

const result2 = await runAutoCleanup1137c();
expect(result2.cancelled === 0, 'zweiter Run: kein erneutes Abo-Cancel (Idempotenz)');
expect(result2.deleted === 0, 'zweiter Run: keine erneute Löschung (Idempotenz)');

db.close();
console.log(failed === 0 ? '\nAlle Smoke-Asserts grün.' : `\n${failed} Smoke-Assert(s) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
