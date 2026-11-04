// Smoke-Test 449c — TURN-Zugangsdaten server-seitig ausgeben.
//
// Prüft:
//   1. GET /turn-credentials (mit TURN_SECRET + TURN_HOST gesetzt) liefert
//      {username, credential, ttl, urls[]}.
//   2. username hat die coturn-Form "timestamp:nonce", timestamp ≈ now + ttl.
//   3. credential = base64(HMAC-SHA1(TURN_SECRET, username)) — server-seitig
//      korrekt gerechnet (gegen lokale Nachrechnung verifiziert).
//   4. urls enthält turn:/turns:-Adressen mit dem konfigurierten Host.
//   5. Ohne TURN_SECRET → 200 mit leerer urls-Liste (Client fällt auf STUN
//      zurück, kein Crash).
//   6. Das Geheimnis kann gar nicht ins Browser-Bundle: weder p2p-manager.ts
//      noch vite-env.d.ts referenzieren noch VITE_TURN_SECRET.
//   8. 4333: TURN_HOSTS (comma list) gives every host its three URLs in the
//      listed order, the hosts in TURN_443_HOSTS also TURNS on 443, and STUN
//      defaults to the first host. One credential for all (same secret).
//   7. 2961e: Die Zugangsdaten gibt es nur noch mit Sitzung. Ohne
//      `x-session-token` (oder mit einem falschen) → 401 session_required —
//      auf beiden Servern; mit dem Token aus dem signierten WS-Login → 200
//      wie in 1–5.
//
// Lauf: node signaling-server/turn-credentials.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync, readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import crypto from 'crypto';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { warnPoint } from '../tests/gate-warn-point.mjs';
import { makeIdentity, online } from './test-child-identity.mjs';
// 2457f: points that read source text or this machine report through warnPoint — they warn, they do not stop the gate (A28).

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '..');

const TURN_SECRET = 'smoke-turn-secret-1234567890';
const TURN_HOST = 'turn.example.test';
const TURN_TTL = 60 * 60;

const TEST_DB_A = smokeDbPath('turn-smoke-a.db');
const TEST_DB_B = smokeDbPath('turn-smoke-b.db');
const TEST_DB_C = smokeDbPath('turn-smoke-c.db');
const RELAY_HOST = 'relay.example.test';
const PORT_A = await smokePort(); // mit Secret
const PORT_B = await smokePort(); // ohne Secret
const PORT_C = await smokePort(); // 4333: zwei Hosts, einer mit 443
const BASE_A = `http://127.0.0.1:${PORT_A}`;
const BASE_B = `http://127.0.0.1:${PORT_B}`;

