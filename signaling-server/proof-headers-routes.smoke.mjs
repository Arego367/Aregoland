// Smoke-Test 2955cq / 2955ct (written in 3006a) — the proof of a signed GET
// travels in headers; since 2955br a proof in the query is no proof at all.
//
// proof-headers.smoke.mjs covers five routes with the proof in headers. This
// smoke covers the rest, and the legacy path nobody tested:
//   A) the five routes the first smoke leaves out, proof in headers only
//      (nothing signed in the URL) → accepted (2xx); tampered → refused:
//      /spaces/:id/caldav-token (GET), /join-requests/:gruender,
//      /space-bans?space_id=, /child-settings/export/:id (2955ct, FamilyTab),
//      /child-settings/:id (2955ct, FamilyTab's guardian-name lookup).
//   B) the old form (an app from before 2955cq sent sig/ts/pubkey, or
//      signature/timestamp/caller_pubkey, in the query): since 2955br
//      `proofField` has no query fallback, so on every one of the ten routes a
//      correct query proof is refused just like a tampered one.
//   C) a header wins over the query: a tampered header proof next to a good
//      query proof is refused (the header is read first, no silent fallback).
//
// Run: node signaling-server/proof-headers-routes.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto } from 'crypto';
import { makeIdentity, online } from './test-child-identity.mjs';
import { gebundeneHausKennung } from './test-space-anchor.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('proof-headers-routes-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

// One adult identity does everything; it needs a real stage (public house,
// self export from 12) — so its id goes into the hand list before the spawn.
const me = await makeIdentity();

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: {
    ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
    AREGOLAND_ACCOUNT_FSK: JSON.stringify({ [me.id]: 18 }),
  },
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
    if (childExit) throw new Error(`server exited at start (code=${childExit.code}, signal=${childExit.signal})`);
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not ready');
}

let passed = 0;
let failedChecks = 0;
let n = 0;
function ok(cond, label) {
  n++;
  if (cond) { passed++; console.log(`  ok ${n}: ${label}`); }
  else { failedChecks++; console.error(`  FAIL ${n}: ${label}`); }
}
async function sign(data) {
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, me.priv, new TextEncoder().encode(data));
  return Buffer.from(sig).toString('base64');
}
const tamper = (sig) => (sig[0] === 'A' ? 'B' : 'A') + sig.slice(1);
const enc = encodeURIComponent;
const noSigInUrl = (url) => !/[?&](sig|signature|ts|timestamp|pubkey|caller_pubkey)=/.test(url);

// caldav-token takes each timestamp once per house (2944c #14) — count up.
let lastTs = 0;
const nextTs = () => { lastTs = Math.max(Date.now(), lastTs + 1); return lastTs; };

let spaceId = null;

// Per route: `make()` returns the bare URL (no proof), the canonical string,
// the timestamp, which query names an old app used, and extra headers.
// `wantOk` = the status a proven caller gets.
const ROUTES = {
  // ── A) the five the first smoke leaves out ──
  'caldav-token GET': {
    fresh: true,
    make: () => {
      const ts = nextTs();
      return { url: `${BASE}/spaces/${enc(spaceId)}/caldav-token?gruender_id=${enc(me.id)}`, canonical: `caldav-status|${spaceId}|${me.id}|${ts}`, ts, q: ['sig', 'ts', 'pubkey'] };
    },
  },
  'join-requests/:gruender': {
    fresh: true,
    make: () => {
      const ts = Date.now();
      return { url: `${BASE}/join-requests/${enc(me.id)}`, canonical: `join-requests|${me.id}|${ts}`, ts, q: ['sig', 'ts', 'pubkey'] };
    },
  },
  'space-bans?space_id': {
    fresh: true,
    make: () => {
      const ts = Date.now();
      return { url: `${BASE}/space-bans?space_id=${enc(spaceId)}`, canonical: `space-bans-list|${me.id}|${spaceId}|${ts}`, ts, q: ['sig', 'ts', 'caller_pubkey'], extra: { 'x-aregoland-id': me.id } };
    },
  },
  'child-settings/export': {
    fresh: true,
    make: () => {
      const ts = new Date().toISOString();
      return { url: `${BASE}/child-settings/export/${enc(me.id)}?requester_id=${enc(me.id)}`, canonical: `${me.id}export${ts}`, ts, q: ['signature', 'timestamp', null] };
    },
  },
  'child-settings/:id': {
    fresh: true,
    make: () => {
      const ts = new Date().toISOString();
      return { url: `${BASE}/child-settings/${enc(me.id)}?requester_id=${enc(me.id)}`, canonical: `${me.id}child_settings${ts}`, ts, q: ['signature', 'timestamp', null] };
    },
  },
  // ── the five proof-headers.smoke.mjs already covers in headers (legacy only here) ──
  'contact-request-policy': {
    make: () => {
      const ts = Date.now();
      return { url: `${BASE}/contact-request-policy/${enc(me.id)}`, canonical: `contact-request-policy|${me.id}|${ts}`, ts, q: ['sig', 'ts', 'pubkey'] };
    },
  },
  'join-requests/mine': {
    make: () => {
      const ts = Date.now();
      return { url: `${BASE}/join-requests/mine/${enc(me.id)}`, canonical: `join-requests-mine|${me.id}|${ts}`, ts, q: ['sig', 'ts', 'pubkey'] };
    },
  },
  'space-bans-for-user': {
    make: () => {
      const ts = Date.now();
      return { url: `${BASE}/space-bans-for-user?device_id=${enc(me.id)}`, canonical: `space-bans-for-user|${me.id}|${me.id}|${ts}`, ts, q: ['sig', 'ts', 'caller_pubkey'], extra: { 'x-aregoland-id': me.id } };
    },
  },
  'soft-blocks': {
    make: () => {
      const ts = Date.now();
      return { url: `${BASE}/soft-blocks?device_id=${enc(me.id)}`, canonical: `soft-blocks-list|${me.id}|${me.id}|${ts}`, ts, q: ['sig', 'ts', 'caller_pubkey'], extra: { 'x-aregoland-id': me.id } };
    },
  },
  'account/export': {
    make: () => {
      const ts = new Date().toISOString();
      return { url: `${BASE}/account/export/${enc(me.id)}?requester_id=${enc(me.id)}`, canonical: `${me.id}account_export${ts}`, ts, q: ['signature', 'timestamp', 'pubkey'] };
    },
  },
};

