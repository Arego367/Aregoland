// The child call cap ticket route (cover 5714, CEO 5703c option A, card 6.25/6.73).
//
// A REAL server with a key pair of the run's own (the real private key is on
// the app server only). Checked:
//   1. no session → 401 `not_proven`, no ticket;                         [core]
//   2. an adult (the default 8 = the mesh) gets a ticket with `cap: null`,
//      signed over `call-cap|<device>|-|<exp>`, six hours ahead;         [core]
//   3. a child under 12 whose guardian set 3 gets `cap: 3`; lowered to 2,
//      the next ticket says 2;                                           [core]
//   4. the same child at FSK 12 gets `cap: null` (987: the lift);        [core]
//   5. the ticket names no house and nothing but v/device_id/cap/exp/
//      signature, and its signature is no admission (`space-admission|…`)
//      and no ticket for another device or cap;                          [core]
//   6. a server without the key hands out nothing: 503
//      `admission_key_missing`.
//
// Run: node signaling-server/call-cap-ticket.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto } from 'crypto';
import { makeIdentity, online } from './test-child-identity.mjs';
import { openDb } from './db.js';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { capTicketCanonical, CAP_TICKET_TTL_MS } from './call-cap-ticket.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
let ok = 0;
let failed = 0;
async function check(name, fn) {
  try { await fn(); ok++; console.log(`✓ ${name}`); }
  catch (err) { failed++; console.error(`✗ ${name} — ${err?.message || err}`); }
}
function eq(a, b, label) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${label}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); }

const { subtle } = webcrypto;
const pair = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const PKCS8 = Buffer.from(await subtle.exportKey('pkcs8', pair.privateKey)).toString('base64');
const { kty, crv, x, y } = await subtle.exportKey('jwk', pair.publicKey);
const KEYS = [{ kty, crv, x, y }];

async function verifies(text, signature) {
  const key = await subtle.importKey('jwk', { ...KEYS[0], ext: true, key_ops: ['verify'] }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  return subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, Buffer.from(signature, 'base64'), new TextEncoder().encode(text));
}

const children = [];
const out = [];
async function startServer(name, extraEnv) {
  const db = smokeDbPath(`${name}.db`);
  for (const p of [db, db + '-wal', db + '-shm']) { try { if (existsSync(p)) unlinkSync(p); } catch {} }
  const port = await smokePort();
  const env = { ...process.env, DB_PATH: db, PORT: port, NODE_ENV: 'test', S3_BUCKET: '', ...extraEnv };
  if (!extraEnv.SPACE_ADMISSION_SIGNING_KEY) delete env.SPACE_ADMISSION_SIGNING_KEY;
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (b) => out.push(b.toString()));
  child.stderr.on('data', (b) => out.push(b.toString()));
  children.push({ child, db });
  const base = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    try { const r = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) return { base, port, db }; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`${name}: server not ready`);
}

// The level and the guardian's switch stand in the database (as a guardian's
// POST /child-settings leaves them).
function setRow(dbPath, id, fsk, maxCall) {
  const db = openDb(dbPath);
  db.run(`UPDATE user_auth SET fsk_stufe = ?, max_call_participants = ? WHERE device_id = ?`, [fsk, maxCall, id.id]);
}

const sockets = [];
async function signedIn(port, id) {
  let token = null;
  sockets.push(await online(port, id, { fsk: 18, onAuthOk: (m) => { token = m.session_token ?? null; } }));
  return token;
}
async function ask(base, token) {
  const r = await fetch(`${base}/call-cap-ticket`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { 'x-session-token': token } : {}) },
  });
  return { status: r.status, data: await r.json().catch(() => ({})) };
}

