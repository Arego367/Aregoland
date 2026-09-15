// Smoke-Test 440an — Anruf-Ablehnung /push/reject.
//
// Gegenstück zu /push/cancel: Der ANGERUFENE hat abgelehnt. /push/reject schickt
// { _t:'callreject', room } an alle Geräte des ANRUFERS, damit dessen Wähl-/
// Klingel-Bildschirm sofort verstummt und „Anruf abgelehnt" zeigt — auch wenn die
// P2P-Verbindung zwischen beiden noch nicht stand. Geprüft wird (FCM im Test aus,
// also pushed=0 — getestet wird das Gating per Status/Fehlercode):
//   1. Gültige Angerufenen-Signatur             → 200 ok (kein Kinderschutz-Gate).
//   2. Verfälschte Signatur                      → 403 invalid_signature.
//   3. Fehlende Felder                           → 400 missing_fields.
//
// Lauf: node signaling-server/call-reject-push.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto } from 'crypto';
import { makeIdentity, online } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('call-reject-smoke.db');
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
async function sign(ident, data) {
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, ident.priv, new TextEncoder().encode(data));
  return Buffer.from(sig).toString('base64');
}
// device_id = der ABLEHNENDE (Angerufene), target = der ANRUFER.
async function rejectPush(callee, callerId, room, tamper = false) {
  const timestamp = new Date().toISOString();
  let signature = await sign(callee, callee.id + callerId + room + timestamp);
  if (tamper) signature = signature.slice(0, -4) + 'AAAA';
  return post('/push/reject', { device_id: callee.id, target_device_id: callerId, room, signature, timestamp });
}

let failed = false;
let sockets = [];
try {
  await waitForReady();
  console.log('server ready');

  const caller = await makeIdentity();
  const callee = await makeIdentity();
  // 1701e: Die Verzeichnis-Einträge dieser Personas sind raus. Sie waren
  // Beiwerk — geprüft wird hier das Gating von /push/reject per Status und
  // Fehlercode, und die Anrufer-Signatur hängt seit 374 am live im WS-Login
  // bewiesenen Schlüssel, nicht am Verzeichnis. Entstehen konnten sie nur, weil
  // `POST /directory` seinen FSK-Riegel übersprang, solange es für das Gerät
  // keine `user_auth`-Zeile gab; ein Konto ohne Anker gehört nicht ins
  // öffentliche Verzeichnis. Der Riegel selbst steht in
  // `signaling-server/directory-anchor-required.smoke.mjs`.
  // Angerufener online — Signatur wird (WS-unabhängig oder via WS-Schlüssel) geprüft.
  sockets = [await online(TEST_PORT, callee, { fsk: 18 })];

  const room = `${caller.id}:${callee.id}`;

  // 1) Gültige Signatur → 200 ok. Kein Kinderschutz-Gate beim Ablehnen.
  const r1 = await rejectPush(callee, caller.id, room);
  assertEq(r1.status, 200, '1 valid reject status');
  assertEq(r1.json?.ok, true, '1 valid reject ok');

  // 2) Verfälschte Signatur → 403.
  const r2 = await rejectPush(callee, caller.id, room, true);
  assertEq(r2.status, 403, '2 tampered sig status');
  assertEq(r2.json?.error, 'invalid_signature', '2 tampered sig error');

  // 3) Fehlende Felder → 400.
  const r3 = await post('/push/reject', { device_id: callee.id });
  assertEq(r3.status, 400, '3 missing fields status');
  assertEq(r3.json?.error, 'missing_fields', '3 missing fields error');

  console.log('\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.message || e));
  for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
} finally {
  try { for (const s of sockets) s.close(); } catch {}
  child.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 200));
  process.exit(failed ? 1 : 0);
}
