// Deckblatt 1142 Schritt G — der EIGEN-Export schreibt keine Verwalter-Zeile mehr.
//
// `guardian_audit_log` ist der Verwalter-Verlauf eines Kindes: wer hat wann was
// an meinem Konto getan. GET /child-settings/export/:child_id schrieb dort aber
// bedingungslos eine Zeile — auch dann, wenn jemand seine EIGENEN Daten holte.
// Und weil der Eigen-Export der App („Deine Daten") diesen Weg bei JEDEM Nutzer
// mitgeht (gdpr-export.ts → collectGdprExportFull), legte auch ein Erwachsener
// ganz ohne Verwalter-Verhältnis bei jedem Download einen neuen dauerhaften
// Datensatz über sich auf dem Server an. Der Tester hat es nachgemessen: drei
// Abrufe → drei Einträge, ohne dass es je einen Verwalter gab (Befund 1142c).
//
// Zwei Gründe, warum das weg muss:
//   * R6/S2 — eine Zeile ohne Zweck. Ein Verwalter-Verlauf ohne Verwalter
//     dokumentiert nichts, und wer sein Auskunftsrecht ausübt, soll dabei nicht
//     erst neue Spuren über sich erzeugen.
//   * R2 — die Einträge, die ein selbstbestimmtes Kind (ab FSK 12) durch seinen
//     eigenen Export erzeugte, konnte ein Verwalter später lesen, sobald die
//     Stufe wieder gesenkt wird. Genau der Bereich, in den Sorgeberechtigte
//     nicht hineinsehen.
//
// Geprüft:
//   1. Gegenprobe — sieht wirklich ein VERWALTER auf das Konto eines Kindes,
//      steht die Zeile weiterhin da. Der Test sperrt nicht einfach alles.
//   2. Ein Erwachsener ohne Verwalter-Verhältnis holt dreimal seine eigenen
//      Daten → 200, und im Verlauf steht danach nichts über ihn. (Der Fall aus
//      dem Befund, eins zu eins nachgestellt.)
//   3. Ein selbstbestimmtes Kind (FSK 12) holt seine eigenen Daten → 200, und
//      der Verlauf wächst nicht. Das ist der R2-Teil: was hier entstünde, läse
//      der Verwalter beim nächsten Herabstufen mit.
//   4. Bestand — die Migration in initDb räumt die schon geschriebenen
//      Selbst-Zeilen beim Start weg. Aber ENG: `guardian_id = child_id` steht
//      auch unter 'removed_by_child' (das Kind entfernt seinen Verwalter
//      selbst) — das ist ein echter Verwalter-Vorgang und muss stehen bleiben.
//      Hier hängt der Wert des Tests: eine zu breite WHERE-Klausel löscht
//      stillschweigend echte Verlaufs-Einträge, und niemand merkt es je.
//
// Gegenprobe (dass der Test nicht bloß mitläuft): die Bedingung `isGuardianAccess`
// am INSERT in server.js entfernen → 2 und 3 werden rot. Das `aktion =
// 'art20_export' AND` aus der Migration nehmen → 4 wird rot.
//
// Lauf: node signaling-server/guardian-audit-self-export.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import Database from 'better-sqlite3';
import { makeIdentity, makeChildIdentity, signChildLink, signChildExportQuery, online } from './test-child-identity.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = '/tmp/aregoland-guardian-audit-self-export-smoke.db';
// Eigener, mit keinem anderen Smoke geteilter Port (Wache in
// tests/core-flows-gate.sh) und unter 32768, damit er nicht mit einem
// Absender-Port kollidiert.
const TEST_PORT = '30966';
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

// 1056b: Die FSK-Stufe kommt aus der hand-geprüften Freischalt-Liste, und die
// liest der Server beim START ein — die Identitäten müssen also vorher stehen.
const guardian = await makeIdentity();
const adult = await makeIdentity();          // Erwachsener, nie verwaltet
const childIdent = await makeChildIdentity();
const childId = childIdent.id;

const childOutput = [];
let child = null;
let childExit = null;