try {
  const withKey = await startServer('call-cap-ticket-smoke', { SPACE_ADMISSION_SIGNING_KEY: PKCS8 });
  const adult = await makeIdentity();
  const child = await makeIdentity();
  const tokens = { adult: await signedIn(withKey.port, adult), child: await signedIn(withKey.port, child) };
  setRow(withKey.db, adult, 18, 8);
  setRow(withKey.db, child, 6, 3);

  await check('1. no session → 401 not_proven [core]', async () => {
    const r = await ask(withKey.base, null);
    eq([r.status, r.data], [401, { error: 'not_proven' }], 'no session');
  });

  let adultTicket = null;
  await check('2. an adult gets cap null, signed, six hours ahead [core]', async () => {
    const r = await ask(withKey.base, tokens.adult);
    eq(r.status, 200, 'status');
    adultTicket = r.data.ticket;
    eq([adultTicket.v, adultTicket.device_id, adultTicket.cap], [1, adult.id, null], 'fields');
    const ahead = adultTicket.exp - Date.now();
    if (ahead < CAP_TICKET_TTL_MS - 60_000 || ahead > CAP_TICKET_TTL_MS + 60_000) throw new Error(`exp not 6 h ahead: ${ahead} ms`);
    eq(capTicketCanonical(adultTicket), `call-cap|${adult.id}|-|${adultTicket.exp}`, 'canonical');
    eq(await verifies(capTicketCanonical(adultTicket), adultTicket.signature), true, 'signature');
  });

  let childTicket = null;
  await check('3. a child under 12 gets the guardian cap; a lowered cap reaches the next ticket [core]', async () => {
    const r = await ask(withKey.base, tokens.child);
    eq([r.status, r.data.ticket?.cap, r.data.ticket?.device_id], [200, 3, child.id], 'cap 3');
    childTicket = r.data.ticket;
    eq(await verifies(`call-cap|${child.id}|3|${childTicket.exp}`, childTicket.signature), true, 'signature over 3');
    setRow(withKey.db, child, 6, 2);
    const r2 = await ask(withKey.base, tokens.child);
    eq([r2.status, r2.data.ticket?.cap], [200, 2], 'cap 2');
  });

  await check('4. the same child at FSK 12 gets no cap (987) [core]', async () => {
    setRow(withKey.db, child, 12, 2);
    const r = await ask(withKey.base, tokens.child);
    eq([r.status, r.data.ticket?.cap], [200, null], 'lifted');
  });

  await check('5. names no house; no admission, no other device or cap [core]', async () => {
    eq(Object.keys(childTicket).sort(), ['cap', 'device_id', 'exp', 'signature', 'v'], 'fields only');
    const sig = childTicket.signature;
    eq(await verifies(['space-admission', child.id, child.id, childTicket.exp].join('|'), sig), false, 'read as admission');
    eq(await verifies(`call-cap|${adult.id}|3|${childTicket.exp}`, sig), false, 'other device');
    eq(await verifies(`call-cap|${child.id}|-|${childTicket.exp}`, sig), false, 'cap dropped');
    eq(await verifies(`call-cap|${child.id}|8|${childTicket.exp}`, sig), false, 'cap raised');
    eq(await verifies(`call-cap|${child.id}|3|${childTicket.exp + 1}`, sig), false, 'exp stretched');
  });

  await check('6. without the key: 503 admission_key_missing', async () => {
    const noKey = await startServer('call-cap-ticket-nokey-smoke', {});
    const a2 = await makeIdentity();
    const t = await signedIn(noKey.port, a2);
    const r = await ask(noKey.base, t);
    eq([r.status, r.data], [503, { error: 'admission_key_missing' }], 'no key');
  });
} catch (err) {
  failed++;
  console.error(`✗ run aborted — ${err?.message || err}`);
  console.error(out.join('').slice(-3000));
} finally {
  for (const s of sockets) { try { s.close(); } catch {} }
  for (const { child, db } of children) {
    child.kill('SIGTERM');
    for (const p of [db, db + '-wal', db + '-shm']) { try { if (existsSync(p)) unlinkSync(p); } catch {} }
  }
}

console.log(`\n${ok} ok, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
