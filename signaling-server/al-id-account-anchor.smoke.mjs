// Korrektheits-Regression Aufgabe 607s (neu gebaut, 611f) — Die AL-ID ist
// kontoweit (eine pro eudi_hash) und überlebt den Wegfall ALLER App-Geräte.
//
// Vorgeschichte (611b): Die kontoweite AL-ID lief nur über Geschwister-Lookup
// (376a/607c) — der griff ins Leere, sobald kein App-Geschwister mit AL-ID mehr
// am Konto hing (z.B. nur noch ein Nest übrig oder alle Verknüpfungen per
// /identity/unlink entfernt; die al_id_registry-Zeile bleibt verwaist zurück,
// der JOIN auf eudi_identity_link findet sie nicht mehr). Folge: das nächste
// gekoppelte App-Gerät zog eine FRISCHE AL-ID statt der bisherigen Konto-AL-ID
// → AL-ID-Wildwuchs (607x/611b).
//
// Fix (607s): dediziertes Anker-Verzeichnis al_id_account_anchor(eudi_hash PK,
// al_id, seq) hält genau EINE AL-ID je Konto, unabhängig von den Geräte-Zeilen.
// resolveAccountAlId setzt ihn einmalig (älteste Konto-AL-ID, sonst frisch) und
// bindet danach jedes App-Gerät darauf. Der Anker überlebt den Wegfall aller
// App-Geräte → das nächste neben einem Nest gekoppelte Gerät erbt dieselbe AL-ID.
//
// Geprüft:
//   1. Erstes Personen-Gerät → AL-ID + Anker-Zeile mit genau dieser AL-ID.
//   2. Zweites Personen-Gerät → erbt dieselbe AL-ID (kein frischer Zug).
//   3. ALLE App-Geräte entfernt (nur ein Nest bleibt als Speicher-Gerät übrig) →
//      ein NEUES Personen-Gerät koppelt → erbt via Anker die URSPRÜNGLICHE AL-ID,
//      NICHT eine frische. Das Nest selbst hat nie eine AL-ID.
//
// Lauf: node signaling-server/al-id-account-anchor.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import Database from 'better-sqlite3';
import { makeIdentity, signIdentityLink, signIdentityUnlink } from './test-child-identity.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = '/tmp/aregoland-al-id-anchor-smoke.db';
const TEST_PORT = '30892';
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

  const EUDI = 'eudi-hash-607s-anchor-test';

  // ── 1) Erstes Personen-Gerät → AL-ID + Anker. ───────────────────────────────
  const a = await makeIdentity();
  const r1 = await post('/identity/link', await signIdentityLink(a, EUDI, { device_name: 'Handy A' }));
  assertEq(r1.status, 200, '1 Personen-Gerät A akzeptiert');
  const accountAlId = r1.json?.al_id;
  assertEq(typeof accountAlId === 'string' && accountAlId.startsWith('AL-'), true, '1 A bekommt AL-ID');

  let sdb = new Database(TEST_DB);
  sdb.pragma('journal_mode = WAL');
  const anchor1 = sdb.prepare(`SELECT al_id FROM al_id_account_anchor WHERE eudi_hash = ?`).get(EUDI);
  sdb.close();
  assertEq(anchor1?.al_id, accountAlId, '1 Anker-Zeile trägt genau die Konto-AL-ID');

  // ── 2) Zweites Personen-Gerät → erbt dieselbe AL-ID. ────────────────────────
  const b = await makeIdentity();
  const r2 = await post('/identity/link', await signIdentityLink(b, EUDI, { device_name: 'Tablet B' }));
  assertEq(r2.status, 200, '2 Personen-Gerät B akzeptiert');
  assertEq(r2.json?.al_id, accountAlId, '2 B erbt dieselbe Konto-AL-ID (kein frischer Zug)');

  // ── 3) Nest als Speicher-Gerät, dann ALLE App-Geräte entfernen. ─────────────
  const nest = await makeIdentity();
  const r3 = await post('/identity/link', await signIdentityLink(nest, EUDI, { role: 'storage', device_name: 'Nest (AregoCloud)' }));
  assertEq(r3.status, 200, '3 Nest als Speicher-Gerät akzeptiert');
  assertEq(r3.json?.al_id, null, '3 Nest bekommt KEINE AL-ID');

  // A und B abkoppeln → es bleibt nur das Nest. Deren al_id_registry-Zeilen
  // bleiben verwaist (kein eudi_identity_link mehr) — Geschwister-Lookup ginge
  // jetzt ins Leere, nur der Anker hält die Konto-AL-ID. Entlinken darf nur ein
  // EUDI-bestätigtes Gerät (593a) — A (primär) wirft erst B, dann sich selbst.
  const u2 = await post('/identity/unlink', await signIdentityUnlink(a, EUDI, b.id));
  assertEq(u2.status, 200, '3 Gerät B entfernt (durch A)');
  const u1 = await post('/identity/unlink', await signIdentityUnlink(a, EUDI, a.id));
  assertEq(u1.status, 200, '3 Gerät A entfernt (selbst)');

  // ── 4) Neues Personen-Gerät koppelt → erbt via Anker die URSPRÜNGLICHE AL-ID. ─
  // Voraussetzung: ein Nest darf sich nur an einen Hash mit primärem Personen-
  // Gerät hängen — also das neue Personen-Gerät vor einem etwaigen Nest. Hier
  // koppelt direkt das neue Gerät; das alte Nest bleibt liegen (kein Primär nötig
  // fürs Personen-Gerät).
  const c = await makeIdentity();
  const r4 = await post('/identity/link', await signIdentityLink(c, EUDI, { device_name: 'Neues Handy C' }));
  assertEq(r4.status, 200, '4 neues Personen-Gerät C akzeptiert');
  assertEq(r4.json?.al_id, accountAlId, '4 C erbt die URSPRÜNGLICHE Konto-AL-ID über den Anker');

  sdb = new Database(TEST_DB);
  sdb.pragma('journal_mode = WAL');
  const anchorFinal = sdb.prepare(`SELECT al_id, seq FROM al_id_account_anchor WHERE eudi_hash = ?`).get(EUDI);
  assertEq(anchorFinal?.al_id, accountAlId, '4 Anker unverändert (genau eine Konto-AL-ID)');
  const anchorCount = sdb.prepare(`SELECT COUNT(*) AS n FROM al_id_account_anchor WHERE eudi_hash = ?`).get(EUDI);
  assertEq(anchorCount?.n, 1, '4 genau EINE Anker-Zeile je Konto');
  const nestReg = sdb.prepare(`SELECT al_id FROM al_id_registry WHERE device_id = ?`).get(nest.id);
  assertEq(nestReg, undefined, '4 Nest hat nie eine AL-ID-Zeile');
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
