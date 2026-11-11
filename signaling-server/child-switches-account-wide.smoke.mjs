// Smoke-Test 2941g — Kind-Schalter kontoweit, Verknüpfungs-Ränder, Kategorien.
//
// Der Befund (Audit 2941g): `POST /child-settings` schrieb die Kind-Schalter
// (heute `max_call_participants` und `nickname_self_edit`; `calls_enabled` ist
// seit 4703f weg) nur auf die Zeile der genannten `child_id`. Gelesen werden
// die Schalter aber pro Zeile (Haus-Anruf, /whoami) — das zweite Gerät des Kindes behielt den alten Stand, und
// ein neu gekoppeltes Gerät bekam sie gar nicht erst (`propagateGuardianToNewDevice`
// zog nur Verwalter + FSK nach).
//
// Geprüft:
//   1. Neues Kind-Gerät erbt die gesetzten Schalter (/identity/link).
//   2. Ein Schalter, an EINEM Gerät gesetzt, gilt auf allen.
//   3. Der Bestand (schiefe Zeilen aus der Zeit davor) wird beim Start geebnet —
//      in Richtung Kinderschutz (kleinster Wert).
//   4. `/child-link` mit einem Geschwister-Gerät desselben Kontos als Verwalter
//      → 400 self_link (586k galt nur für dieselbe Kennung).
//   5. Ein Bestands-Verzeichnis mit Klartext-Namen (`user_directory`) ist nach
//      dem Start weg — das Personen-Verzeichnis ist entfallen (2952jl), und
//      Namen echter Menschen bleiben nicht liegen.
//   6. `/child-settings/update` nimmt nur bekannte Kategorien und `update`.
//
// Gegenprobe: `setAccountChildSwitches` auf die eine Zeile zurückbauen → 2 rot;
// den Aufruf in /identity/link streichen → 1 rot; den Block beim Start streichen
// → 3 rot; die Geschwister-Prüfung in /child-link streichen → 4 rot.
//
// Lauf: node signaling-server/child-switches-account-wide.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import Database from 'better-sqlite3';
import {
  makeChildIdentity, makeIdentity, signChildLink, signChildSettings, whoamiOwnerRequest,
  signIdentityLink, signGuardianSettingUpdate, online,
} from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('child-switches-account-wide-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const EUDI_CHILD = 'eudi-child-hash-2941g';
const EUDI_SELF = 'eudi-self-hash-2941g';

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const childOutput = [];
let server = null;
let serverExit = null;
function startServer() {
  serverExit = null;
  server = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
  server.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
  server.on('exit', (code, signal) => { serverExit = { code, signal }; });
}
async function stopServer() {
  if (!server || serverExit) return;
  const done = new Promise((r) => server.once('exit', r));
  try { server.kill('SIGTERM'); } catch {}
  await Promise.race([done, new Promise((r) => setTimeout(r, 3000))]);
}
async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (serverExit) throw new Error(`Server beim Start beendet (code=${serverExit.code}, signal=${serverExit.signal})`);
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
async function whoami(identity) {
  const r = await fetch(`${BASE}/whoami/${encodeURIComponent(identity.id)}`, await whoamiOwnerRequest(identity));
  return r.json().catch(() => null);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let failed = false;
let sockets = [];
try {
  startServer();
  await waitForReady();
  console.log('server ready');

  const G = await makeIdentity();        // Verwalter
  const C1 = await makeChildIdentity();  // Kind, erstes Gerät
  const C2 = await makeChildIdentity();  // Kind, zweites Gerät
  const C3 = await makeChildIdentity();  // Kind, drittes Gerät

  sockets.push(await online(TEST_PORT, G, { fsk: 18 }));
  assertEq((await post('/identity/link', await signIdentityLink(C1, EUDI_CHILD, { device_name: 'Kind 1' }))).status, 200, 'link C1');
  sockets.push(await online(TEST_PORT, C1, { fsk: 0 }));
  assertEq((await post('/child-link', await signChildLink(C1, G))).status, 200, 'child-link C1 → G');

  // ── 1) Neues Gerät erbt ────────────────────────────────────────────────────
  console.log('--- 1) Schalter setzen, dann zweites Gerät koppeln ---');
  assertEq((await post('/child-settings', await signChildSettings(G, C1.id, { nickname_self_edit: true, max_call_participants: 3 }))).status,
    200, '1 Verwalter: Spitzname frei, Deckel 3 (an C1)');
  assertEq((await post('/identity/link', await signIdentityLink(C2, EUDI_CHILD, { device_name: 'Kind 2' }))).status, 200, 'link C2');
  await sleep(150);
  let w2 = await whoami(C2);
  assertEq(w2?.is_child, true, '1 C2 ist Kind-Konto');
  assertEq(w2?.nickname_self_edit, true, '1 C2 erbt „Spitzname frei"');
  assertEq(w2?.calls_enabled, undefined, '1 4703f: kein Anruf-Schalter mehr');
  assertEq(w2?.max_call_participants, 3, '1 C2 erbt den Teilnehmer-Deckel');

  // ── 2) Ein Schalter gilt auf allen Geräten ─────────────────────────────────
  console.log('--- 2) An einem Gerät gesetzt, auf allen wirksam ---');
  assertEq((await post('/child-settings', await signChildSettings(G, C2.id, { nickname_self_edit: false }))).status,
    200, '2 Verwalter: Spitzname gesperrt (an C2)');
  assertEq((await whoami(C1))?.nickname_self_edit, false, '2 C1 hat „Spitzname gesperrt"');
  assertEq((await post('/child-settings', await signChildSettings(G, C1.id, { nickname_self_edit: true, max_call_participants: 4 }))).status,
    200, '2 Verwalter: Spitzname frei + Deckel 4 (an C1)');
  w2 = await whoami(C2);
  assertEq(w2?.nickname_self_edit, true, '2 C2 hat „Spitzname frei" (vorher blieb der alte Stand)');
  assertEq(w2?.max_call_participants, 4, '2 C2 hat Deckel 4');

  // ── 6) Kategorien ──────────────────────────────────────────────────────────
  console.log('--- 6) /child-settings/update nimmt nur bekannte Kategorien ---');
  const bogus = await post('/child-settings/update', await signGuardianSettingUpdate(G, C1.id, 'bogus_kategorie'));
  assertEq(bogus.status, 400, '6 unbekannte Kategorie → 400');
  assertEq(bogus.json?.error, 'unknown_category', '6 → unknown_category');
  // 4703: the former category „calls" (guardian switch „Anrufe") is gone.
  const calls = await post('/child-settings/update', await signGuardianSettingUpdate(G, C1.id, 'calls'));
  assertEq(calls.status, 400, '6 Kategorie calls → 400 (Schalter ausgebaut)');
  assertEq(calls.json?.error, 'unknown_category', '6 calls → unknown_category');
  const andereAktion = await post('/child-settings/update', { ...(await signGuardianSettingUpdate(G, C1.id, 'world')), aktion: 'delete' });
  assertEq(andereAktion.status, 400, '6 andere Aktion als update → 400');
  const echt = await post('/child-settings/update', await signGuardianSettingUpdate(G, C1.id, 'world', { payload_encrypted: 'UFdDdjEAAAECHTwelt' }));
  assertEq(echt.status, 200, '6 bekannte Kategorie geht weiter durch');

  // ── 4) Geschwister-Gerät als eigener Verwalter ─────────────────────────────
  console.log('--- 4) Selbst-Verknüpfung über ein zweites eigenes Gerät ---');
  const S1 = await makeIdentity();
  const S2 = await makeIdentity();
  assertEq((await post('/identity/link', await signIdentityLink(S1, EUDI_SELF, { device_name: 'Eigen 1' }))).status, 200, 'link S1');
  assertEq((await post('/identity/link', await signIdentityLink(S2, EUDI_SELF, { device_name: 'Eigen 2' }))).status, 200, 'link S2');
  sockets.push(await online(TEST_PORT, S1, { fsk: 0 }));
  sockets.push(await online(TEST_PORT, S2, { fsk: 0 }));
  const selbst = await post('/child-link', await signChildLink(S2, S1));
  assertEq(selbst.status, 400, '4 Geschwister-Gerät als Verwalter → 400');
  assertEq(selbst.json?.error, 'self_link', '4 → self_link');
  assertEq((await whoami(S2))?.is_child, false, '4 S2 ist kein Kind-Konto geworden');

  // ── 3) Bestand beim Start ebnen ────────────────────────────────────────────
  console.log('--- 3) Schiefer Bestand wird beim Start geebnet ---');
  assertEq((await post('/identity/link', await signIdentityLink(C3, EUDI_CHILD, { device_name: 'Kind 3' }))).status, 200, 'link C3');
  for (const ws of sockets) { try { ws.close(); } catch {} }
  sockets = [];
  await stopServer();
  {
    // So sah eine Zeile vor 2941g aus: der Verwalter hat an C1 gesperrt,
    // C2/C3 stehen noch auf der Vorgabe.
    const sdb = new Database(TEST_DB);
    sdb.prepare(`UPDATE user_auth SET nickname_self_edit = 0, max_call_participants = 2 WHERE device_id = ?`).run(C1.id);
    sdb.prepare(`UPDATE user_auth SET nickname_self_edit = 1, max_call_participants = 8 WHERE device_id IN (?, ?)`).run(C2.id, C3.id);
    // 5) So sah ein Bestands-Verzeichnis aus: Klartext-Name eines Menschen.
    sdb.prepare(`CREATE TABLE IF NOT EXISTS user_directory (device_id TEXT PRIMARY KEY, display_name TEXT DEFAULT '',
                 first_name TEXT DEFAULT '', last_name TEXT DEFAULT '', nickname TEXT DEFAULT '', updated_at TEXT NOT NULL)`).run();
    sdb.prepare(`INSERT INTO user_directory (device_id, display_name, first_name, last_name, nickname, updated_at)
                 VALUES (?, 'Max Muster', 'Max', 'Muster', 'maxi', ?)`).run(S2.id, new Date().toISOString());
    sdb.close();
  }
  startServer();
  await waitForReady();
  const w3 = await whoami(C3);
  assertEq(w3?.nickname_self_edit, false, '3 C3 nach dem Start: „Spitzname gesperrt" (kleinster Wert)');
  assertEq(w3?.max_call_participants, 2, '3 C3 nach dem Start: Deckel 2');
  assertEq((await whoami(C2))?.nickname_self_edit, false, '3 C2 nach dem Start: „Spitzname gesperrt"');
  {
    const sdb = new Database(TEST_DB, { readonly: true });
    const left = sdb.prepare(`SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = 'user_directory'`).get();
    sdb.close();
    assertEq(left.n, 0, '5 user_directory samt Namen ist nach dem Start weg');
  }

  console.log('\nALL PASS');
} catch (err) {
  failed = true;
  console.error('\n' + (err?.stack || err));
  console.error('--- server output ---');
  for (const [k, v] of childOutput) process.stderr.write(`[${k}] ${v}`);
} finally {
  for (const ws of sockets) { try { ws.close(); } catch {} }
  await stopServer();
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
