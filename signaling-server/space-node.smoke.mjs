// Smoke-Test für Aufgabe 1217a — Knoten-Datenmodell + Server-Endpoints.
//
// Bringt den Signaling-Server in einem Sub-Prozess auf einem freien Port hoch,
// dann happy-path-Test: Pairing-Token erzeugen → Token einlösen (Daemon-Simulation)
// → Knoten in der Liste sehen → Knoten widerrufen → leere Liste.
// Plus Negativ-Pfad: zweites Einlösen desselben Tokens → 409.
//
// Lauf: `node signaling-server/space-node.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = '/tmp/aregoland-space-node-smoke.db';
const TEST_PORT = '33717';
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: {
    ...process.env,
    DB_PATH: TEST_DB,
    PORT: TEST_PORT,
    NODE_ENV: 'test',
    S3_BUCKET: '',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});

const childOutput = [];
child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
child.on('exit', (code) => {
  if (code !== null && code !== 0) {
    process.stderr.write(`\nserver subprocess exited unexpectedly (code=${code})\n`);
    for (const [k, v] of childOutput) process.stderr.write(`[${k}] ${v}`);
  }
});

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server did not become ready in time');
}

function assertEq(actual, expected, label) {
  if (actual !== expected) {
    throw new Error(`assertion failed: ${label} — expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

function assertTrue(cond, label) {
  if (!cond) throw new Error(`assertion failed: ${label}`);
}

function assertJsonContentType(res, label) {
  const ct = res.headers.get('content-type') || '';
  if (!ct.includes('application/json')) {
    throw new Error(`assertion failed: ${label} — expected application/json, got "${ct}"`);
  }
}

async function run() {
  await waitForReady();

  const SPACE_ID = 'sp-smoke-1217a';
  const FOUNDER = 'aid-founder-smoke';
  const ROOMS = ['room-public-stream', 'room-fans-only'];

  // 1. Token erzeugen
  let res = await fetch(`${BASE}/space-node/pairing-token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ space_id: SPACE_ID, created_by: FOUNDER, scoped_rooms: ROOMS, label: 'Disney-NAS' }),
  });
  assertEq(res.status, 200, 'pairing-token status');
  assertJsonContentType(res, 'pairing-token content-type');
  const tokenResp = await res.json();
  assertTrue(typeof tokenResp.token === 'string' && tokenResp.token.length >= 40, 'token must be hoch-entropisch');
  assertEq(tokenResp.space_id, SPACE_ID, 'token space_id');
  assertEq(JSON.stringify(tokenResp.scoped_rooms), JSON.stringify(ROOMS), 'token scoped_rooms');
  assertEq(tokenResp.ttl_seconds, 600, 'token ttl 10 min');
  const expiresAtMs = new Date(tokenResp.expires_at).getTime();
  assertTrue(expiresAtMs > Date.now() + 9 * 60 * 1000, 'token expiry > 9 min in future');

  // 2. Daemon löst Token ein
  res = await fetch(`${BASE}/space-node/redeem`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: tokenResp.token, public_key: 'pubkey-base64-FAKE', label: 'Disney-NAS (daemon)' }),
  });
  assertEq(res.status, 200, 'redeem status');
  assertJsonContentType(res, 'redeem content-type');
  const redeemResp = await res.json();
  assertEq(redeemResp.ok, true, 'redeem ok');
  const node = redeemResp.node;
  assertTrue(typeof node.id === 'string' && node.id.startsWith('node-'), 'node.id format');
  assertEq(node.space_id, SPACE_ID, 'node.space_id');
  assertEq(node.public_key, 'pubkey-base64-FAKE', 'node.public_key');
  assertEq(node.label, 'Disney-NAS (daemon)', 'node.label override');
  assertEq(JSON.stringify(node.scoped_rooms), JSON.stringify(ROOMS), 'node.scoped_rooms');
  assertEq(node.status, 'active', 'node.status');

  // 3. Zweiter Redeem desselben Tokens → 409
  res = await fetch(`${BASE}/space-node/redeem`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: tokenResp.token, public_key: 'attacker-pub' }),
  });
  assertEq(res.status, 409, 'second redeem must be 409');
  assertJsonContentType(res, 'second redeem content-type');
  const conflictResp = await res.json();
  assertEq(conflictResp.error, 'token_already_used', 'second redeem error code');

  // 4. Liste
  res = await fetch(`${BASE}/space-nodes?space_id=${encodeURIComponent(SPACE_ID)}`);
  assertEq(res.status, 200, 'list status');
  assertJsonContentType(res, 'list content-type');
  const listResp = await res.json();
  assertEq(listResp.nodes.length, 1, 'list length');
  assertEq(listResp.nodes[0].id, node.id, 'list contains our node');

  // 5. Widerruf
  res = await fetch(`${BASE}/space-node/${encodeURIComponent(node.id)}`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ revoked_by: FOUNDER }),
  });
  assertEq(res.status, 200, 'delete status');
  assertJsonContentType(res, 'delete content-type');
  const delResp = await res.json();
  assertEq(delResp.status, 'revoked', 'delete revoked');

  // 6. Liste leer (ohne include_revoked)
  res = await fetch(`${BASE}/space-nodes?space_id=${encodeURIComponent(SPACE_ID)}`);
  const listAfter = await res.json();
  assertEq(listAfter.nodes.length, 0, 'list empty after revoke');

  // 7. Liste mit include_revoked=1 zeigt den Eintrag mit Status revoked
  res = await fetch(`${BASE}/space-nodes?space_id=${encodeURIComponent(SPACE_ID)}&include_revoked=1`);
  const listAudit = await res.json();
  assertEq(listAudit.nodes.length, 1, 'audit list contains revoked node');
  assertEq(listAudit.nodes[0].status, 'revoked', 'audit list status revoked');
  assertEq(listAudit.nodes[0].revoked_by, FOUNDER, 'audit list revoked_by');

  // 8. Negativ: ungültiger Token → 404
  res = await fetch(`${BASE}/space-node/redeem`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: 'nope', public_key: 'p' }),
  });
  assertEq(res.status, 404, 'unknown token must be 404');

  // 9. Negativ: pairing-token ohne space_id → 400
  res = await fetch(`${BASE}/space-node/pairing-token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ created_by: FOUNDER }),
  });
  assertEq(res.status, 400, 'missing space_id must be 400');

  console.log('OK — space-node.smoke 1217a (9 Checks)');
}

try {
  await run();
  child.kill('SIGTERM');
  process.exit(0);
} catch (err) {
  console.error('FAIL:', err.message);
  for (const [k, v] of childOutput) process.stderr.write(`[${k}] ${v}`);
  child.kill('SIGTERM');
  process.exit(1);
}
