// Korrektheits-Regression Aufgabe 1342em — Die Ausdrucks-Indizes über die
// vereinheitlichte Form werden neu gebaut, wenn sich die Faltung ändert.
//
// Worum es geht: Fünf Indizes tragen `alIdCanonSql(...)` in ihrer DEFINITION,
// drei davon als UNIQUE. Ändert sich die Faltung — 1342em hat die europäischen
// Buchstaben dazugenommen —, passt ein bestehender Index nicht mehr zum
// Ausdruck der Abfrage. `CREATE INDEX IF NOT EXISTS` merkt davon nichts: es
// sieht den Namen, findet ihn und lässt den ALTEN Ausdruck stehen.
//
// Das geht zweimal schief. Die Belegt-Frage findet ihren Index nicht mehr (aus
// einem Index-Zugriff wird ein Tabellenlauf, bei jeder Vergabe, in einer
// Schleife). Und die drei UNIQUE-Indizes bewachen weiter die ALTE Faltung: für
// sie sind `AL-München` und `AL-MUNCHEN` zwei verschiedene Werte — es kämen
// zwei offene Gutscheine auf dieselbe Nummer durch, und einlösbar wäre nur
// einer. Beides bliebe still; niemand merkt es, bis jemand seinen Gutschein
// nicht einlösen kann.
//
// Warum das nur hier steht und nicht im Gutschein-Smoke: die Frage braucht eine
// Datenbank, die eine ALTE Faltung mitbringt. Die entsteht nur, wenn der Server
// zweimal startet und dazwischen jemand am Index dreht.
//
// Geprüft:
//   1. Frischer Start: alle fünf Indizes tragen den heutigen Ausdruck.
//   2. Ein Start auf unveränderter Datenbank baut NICHTS neu (kein Gedrehe an
//      Indizes bei jedem Neustart — das wäre bei großen Tabellen teuer).
//   3. Nach untergeschobener ALTER Faltung: alle fünf werden neu gebaut, und
//      der Server sagt es im Protokoll.
//   4. 1431g: Die vier Tabellen der Handarbeit (Gutscheine, Freibriefe,
//      Haus-Vermerke, Rücknahme-Aufträge) sind seither eindeutig in der
//      SCHREIBWEISE, nicht mehr gefaltet — von Hand darf `AL-I` neben `AL-1`
//      stehen (Aras 1431k). Eine Datenbank, die noch die alten gefalteten
//      UNIQUE-Indizes trägt, verliert sie beim Start; `AL-München` und
//      `AL-MUNCHEN` lassen sich danach als zwei offene Gutscheine ablegen.
//   5. Gegenprobe: dieselbe Schreibweise zweimal prallt weiter ab — der neue
//      Riegel hält, er hält nur an einer anderen Stelle.
//
// Seit 1431g sind es darum nur noch ZWEI Faltungs-Indizes (Geräte-Zeilen und
// Konto-Anker, beide ohne UNIQUE); seit 2941h DREI (dazu die offenen
// Gutscheine, ebenfalls ohne UNIQUE). Punkt 1 bis 3 gelten für sie.
//
// Lauf: node signaling-server/al-id-canon-index.smoke.mjs
//
// WO ER LÄUFT: im Deploy-Gate. Phase 1b sammelt `signaling-server/*.smoke.mjs`
// per GLOB ein — dieser Smoke braucht darum keinen eigenen Eintrag in
// `tests/core-flows-gate.sh`.
//
// GEMESSEN (1342em), je gegen den kaputten und den heilen Stand:
//   * `dropStaleCanonIndex`-Aufrufe entfernt → 8 von 8 rot (Punkt 3 und 4).
//   * Heiler Stand                           → 8 von 8 grün, kein Flackern.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import Database from 'better-sqlite3';
import { alIdCanonSql } from './al-id-policy.js';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('al-id-canon-index-smoke.db');
// Port geben lassen statt aussuchen — die Zahl der von Hand gewählten Ports
// wächst nicht mehr (dritte Wache in tests/core-flows-gate.sh).
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