for (const db of [TEST_DB_A, TEST_DB_B, TEST_DB_C]) {
  for (const p of [db, db + '-wal', db + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
}

function assert(cond, label) {
  if (!cond) throw new Error(`FAIL ${label}`);
  console.log(`  ok: ${label}`);
}
function assertEq(a, e, label) {
  if (a !== e) throw new Error(`FAIL ${label}: expected ${JSON.stringify(e)}, got ${JSON.stringify(a)}`);
  console.log(`  ok: ${label} = ${JSON.stringify(a)}`);
}

// Ausgabe-Puffer und Beenden-Merker haengen am Server, nicht am Modul: hier
// laufen ZWEI Server gleichzeitig, ein gemeinsamer Merker koennte nicht sagen,
// welcher von beiden gestorben ist.
function startServer(port, db, extraEnv) {
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: { ...process.env, DB_PATH: db, PORT: port, NODE_ENV: 'test', S3_BUCKET: '', ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const srv = { child, base: `http://127.0.0.1:${port}`, output: [], exit: null };
  child.stdout.on('data', (b) => srv.output.push(['out', b.toString()]));
  child.stderr.on('data', (b) => srv.output.push(['err', b.toString()]));
  child.on('exit', (code, signal) => { srv.exit = { code, signal }; });
  return srv;
}

async function waitForReady(srv, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    // Schnellabbruch: ist der Server schon tot, ist Weiterpollen sinnlos —
    // der echte Grund (z. B. EADDRINUSE) steht dann in srv.output.
    if (srv.exit) throw new Error(`Server ${srv.base} beim Start beendet (code=${srv.exit.code}, signal=${srv.exit.signal})`);
    // Eigene Frist je Versuch: haelt ein fremder Prozess den Port und nimmt die
    // Verbindung an, ohne je zu antworten, haengt fetch sonst unbegrenzt — dann
    // wird weder die Gesamtfrist noch srv.exit je wieder geprueft.
    try { const r = await fetch(`${srv.base}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`server not ready: ${srv.base}`);
}

const serverA = startServer(PORT_A, TEST_DB_A, { TURN_SECRET, TURN_HOST });
const serverB = startServer(PORT_B, TEST_DB_B, {}); // KEIN TURN_SECRET
const serverC = startServer(PORT_C, TEST_DB_C, {
  TURN_SECRET, TURN_HOST, TURN_HOSTS: ` ${RELAY_HOST}, ${TURN_HOST},${RELAY_HOST}`, TURN_443_HOSTS: RELAY_HOST, STUN_HOST: '',
});

let failed = false;
const sockets = [];
try {
  await waitForReady(serverA);
  await waitForReady(serverB);
  await waitForReady(serverC);
  console.log('servers ready');

  // 2961e: Sitzung je Server holen — signierter WS-Login, Token aus auth_ok.
  async function sessionFor(port) {
    let token = null;
    sockets.push(await online(port, await makeIdentity(), { onAuthOk: (m) => { token = m.session_token; } }));
    if (typeof token !== 'string' || !token) throw new Error(`FAIL kein session_token von Port ${port}`);
    return token;
  }
  const tokenA = await sessionFor(PORT_A);
  const tokenB = await sessionFor(PORT_B);
  const tokenC = await sessionFor(PORT_C);

  // 7) Ohne Sitzung kein TURN-Zugang — vor allen anderen Punkten, damit der
  //    Riegel geprüft ist, bevor die Antwort mit Token gelesen wird.
  for (const [tag, base] of [['A', BASE_A], ['B', BASE_B]]) {
    const anon = await fetch(`${base}/turn-credentials`);
    assertEq(anon.status, 401, `7 ${tag} ohne Token → status`);
    assertEq((await anon.json()).error, 'session_required', `7 ${tag} ohne Token → error`);
    const bogus = await fetch(`${base}/turn-credentials`, { headers: { 'x-session-token': 'kein-echtes-token' } });
    assertEq(bogus.status, 401, `7 ${tag} falsches Token → status`);
  }

  // 1) + 2) + 3) + 4) — mit Secret.
  const now = Math.floor(Date.now() / 1000);
  const res = await fetch(`${BASE_A}/turn-credentials`, { headers: { 'x-session-token': tokenA } });
  assertEq(res.status, 200, '1 status (7: mit Token)');
  const json = await res.json();
  assert(typeof json.username === 'string', '1 username present');
  assert(typeof json.credential === 'string', '1 credential present');
  assertEq(json.ttl, TURN_TTL, '1 ttl');

  // 2) coturn-Form "timestamp:nonce", timestamp ≈ now + ttl (± 30 s Toleranz).
  const m = json.username.match(/^(\d+):([0-9a-f]+)$/);
  assert(!!m, '2 username form timestamp:nonce');
  const ts = Number(m[1]);
  assert(Math.abs(ts - (now + TURN_TTL)) <= 30, `2 timestamp ≈ now+ttl (got ${ts}, want ~${now + TURN_TTL})`);

  // 3) credential = base64(HMAC-SHA1(secret, username)) — server-seitig korrekt.
  const expected = crypto.createHmac('sha1', TURN_SECRET).update(json.username).digest('base64');
  assertEq(json.credential, expected, '3 credential = HMAC-SHA1 server-side');

  // 4) urls.
  assert(Array.isArray(json.urls) && json.urls.length === 3, '4 three urls');
  assert(json.urls.every((u) => u.includes(TURN_HOST)), '4 urls carry configured host');
  assert(json.urls.some((u) => u.startsWith('turn:')) && json.urls.some((u) => u.startsWith('turns:')), '4 turn: + turns:');

  // 5) Ohne Secret → leere urls.
  const res2 = await fetch(`${BASE_B}/turn-credentials`, { headers: { 'x-session-token': tokenB } });
  assertEq(res2.status, 200, '5 status (no secret)');
  const json2 = await res2.json();
  assert(Array.isArray(json2.urls) && json2.urls.length === 0, '5 empty urls (graceful → STUN only)');

  // 6) Geheimnis kann nicht ins Bundle: kein env-Zugriff auf VITE_TURN_SECRET
  //    mehr im Frontend (nur so würde Vite es zur Build-Zeit einbacken; ein
  //    bloßer Erwähnung im Kommentar ist harmlos).
  const p2p = readFileSync(resolve(REPO_ROOT, 'src/app/lib/p2p-manager.ts'), 'utf-8');
  const viteEnv = readFileSync(resolve(REPO_ROOT, 'src/vite-env.d.ts'), 'utf-8');
  warnPoint(!/env\.VITE_TURN_SECRET/.test(p2p), '6 p2p-manager.ts has no env.VITE_TURN_SECRET access');
  warnPoint(!viteEnv.includes('VITE_TURN_SECRET:'), '6 vite-env.d.ts declares no VITE_TURN_SECRET');
  warnPoint(p2p.includes('/turn-credentials'), '6 p2p-manager.ts fetches /turn-credentials');

  // 8) 4333 — two hosts, relay first, only the relay on 443.
  const res3 = await fetch(`http://127.0.0.1:${PORT_C}/turn-credentials`, { headers: { 'x-session-token': tokenC } });
  assertEq(res3.status, 200, '8 status (two hosts)');
  const json3 = await res3.json();
  assertEq(JSON.stringify(json3.urls), JSON.stringify([
    `turn:${RELAY_HOST}:3478`, `turn:${RELAY_HOST}:3478?transport=tcp`, `turns:${RELAY_HOST}:5349`, `turns:${RELAY_HOST}:443?transport=tcp`,
    `turn:${TURN_HOST}:3478`, `turn:${TURN_HOST}:3478?transport=tcp`, `turns:${TURN_HOST}:5349`,
  ]), '8 urls: relay first with 443, duplicate dropped, old host second without 443');
  assertEq(JSON.stringify(json3.stunUrls), JSON.stringify([`stun:${RELAY_HOST}:3478`]), '8 STUN defaults to the first host');
  assertEq(json3.credential, crypto.createHmac('sha1', TURN_SECRET).update(json3.username).digest('base64'), '8 one credential (same secret)');

  console.log('\n✓ turn-credentials smoke PASSED');
} catch (e) {
  failed = true;
  console.error('\n✗ turn-credentials smoke FAILED:', e.message);
  for (const [tag, srv] of [['A', serverA], ['B', serverB], ['C', serverC]]) {
    for (const [s, l] of srv.output.slice(-20)) console.error(`[${tag} ${s}] ${l.trimEnd()}`);
  }
} finally {
  for (const ws of sockets) { try { ws.close(); } catch {} }
  serverA.child.kill('SIGKILL');
  serverB.child.kill('SIGKILL');
  serverC.child.kill('SIGKILL');
  process.exit(failed ? 1 : 0);
}
