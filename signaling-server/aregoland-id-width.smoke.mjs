// Regression Aufgabe 329a — breitere Aregoland-ID (96 Bit / 12 Bytes).
//
// Die Aregoland-ID ist der SHA-256-Fingerabdruck des Public-Keys. Bisher 6 Bytes
// (48 Bit), ab 329a 12 Bytes (96 Bit, AC-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX). Der
// selbst-zertifizierende Pfad im Server (deriveAregolandIdFromJwk +
// aregolandIdSelfCertifies) leitet immer die volle 12-Byte-Form ab und akzeptiert
// die behauptete ID, wenn sie die volle Form (neu) ODER ihr 6-Byte-Präfix (alt)
// ist. So bleiben bestehende kurze IDs ohne Migration gültig.
//
// Geprüft:
//   1. Neue 12-Byte-ID zertifiziert sich selbst: /child-link 200 (Anker auf den
//      vollen Schlüssel gesetzt) und /whoami liefert Eigentümer-Felder.
//   2. Bestehende 6-Byte-ID bleibt gültig (Abwärtskompatibilität): /child-link 200.
//   3. Eine 12-Byte-ID, deren Schlüssel NICHT zur behaupteten ID hasht (ein Hex-
//      Zeichen verdreht), wird abgewiesen: /child-link 403 key_id_mismatch.
//
// Lauf: node signaling-server/aregoland-id-width.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import Database from 'better-sqlite3';
import { makeIdentity, makeIdentityWide, signChildLink, signWhoamiQuery } from './test-child-identity.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = '/tmp/aregoland-id-width-smoke.db';
const TEST_PORT = '33894';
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
child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try { const r = await fetch(`${BASE}/api/health`); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not ready');
}
function assertEq(a, e, label) {
  if (a !== e) throw new Error(`FAIL ${label}: expected ${JSON.stringify(e)}, got ${JSON.stringify(a)}`);
  console.log(`  ok: ${label} = ${JSON.stringify(a)}`);
}
function assert(cond, label) {
  if (!cond) throw new Error(`FAIL ${label}`);
  console.log(`  ok: ${label}`);
}
async function post(path, body) {
  const r = await fetch(`${BASE}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}
async function whoami(id, signer) {
  const q = signer ? await signWhoamiQuery(signer) : '';
  const r = await fetch(`${BASE}/whoami/${encodeURIComponent(id)}${q}`);
  return { status: r.status, json: await r.json().catch(() => null) };
}
function openSeedDb() {
  const sdb = new Database(TEST_DB);
  sdb.pragma('journal_mode = WAL');
  return sdb;
}
function readAnchor(sdb, id) {
  const row = sdb.prepare(`SELECT public_key_jwk FROM identity_key_anchors WHERE aregoland_id = ?`).get(id);
  return row ? JSON.parse(row.public_key_jwk) : null;
}

let failed = false;
try {
  await waitForReady();
  console.log('server ready');
  const sdb = openSeedDb();

  // ── 1) Neue 12-Byte-ID zertifiziert sich selbst. ────────────────────────────
  const wide = await makeIdentityWide();
  assert(wide.id.replace(/^AC-/, '').replace(/-/g, '').length === 24, '1 neue ID hat 24 Hex-Zeichen (96 Bit)');
  const PARENT = 'are-parent-329-a';
  const r1 = await post('/child-link', await signChildLink(wide, PARENT));
  assertEq(r1.status, 200, '1 /child-link mit 12-Byte-ID akzeptiert');
  assertEq(r1.json?.ok, true, '1 /child-link ok');
  const anchor1 = readAnchor(sdb, wide.id);
  assertEq(anchor1?.x, wide.jwk.x, '1 Anker auf vollen 12-Byte-Schlüssel gesetzt (x)');
  const w1 = await whoami(wide.id, wide);
  assertEq(w1.json?.guardian_1, PARENT, '1 /whoami als Eigentümer → guardian_1 sichtbar');

  // ── 2) Bestehende 6-Byte-ID bleibt gültig (Abwärtskompatibilität). ──────────
  const legacy = await makeIdentity(); // Standard = 6 Bytes
  assert(legacy.id.replace(/^AC-/, '').replace(/-/g, '').length === 12, '2 Alt-ID hat 12 Hex-Zeichen (48 Bit)');
  const r2 = await post('/child-link', await signChildLink(legacy, 'are-parent-329-b'));
  assertEq(r2.status, 200, '2 /child-link mit bestehender 6-Byte-ID weiter akzeptiert');
  assertEq(r2.json?.ok, true, '2 /child-link ok (Abwärtskompatibilität)');

  // ── 3) 12-Byte-ID, deren Schlüssel NICHT zur ID hasht → abgewiesen. ─────────
  // Letztes Hex-Zeichen verdrehen (Länge bleibt 24, Format gültig) — der
  // mitgelieferte Schlüssel hasht nicht mehr auf diese ID.
  const mismatch = await makeIdentityWide();
  const lastChar = mismatch.id.slice(-1);
  const tamperedTail = lastChar === 'A' ? 'B' : 'A';
  const tampered = { ...mismatch, id: mismatch.id.slice(0, -1) + tamperedTail };
  const r3 = await post('/child-link', await signChildLink(tampered, 'are-attacker-329'));
  assertEq(r3.status, 403, '3 nicht-passender Schlüssel abgewiesen (Status)');
  assertEq(r3.json?.error, 'key_id_mismatch', '3 Fehlercode key_id_mismatch');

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