function headerProof(sig, ts) {
  return { 'x-aregoland-signature': sig, 'x-aregoland-timestamp': String(ts), 'x-aregoland-pubkey': JSON.stringify(me.jwk) };
}
function withQueryProof(r, sig) {
  const u = new URL(r.url);
  const [qs, qt, qp] = r.q;
  u.searchParams.set(qs, sig);
  u.searchParams.set(qt, String(r.ts));
  if (qp) u.searchParams.set(qp, JSON.stringify(me.jwk));
  return u.toString();
}
const is2xx = (s) => s >= 200 && s < 300;
const refused = (s) => s === 401 || s === 403;
// 2955br: a query proof is no proof — the route sees none. Most routes answer
// 401/403; the three requester_id routes (both exports, child-settings/:id)
// answer 400 "signature missing" (`requester_id, signature, timestamp
// erforderlich`). Both are a refusal; anything else (2xx above all) is not.
async function refusedNoProof(res) {
  if (refused(res.status)) return true;
  if (res.status !== 400) return false;
  const j = await res.json().catch(() => null);
  return typeof j?.error === 'string' && j.error.includes('signature');
}

let failed = false;
let line = null;
try {
  await waitForReady();
  console.log('server ready');
  line = await online(TEST_PORT, me);

  // A public house of `me` — caldav-token and the per-house ban list need a founder.
  spaceId = gebundeneHausKennung(me.id, 'smoke-3006a-proof');
  {
    const ts = Date.now();
    const signature = await sign(`register-space|${spaceId}|${me.id}|${ts}`);
    const r = await fetch(`${BASE}/spaces`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        space_id: spaceId, name: 'Proof Haus', beschreibung: 'Test', sprache: 'de', tags: ['test'],
        mitgliederzahl: 1, gruender_id: me.id, fsk: 18, timestamp: ts,
        gruender_public_key_jwk: me.jwk, signature,
      }),
    });
    if (r.status !== 200) throw new Error(`house register failed: ${r.status} ${await r.text()}`);
  }

  console.log('\nA) proof in headers, nothing signed in the URL');
  for (const [name, route] of Object.entries(ROUTES)) {
    if (!route.fresh) continue;
    const good = route.make();
    ok(noSigInUrl(good.url), `${name}: the URL carries no proof`);
    const r1 = await fetch(good.url, { headers: { ...headerProof(await sign(good.canonical), good.ts), ...(good.extra ?? {}) } });
    ok(is2xx(r1.status), `${name}: header proof accepted (${r1.status})`);
    const bad = route.make();
    const r2 = await fetch(bad.url, { headers: { ...headerProof(tamper(await sign(bad.canonical)), bad.ts), ...(bad.extra ?? {}) } });
    ok(refused(r2.status), `${name}: tampered header proof refused (${r2.status})`);
  }

  console.log('\nB) 2955br: a proof in the query is refused, even a correct one');
  for (const [name, route] of Object.entries(ROUTES)) {
    const good = route.make();
    const r1 = await fetch(withQueryProof(good, await sign(good.canonical)), { headers: { ...(good.extra ?? {}) } });
    ok(await refusedNoProof(r1), `${name}: correct query proof refused (${r1.status})`);
    const bad = route.make();
    const r2 = await fetch(withQueryProof(bad, tamper(await sign(bad.canonical))), { headers: { ...(bad.extra ?? {}) } });
    ok(await refusedNoProof(r2), `${name}: tampered query proof refused (${r2.status})`);
  }

  console.log('\nC) the header wins over the query');
  for (const name of ['join-requests/:gruender', 'child-settings/:id']) {
    const r = ROUTES[name].make();
    const sig = await sign(r.canonical);
    const res = await fetch(withQueryProof(r, sig), { headers: { ...headerProof(tamper(sig), r.ts), ...(r.extra ?? {}) } });
    ok(refused(res.status), `${name}: tampered header + good query refused (${res.status})`);
  }

  // 2944 #22: the legacy query must not end up in the server's own log either
  // (nginx access_log is off; the server logs paths only, `split('?')[0]`).
  console.log('\nD) no query proof in the server output');
  const leaked = childOutput.join('').match(/[?&](sig|signature|ts|timestamp|pubkey|caller_pubkey)=/);
  ok(!leaked, `server output carries no query proof${leaked ? ` (found ${leaked[0]})` : ''}`);
} catch (e) {
  failed = true;
  console.error('\n' + (e?.stack || e));
  for (const l of childOutput.slice(-20)) console.error(l.trimEnd());
} finally {
  try { line?.close(); } catch {}
  child.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 200));
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  console.log(`\n${passed} passed, ${failedChecks} failed`);
  process.exit(failed || failedChecks > 0 ? 1 : 0);
}
