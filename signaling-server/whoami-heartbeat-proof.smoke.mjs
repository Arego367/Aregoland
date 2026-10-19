// Smoke-Test 2941j — das Lebenszeichen eines Kontos setzt nur sein Eigentümer.
//
// Der Inaktivitäts-Cleanup (runAutoCleanup1137c) löscht ein Konto nach 180/365
// Tagen ohne `user_auth.letzter_heartbeat`. Zwei Lese-Wege frischten diesen Wert
// ohne Nachweis auf:
//   1. `GET /whoami/<id>` ohne Signatur — jeder, der die Kennung kennt (jeder
//      Kontakt fragt sie über account-existence.ts ab), hielt das Konto am Leben.
//   2. `POST /eudi/recover` — ein reines Lesen mit dem Hash als Ausweis, es frischte
//      das Ziel-Gerät auf.
// Daneben: `/eudi/recover` meldet die Stufe kontoweit (getAccountFsk) wie
// `/whoami`, nicht die einer einzelnen Zeile.
//
// Lauf: node signaling-server/whoami-heartbeat-proof.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import Database from 'better-sqlite3';
import { makeIdentity, signEudiRegister, whoamiOwnerRequest, signIdentityLink } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('whoami-heartbeat-proof-smoke.db');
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
let childExit = null;
child.stdout.on('data', (b) => childOutput.push(b.toString()));
child.stderr.on('data', (b) => childOutput.push(b.toString()));
child.on('exit', (code, signal) => { childExit = { code, signal }; });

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
function assertTrue(c, label) { if (!c) throw new Error(`FAIL ${label}`); console.log(`  ok: ${label}`); }
async function post(path, body) {
  const r = await fetch(`${BASE}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}
async function whoami(deviceId, signer) {
  const init = signer ? await whoamiOwnerRequest(signer) : undefined;
  const r = await fetch(`${BASE}/whoami/${encodeURIComponent(deviceId)}`, init);
  return { status: r.status, json: await r.json().catch(() => null) };
}
function withDb(fn) {
  const sdb = new Database(TEST_DB);
  sdb.pragma('journal_mode = WAL');
  try { return fn(sdb); } finally { sdb.close(); }
}
const OLD = '2020-01-01T00:00:00.000Z';
const setHeartbeat = (id, hb) => withDb((s) => s.prepare(`UPDATE user_auth SET letzter_heartbeat = ? WHERE device_id = ?`).run(hb, id));
const heartbeat = (id) => withDb((s) => s.prepare(`SELECT letzter_heartbeat FROM user_auth WHERE device_id = ?`).get(id)?.letzter_heartbeat ?? null);
const setFsk = (id, stufe) => withDb((s) => s.prepare(`UPDATE user_auth SET fsk_stufe = ? WHERE device_id = ?`).run(stufe, id));

let failed = false;
try {
  await waitForReady();
  const a = await makeIdentity();
  const hash = 'eudi-hash-2941j-a';
  assertEq((await post('/eudi/register', await signEudiRegister(a, hash))).status, 200, '0 /eudi/register');
  assertTrue(heartbeat(a.id) !== null, '0 user_auth-Zeile steht');

  // 1) Fremder Abruf ohne Nachweis: Antwort wie gehabt, Lebenszeichen bleibt alt.
  setHeartbeat(a.id, OLD);
  const fremd = await whoami(a.id);
  assertEq(fremd.status, 200, '1 unsigniertes /whoami → 200');
  assertEq(heartbeat(a.id), OLD, '1 unsigniertes /whoami frischt den Heartbeat NICHT auf');

  // 2) Eigentümer mit Nachweis: Lebenszeichen frisch.
  const eigen = await whoami(a.id, a);
  assertEq(eigen.status, 200, '2 signiertes /whoami → 200');
  assertTrue(heartbeat(a.id) > OLD, '2 signiertes /whoami frischt den Heartbeat auf');

  // 3) /eudi/recover ist ein Lesen — kein Lebenszeichen für das Ziel.
  setHeartbeat(a.id, OLD);
  const rec = await post('/eudi/recover', { eudi_hash: hash });
  assertEq(rec.json?.device_id, a.id, '3 /eudi/recover findet das Ziel');
  assertEq(heartbeat(a.id), OLD, '3 /eudi/recover frischt den Heartbeat NICHT auf');

  // 4) Stufe kontoweit: das Ziel-Gerät steht tiefer als ein anderes Gerät des Kontos.
  const a2 = await makeIdentity();
  assertEq((await post('/identity/link', await signIdentityLink(a2, hash))).status, 200, '4 Zweitgerät verknüpft');
  setFsk(a.id, 6);
  setFsk(a2.id, 16);
  const rec2 = await post('/eudi/recover', { eudi_hash: hash });
  assertEq(rec2.json?.device_id, a.id, '4 Ziel bleibt das älteste Gerät');
  assertEq(rec2.json?.fsk_level, 16, '4 /eudi/recover meldet die Konto-Stufe (Maximum), nicht die der Ziel-Zeile');

  console.log('\nALLE CHECKS BESTANDEN ✓');
} catch (err) {
  failed = true;
  console.error('\n✗ ' + (err?.message || err));
  console.error('--- Server-Ausgabe ---');
  for (const line of childOutput) process.stderr.write(line);
} finally {
  child.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 200));
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
