// Smoke-Test 2941g — Kind-Schalter kontoweit, Verknüpfungs-Ränder, Kategorien.
//
// Der Befund (Audit 2941g): `POST /child-settings` schrieb `calls_enabled`,
// `max_call_participants` und `nickname_self_edit` nur auf die Zeile der
// genannten `child_id`. Gelesen werden die Schalter aber pro Zeile (Anruf-Push,
// Haus-Anruf, /whoami) — das zweite Gerät des Kindes behielt „Anrufe an", und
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
//   5. `/child-link` leert den Klartext-Namen eines vorher erwachsenen Kontos in
//      `user_directory` sofort (A3), nicht erst beim nächsten Neustart.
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
  makeChildIdentity, makeIdentity, signChildLink, signChildSettings, signWhoamiQuery,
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
  const r = await fetch(`${BASE}/whoami/${encodeURIComponent(identity.id)}${await signWhoamiQuery(identity)}`);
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
  assertEq((await post('/child-settings', await signChildSettings(G, C1.id, { calls_enabled: false, max_call_participants: 3 }))).status,
    200, '1 Verwalter: Anrufe aus, Deckel 3 (an C1)');
  assertEq((await post('/identity/link', await signIdentityLink(C2, EUDI_CHILD, { device_name: 'Kind 2' }))).status, 200, 'link C2');
  await sleep(150);
  let w2 = await whoami(C2);
  assertEq(w2?.is_child, true, '1 C2 ist Kind-Konto');
  assertEq(w2?.calls_enabled, false, '1 C2 erbt „Anrufe aus"');
  assertEq(w2?.max_call_participants, 3, '1 C2 erbt den Teilnehmer-Deckel');

  // ── 2) Ein Schalter gilt auf allen Geräten ─────────────────────────────────
  console.log('--- 2) An einem Gerät gesetzt, auf allen wirksam ---');
  assertEq((await post('/child-settings', await signChildSettings(G, C2.id, { calls_enabled: true }))).status,
    200, '2 Verwalter: Anrufe an (an C2)');
  assertEq((await whoami(C1))?.calls_enabled, true, '2 C1 hat „Anrufe an"');
  assertEq((await post('/child-settings', await signChildSettings(G, C1.id, { calls_enabled: false, nickname_self_edit: true }))).status,
    200, '2 Verwalter: Anrufe aus + Spitzname frei (an C1)');
  w2 = await whoami(C2);
  assertEq(w2?.calls_enabled, false, '2 C2 hat „Anrufe aus" (vorher blieb es an)');
  assertEq(w2?.nickname_self_edit, true, '2 C2 hat „Spitzname frei"');

  // ── 6) Kategorien ──────────────────────────────────────────────────────────
  console.log('--- 6) /child-settings/update nimmt nur bekannte Kategorien ---');
  const bogus = await post('/child-settings/update', await signGuardianSettingUpdate(G, C1.id, 'bogus_kategorie'));
  assertEq(bogus.status, 400, '6 unbekannte Kategorie → 400');
  assertEq(bogus.json?.error, 'unknown_category', '6 → unknown_category');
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

  // ── 5) Klartext-Name eines vorher erwachsenen Kontos ───────────────────────
  console.log('--- 5) /child-link leert den Verzeichnis-Namen sofort ---');
  const X = await makeIdentity();
  sockets.push(await online(TEST_PORT, X, { fsk: 0 }));
  {
    const sdb = new Database(TEST_DB);
    sdb.prepare(`INSERT INTO user_directory (device_id, display_name, first_name, last_name, nickname, updated_at)
                 VALUES (?, 'Max Muster', 'Max', 'Muster', 'maxi', ?)
                 ON CONFLICT(device_id) DO UPDATE SET display_name = excluded.display_name, first_name = excluded.first_name,
                   last_name = excluded.last_name, nickname = excluded.nickname`)
      .run(X.id, new Date().toISOString());
    sdb.close();
  }
  assertEq((await post('/child-link', await signChildLink(X, G))).status, 200, '5 child-link X → G');
  {
    const sdb = new Database(TEST_DB, { readonly: true });
    const row = sdb.prepare(`SELECT first_name, last_name, nickname, display_name FROM user_directory WHERE device_id = ?`).get(X.id);
    sdb.close();
    assertEq([row?.first_name, row?.last_name, row?.nickname, row?.display_name].join('|'), '|||', '5 Name ist aus dem Klartext');
  }

  // ── 3) Bestand beim Start ebnen ────────────────────────────────────────────
  console.log('--- 3) Schiefer Bestand wird beim Start geebnet ---');
  assertEq((await post('/identity/link', await signIdentityLink(C3, EUDI_CHILD, { device_name: 'Kind 3' }))).status, 200, 'link C3');
  for (const ws of sockets) { try { ws.close(); } catch {} }
  sockets = [];
  await stopServer();
  {
    // So sah eine Zeile vor 2941g aus: der Verwalter hat an C1 „aus" gesetzt,
    // C2/C3 stehen noch auf der Vorgabe.
    const sdb = new Database(TEST_DB);
    sdb.prepare(`UPDATE user_auth SET calls_enabled = 0, max_call_participants = 2 WHERE device_id = ?`).run(C1.id);
    sdb.prepare(`UPDATE user_auth SET calls_enabled = 1, max_call_participants = 8 WHERE device_id IN (?, ?)`).run(C2.id, C3.id);
    sdb.close();
  }
  startServer();
  await waitForReady();
  const w3 = await whoami(C3);
  assertEq(w3?.calls_enabled, false, '3 C3 nach dem Start: „Anrufe aus" (kleinster Wert)');
  assertEq(w3?.max_call_participants, 2, '3 C3 nach dem Start: Deckel 2');
  assertEq((await whoami(C2))?.calls_enabled, false, '3 C2 nach dem Start: „Anrufe aus"');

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
