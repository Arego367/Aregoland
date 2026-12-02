// Smoke 5679 — POST /relay-reach, the outside check of a Nest's call relay.
//
// Checks:
//   1. The knock itself (relay-reach.js) on loopback: a STUN responder on the
//      UDP port and a TCP listener on the TLS port → reachable; UDP silent →
//      closedPort = port; TCP closed → closedPort = tlsPort.
//   2. publicAddress: private, loopback, CGNAT, documentation, link-local,
//      ULA and mapped-private addresses are refused; public v4/v6 pass,
//      a mapped public v4 is read as v4.
//   3. The door: no session → 401; bad ports → 400; a caller whose address is
//      not public (loopback, X-Real-IP 10.x) → 400 not_public, nothing knocked;
//      the address is never taken from the body.
//   4. Rate limit: the 7th proven ask in the window → 429.
//   5. Nothing stored, nothing logged: the caller address appears neither in
//      the database files nor in the server's output.
//
// Run: node signaling-server/relay-reach.smoke.mjs

import { spawn } from 'child_process';
import dgram from 'node:dgram';
import net from 'node:net';
import { unlinkSync, existsSync, readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { makeIdentity, online } from './test-child-identity.mjs';
import { knockRelay, publicAddress, readReachPorts } from './relay-reach.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

function assert(cond, label) {
  if (!cond) throw new Error(`FAIL ${label}`);
  console.log(`  ok: ${label}`);
}
function assertEq(a, e, label) {
  if (JSON.stringify(a) !== JSON.stringify(e)) throw new Error(`FAIL ${label}: expected ${JSON.stringify(e)}, got ${JSON.stringify(a)}`);
  console.log(`  ok: ${label} = ${JSON.stringify(a)}`);
}

// ── 1. the knock on loopback ────────────────────────────────────────────────
function stunResponder() {
  return new Promise((res) => {
    const s = dgram.createSocket('udp4');
    s.on('message', (msg, rinfo) => {
      if (msg.length < 20 || msg.readUInt16BE(0) !== 0x0001) return;
      const out = Buffer.alloc(20);
      out.writeUInt16BE(0x0101, 0);
      out.writeUInt16BE(0, 2);
      msg.copy(out, 4, 4, 20);
      s.send(out, rinfo.port, rinfo.address);
    });
    s.bind(0, '127.0.0.1', () => res(s));
  });
}
function tcpListener() {
  return new Promise((res) => { const srv = net.createServer((c) => c.destroy()); srv.listen(0, '127.0.0.1', () => res(srv)); });
}
async function freeUdpPort() {
  const s = dgram.createSocket('udp4');
  await new Promise((r) => s.bind(0, '127.0.0.1', r));
  const p = s.address().port;
  s.close();
  return p;
}
async function freeTcpPort() {
  const srv = await tcpListener();
  const p = srv.address().port;
  await new Promise((r) => srv.close(r));
  return p;
}

const stun = await stunResponder();
const tcp = await tcpListener();
const udpPort = stun.address().port;
const tlsPort = tcp.address().port;
const loop = { ip: '127.0.0.1', family: 4, timeoutMs: 800 };
console.log('1 the knock');
assertEq(await knockRelay({ ...loop, port: udpPort, tlsPort }), { reachable: true, closedPort: null }, '1 both answer → reachable');
const silentUdp = await freeUdpPort();
assertEq(await knockRelay({ ...loop, port: silentUdp, tlsPort }), { reachable: false, closedPort: silentUdp }, '1 UDP silent → closedPort = port');
const closedTcp = await freeTcpPort();
assertEq(await knockRelay({ ...loop, port: udpPort, tlsPort: closedTcp }), { reachable: false, closedPort: closedTcp }, '1 TCP closed → closedPort = tlsPort');
stun.close();
tcp.close();

console.log('2 publicAddress / readReachPorts');
for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.5', '100.64.0.9', '169.254.1.1', '0.0.0.0', '203.0.113.7',
  '198.51.100.1', '192.0.2.1', '224.0.0.1', '255.255.255.255', '::1', 'fd00::1', 'fe80::1', '2001:db8::1', '::ffff:10.0.0.1', 'unknown', '']) {
  assertEq(publicAddress(ip), null, `2 refused ${ip || '(empty)'}`);
}
assertEq(publicAddress('93.184.216.34'), { ip: '93.184.216.34', family: 4 }, '2 public v4');
assertEq(publicAddress('::ffff:93.184.216.34'), { ip: '93.184.216.34', family: 4 }, '2 mapped public v4 → v4');
assertEq(publicAddress('2a01:4f8::1'), { ip: '2a01:4f8::1', family: 6 }, '2 public v6');
assertEq(readReachPorts({ port: 3478, tlsPort: 5349 }), { port: 3478, tlsPort: 5349 }, '2 ports read');
assertEq(readReachPorts({ port: 3478, tlsPort: 3478 }), null, '2 same port refused');
assertEq(readReachPorts({ port: 0, tlsPort: 5349 }), null, '2 port 0 refused');
assertEq(readReachPorts({ port: '3478', tlsPort: 5349 }), null, '2 string port refused');

