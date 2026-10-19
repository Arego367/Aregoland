// Regression Aufgabe 329a / 374 — Breite der Aregoland-ID (96 Bit / 12 Bytes).
//
// Die Aregoland-ID ist der SHA-256-Fingerabdruck des Public-Keys. Mit Aufgabe 374
// (Server hält keinen Schlüssel-Vorrat mehr) gilt NUR noch die volle 12-Byte-Form
// (96 Bit, 24 Hex) als selbst-zertifizierend. Die kurzen 48-Bit-IDs waren nur mit
// dem früheren Server-Anker (283) gegen eine Fingerabdruck-Kollision geschützt;
// mit dem Wegfall des Ankers müssen sie abgeschaltet werden, sonst klafft ein Loch.
//
// Geprüft:
//   1. Volle 12-Byte-ID zertifiziert sich selbst: /child-link 200 und /whoami
//      liefert Eigentümer-Felder (selbst-zertifizierend, kein Server-Schlüssel).
//   2. Kurze 6-Byte-ID (48 Bit) wird ABGEWIESEN: /child-link 403 key_id_mismatch.
//   3. Eine 12-Byte-ID, deren Schlüssel NICHT zur behaupteten ID hasht (ein Hex-
//      Zeichen verdreht), wird abgewiesen: /child-link 403 key_id_mismatch.
//
// Lauf: node signaling-server/aregoland-id-width.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { makeIdentity, makeIdentityWide, signChildLink, whoamiOwnerRequest } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('id-width-smoke.db');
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
  const init = signer ? await whoamiOwnerRequest(signer) : undefined;
  const r = await fetch(`${BASE}/whoami/${encodeURIComponent(id)}`, init);
  return { status: r.status, json: await r.json().catch(() => null) };
}
let failed = false;
try {
  await waitForReady();
  console.log('server ready');

  // ── 1) Volle 12-Byte-ID zertifiziert sich selbst. ───────────────────────────
  const wide = await makeIdentityWide();
  assert(wide.id.replace(/^AC-/, '').replace(/-/g, '').length === 24, '1 neue ID hat 24 Hex-Zeichen (96 Bit)');
  // 1353d: Der Verwalter unterschreibt mit — also braucht der Test hier eine
  // ganze Identität statt einer erfundenen Kennung.
  const parent = await makeIdentityWide();
  const PARENT = parent.id;
  const r1 = await post('/child-link', await signChildLink(wide, parent));
  assertEq(r1.status, 200, '1 /child-link mit 12-Byte-ID akzeptiert');
  assertEq(r1.json?.ok, true, '1 /child-link ok');
  const w1 = await whoami(wide.id, wide);
  assertEq(w1.json?.guardian_1, PARENT, '1 /whoami als Eigentümer → guardian_1 sichtbar');

  // ── 2) Kurze 6-Byte-ID (48 Bit) wird mit 374 abgewiesen. ────────────────────
  const legacy = await makeIdentity({ idBytes: 6 });
  assert(legacy.id.replace(/^AC-/, '').replace(/-/g, '').length === 12, '2 kurze ID hat 12 Hex-Zeichen (48 Bit)');
  const r2 = await post('/child-link', await signChildLink(legacy, 'are-parent-329-b'));
  assertEq(r2.status, 403, '2 /child-link mit 48-Bit-ID abgewiesen (Status)');
  assertEq(r2.json?.error, 'key_id_mismatch', '2 Fehlercode key_id_mismatch (48 Bit abgeschaltet)');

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
