// Smoke-Test für Aufgabe 857 — Rate-Limit + Fan-Out-Backpressure der Haus-Voll-
// Sync-Leitung POST /space-sync.
//
// Hintergrund: /space-sync ist ein FAN-OUT — eine Gründer-Aktion verschickt pro
// Empfänger eine eigene (pro Empfänger verschlüsselte) Anfrage, alle in einem
// Rutsch (`broadcastToSpace`). Bis 857 hatte der Endpoint KEIN Rate-Limit und
// keine bufferedAmount-Prüfung: 1-MiB-Body × N Ziel-Sockets/Knoten bei
// unbegrenzter Rate (Verstärkungs-/DoS-Fläche gegen die eiserne Skalierungs-
// Regel „Server klein + billig"). Geprüft wird:
//
//  1. RATE-LIMIT: mit env SPACE_SYNC_RATE_LIMIT_PER_MIN=3 gehen 3 Anfragen je
//     Aufrufer/Minute durch (200), die 4. wird mit 429 `rate_limit` abgewiesen.
//  2. RATE-LIMIT VOR dem Body-Lesen: die über der Grenze liegende Anfrage bekommt
//     429 AUCH mit einem Body über der 1-MiB-Größengrenze — der Rate-Check greift
//     VOR readBody (sonst käme der 413 der Größengrenze). Beweist die Reihenfolge.
//  3. Getrennte Töpfe je Aufrufer: ein ZWEITER Aufrufer hat sein eigenes Budget
//     (die Grenze ist pro bewiesener Session-Identität, nicht global).
//  4. BACKPRESSURE: mit env SPACE_SYNC_SOCKET_BUFFER_LIMIT klein und einem
//     Ziel-Socket, der nicht mehr liest (pausiert), läuft dessen Sende-Puffer
//     voll; sobald bufferedAmount die Grenze reißt, wird der Frame VERWORFEN
//     (Antwort `delivered:false`) statt weiter in den Server-RAM gepuffert.
//
// Scope-Hinweis: geprüft wird der Ziel-Socket-Fan-Out. Der zweite Fan-Out an
// Haus-weite Knoten trägt die IDENTISCHE bufferedAmount-Prüfung (dieselbe
// Konstante, dieselbe `> LIMIT → continue`-Mechanik) — hier NICHT separat
// exerziert, weil das den vollen node-announce-+-node_auth-Harnisch (siehe
// space-node.smoke.mjs) für einen Ein-Zeilen-Spiegel bräuchte; die Mechanik
// ist über den Ziel-Socket-Pfad end-to-end belegt.
//
// Lauf: `node signaling-server/space-sync-limits.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from 'ws';

const __dirname = dirname(fileURLToPath(import.meta.url));

