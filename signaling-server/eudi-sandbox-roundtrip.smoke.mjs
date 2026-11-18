// 3304i — the EUDI round trip through the SERVER, end to end: a wallet made in
// the run (test-eudi-world.mjs) fetches the signed request from this server,
// answers encrypted, and the server writes what the PID proved. Holds:
//   1. With the test world in place the round trip is ready.
//   2. A self-chosen 18 proven as 21: age 21 and FSK 21 at /whoami (owner,
//      5022: 21 is a level of its own), no longer a self-declaration
//      (`fsk_self_chosen` 0).
//   3. The same proof again changes nothing (raised false) — a vouched level
//      is not „raised" twice.
//   4. A fresh account proven 14: age 14, FSK 14 (a level of its own, 5022).
//   5. A later proof of 12 does not lower the 14 (up only).
//   6. The age is the owner's: a /whoami without proof carries no age_proven;
//      an account never proven reads 0.
//   7. The test world is ignored outside test runs (INSTANCE_ID set): not ready.
//
// Run: node signaling-server/eudi-sandbox-roundtrip.smoke.mjs

import { spawn } from 'child_process';
import { createServer } from 'http';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto } from 'crypto';
import Database from 'better-sqlite3';
import { makeChildIdentity, whoamiOwnerRequest, online } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { verifierKey, accessCert, listSignerCert, trustList, makePid, present, encryptTo } from './test-eudi-world.mjs';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const b64 = (buf) => Buffer.from(new Uint8Array(buf)).toString('base64');

let failed = false;
function assertEq(a, e, label) {
  if (a !== e) { console.error(`FAIL ${label}: expected ${JSON.stringify(e)}, got ${JSON.stringify(a)}`); failed = true; return; }
  console.log(`  ok: ${label} = ${JSON.stringify(a)}`);
}

// The trust list, served locally.
const listToken = trustList();
const listServer = createServer((req, res) => {
  if (req.url === '/pid.jwt') { res.writeHead(200, { 'Content-Type': 'application/jwt' }); res.end(listToken); return; }
  res.writeHead(404); res.end();
});
const listPort = await smokePort();
await new Promise((r) => listServer.listen(listPort, '127.0.0.1', r));

