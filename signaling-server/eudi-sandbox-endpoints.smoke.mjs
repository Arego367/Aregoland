// 3304 — the EUDI sandbox round trip at the server's doors (`/eudi/sandbox/*`).
// The verifier itself is measured in `eudi-sandbox.smoke.mjs`; this run holds
// what server.js adds around it:
//   1. Lever off (no env, no INSTANCE_ID) → `info` says off, every other door 404.
//   2. `INSTANCE_ID=prod` never opens it, even with AREGOLAND_EUDI_SANDBOX=1 —
//      the sandbox trusts simulated ID cards.
//   3. Lever on: `info` is enabled but not ready — the access certificate in
//      the code (3304j) was issued for dev's key, not this fresh database's; the CSR for the registrar comes out as PKCS#10 PEM.
//   4. `start` needs the device's own signature: none → 400, a foreign key on
//      a foreign id → 403, a valid one reaches the verifier, which refuses
//      honestly with `no_access_certificate` (503) — nothing started.
//   5. Wallet doors for an unknown round trip → 404; the level is unchanged.
//
// Run: node signaling-server/eudi-sandbox-endpoints.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto } from 'crypto';
import { makeChildIdentity, whoamiOwnerRequest, online } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const b64 = (buf) => Buffer.from(new Uint8Array(buf)).toString('base64');

