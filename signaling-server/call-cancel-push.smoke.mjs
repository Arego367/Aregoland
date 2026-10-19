// Smoke-Test 424n — Anruf-Rücknahme /push/cancel.
//
// Der Anrufer hat aufgelegt, BEVOR der Angerufene angenommen hat. /push/cancel
// schickt { _t:'callcancel', room } an alle Geräte des Angerufenen, damit deren
// klingelnde Benachrichtigung weggeräumt wird. Geprüft wird (FCM im Test aus,
// also pushed=0 — getestet wird das Gating per Status/Fehlercode):
//   1. Gültige Anrufer-Signatur                 → 200 ok (kein Kinderschutz-Gate).
//   2. Verfälschte Anrufer-Signatur             → 403 invalid_signature.
//   3. Fehlende Felder                          → 400 missing_fields.
//   4. 2943: more than 20 per minute and sender  → 429 rate_limit.
//
// Lauf: node signaling-server/call-cancel-push.smoke.mjs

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
const TEST_DB = smokeDbPath('call-cancel-smoke.db');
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
// 2943 (B LOW 14c): mirrors sendCallCancelPush — the v2 string names the route.
async function cancelPush(caller, targetId, room, tamper = false) {
  const timestamp = new Date().toISOString();
  let signature = await sign(caller, `aregoland/push-cancel/v2|${caller.id}|${targetId}|${room}|${timestamp}`);
  if (tamper) signature = signature.slice(0, -4) + 'AAAA';
  return post('/push/cancel', { device_id: caller.id, target_device_id: targetId, room, signature, timestamp, sig_v: 2 });
}

let failed = false;
let sockets = [];
try {
  await waitForReady();
  console.log('server ready');

  const caller = await makeIdentity();
  const target = await makeIdentity();
  // 1701e: Die Verzeichnis-Einträge dieser Personas sind raus. Sie waren
  // Beiwerk — geprüft wird hier das Gating von /push/cancel per Status und
  // Fehlercode, und die Anrufer-Signatur hängt seit 374 am live im WS-Login
  // bewiesenen Schlüssel, nicht am Verzeichnis.
  // Das öffentliche Personen-Verzeichnis ist inzwischen ganz entfallen.
  // Anrufer online — Signatur wird (WS-unabhängig oder via WS-Schlüssel) geprüft.
  sockets = [await online(TEST_PORT, caller, { fsk: 18 })];

  const room = `${caller.id}:${target.id}`;

  // 1) Gültige Signatur → 200 ok. Kein Kinderschutz-Gate beim Zurücknehmen.
  const r1 = await cancelPush(caller, target.id, room);
  assertEq(r1.status, 200, '1 valid cancel status');
  assertEq(r1.json?.ok, true, '1 valid cancel ok');

  // 2) Verfälschte Signatur → 403.
  const r2 = await cancelPush(caller, target.id, room, true);
  assertEq(r2.status, 403, '2 tampered sig status');
  assertEq(r2.json?.error, 'invalid_signature', '2 tampered sig error');

  // 2b) 2943 (B LOW 14c): domain separation — a v2 signature made for
  //     /push/reject (same fields) is refused here; so is the legacy string
  //     without `sig_v: 2` (2955br: the window for old app versions is over).
  {
    const timestamp = new Date().toISOString();
    const signature = await sign(caller, `aregoland/push-reject/v2|${caller.id}|${target.id}|${room}|${timestamp}`);
    const r = await post('/push/cancel', { device_id: caller.id, target_device_id: target.id, room, signature, timestamp, sig_v: 2 });
    assertEq(r.status, 403, '2b another route\'s v2 signature refused');
    const ts2 = new Date().toISOString();
    const legacy = await sign(caller, caller.id + target.id + room + ts2);
    const l = await post('/push/cancel', { device_id: caller.id, target_device_id: target.id, room, signature: legacy, timestamp: ts2 });
    assertEq(l.status, 403, '2b legacy signature refused (2955br)');
    assertEq(l.json?.error, 'invalid_signature', '2b legacy signature error');
  }

  // 3) Fehlende Felder → 400.
  const r3 = await post('/push/cancel', { device_id: caller.id });
  assertEq(r3.status, 400, '3 missing fields status');
  assertEq(r3.json?.error, 'missing_fields', '3 missing fields error');

  // 4) 2943: a pot per sender — 20 per minute, then 429 (before: unlimited,
  //    and every request woke all of the target's devices).
  let last = null;
  // Only accepted requests count (the pot sits behind the signature check):
  // test 1 + 19 here = 20; the refused ones of 2 and 2b do not count.
  for (let i = 0; i < 19; i += 1) last = await cancelPush(caller, target.id, room);
  assertEq(last.status, 200, '4 20th cancel in the minute still passes');
  const r4 = await cancelPush(caller, target.id, room);
  assertEq(r4.status, 429, '4 21st cancel in the minute → 429');
  assertEq(r4.json?.error, 'rate_limit', '4 error');
  // … per sender: another caller is not held by it.
  const other = await makeIdentity();
  sockets.push(await online(TEST_PORT, other, { fsk: 18 }));
  const r5 = await cancelPush(other, target.id, `${other.id}:${target.id}`);
  assertEq(r5.status, 200, '5 another sender is not affected');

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
