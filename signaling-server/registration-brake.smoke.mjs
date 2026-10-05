// 2942d — registration routes: per-IP brakes and the case-blind self-link guard.
//
//  1. GET /identity/id-taken answers 30 times a minute per IP, the 31st is 429.
//  2. POST /eudi/recover: 10 times a minute per HASH, the 11th for that hash is
//     429 (2942aj); per IP it answers 120 a minute (carrier NAT), the 121st is 429.
//  3. /child-link refuses a "parent" that is the child's own ID in other case
//     (abcd… vs ABCD… — deviceIdHex is case-blind, the guard was literal).
// Runs with REGISTRATION_BRAKE_REAL=1: smoke runs otherwise scale the brakes
// out of the way (server.js, REGISTRATION_BRAKE_SCALE).
//
// Run: node signaling-server/registration-brake.smoke.mjs
import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { makeIdentityWide, signChildLink } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('registration-brake-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '', REGISTRATION_BRAKE_REAL: '1' },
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
let failed = false;
try {
  await waitForReady();
  console.log('server ready');

  // ── 1) /identity/id-taken ──────────────────────────────────────────────────
  let lastTaken = 0;
  for (let i = 0; i < 30; i++) {
    const r = await fetch(`${BASE}/identity/id-taken?device_id=${'a'.repeat(23)}${i % 10}`);
    lastTaken = r.status;
  }
  assertEq(lastTaken, 200, '1 30th id-taken still answered');
  const t31 = await fetch(`${BASE}/identity/id-taken?device_id=${'b'.repeat(24)}`);
  assertEq(t31.status, 429, '1 31st id-taken within a minute braked');

  // ── 2) /eudi/recover ───────────────────────────────────────────────────────
  let lastRecover = 0;
  for (let i = 0; i < 10; i++) {
    lastRecover = (await post('/eudi/recover', { eudi_hash: 'samehash' })).status;
  }
  assert(lastRecover !== 429, '2 10th recover of one hash not braked');
  assertEq((await post('/eudi/recover', { eudi_hash: 'samehash' })).status, 429, '2 11th recover of one hash within a minute braked');
  // 11 IP slots are taken; 109 starts with other anchors behind the same IP pass.
  let braked = 0;
  for (let i = 0; i < 109; i++) {
    if ((await post('/eudi/recover', { eudi_hash: `nohash-${i}` })).status === 429) braked++;
  }
  assertEq(braked, 0, '2 120 recovers a minute from one IP (other anchors) not braked');
  assertEq((await post('/eudi/recover', { eudi_hash: 'nohash-x' })).status, 429, '2 121st recover from one IP within a minute braked');

  // ── 3) self-link in other case ─────────────────────────────────────────────
  const kid = await makeIdentityWide();
  const flipped = kid.id === kid.id.toLowerCase() ? kid.id.toUpperCase() : kid.id.toLowerCase();
  assert(flipped !== kid.id, '3 the ID has letters to flip');
  const r3 = await post('/child-link', await signChildLink(kid, flipped, { guardian: false }));
  assertEq(r3.status, 400, '3 /child-link with own ID in other case refused');
  assertEq(r3.json?.error, 'self_link', '3 error self_link');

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
