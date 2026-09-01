// Smoke-Test 483g — POST /push/sync-wakeup (STILLER Geräte-Abgleich-Weckruf).
//
// Der Weckruf holt ein anderes EIGENES Gerät online, damit sich beide im
// device-sync-Raum treffen und Wartendes (Profil/Kontakte/Kalender/…) per P2P
// nachziehen. Der Server speichert NICHTS — er löst nur den Plattform-Push aus.
//
// Geprüft:
//   1. sync-wakeup MIT public_key_jwk, OHNE offene WS → 200, pushed=1: das zuvor
//      registrierte FCM-Token des Ziels wird gefunden (self-zertifizierend, 424l;
//      FCM im Test nicht konfiguriert → No-Op, zählt aber als pushed).
//   2. sync-wakeup mit KAPUTTER Signatur → 403 invalid_signature.
//   3. Rate-Limit: der 6. Weckruf binnen einer Minute → 429.
//
// Lauf: node signaling-server/sync-wakeup-auth.smoke.mjs

import { spawn } from 'child_process';
import { webcrypto } from 'crypto';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { makeIdentityWide } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('sync-wakeup-auth-smoke.db');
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
async function sign(identity, data) {
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, identity.priv, new TextEncoder().encode(data));
  return Buffer.from(sig).toString('base64');
}
// Spiegelbild von registerPushToken: Signatur über device_id + token + timestamp.
async function signPushRegister(identity, token) {
  const timestamp = new Date().toISOString();
  return {
    device_id: identity.id, token, provider: 'fcm',
    signature: await sign(identity, identity.id + token + timestamp), timestamp,
    public_key_jwk: identity.jwk,
  };
}
// Spiegelbild von sendSyncWakeup: Signatur über device_id + target_device_id + timestamp.
async function signSyncWakeup(sender, targetId, { breakSig = false } = {}) {
  const timestamp = new Date().toISOString();
  const sig = await sign(sender, sender.id + targetId + timestamp);
  return {
    device_id: sender.id, target_device_id: targetId, timestamp,
    signature: breakSig ? 'AAAA' + sig.slice(4) : sig,
    public_key_jwk: sender.jwk,
  };
}

let failed = false;
try {
  await waitForReady();
  console.log('server ready');

  const phone = await makeIdentityWide();   // Ziel (wird geweckt)
  const pc = await makeIdentityWide();       // Sender (eigenes anderes Gerät)
  const token = 'fcm-sync-token-' + phone.id.slice(3, 11);

  // Ziel-Token registrieren (self-zert., ohne WS).
  const reg = await post('/push/register', await signPushRegister(phone, token));
  assertEq(reg.status, 200, '0 Ziel-Token registriert');

  // ── 1) sync-wakeup mit Key, ohne WS → 200, pushed=1 ─────────────────────────
  const r1 = await post('/push/sync-wakeup', await signSyncWakeup(pc, phone.id));
  assertEq(r1.status, 200, '1 sync-wakeup akzeptiert (self-zert., ohne WS)');
  assertEq(r1.json?.pushed, 1, '1 Ziel-Token gefunden, pushed=1');

  // ── 2) kaputte Signatur → 403 ───────────────────────────────────────────────
  const r2 = await post('/push/sync-wakeup', await signSyncWakeup(pc, phone.id, { breakSig: true }));
  assertEq(r2.status, 403, '2 kaputte Signatur abgewiesen');
  assertEq(r2.json?.error, 'invalid_signature', '2 Fehlercode invalid_signature');

  // ── 3) Rate-Limit: 5/min pro Sender, der 6. → 429 ───────────────────────────
  // r1 war Versuch 1; vier weitere füllen das Fenster, der sechste fällt durch.
  let last;
  for (let i = 0; i < 5; i++) {
    last = await post('/push/sync-wakeup', await signSyncWakeup(pc, phone.id));
  }
  assertEq(last.status, 429, '3 sechster Weckruf binnen 1 min rate-limited');
  assertEq(last.json?.error, 'rate_limit', '3 Fehlercode rate_limit');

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
