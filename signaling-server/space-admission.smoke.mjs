// The admission ticket route (cover 3299, card 6.71/6.73).
//
// A REAL server with a key pair of the run's own (the real private key is on
// the app server only). Checked:
//   1. no session, a stranger, a made-up house → 403 `not_admitted`, all the
//      same answer;                                                      [core]
//   2. the founder and a member on the house's presence list get a ticket,
//      and the NODE's check (daemon/admission.js) accepts it for this house
//      and device only;                                                  [core]
//   3. once a house ban catches the member, the renewal is refused (403) —
//      the same answer as for a stranger;                                [core]
//   4. a server without the key hands out nothing: 503
//      `admission_key_missing` (dev has none on purpose).
//
// Run: node signaling-server/space-admission.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto } from 'crypto';
import { makeIdentity, online } from './test-child-identity.mjs';
import { gebundeneHausKennung, verankereHaus, publiziereAnwesenheitsListe } from './test-space-anchor.mjs';
import { banInDb } from './test-space-ban.mjs';
import { openDb } from './db.js';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { verifyAdmission } from '../daemon/admission.js';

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

// The level stands in the database, so founding a house does not end at the
// FSK gate (as in the other house smokes).
function setAdult(dbPath, ids) {
  const db = openDb(dbPath);
  for (const id of ids) db.run(`UPDATE user_auth SET fsk_stufe = 18 WHERE device_id = ?`, [id.id]);
}

const sockets = [];
async function signedIn(port, id) {
  let token = null;
  sockets.push(await online(port, id, { fsk: 18, onAuthOk: (m) => { token = m.session_token ?? null; } }));
  return token;
}
async function ask(base, token, spaceId) {
  const r = await fetch(`${base}/space-admission`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { 'x-session-token': token } : {}) },
    body: JSON.stringify({ space_id: spaceId }),
  });
  return { status: r.status, data: await r.json().catch(() => ({})) };
}

try {
  const withKey = await startServer('space-admission-smoke', { SPACE_ADMISSION_SIGNING_KEY: PKCS8 });
  const founder = await makeIdentity();
  const member = await makeIdentity();
  const stranger = await makeIdentity();
  const house = gebundeneHausKennung(founder.id, 'admission-3299');
  const tokens = {};
  for (const [k, id] of Object.entries({ founder, member, stranger })) tokens[k] = await signedIn(withKey.port, id);
  setAdult(withKey.db, [founder, member, stranger]);
  await verankereHaus(withKey.base, house, founder.id, { privateKey: founder.priv, publicKeyJwk: founder.jwk });
  await publiziereAnwesenheitsListe(withKey.base, house, founder.id, { privateKey: founder.priv, publicKeyJwk: founder.jwk }, [founder.id, member.id]);

  await check('1. no session, a stranger, a made-up house → one answer, 403 not_admitted [core]', async () => {
    for (const [label, r] of [
      ['no session', await ask(withKey.base, null, house)],
      ['stranger', await ask(withKey.base, tokens.stranger, house)],
      ['made-up house', await ask(withKey.base, tokens.member, 'sp-made-up')],
      ['no house', await ask(withKey.base, tokens.member, '')],
    ]) eq([r.status, r.data], [403, { error: 'not_admitted' }], label);
  });

  let memberTicket = null;
  await check('2. founder and member get a ticket the node accepts for this house and device only [core]', async () => {
    const f = await ask(withKey.base, tokens.founder, house);
    eq(f.status, 200, 'founder');
    eq(await verifyAdmission(f.data.ticket, { spaceId: house, deviceId: founder.id, keys: KEYS }), true, 'founder ticket at the node');
    const m = await ask(withKey.base, tokens.member, house);
    eq(m.status, 200, 'member');
    memberTicket = m.data.ticket;
    eq([memberTicket.v, memberTicket.space_id, memberTicket.device_id], [1, house, member.id], 'ticket fields');
    const hour = memberTicket.exp - Date.now();
    if (hour < 59 * 60_000 || hour > 61 * 60_000) throw new Error(`exp not one hour ahead: ${hour} ms`);
    eq(await verifyAdmission(memberTicket, { spaceId: house, deviceId: member.id, keys: KEYS }), true, 'member ticket at the node');
    eq(await verifyAdmission(memberTicket, { spaceId: house, deviceId: founder.id, keys: KEYS }), false, 'member ticket for another device');
    eq(await verifyAdmission(memberTicket, { spaceId: 'sp-other', deviceId: member.id, keys: KEYS }), false, 'member ticket for another house');
  });

  await check('3. after a house ban the renewal is refused — the stranger answer [core]', async () => {
    const db = openDb(withKey.db);
    banInDb(db, { id: 'ban-admission', spaceId: house, deviceId: member.id });
    const r = await ask(withKey.base, tokens.member, house);
    eq([r.status, r.data], [403, { error: 'not_admitted' }], 'banned member');
    eq((await ask(withKey.base, tokens.founder, house)).status, 200, 'the founder still gets one');
  });

  await check('4. without the key: 503 admission_key_missing', async () => {
    const noKey = await startServer('space-admission-nokey-smoke', {});
    const f2 = await makeIdentity();
    const t = await signedIn(noKey.port, f2);
    setAdult(noKey.db, [f2]);
    const h2 = gebundeneHausKennung(f2.id, 'admission-nokey');
    await verankereHaus(noKey.base, h2, f2.id, { privateKey: f2.priv, publicKeyJwk: f2.jwk });
    const r = await ask(noKey.base, t, h2);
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
