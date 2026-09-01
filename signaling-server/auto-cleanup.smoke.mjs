// Smoke-Test für Aufgabe 1212 (Auto-Cleanup-Cron 180d/365d).
//
// Importiert den echten Server in einem Test-DB-Pfad + Random-Port, seedet
// User-Rows mit künstlichen Heartbeats, ruft runAutoCleanup1137c, prüft den
// Endzustand: Tag-180 ohne EUDI → ID gelöscht, Tag-365 mit EUDI → ID gelöscht
// + Hash-Spur, EUDI-Gruppen → Gruppen-Schutz/Cleanup auf Gruppen-Ebene.
// Lauf: `node signaling-server/auto-cleanup.smoke.mjs`.

import { unlinkSync, existsSync } from 'fs';
import { smokeDbPath } from './test-db.mjs';

const TEST_DB = smokeDbPath('cleanup-smoke.db');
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

const seedRow = (id, hb, eudiHash = null) => {
  db.run(
    `INSERT INTO user_auth (device_id, fsk_stufe, letzter_heartbeat, eudi_hash)
     VALUES (?, 18, ?, ?)`,
    [id, hb, eudiHash]
  );
};

// Szenario A: Single-ID ohne EUDI, 5 Tage alt — bleibt unangetastet
seedRow('AC-SOLO-FRESH', iso(5 * D));

// Szenario B: Single-ID ohne EUDI, 100 Tage alt — noch nicht löschreif (< 180d)
seedRow('AC-SOLO-T100', iso(100 * D));

// Szenario C: Single-ID ohne EUDI, 200 Tage alt — 180d-Löschung
seedRow('AC-SOLO-T200', iso(200 * D));

// Szenario D: EUDI-Gruppe, eine ID 400 Tage alt + eine 3 Tage alt
// → Gruppen-Max = 3 Tage → Schutz greift, beide bleiben aktiv
const eudiD = 'a'.repeat(64);
seedRow('AC-EUDI-FRESH-A', iso(400 * D), eudiD);
seedRow('AC-EUDI-FRESH-B', iso(3 * D), eudiD);

// Szenario E: EUDI-Gruppe, beide 200 Tage alt (über 180d, aber unter 365d)
// → mit EUDI = 365d-Cutoff → bleiben am Leben
const eudiE = 'b'.repeat(64);
seedRow('AC-EUDI-T200-A', iso(200 * D), eudiE);
seedRow('AC-EUDI-T200-B', iso(210 * D), eudiE);

// Szenario F: EUDI-Gruppe, beide > 365 Tage alt → beide gelöscht + Hash-Spur
const eudiF = 'c'.repeat(64);
seedRow('AC-EUDI-T400-A', iso(400 * D), eudiF);
seedRow('AC-EUDI-T400-B', iso(380 * D), eudiF);

console.log('--- Vor dem Cron-Run ---');
const before = db.exec(
  `SELECT device_id, eudi_hash, letzter_heartbeat
   FROM user_auth ORDER BY device_id`
);
console.table(before[0]?.values || []);

const result = await runAutoCleanup1137c();
console.log('--- runAutoCleanup1137c result ---', result);

const after = db.exec(`SELECT device_id FROM user_auth ORDER BY device_id`);
const survivors = new Set((after[0]?.values || []).map(([id]) => id));
console.log('--- Nach dem Cron-Run ---');
console.table(Array.from(survivors));

const tombs = db.exec(`SELECT device_id FROM deleted_device_ids ORDER BY device_id`);
const tombSet = new Set((tombs[0]?.values || []).map((r) => r[0]));

const traces = db.exec(`SELECT eudi_hash FROM deleted_eudi_traces ORDER BY eudi_hash`);
const traceSet = new Set((traces[0]?.values || []).map((r) => r[0]));

let failed = 0;
const expect = (cond, label) => {
  console.log(`${cond ? '✓' : '✗'} ${label}`);
  if (!cond) failed += 1;
};

expect(survivors.has('AC-SOLO-FRESH'), 'AC-SOLO-FRESH: lebt');
expect(survivors.has('AC-SOLO-T100'), 'AC-SOLO-T100: lebt (180d noch nicht erreicht)');
expect(!survivors.has('AC-SOLO-T200'), 'AC-SOLO-T200: gelöscht (180d ohne EUDI)');
expect(survivors.has('AC-EUDI-FRESH-A'), 'AC-EUDI-FRESH-A: durch Gruppen-Heartbeat geschützt');
expect(survivors.has('AC-EUDI-FRESH-B'), 'AC-EUDI-FRESH-B: aktiv');
expect(survivors.has('AC-EUDI-T200-A'), 'AC-EUDI-T200-A: mit EUDI = 365d-Cutoff, lebt');
expect(survivors.has('AC-EUDI-T200-B'), 'AC-EUDI-T200-B: mit EUDI = 365d-Cutoff, lebt');
expect(!survivors.has('AC-EUDI-T400-A'), 'AC-EUDI-T400-A: Gruppen-365d → gelöscht');
expect(!survivors.has('AC-EUDI-T400-B'), 'AC-EUDI-T400-B: Gruppen-365d → gelöscht');
expect(tombSet.has('AC-SOLO-T200'), 'AC-SOLO-T200: Tombstone gesetzt');
expect(tombSet.has('AC-EUDI-T400-A'), 'AC-EUDI-T400-A: Tombstone gesetzt');
expect(tombSet.has('AC-EUDI-T400-B'), 'AC-EUDI-T400-B: Tombstone gesetzt');

// Aufgabe 1212: EUDI-Hash-Spur für Wiederbelebung. Nur für EUDI-Gruppen-Löschung,
// nicht für Single-Lösch (ohne EUDI gibt es keinen Wiederbelebungs-Pfad).
expect(traceSet.has(eudiF), `Hash-Spur für gelöschte EUDI-Gruppe (eudiF) gesetzt`);
expect(!traceSet.has(eudiD), `Keine Spur für noch lebende EUDI-Gruppe (eudiD)`);
expect(!traceSet.has(eudiE), `Keine Spur für EUDI-Gruppe < 365d (eudiE)`);

const result2 = await runAutoCleanup1137c();
expect(result2.deleted === 0, 'zweiter Run: keine erneute Löschung (Idempotenz)');

db.close();
console.log(failed === 0 ? '\nAlle Smoke-Asserts grün.' : `\n${failed} Smoke-Assert(s) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