const servers = [];
async function startServer(label, extraEnv) {
  const db = smokeDbPath(`eudi-roundtrip-${label}-smoke.db`);
  for (const q of [db, db + '-wal', db + '-shm']) { try { if (existsSync(q)) unlinkSync(q); } catch {} }
  // The verifier key the access certificate was made for — laid where the
  // server keeps its own (`server_keys`), before it starts.
  const pre = new Database(db);
  // user_version 2 = the schema generation server.js expects (376m); a lower
  // one makes it drop every table once at start — the key with them.
  pre.pragma('user_version = 2');
  pre.exec(`CREATE TABLE IF NOT EXISTS server_keys (name TEXT PRIMARY KEY, value TEXT NOT NULL)`);
  pre.prepare(`INSERT INTO server_keys (name, value) VALUES ('eudi_sandbox_verifier', ?)`)
    .run(JSON.stringify(verifierKey.privateKey.export({ format: 'jwk' })));
  pre.close();
  const port = await smokePort();
  const base = `http://127.0.0.1:${port}`;
  const env = { ...process.env, DB_PATH: db, PORT: port, NODE_ENV: 'test', S3_BUCKET: '' };
  delete env.INSTANCE_ID;
  Object.assign(env, {
    AREGOLAND_EUDI_SANDBOX: '1',
    AREGOLAND_EUDI_SANDBOX_ORIGIN: base,
    AREGOLAND_EUDI_SANDBOX_TEST_CERT: accessCert.toString(),
    AREGOLAND_EUDI_SANDBOX_TEST_TRUST_LIST_URL: `http://127.0.0.1:${listPort}/pid.jwt`,
    AREGOLAND_EUDI_SANDBOX_TEST_TRUST_LIST_SIGNER: listSignerCert.fingerprint256,
    ...extraEnv,
  });
  const proc = spawn(process.execPath, [resolve(__dirname, 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  proc.out = [];
  proc.stdout.on('data', (b) => proc.out.push(b.toString()));
  proc.stderr.on('data', (b) => proc.out.push(b.toString()));
  proc.on('exit', (code) => { proc.exited = { code }; });
  const s = { label, db, port, base, proc };
  servers.push(s);
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (proc.exited) throw new Error(`${label}: server exited (code=${proc.exited.code})`);
    try { if ((await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(1000) })).ok) return s; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`${label}: server not ready`);
}

async function signed(identity, what) {
  const ts = new Date().toISOString();
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, identity.priv, new TextEncoder().encode(identity.id + what + ts));
  return { device_id: identity.id, signature: b64(sig), timestamp: ts };
}
async function postJson(s, path, body) {
  const r = await fetch(`${s.base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null) };
}
async function whoami(s, identity, { owner = true } = {}) {
  const init = owner ? await whoamiOwnerRequest(identity) : undefined;
  return (await fetch(`${s.base}/whoami/${encodeURIComponent(identity.id)}`, init)).json().catch(() => null);
}
function selfChosen(s, identity) {
  const db = new Database(s.db, { readonly: true, fileMustExist: true });
  try { return db.prepare(`SELECT fsk_self_chosen FROM user_auth WHERE device_id = ?`).get(identity.id)?.fsk_self_chosen; } finally { db.close(); }
}

/** One round trip as the wallet drives it: request from the server, encrypted answer back. */
async function prove(s, identity, flags) {
  const start = await postJson(s, '/eudi/sandbox/start', await signed(identity, 'eudi_sandbox_start'));
  if (start.status !== 200) return { start };
  const requestUri = new URL(start.json.wallet_url.replace('openid4vp://', 'https://x/')).searchParams.get('request_uri');
  const jar = await (await fetch(requestUri)).text();
  const p = JSON.parse(Buffer.from(jar.split('.')[1], 'base64url'));
  const vp = present(makePid({ flags, withStatus: false }), { nonce: p.nonce, aud: p.client_id });
  const response = encryptTo(p.client_metadata.jwks.keys[0], { vp_token: { pid: [vp] }, state: p.state });
  const post = await fetch(p.response_uri, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ response }) });
  const status = await (await fetch(`${s.base}/eudi/sandbox/status/${start.json.transaction_id}`)).json();
  return { start, post: post.status, status };
}

const sockets = [];
try {
  const [on, installed] = await Promise.all([
    startServer('on', {}),
    startServer('installed', { INSTANCE_ID: 'dev' }),
  ]);
  console.log('servers ready');

  // ── 1) ready ─────────────────────────────────────────────────────────────
  assertEq((await (await fetch(`${on.base}/eudi/sandbox/info`)).json()).ready, true, '1 the test world makes the round trip ready');

  // ── 2) a self-chosen 18 proven as 21 ─────────────────────────────────────
  const a = await makeChildIdentity();
  sockets.push(await online(on.port, a));
  const self18 = await postJson(on, '/fsk/self-set', { ...(await signed(a, 'fsk_self_set18')), fsk_level: 18 });
  assertEq(self18.status, 200, '2 precondition: A chose 18 itself');
  assertEq(selfChosen(on, a), 1, '2 precondition: a self-declaration');
  const p21 = await prove(on, a, { 12: true, 14: true, 16: true, 18: true, 21: true });
  assertEq(p21.post, 200, '2 the wallet answer is accepted');
  assertEq(p21.status?.proven_age, 21, '2 proven age 21');
  assertEq(p21.status?.raised, true, '2 raised');
  const wa = await whoami(on, a);
  assertEq(wa?.fsk_stufe, 21, '2 /whoami: FSK 21');
  assertEq(wa?.age_proven, 21, '2 /whoami: age 21');
  assertEq(selfChosen(on, a), 0, '2 the 21 is vouched now');

  // ── 3) the same proof again ──────────────────────────────────────────────
  const again = await prove(on, a, { 12: true, 14: true, 16: true, 18: true, 21: true });
  assertEq(again.status?.state, 'done', '3 a second round trip runs');
  assertEq(again.status?.raised, false, '3 … and raises nothing');

  // ── 4) / 5) 14, then 12 ──────────────────────────────────────────────────
  const b = await makeChildIdentity();
  sockets.push(await online(on.port, b));
  const p14 = await prove(on, b, { 12: true, 14: true, 16: false });
  assertEq(p14.status?.proven_fsk, 14, '4 a 14 is FSK 14');
  const wb = await whoami(on, b);
  assertEq(wb?.fsk_stufe, 14, '4 /whoami: FSK 14');
  assertEq(wb?.age_proven, 14, '4 /whoami: age 14');
  const p12 = await prove(on, b, { 12: true, 14: false });
  assertEq(p12.status?.proven_age, 12, '5 the PID now says 12');
  assertEq((await whoami(on, b))?.age_proven, 14, '5 the 14 stays');

  // ── 6) owner only, and 0 without a proof ────────────────────────────────
  assertEq('age_proven' in ((await whoami(on, b, { owner: false })) ?? {}), false, '6 /whoami without proof carries no age');
  const c = await makeChildIdentity();
  sockets.push(await online(on.port, c));
  assertEq((await whoami(on, c))?.age_proven, 0, '6 never proven: 0');

  // ── 7) not outside test runs ─────────────────────────────────────────────
  const inst = await (await fetch(`${installed.base}/eudi/sandbox/info`)).json();
  assertEq(inst.enabled, true, '7 the dev instance has the lever on');
  assertEq(inst.ready, false, '7 … but ignores the test world');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.stack || e));
  for (const s of servers) for (const l of s.proc.out.slice(-8)) console.error(`[${s.label}] ${l.trimEnd()}`);
} finally {
  for (const ws of sockets) { try { ws.close(); } catch {} }
  listServer.close();
  for (const s of servers) {
    s.proc.kill('SIGKILL');
    for (const q of [s.db, s.db + '-wal', s.db + '-shm']) { try { if (existsSync(q)) unlinkSync(q); } catch {} }
  }
  console.log(failed ? 'eudi-sandbox-roundtrip smoke: FAIL' : 'eudi-sandbox-roundtrip smoke: ALL PASS');
  process.exit(failed ? 1 : 0);
}