// ── 3–5. the door ───────────────────────────────────────────────────────────
const DB = smokeDbPath('relay-reach-smoke.db');
for (const p of [DB, DB + '-wal', DB + '-shm']) { try { if (existsSync(p)) unlinkSync(p); } catch {} }
const PORT = await smokePort();
const BASE = `http://127.0.0.1:${PORT}`;
const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: { ...process.env, DB_PATH: DB, PORT, NODE_ENV: 'test', S3_BUCKET: '' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const output = [];
let exited = null;
child.stdout.on('data', (b) => output.push(b.toString()));
child.stderr.on('data', (b) => output.push(b.toString()));
child.on('exit', (code) => { exited = code; });

let failed = false;
let ws = null;
const PRIVATE_CALLER = '10.77.66.55';
try {
  const deadline = Date.now() + 8000;
  for (;;) {
    if (exited !== null) throw new Error(`server ended at start (${exited})`);
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) break; } catch {}
    if (Date.now() > deadline) throw new Error('server not ready');
    await new Promise((r) => setTimeout(r, 100));
  }
  let token = null;
  ws = await online(PORT, await makeIdentity(), { onAuthOk: (m) => { token = m.session_token; } });
  assert(typeof token === 'string' && token, '3 session token from the signed login');

  const ask = (body, headers = {}) => fetch(`${BASE}/relay-reach`, {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
  });

  console.log('3 the door');
  let r = await ask({ port: 3478, tlsPort: 5349 });
  assertEq(r.status, 401, '3 no session → 401');
  r = await ask({ port: 3478, tlsPort: 5349 }, { 'x-session-token': 'not-a-token' });
  assertEq(r.status, 401, '3 wrong session → 401');
  r = await ask({ port: 3478 }, { 'x-session-token': token });
  assertEq([r.status, (await r.json()).error], [400, 'bad_ports'], '3 missing tlsPort → 400 bad_ports');
  r = await ask({ port: 3478, tlsPort: 5349 }, { 'x-session-token': token });
  assertEq([r.status, (await r.json()).error], [400, 'not_public'], '3 loopback caller → 400 not_public');
  r = await ask({ port: 3478, tlsPort: 5349 }, { 'x-session-token': token, 'x-real-ip': PRIVATE_CALLER });
  assertEq([r.status, (await r.json()).error], [400, 'not_public'], '3 private caller → 400 not_public');
  // An address in the body is ignored: the caller (loopback) still decides.
  r = await ask({ port: 3478, tlsPort: 5349, ip: '93.184.216.34', publicIp: '93.184.216.34' }, { 'x-session-token': token });
  assertEq([r.status, (await r.json()).error], [400, 'not_public'], '3 address from the body ignored');

  console.log('4 rate limit');
  for (const n of [5, 6]) {
    r = await ask({ port: 3478, tlsPort: 5349 }, { 'x-session-token': token });
    assertEq(r.status, 400, `4 ask ${n} still answered`);
  }
  r = await ask({ port: 3478, tlsPort: 5349 }, { 'x-session-token': token }); // 7th
  assertEq([r.status, (await r.json()).error], [429, 'rate_limited'], '4 7th ask → 429');

  console.log('5 nothing stored, nothing logged');
  for (const p of [DB, DB + '-wal']) {
    if (!existsSync(p)) continue;
    assert(!readFileSync(p).includes(Buffer.from(PRIVATE_CALLER)), `5 caller address not in ${p.split('/').pop()}`);
  }
  assert(!output.join('').includes(PRIVATE_CALLER), '5 caller address not in the server output');
  assert(!/relay-reach/i.test(output.join('')), '5 the door writes no log line');

  console.log('\n✓ relay-reach smoke PASSED');
} catch (e) {
  failed = true;
  console.error('\n✗ relay-reach smoke FAILED:', e.message);
  for (const l of output.slice(-20)) console.error(l.trimEnd());
} finally {
  try { ws?.close(); } catch {}
  child.kill('SIGKILL');
  for (const p of [DB, DB + '-wal', DB + '-shm']) { try { if (existsSync(p)) unlinkSync(p); } catch {} }
  process.exit(failed ? 1 : 0);
}