function assertEq(actual, expected, label) {
  if (actual !== expected) {
    throw new Error(`assertion failed: ${label} — expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}
function assertTrue(cond, label) { if (!cond) throw new Error(`assertion failed: ${label}`); }

// ── Krypto-Helfer (self-zertifizierende P-256-Identität wie der echte Client) ──
async function generateDaemonIdentity() {
  const keyPair = await globalThis.crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'],
  );
  const publicJwk = await globalThis.crypto.subtle.exportKey('jwk', keyPair.publicKey);
  return {
    privateKey: keyPair.privateKey,
    publicKeyJwk: { kty: publicJwk.kty, crv: publicJwk.crv, x: publicJwk.x, y: publicJwk.y },
  };
}
async function signWithDaemonKey(privateKey, data) {
  const sig = await globalThis.crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, privateKey, new TextEncoder().encode(data),
  );
  return Buffer.from(sig).toString('base64');
}
async function deriveDeviceId(publicKeyJwk) {
  const key = await globalThis.crypto.subtle.importKey(
    'jwk', publicKeyJwk, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['verify'],
  );
  const raw = new Uint8Array(await globalThis.crypto.subtle.exportKey('raw', key));
  const hash = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', raw));
  const toHex = (bytes) => Array.from(bytes).map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join('');
  const groups = [];
  for (let i = 0; i < 12; i += 2) groups.push(toHex(hash.slice(i, i + 2)));
  return `AC-${groups.join('-')}`;
}

// ── Server-Instanz (eigene DB + Port + env pro Test-Fall) ─────────────────────
function spawnServer(label, port, extraEnv) {
  const db = `/tmp/aregoland-space-sync-limits-${label}.db`;
  for (const p of [db, db + '-wal', db + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: { ...process.env, DB_PATH: db, PORT: String(port), NODE_ENV: 'test', S3_BUCKET: '', ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const out = [];
  const server = { child, out, exit: null, label, base: `http://127.0.0.1:${port}`, wsUrl: `ws://127.0.0.1:${port}`, db };
  child.stdout.on('data', (b) => out.push(['out', b.toString()]));
  child.stderr.on('data', (b) => out.push(['err', b.toString()]));
  // Nur der Merker — die Ausgabe kommt aus dem Fehlerpfad (dumpServer), sonst
  // stuende sie bei einem Fehlstart doppelt im Log.
  child.on('exit', (code, signal) => { server.exit = { code, signal }; });
  return server;
}
// Merker + Ausgabe haengen am Server-Objekt, nicht am Modul: die Fabrik baut je
// Test-Fall einen eigenen Server.
function dumpServer(server) {
  for (const [k, v] of server.out.slice(-20)) process.stderr.write(`[${server.label} ${k}] ${v}`);
}
async function waitForReady(server, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    // Schnellabbruch: ist der Server schon tot, ist Weiterpollen sinnlos —
    // der echte Grund (z. B. EADDRINUSE) steht dann in server.out.
    if (server.exit) throw new Error(`Server ${server.base} beim Start beendet (code=${server.exit.code}, signal=${server.exit.signal})`);
    // Eigene Frist je Versuch: haelt ein fremder Prozess den Port und nimmt die
    // Verbindung an, ohne je zu antworten, haengt fetch sonst unbegrenzt — dann
    // wird weder die Gesamtfrist noch server.exit je wieder geprueft.
    try { const res = await fetch(`${server.base}/api/health`, { signal: AbortSignal.timeout(1000) }); if (res.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`server ${server.base} did not become ready in time`);
}
function cleanup(server) {
  try { server.child.kill('SIGTERM'); } catch {}
  for (const p of [server.db, server.db + '-wal', server.db + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
}

function openWs(wsUrl) {
  return new Promise((r, j) => {
    const ws = new WebSocket(wsUrl);
    ws.once('open', () => r(ws));
    ws.once('error', j);
  });
}
function collectMessages(ws, durationMs = 300) {
  return new Promise((resolve) => {
    const arr = [];
    const on = (raw) => { try { arr.push(JSON.parse(raw.toString())); } catch {} };
    ws.on('message', on);
    setTimeout(() => { ws.off('message', on); resolve(arr); }, durationMs);
  });
}
// Signierter authOwner-Handshake: ws offen halten + Session-Token einsammeln.
async function signedUserAuthCapture(wsUrl, deviceId, identity) {
  const ws = await openWs(wsUrl);
  const ts = Date.now();
  const signature = await signWithDaemonKey(identity.privateKey, `${deviceId}auth${ts}`);
  ws.send(JSON.stringify({ type: 'auth', deviceId, publicKeyJwk: identity.publicKeyJwk, signature, timestamp: ts }));
  const initial = await collectMessages(ws, 300);
  const authOk = initial.find((m) => m.type === 'auth_ok');
  return { ws, sessionToken: authOk?.session_token ?? null };
}

function postSync(base, sessionToken, body) {
  return fetch(`${base}/space-sync`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-session-token': sessionToken },
    body: JSON.stringify(body),
  });
}
function smallEnc(sender) {
  return { v: 1, sender_device_id: sender, signal_message: { type: 1, body: 'A'.repeat(100) } };
}

// ── Test 1-3: Rate-Limit ──────────────────────────────────────────────────────
async function testRateLimit() {
  const server = spawnServer('rate', 30819, { SPACE_SYNC_RATE_LIMIT_PER_MIN: '3' });
  try {
    await waitForReady(server);
    const idA = await generateDaemonIdentity();
    const A = await deriveDeviceId(idA.publicKeyJwk);
    const { sessionToken: tokenA } = await signedUserAuthCapture(server.wsUrl, A, idA);
    assertTrue(!!tokenA, 'caller A got session_token');

    const TARGET = 'AC-OF-FL-IN-E0-00'; // offline — Rate-Check greift vor jedem Fan-Out
    // 3 Anfragen im Fenster → alle 200.
    for (let i = 1; i <= 3; i++) {
      const r = await postSync(server.base, tokenA, { target_user_id: TARGET, space_id: 'sp-857', enc: smallEnc(A) });
      assertEq(r.status, 200, `rate-limit: Anfrage ${i}/3 innerhalb der Grenze → 200`);
    }
    // 4. → 429 rate_limit.
    let r = await postSync(server.base, tokenA, { target_user_id: TARGET, space_id: 'sp-857', enc: smallEnc(A) });
    assertEq(r.status, 429, 'rate-limit: 4. Anfrage über der Grenze → 429');
    const body = await r.json();
    assertEq(body.error, 'rate_limit', '429 trägt error=rate_limit');

    // 5. mit ÜBERGROSSEM Body (> 1 MiB) → weiter 429, NICHT 413: der Rate-Check
    // läuft VOR readBody, die Größengrenze käme erst danach.
    const overEnc = { v: 1, sender_device_id: A, signal_message: { type: 1, body: 'A'.repeat(1_300_000) } };
    r = await postSync(server.base, tokenA, { target_user_id: TARGET, space_id: 'sp-857', enc: overEnc });
    assertEq(r.status, 429, 'rate-limit: über der Grenze bleibt es 429 auch bei >1-MiB-Body (Check VOR readBody)');

    // Zweiter Aufrufer B: eigenes Budget (Grenze ist pro Session-Identität).
    const idB = await generateDaemonIdentity();
    const B = await deriveDeviceId(idB.publicKeyJwk);
    const { sessionToken: tokenB } = await signedUserAuthCapture(server.wsUrl, B, idB);
    const rB = await postSync(server.base, tokenB, { target_user_id: TARGET, space_id: 'sp-857', enc: smallEnc(B) });
    assertEq(rB.status, 200, 'rate-limit: zweiter Aufrufer hat eigenes Budget (200 trotz erschöpftem A)');

    console.log('  ✓ Rate-Limit: 3 durch, 4. → 429, Check vor readBody, getrennte Töpfe je Aufrufer');
  } catch (err) {
    dumpServer(server);
    throw err;
  } finally {
    cleanup(server);
  }
}

// ── Test 4: Fan-Out-Backpressure ──────────────────────────────────────────────
async function testBackpressure() {
  // Kleine Puffer-Grenze (64 KB), hohes Rate-Limit (stört den Sende-Burst nicht).
  const server = spawnServer('backpressure', 30820, {
    SPACE_SYNC_SOCKET_BUFFER_LIMIT: String(64 * 1024),
    SPACE_SYNC_RATE_LIMIT_PER_MIN: '100000',
  });
  try {
    await waitForReady(server);
    const idS = await generateDaemonIdentity();
    const SENDER = await deriveDeviceId(idS.publicKeyJwk);
    const { sessionToken } = await signedUserAuthCapture(server.wsUrl, SENDER, idS);
    assertTrue(!!sessionToken, 'backpressure: sender got session_token');

    const idT = await generateDaemonIdentity();
    const TARGET = await deriveDeviceId(idT.publicKeyJwk);
    const { ws: targetWs } = await signedUserAuthCapture(server.wsUrl, TARGET, idT);

    // Ziel-Socket auf Client-Seite pausieren: der App-Reader liest nicht mehr,
    // die Frames stauen sich → server-seitig steigt bufferedAmount dieses Sockets
    // und bleibt oben (nichts leert ihn), bis er die Grenze reißt.
    assertTrue(!!targetWs._socket, 'backpressure: target hat einen Socket');
    targetWs._socket.pause();

    // ~800 KB je Body (unter dem 1-MiB-Body-Limit inkl. JSON-Overhead), an das
    // pausierte Ziel senden, bis eine Antwort `delivered:false` meldet = der
    // Frame wurde wegen vollem Puffer VERWORFEN. Deckel gegen Endlos-Schleife.
    const bigBody = 'B'.repeat(800_000);
    let sawDelivered = false;
    let sawDropped = false;
    for (let i = 0; i < 80 && !sawDropped; i++) {
      const enc = { v: 1, sender_device_id: SENDER, signal_message: { type: 1, body: bigBody } };
      const r = await postSync(server.base, sessionToken, { target_user_id: TARGET, space_id: 'sp-857-bp', enc });
      assertEq(r.status, 200, `backpressure: Sende-Anfrage ${i + 1} → 200 (Endpoint akzeptiert, Zustellung getrennt)`);
      const body = await r.json();
      if (body.delivered === true) sawDelivered = true;
      if (body.delivered === false) sawDropped = true;
    }
    // Ein gesunder Socket nimmt zuerst an (delivered:true), dann kippt der volle
    // Puffer auf Verwerfen (delivered:false).
    assertTrue(sawDelivered, 'backpressure: mindestens ein Frame wurde zugestellt (Socket anfangs gesund)');
    assertTrue(sawDropped, 'backpressure: der überlaufende Socket bekommt den Frame NICHT mehr (delivered:false)');

    try { targetWs._socket.resume(); } catch {}
    try { targetWs.terminate(); } catch {}
    console.log('  ✓ Backpressure: voller Ziel-Socket-Puffer → Frame verworfen (delivered:false), kein Weiter-Puffern');
  } catch (err) {
    dumpServer(server);
    throw err;
  } finally {
    cleanup(server);
  }
}

async function run() {
  await testRateLimit();
  await testBackpressure();
  console.log('space-sync-limits smoke: all assertions passed ✓');
}

run()
  .then(() => { setTimeout(() => process.exit(0), 150); })
  .catch((err) => {
    process.stderr.write(`\nspace-sync-limits smoke FAILED: ${err.stack || err}\n`);
    setTimeout(() => process.exit(1), 150);
  });