function startServer(accountFsk = null) {
  childExit = null;
  child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: {
      ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
      ...(accountFsk ? { AREGOLAND_ACCOUNT_FSK: JSON.stringify(accountFsk) } : {}),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
  child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
  child.on('exit', (code, signal) => { childExit = { code, signal }; });
}
startServer({ [adult.id]: 18 });

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code}, signal=${childExit.signal})`);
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
async function get(path) {
  const r = await fetch(`${BASE}${path}`);
  return { status: r.status, json: await r.json().catch(() => null) };
}
/** Holt den Export von `subjectId`, signiert von `requester`. */
async function exportOf(requester, subjectId) {
  return get(`/child-settings/export/${encodeURIComponent(subjectId)}${await signChildExportQuery(requester, subjectId)}`);
}
function withDb(fn) {
  const sdb = new Database(TEST_DB);
  sdb.pragma('journal_mode = WAL');
  try { return fn(sdb); } finally { sdb.close(); }
}
/** Der ganze Verlauf, direkt aus der Tabelle — nicht aus der Export-Antwort. */
function verlauf(childIdFilter = null) {
  return withDb((s) => childIdFilter
    ? s.prepare(`SELECT guardian_id, child_id, aktion FROM guardian_audit_log WHERE child_id = ?`).all(childIdFilter)
    : s.prepare(`SELECT guardian_id, child_id, aktion FROM guardian_audit_log`).all());
}
function zaehleExporte(childIdFilter) {
  return verlauf(childIdFilter).filter((r) => r.aktion === 'art20_export').length;
}

let failed = false;
let sockets = [];
try {
  await waitForReady();
  console.log('server ready');

  // Signaturen werden gegen den live im WS-Login bewiesenen Schlüssel geprüft
  // (374) — wer unterschreibt, muss online sein und bleiben.
  sockets = [
    await online(TEST_PORT, guardian),
    await online(TEST_PORT, adult),
    await online(TEST_PORT, childIdent),
  ];
  assertEq((await post('/child-link', await signChildLink(childIdent, guardian.id))).status, 200, '0 Kind verknüpft');
  assertEq(verlauf().length, 0, '0 Verlauf startet leer');

  // ── 1) Gegenprobe: der Verwalter sieht auf das Kind-Konto → Zeile bleibt ──
  assertEq((await exportOf(guardian, childId)).status, 200, '1a Verwalter-Export → 200');
  const nachVerwalter = verlauf(childId);
  assertEq(nachVerwalter.length, 1, '1b genau eine Zeile geschrieben');
  assertEq(nachVerwalter[0].aktion, 'art20_export', '1c Art stimmt');
  assertEq(nachVerwalter[0].guardian_id, guardian.id, '1d Handelnder ist der Verwalter');

  // ── 2) Der Fall aus dem Befund: Erwachsener holt dreimal seine Daten ──────
  // Kein Verwalter, kein Kind — trotzdem lief hier bisher bei jedem Download
  // eine Zeile in den Verwalter-Verlauf.
  for (const n of [1, 2, 3]) {
    assertEq((await exportOf(adult, adult.id)).status, 200, `2a Eigen-Export ${n} → 200`);
  }
  assertEq(verlauf(adult.id).length, 0, '2b nach drei Abrufen steht nichts über ihn im Verlauf');

  // ── 3) R2: das selbstbestimmte Kind holt seine eigenen Daten ─────────────
  // Ab FSK 12 gibt der Server den Export nur noch dem Kind selbst (987f). Was
  // dabei entstünde, läse ein Verwalter beim nächsten Herabstufen mit.
  withDb((s) => s.prepare(`UPDATE user_auth SET fsk_stufe = 12 WHERE device_id = ?`).run(childId));
  const durchVerwalter = await exportOf(guardian, childId);
  assertEq(durchVerwalter.status, 403, '3a ab FSK 12 kein Verwalter-Export mehr (Vorbedingung steht)');
  assertEq((await exportOf(childIdent, childId)).status, 200, '3b Kind exportiert selbst → 200');
  assertEq(zaehleExporte(childId), 1, '3c keine neue Zeile — nur die des Verwalters aus 1');

  // ── 4) Bestand: Migration räumt die Selbst-Zeilen, aber nur die ──────────
  // Zwei Zeilen von Hand, wie sie der alte Code hinterlassen hat bzw. wie sie
  // ein echter Vorgang schreibt. Beide tragen guardian_id == child_id — genau
  // daran darf die Migration sie NICHT unterscheiden wollen.
  withDb((s) => {
    const ins = s.prepare(`INSERT INTO guardian_audit_log (guardian_id, child_id, aktion, kategorie, zeitstempel) VALUES (?, ?, ?, ?, ?)`);
    ins.run(adult.id, adult.id, 'art20_export', 'export', new Date().toISOString());
    ins.run(childId, childId, 'removed_by_child', 'guardian_link', new Date().toISOString());
  });
  assertEq(verlauf().length, 3, '4a Bestand vorbereitet (1 Verwalter + 2 von Hand)');

  for (const s of sockets) { try { s.close(); } catch {} }
  sockets = [];
  child.kill('SIGKILL');
  await new Promise((r) => setTimeout(r, 300));
  startServer({ [adult.id]: 18 });
  await waitForReady();

  const nachMigration = verlauf();
  assertEq(nachMigration.filter((r) => r.aktion === 'art20_export' && r.guardian_id === r.child_id).length, 0,
    '4b Selbst-Export-Zeilen aus dem Bestand sind weg');
  assertEq(nachMigration.filter((r) => r.aktion === 'removed_by_child').length, 1,
    '4c „Kind entfernt Verwalter" bleibt — auch mit guardian_id == child_id');
  assertEq(nachMigration.filter((r) => r.aktion === 'art20_export' && r.guardian_id === guardian.id).length, 1,
    '4d echter Verwalter-Abruf bleibt');
  assertEq(nachMigration.length, 2, '4e sonst wurde nichts angefasst');

  console.log('\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.stack || e));
  for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
} finally {
  try { for (const s of sockets) s.close(); } catch {}
  try { child.kill('SIGTERM'); } catch {}
  await new Promise((r) => setTimeout(r, 200));
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
