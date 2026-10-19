// Smoke-Test 2955 — the /whoami proof travels in a POST body, not in the URL.
//
// Before 2955 the app asked `GET /whoami/<id>?sig=&ts=&pubkey=` — signature and
// public key in the address, which proxies and logs write down. Now the app
// POSTs `{ sig, ts, pubkey }` (signature over `<id>whoami<ts>`, as before):
//   1. POST with the proof in the body → owner answer (fsk_stufe present).
//   2. POST with a broken signature → only the id.
//   3. POST with a stale ts (6 min) → only the id.
//   4. POST with a foreign key (fingerprint ≠ id) → only the id.
//   5. POST without a body → only the id (the existence question).
//   6. GET with the old query proof → answers like a bare GET: the proof in
//      the address is no proof any more (2955br, the legacy window is over).
//   7. bare GET → only the id.
//
// Lauf: node signaling-server/whoami-proof-body.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto } from 'crypto';
import { makeIdentity, online, whoamiOwnerRequest } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('whoami-proof-body-smoke.db');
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

const { subtle } = webcrypto;
async function sign(ident, data) {
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, ident.priv, new TextEncoder().encode(data));
  return Buffer.from(sig).toString('base64');
}
function assertEq(a, e, label) {
  if (a !== e) throw new Error(`FAIL ${label}: expected ${JSON.stringify(e)}, got ${JSON.stringify(a)}`);
  console.log(`  ok: ${label} = ${JSON.stringify(a)}`);
}
async function whoami(id, init) {
  const r = await fetch(`${BASE}/whoami/${encodeURIComponent(id)}`, init);
  return { status: r.status, json: await r.json().catch(() => null) };
}
function bodyWith(jwk, sig, ts) {
  return {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sig, ts, pubkey: jwk }),
  };
}

let failed = false;
let ws = null;
try {
  await waitForReady();
  console.log('server ready');
  const me = await makeIdentity();
  // The account row comes from the first WS login.
  ws = await online(TEST_PORT, me);
  ws.close(); ws = null;
  const ownerFields = (j) => typeof j?.fsk_stufe === 'number';

  const r1 = await whoami(me.id, await whoamiOwnerRequest(me));
  assertEq(r1.status, 200, '1 POST status');
  assertEq(ownerFields(r1.json), true, '1 POST with proof → owner fields');

  const ts2 = Date.now().toString();
  const good = await sign(me, me.id + 'whoami' + ts2);
  const r2 = await whoami(me.id, bodyWith(me.jwk, good.slice(0, -4) + 'AAAA', ts2));
  assertEq(ownerFields(r2.json), false, '2 broken signature → no owner fields');

  const ts3 = String(Date.now() - 6 * 60 * 1000);
  const r3 = await whoami(me.id, bodyWith(me.jwk, await sign(me, me.id + 'whoami' + ts3), ts3));
  assertEq(ownerFields(r3.json), false, '3 stale ts → no owner fields');

  const other = await makeIdentity();
  const ts4 = Date.now().toString();
  const r4 = await whoami(me.id, bodyWith(other.jwk, await sign(other, me.id + 'whoami' + ts4), ts4));
  assertEq(ownerFields(r4.json), false, '4 foreign key → no owner fields');

  const r5 = await whoami(me.id, { method: 'POST' });
  assertEq(r5.status, 200, '5 POST without body status');
  assertEq(JSON.stringify(Object.keys(r5.json ?? {})), JSON.stringify(['device_id']), '5 POST without body → only the id');

  // The old form, built here: a valid owner proof in the query (?sig&ts&pubkey).
  const ts6 = Date.now().toString();
  const q6 = new URLSearchParams({ sig: await sign(me, me.id + 'whoami' + ts6), ts: ts6, pubkey: JSON.stringify(me.jwk) });
  const r6res = await fetch(`${BASE}/whoami/${encodeURIComponent(me.id)}?${q6}`);
  const r6 = { status: r6res.status, json: await r6res.json().catch(() => null) };
  assertEq(r6.status, 200, '6 GET old query proof status (like a bare GET)');
  assertEq(ownerFields(r6.json), false, '6 GET old query proof → no owner fields (2955br)');
  assertEq(JSON.stringify(Object.keys(r6.json ?? {})), JSON.stringify(['device_id']), '6 GET old query proof → only the id');

  const r7 = await whoami(me.id);
  assertEq(r7.status, 200, '7 bare GET status');
  assertEq(JSON.stringify(Object.keys(r7.json ?? {})), JSON.stringify(['device_id']), '7 bare GET → only the id');

  console.log('\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.message || e));
  for (const l of childOutput.slice(-20)) console.error(l.trimEnd());
} finally {
  try { ws?.close(); } catch {}
  child.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 200));
  process.exit(failed ? 1 : 0);
}