const servers = [];
async function startServer(label, extraEnv) {
  const db = smokeDbPath(`eudi-sandbox-${label}-smoke.db`);
  for (const q of [db, db + '-wal', db + '-shm']) { try { if (existsSync(q)) unlinkSync(q); } catch {} }
  const port = await smokePort();
  const env = { ...process.env, DB_PATH: db, PORT: port, NODE_ENV: 'test', S3_BUCKET: '', ...extraEnv };
  delete env.AREGOLAND_EUDI_SANDBOX;
  if (!extraEnv.INSTANCE_ID) delete env.INSTANCE_ID;
  Object.assign(env, extraEnv);
  const proc = spawn(process.execPath, [resolve(__dirname, 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  proc.out = [];
  proc.stdout.on('data', (b) => proc.out.push(b.toString()));
  proc.stderr.on('data', (b) => proc.out.push(b.toString()));
  proc.on('exit', (code) => { proc.exited = { code }; });
  const s = { label, db, port, base: `http://127.0.0.1:${port}`, proc };
  servers.push(s);
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (proc.exited) throw new Error(`${label}: server exited (code=${proc.exited.code})`);
    try { if ((await fetch(`${s.base}/api/health`, { signal: AbortSignal.timeout(1000) })).ok) return s; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`${label}: server not ready`);
}

let failed = false;
function assertEq(a, e, label) {
  if (a !== e) { console.error(`FAIL ${label}: expected ${JSON.stringify(e)}, got ${JSON.stringify(a)}`); failed = true; return; }
  console.log(`  ok: ${label} = ${JSON.stringify(a)}`);
}
async function get(s, path) {
  const r = await fetch(`${s.base}${path}`);
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  return { status: r.status, json, text, type: r.headers.get('content-type') };
}
async function post(s, path, body) {
  const r = await fetch(`${s.base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null) };
}
async function signStart(identity, { signedId = null } = {}) {
  const ts = new Date().toISOString();
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, identity.priv,
    new TextEncoder().encode((signedId ?? identity.id) + 'eudi_sandbox_start' + ts));
  return { device_id: identity.id, signature: b64(sig), timestamp: ts };
}
async function stufe(s, identity) {
  const init = await whoamiOwnerRequest(identity);
  return (await (await fetch(`${s.base}/whoami/${encodeURIComponent(identity.id)}`, init)).json().catch(() => null))?.fsk_stufe;
}

const sockets = [];
try {
  const [off, prod, on] = await Promise.all([
    startServer('off', {}),
    startServer('prod', { INSTANCE_ID: 'prod', AREGOLAND_EUDI_SANDBOX: '1' }),
    startServer('on', { AREGOLAND_EUDI_SANDBOX: '1' }),
  ]);
  console.log('servers ready');

  // ── 1) Off by default ────────────────────────────────────────────────────
  const offInfo = await get(off, '/eudi/sandbox/info');
  assertEq(offInfo.status, 200, '1 info answers when off');
  assertEq(offInfo.json?.enabled, false, '1 off by default');
  assertEq((await get(off, '/eudi/sandbox/csr')).status, 404, '1 csr closed when off');
  assertEq((await post(off, '/eudi/sandbox/start', {})).json?.error, 'eudi_sandbox_off', '1 start closed when off');

  // ── 2) Never on the live instance ────────────────────────────────────────
  assertEq((await get(prod, '/eudi/sandbox/info')).json?.enabled, false, '2 INSTANCE_ID=prod stays off despite the env');
  assertEq((await get(prod, '/eudi/sandbox/csr')).status, 404, '2 prod: csr closed');

  // ── 3) On, without a certificate ─────────────────────────────────────────
  const onInfo = await get(on, '/eudi/sandbox/info');
  assertEq(onInfo.json?.enabled, true, '3 lever on');
  assertEq(onInfo.json?.ready, false, '3 not ready: the certificate in the code is not for this database\'s key');
  const csr = await get(on, '/eudi/sandbox/csr?org=Aregoland');
  assertEq(csr.status, 200, '3 csr answers');
  assertEq(csr.type, 'application/pkcs10', '3 csr content type');
  assertEq(csr.text.startsWith('-----BEGIN CERTIFICATE REQUEST-----'), true, '3 csr is PEM');
  assertEq((await get(on, '/eudi/sandbox/csr?org=%3Cscript%3E')).status, 400, '3 csr refuses an odd organisation name');

  // ── 4) start needs the device ────────────────────────────────────────────
  const konto = await makeChildIdentity();
  const fremder = await makeChildIdentity();
  sockets.push(await online(on.port, konto));
  assertEq(await stufe(on, konto), 0, '4 precondition: the account is at 0');
  assertEq((await post(on, '/eudi/sandbox/start', { device_id: konto.id })).status, 400, '4 no signature → 400');
  const angriff = await post(on, '/eudi/sandbox/start', {
    ...(await signStart(fremder, { signedId: konto.id })), device_id: konto.id, public_key_jwk: fremder.jwk,
  });
  assertEq(angriff.status, 403, '4 foreign key on a foreign id → 403');
  const echt = await post(on, '/eudi/sandbox/start', await signStart(konto));
  assertEq(echt.status, 503, '4 a valid start reaches the verifier');
  assertEq(echt.json?.error, 'no_access_certificate', '4 … which says what is missing');

  // ── 5) Wallet doors ──────────────────────────────────────────────────────
  assertEq((await get(on, '/eudi/sandbox/request/AAAAAAAAAAAAAAAAAAAAAAAA')).status, 404, '5 unknown request → 404');
  assertEq((await get(on, '/eudi/sandbox/status/AAAAAAAAAAAAAAAAAAAAAAAA')).status, 404, '5 unknown status → 404');
  const resp = await fetch(`${on.base}/eudi/sandbox/response/AAAAAAAAAAAAAAAAAAAAAAAA`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'response=x.y.z.a.b' });
  assertEq(resp.status, 410, '5 answer to an unknown round trip → 410');
  assertEq(await stufe(on, konto), 0, '5 the level is unchanged');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.message || e));
  for (const s of servers) for (const l of s.proc.out.slice(-8)) console.error(`[${s.label}] ${l.trimEnd()}`);
} finally {
  for (const ws of sockets) { try { ws.close(); } catch {} }
  for (const s of servers) {
    s.proc.kill('SIGKILL');
    for (const q of [s.db, s.db + '-wal', s.db + '-shm']) { try { if (existsSync(q)) unlinkSync(q); } catch {} }
  }
  console.log(failed ? 'eudi-sandbox-endpoints smoke: FAIL' : 'eudi-sandbox-endpoints smoke: ALL PASS');
  process.exit(failed ? 1 : 0);
}
