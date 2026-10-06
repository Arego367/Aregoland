// Checklist 4:P18 — a contact request to someone OFFLINE, without a reason
// for the pair (the request from a recommendation, 1377h row 3).
//
// Pins the server contract the sender's drain builds on
// (`flushContactOutbox` in `src/app/lib/contact-pairing.ts`):
//   1. Target OFFLINE → 202 `delivered:null`, `buffered:false`. The server is
//      an intermediary, never storage (4.36): nothing is kept for the target.
//   2. The target comes back → NOTHING arrives by itself. Without a reason the
//      sender gets no presence either, so the request reaches the target only
//      when the sender sends it again — at its own next connect. That is why
//      the drain must not hold such a request back for a day (the 4:P18 find).
//   3. Re-POST while the target is online → the `contact_request` arrives,
//      the answer stays `null` (delivery yes, information no).
//
// Lauf: `node signaling-server/contact-request-redelivery.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { makeIdentity, online } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('contact-request-redelivery-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

let checksOk = 0;
let checksFail = 0;
function check(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => { checksOk++; console.log(`✓ ${name}`); })
    .catch((err) => { checksFail++; console.error(`✗ ${name} — ${err?.message || err}`); });
}
function assertEq(actual, expected, label) {
  if (actual !== expected) throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
function assertTrue(cond, label) {
  if (!cond) throw new Error(label);
}

async function signCanonical(privateKey, data) {
  const sig = await globalThis.crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    privateKey,
    new TextEncoder().encode(data),
  );
  return Buffer.from(sig).toString('base64');
}

// ContactSharePayload as the client builds it — the server reads deviceId +
// publicKeyJwk from it and checks the ownership proof (306) against it.
function encodeSharePayload(identity) {
  const share = {
    v: 1,
    deviceId: identity.id,
    displayName: 'Smoke',
    publicKeyJwk: identity.jwk,
    exp: Date.now() + 86_400_000,
    n: `smoke-nonce-${identity.id.slice(-6)}`,
  };
  return Buffer.from(JSON.stringify(share)).toString('base64');
}

// A validly signed /contact-request POST from `sender` to `targetId`.
async function postContactRequest(sender, targetId, payload) {
  const ts = Date.now();
  const canonical = `contact-request|${sender.id}|${targetId}|${ts}`;
  const signature = await signCanonical(sender.priv, canonical);
  const res = await fetch(`${BASE}/contact-request/${encodeURIComponent(targetId)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ payload, signature, timestamp: ts }),
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

// Waits until the target socket gets a `contact_request` envelope (or timeout → null).
function waitForEnvelope(ws, timeoutMs = 3000) {
  return new Promise((resolveEnv) => {
    const timer = setTimeout(() => { ws.off('message', onMsg); resolveEnv(null); }, timeoutMs);
    function onMsg(m) {
      let parsed;
      try { parsed = JSON.parse(m.toString()); } catch { return; }
      if (parsed && parsed.type === 'contact_request') {
        clearTimeout(timer);
        ws.off('message', onMsg);
        resolveEnv(parsed);
      }
    }
    ws.on('message', onMsg);
  });
}

async function run() {
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const childOutput = [];
  child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
  child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
  let childExit = null;
  child.on('exit', (code, signal) => { childExit = { code, signal }; });

  const sockets = [];
  try {
    let ready = false;
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      // Schnellabbruch: ist der Server schon tot, ist Weiterpollen sinnlos —
      // der echte Grund (z. B. EADDRINUSE) steht dann in childOutput.
      if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code}, signal=${childExit.signal})`);
      // Eigene Frist je Versuch: haelt ein fremder Prozess den Port und nimmt die
      // Verbindung an, ohne je zu antworten, haengt fetch sonst unbegrenzt — dann
      // wird weder die Gesamtfrist noch childExit je wieder geprueft.
      try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) { ready = true; break; } } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }
    if (!ready) throw new Error('server not ready');

    // Alice = sender (she accepted a recommendation of Bob), Bob = target.
    // They are strangers: no contact, no directory, no house — no reason.
    // Alice is online so the server can check her signed requests (374).
    const alice = await makeIdentity();
    const bob = await makeIdentity();
    const payload = encodeSharePayload(alice);
    sockets.push(await online(TEST_PORT, alice));

    await check('target OFFLINE → 202 delivered:null, buffered:false (nothing kept)', async () => {
      const { status, data } = await postContactRequest(alice, bob.id, payload);
      assertEq(status, 202, 'status');
      assertEq(data.delivered, null, 'delivered (no reason)');
      assertEq(data.buffered, false, 'buffered (live-only, 371d)');
    });

    // Bob comes back — hidden status (the app default).
    let bobWs = null;
    await check('target comes back → nothing arrives by itself (the sender has to send again)', async () => {
      const seen = [];
      bobWs = await online(TEST_PORT, bob, { hideOnlineStatus: true });
      sockets.push(bobWs);
      bobWs.on('message', (m) => { try { const p = JSON.parse(m.toString()); if (p?.type === 'contact_request') seen.push(p); } catch {} });
      // Fixed wait on purpose: absence check.
      await new Promise((r) => setTimeout(r, 1000));
      assertEq(seen.length, 0, 'contact_request without a new send');
    });

    await check('re-send while the target is online → the request arrives, the answer stays null', async () => {
      assertTrue(bobWs, 'setup: Bob online');
      const envelopePromise = waitForEnvelope(bobWs);
      const { status, data } = await postContactRequest(alice, bob.id, payload);
      assertEq(status, 202, 'status');
      assertEq(data.delivered, null, 'delivered (online, but no reason — the same answer as offline)');
      const envelope = await envelopePromise;
      assertTrue(envelope !== null, 'contact_request envelope received at the target socket');
      assertEq(envelope.payload, payload, 'envelope.payload == sent payload');
    });
  } catch (err) {
    console.error('\n' + (err?.message || err));
    for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
    throw err;
  } finally {
    try { for (const s of sockets) s.close(); } catch {}
    child.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 200));
  }

  console.log(`\n${checksOk} checks passed, ${checksFail} failed.`);
  process.exit(checksFail === 0 ? 0 : 1);
}

run().catch((err) => {
  console.error('smoke runner crashed:', err);
  process.exit(2);
});