// Die drei, die die Faltung im Index tragen — Name → Tabelle (1431g; der
// dritte seit 2941h: die offenen Gutscheine, nicht UNIQUE).
const INDIZES = [
  ['idx_al_id_registry_canon', 'al_id_registry'],
  ['idx_al_id_anchor_canon', 'al_id_account_anchor'],
  ['idx_al_id_vouchers_open_canon', 'al_id_vouchers'],
];
// Die vier gefalteten UNIQUE-Indizes von VOR 1431g — Name → Tabelle, Bedingung —
// und ihre Nachfolger über die Schreibweise.
const ALTE_HAND = [
  ['idx_al_id_vouchers_open', 'al_id_vouchers', ' WHERE redeemed_at IS NULL', 'idx_al_id_vouchers_open_exact'],
  ['idx_al_id_exemptions_canon', 'al_id_exemptions', '', 'idx_al_id_exemptions_exact'],
  ['idx_space_al_id_assignments_canon', 'space_al_id_assignments', '', 'idx_space_al_id_assignments_exact'],
  ['idx_al_id_swap_orders_canon', 'al_id_swap_orders', '', 'idx_al_id_swap_orders_exact'],
];
// Der Ausdruck von VOR 1342em, wörtlich. Steht hier ausgeschrieben und nicht
// als Aufruf: der Test soll auch dann noch eine echte alte Faltung
// unterschieben, wenn `alIdCanonSql` sich weiter ändert.
const ALTE_FALTUNG = "REPLACE(REPLACE(REPLACE(UPPER(al_id),'O','0'),'I','1'),'L','1')";

let failed = false;
function ok(bedingung, label) {
  if (!bedingung) { failed = true; console.error(`  FAIL ${label}`); }
  else console.log(`  ok: ${label}`);
}
function aufraeumen() {
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
}

// Startet den Server, wartet auf /api/health, gibt sein Protokoll zurück.
async function starteUndStoppe() {
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const zeilen = [];
  child.stdout.on('data', (b) => zeilen.push(b.toString()));
  child.stderr.on('data', (b) => zeilen.push(b.toString()));
  let beendet = null;
  child.on('exit', (code, signal) => { beendet = { code, signal }; });
  const frist = Date.now() + 15000;
  let bereit = false;
  while (Date.now() < frist && !bereit) {
    if (beendet) throw new Error(`Server beim Start beendet: ${JSON.stringify(beendet)}\n${zeilen.join('')}`);
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); bereit = r.ok; } catch {}
    if (!bereit) await new Promise((r) => setTimeout(r, 100));
  }
  if (!bereit) throw new Error(`Server nicht bereit\n${zeilen.join('')}`);
  child.kill('SIGKILL');
  await new Promise((r) => { if (beendet) r(); else child.on('exit', r); });
  await new Promise((r) => setTimeout(r, 200));
  return zeilen.join('');
}

function mitDb(fn) {
  const db = new Database(TEST_DB);
  try { return fn(db); } finally { db.close(); }
}
const indexSql = (db, name) =>
  db.prepare(`SELECT sql FROM sqlite_master WHERE type='index' AND name = ?`).get(name)?.sql ?? '';
const traegtHeutige = (sql) => sql.replace(/\s+/g, ' ').includes(alIdCanonSql('al_id'));

