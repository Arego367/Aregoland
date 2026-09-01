// Sicherheits-Regression Aufgabe 374 — Server hält KEINEN Krypto-Schlüssel mehr.
//
// Vorgeschichte: Aufgabe 283 verankerte den vollen Public-Key jeder Identität
// server-seitig (identity_key_anchors), um eine 48-Bit-Fingerabdruck-Kollision
// abzuwehren. Mit 374 fällt dieser letzte Schlüssel-Vorrat weg — der Server
// speichert null Schlüssel. Der Schutz gegen Identitäts-Fälschung trägt jetzt
// allein die selbst-zertifizierende 96-Bit-ID: die Aregoland-ID IST der
// SHA-256-Fingerabdruck (12 Byte) des Public-Keys. Ein fremder Schlüssel kann
// eine ID nicht beanspruchen (Fingerabdruck weicht ab), und die kurzen 48-Bit-IDs
// (die eine Kollision praktikabel machten) sind abgeschaltet.
//
// Geprüft:
//   1. Die Tabelle identity_key_anchors existiert nicht mehr.
//   2. /child-link mit voller 96-Bit-Identität + mitgeliefertem Public-Key → 200
//      (selbst-zertifizierend, kein Anker, kein Server-Schlüssel nötig).
//   3. /child-link mit einem Public-Key, der NICHT zur child_id hasht → 403
//      key_id_mismatch (Fremd-Schlüssel kann die ID nicht beanspruchen).
//   4. /child-link mit einer kurzen 48-Bit-ID → 403 key_id_mismatch
//      (kurze IDs sind mit 374 abgeschaltet).
//
// Lauf: node signaling-server/identity-anchor.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import Database from 'better-sqlite3';
import { makeChildIdentity, makeIdentity, signChildLink } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('identity-anchor-smoke.db');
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

  // ── 1) Die Anker-Tabelle ist weg (Server hält keinen Schlüssel mehr). ────────
  const sdb = new Database(TEST_DB);
  sdb.pragma('journal_mode = WAL');
  const tbl = sdb.prepare(
    `SELECT name FROM sqlite_master WHERE type='table' AND name='identity_key_anchors'`
  ).get();
  assertEq(tbl, undefined, '1 identity_key_anchors-Tabelle existiert nicht mehr');
  sdb.close();

  // ── 2) /child-link mit voller 96-Bit-Identität → 200 (self-zertifizierend). ──
  const childFull = await makeIdentity(); // Default ist 96 Bit (Aufgabe 374)
  // 1353d: Der Verwalter unterschreibt mit — hier also eine echte Identität.
  const parent374a = await makeIdentity();
  const r2 = await post('/child-link', await signChildLink(childFull, parent374a));
  assertEq(r2.status, 200, '2 96-Bit child-link akzeptiert (Status)');
  assertEq(r2.json?.ok, true, '2 96-Bit child-link ok');

  // ── 3) Fremd-Schlüssel, der nicht zur child_id hasht → 403 key_id_mismatch. ──
  const realChild = await makeIdentity();
  const foreign = await makeIdentity();
  const linkBody = await signChildLink(realChild, 'are-parent-374-b');
  linkBody.child_public_key_jwk = foreign.jwk; // Schlüssel passt NICHT zur ID
  const r3 = await post('/child-link', linkBody);
  assertEq(r3.status, 403, '3 Fremd-Schlüssel abgewiesen (Status)');
  assertEq(r3.json?.error, 'key_id_mismatch', '3 Fehlercode key_id_mismatch');

  // ── 4) Kurze 48-Bit-ID → 403 key_id_mismatch (mit 374 abgeschaltet). ─────────
  const shortChild = await makeChildIdentity({ idBytes: 6 });
  const r4 = await post('/child-link', await signChildLink(shortChild, 'are-parent-374-c'));
  assertEq(r4.status, 403, '4 48-Bit-ID abgewiesen (Status)');
  assertEq(r4.json?.error, 'key_id_mismatch', '4 Fehlercode key_id_mismatch (kurze ID)');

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
