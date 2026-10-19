// Smoke-Test 2955cq — the proof of a signed GET travels in headers, not in
// the address. A signature in the URL lands in every access log and proxy on
// the way (the leak 2955e closed for /whoami). The server reads
// `x-aregoland-signature`, `x-aregoland-timestamp`, `x-aregoland-pubkey`
// (`proofField` in server.js; since 2955br there is no query fallback — see
// proof-headers-routes.smoke.mjs B). Per route, with NOTHING signed in the URL:
//   a) a good proof in the headers → accepted (2xx);
//   b) the same with a tampered signature → refused (401/403).
// Routes: /contact-request-policy/:id, /join-requests/mine/:id,
// /space-bans-for-user, /soft-blocks, /account/export/:id.
//
// Lauf: node signaling-server/proof-headers.smoke.mjs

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
const TEST_DB = smokeDbPath('proof-headers-smoke.db');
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
function assertEq(a, e, label) {
  if (a !== e) throw new Error(`FAIL ${label}: expected ${JSON.stringify(e)}, got ${JSON.stringify(a)}`);
  console.log(`  ok: ${label} = ${JSON.stringify(a)}`);
}
async function sign(ident, data) {
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, ident.priv, new TextEncoder().encode(data));
  return Buffer.from(sig).toString('base64');
}
const tamper = (sig) => (sig[0] === 'A' ? 'B' : 'A') + sig.slice(1);
const hdr = (ident, signature, timestamp) => ({
  'x-aregoland-signature': signature,
  'x-aregoland-timestamp': String(timestamp),
  'x-aregoland-pubkey': JSON.stringify(ident.jwk),
});
const noSigInUrl = (url) => !/[?&](sig|signature|ts|timestamp|pubkey|caller_pubkey)=/.test(url);

// Each route: build URL + canonical; return { url, canonical, timestamp, extraHeaders }.
const ROUTES = {
  'contact-request-policy': (me) => {
    const ts = Date.now();
    return { url: `${BASE}/contact-request-policy/${encodeURIComponent(me.id)}`, canonical: `contact-request-policy|${me.id}|${ts}`, ts };
  },
  'join-requests/mine': (me) => {
    const ts = Date.now();
    return { url: `${BASE}/join-requests/mine/${encodeURIComponent(me.id)}`, canonical: `join-requests-mine|${me.id}|${ts}`, ts };
  },
  'space-bans-for-user': (me) => {
    const ts = Date.now();
    return { url: `${BASE}/space-bans-for-user?device_id=${encodeURIComponent(me.id)}`, canonical: `space-bans-for-user|${me.id}|${me.id}|${ts}`, ts, extra: { 'x-aregoland-id': me.id } };
  },
  'soft-blocks': (me) => {
    const ts = Date.now();
    return { url: `${BASE}/soft-blocks?device_id=${encodeURIComponent(me.id)}`, canonical: `soft-blocks-list|${me.id}|${me.id}|${ts}`, ts, extra: { 'x-aregoland-id': me.id } };
  },
  'account/export': (me) => {
    const ts = new Date().toISOString();
    return { url: `${BASE}/account/export/${encodeURIComponent(me.id)}?requester_id=${encodeURIComponent(me.id)}`, canonical: `${me.id}account_export${ts}`, ts };
  },
};

let failed = false;
const lines = [];
try {
  await waitForReady();
  console.log('server ready');
  for (const [name, build] of Object.entries(ROUTES)) {
    const me = await makeIdentity();
    lines.push(await online(TEST_PORT, me)); // the account row comes from the first WS login
    const good = build(me);
    assertEq(noSigInUrl(good.url), true, `${name}: nothing signed in the URL`);
    const sig = await sign(me, good.canonical);
    const r1 = await fetch(good.url, { headers: { ...hdr(me, sig, good.ts), ...(good.extra ?? {}) } });
    assertEq(r1.status >= 200 && r1.status < 300, true, `${name} a) proof in headers accepted (${r1.status})`);
    const bad = build(me);
    const sig2 = await sign(me, bad.canonical);
    const r2 = await fetch(bad.url, { headers: { ...hdr(me, tamper(sig2), bad.ts), ...(bad.extra ?? {}) } });
    assertEq(r2.status === 401 || r2.status === 403, true, `${name} b) tampered header proof refused (${r2.status})`);
  }
  console.log('\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.message || e));
  for (const l of childOutput.slice(-20)) console.error(l.trimEnd());
} finally {
  for (const ws of lines) { try { ws.close(); } catch {} }
  child.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 200));
  process.exit(failed ? 1 : 0);
}