try {
  aufraeumen();

  // ── 1) Frischer Start ───────────────────────────────────────────────────
  await starteUndStoppe();
  mitDb((db) => {
    for (const [name] of INDIZES) {
      ok(traegtHeutige(indexSql(db, name)), `1 ${name} trägt den heutigen Ausdruck`);
    }
    // 2941h: Die Frage aus `isAlIdTaken` (offene Gutscheine, gefaltet) findet
    // ihren Index — sonst rechnet sie die Faltung für jede Zeile aus.
    const plan = db.prepare(`EXPLAIN QUERY PLAN SELECT 1 FROM al_id_vouchers
        WHERE ${alIdCanonSql('al_id')} = ? AND redeemed_at IS NULL LIMIT 1`).all('AL-X')
      .map((r) => r.detail).join(' | ');
    ok(/idx_al_id_vouchers_open_canon/.test(plan), `1 die Gutschein-Frage läuft über den Index (${plan})`);
  });

  // ── 2) Ein zweiter Start dreht nichts ───────────────────────────────────
  // Sonst würden bei jedem Neustart fünf Indizes über womöglich große Tabellen
  // neu gebaut — und die Meldung im Protokoll wäre nichts mehr wert.
  const protokoll2 = await starteUndStoppe();
  ok(!/trug eine alte Faltung/.test(protokoll2), '2 unveränderte Datenbank → kein Neubau');

  // ── 3) Alte Faltung unterschieben ───────────────────────────────────────
  mitDb((db) => {
    for (const [name, tabelle] of INDIZES) {
      db.exec(`DROP INDEX IF EXISTS ${name}`);
      db.exec(`CREATE INDEX ${name} ON ${tabelle}(${ALTE_FALTUNG})`);
    }
    for (const [name] of INDIZES) {
      ok(!traegtHeutige(indexSql(db, name)), `3 ${name} trägt jetzt die ALTE Faltung (Testdaten)`);
    }
  });
  const protokoll3 = await starteUndStoppe();
  mitDb((db) => {
    for (const [name] of INDIZES) {
      ok(traegtHeutige(indexSql(db, name)), `3 ${name} wurde neu gebaut`);
    }
  });
  ok(/trug eine alte Faltung/.test(protokoll3), '3 und der Server sagt es im Protokoll');

  // ── 4) Die Handarbeit ist eindeutig in der Schreibweise (1431g) ─────────
  // Eine Datenbank von vor 1431g: die gefalteten UNIQUE-Indizes stehen noch.
  mitDb((db) => {
    for (const [name, tabelle, wo, neu] of ALTE_HAND) {
      db.exec(`DROP INDEX IF EXISTS ${neu}`);
      db.exec(`DROP INDEX IF EXISTS ${name}`);
      db.exec(`CREATE UNIQUE INDEX ${name} ON ${tabelle}(${alIdCanonSql('al_id')})${wo}`);
    }
  });
  await starteUndStoppe();
  mitDb((db) => {
    for (const [name, , , neu] of ALTE_HAND) {
      ok(!indexSql(db, name), `4 ${name} ist abgeräumt`);
      ok(/UNIQUE/i.test(indexSql(db, neu) || '') && !traegtHeutige(indexSql(db, neu)),
        `4 ${neu} steht, UNIQUE über die Schreibweise`);
    }
    const jetzt = new Date().toISOString();
    db.prepare('INSERT INTO al_id_vouchers (code, al_id, created_at) VALUES (?,?,?)')
      .run('AAAABBBBCCCC', 'AL-München', jetzt);
    let gefaltetGing = true;
    try {
      db.prepare('INSERT INTO al_id_vouchers (code, al_id, created_at) VALUES (?,?,?)')
        .run('DDDDEEEEFFFF', 'AL-MUNCHEN', jetzt);
    } catch { gefaltetGing = false; }
    ok(gefaltetGing, '4 AL-MUNCHEN neben AL-München geht (von Hand darf die Faltung daneben stehen)');

    // ── 5) Gegenprobe ─────────────────────────────────────────────────────
    let gleicheGing = true;
    try {
      db.prepare('INSERT INTO al_id_vouchers (code, al_id, created_at) VALUES (?,?,?)')
        .run('GGGGHHHHJJJJ', 'AL-München', jetzt);
    } catch { gleicheGing = false; }
    ok(!gleicheGing, '5 dieselbe Schreibweise zweimal prallt am UNIQUE-Riegel ab');
  });

  console.log(failed ? '\nFEHLGESCHLAGEN' : '\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.message || e));
} finally {
  aufraeumen();
  process.exit(failed ? 1 : 0);
}
