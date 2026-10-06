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
//  3b. The production default (2373): with the env variable EMPTY, exactly 600
//     requests per caller and minute pass and the 601st gets 429 — so the
//     number a real server runs with is pinned, not only the override.
//  4. BACKPRESSURE: mit env SPACE_SYNC_SOCKET_BUFFER_LIMIT klein und einem
//     Ziel-Socket, der nicht mehr liest (pausiert), läuft dessen Sende-Puffer
//     voll; sobald bufferedAmount die Grenze reißt, wird der Frame VERWORFEN
//     statt weiter in den Server-RAM gepuffert. Gemessen am ZIEL: nach dem
//     Stau kommt dort nur ein Bruchteil der gesendeten Bytes an. (Bis 1377f
//     las der Lauf das an der Antwort `delivered:false` ab; das Feld ist weg —
//     es sagte jeder nachgewiesenen Sitzung, ob eine beliebige Kennung online
//     ist, und die App las es nicht.)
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
import { connect as tcpConnect } from 'net';
import { randomBytes, createHash } from 'crypto';
import { WebSocket } from './websocket-client.js';
import { lineProof } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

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
  const db = smokeDbPath(`space-sync-limits-${label}.db`);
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
// ── Ein Ziel, das aufhört zu lesen (für den Staudruck-Test) ──────────────────
// Bewusst ein ROHER TCP-Socket mit von Hand getipptem Handschlag statt eines
// WebSocket-Clients: Um Staudruck zu messen, muss die Gegenseite AUFHÖREN zu
// lesen — und genau das kann kein WebSocket-Client von außen, weder der
// eingebaute noch der frühere `ws` (dort ging es nur über dessen Innerei
// `_socket`, an die sich ein Test nicht hängen sollte). Mit einem rohen Socket
// ist `pause()` das, was es verspricht: das Fenster läuft voll, der Server
// staut, `bufferedAmount` steigt. Der Test misst damit den Server, nicht die
// Innerei einer Bibliothek.

/** Ein Text-Rahmen vom Client — maskiert, wie RFC 6455 §5.1 es verlangt. */
function maskedTextFrame(text) {
  const payload = Buffer.from(text, 'utf8');
  const mask = randomBytes(4);
  let header;
  if (payload.length < 126) {
    header = Buffer.alloc(2);
    header[1] = 0x80 | payload.length;
  } else {
    header = Buffer.alloc(4);
    header[1] = 0x80 | 126;
    header.writeUInt16BE(payload.length, 2);
  }
  header[0] = 0x81; // FIN + Text
  const masked = Buffer.allocUnsafe(payload.length);
  for (let i = 0; i < payload.length; i += 1) masked[i] = payload[i] ^ mask[i & 3];
  return Buffer.concat([header, mask, masked]);
}

/** Vollständige Server-Rahmen (unmaskiert) aus dem Puffer schälen. */
function readServerFrames(buf) {
  const texts = [];
  let at = 0;
  for (;;) {
    if (buf.length - at < 2) break;
    const opcode = buf[at] & 0x0f;
    let length = buf[at + 1] & 0x7f;
    let head = 2;
    if (length === 126) {
      if (buf.length - at < 4) break;
      length = buf.readUInt16BE(at + 2);
      head = 4;
    } else if (length === 127) {
      if (buf.length - at < 10) break;
      length = Number(buf.readBigUInt64BE(at + 2));
      head = 10;
    }
    if (buf.length - at < head + length) break;
    if (opcode === 0x1) texts.push(buf.subarray(at + head, at + head + length).toString('utf8'));
    at += head + length;
  }
  return { texts, rest: buf.subarray(at) };
}

/**
 * Verbindet, meldet sich signiert an und gibt den rohen Socket zurück. Ab dem
 * `auth_ok` liest der Aufrufer nicht mehr — er pausiert ihn.
 */
async function openStuckTarget(wsUrl, deviceId, identity) {
  const url = new URL(wsUrl);
  const socket = tcpConnect({ host: url.hostname || '127.0.0.1', port: Number(url.port) });
  socket.setNoDelay(true);
  await new Promise((res, rej) => {
    socket.once('connect', res);
    socket.once('error', rej);
  });

  const key = randomBytes(16).toString('base64');
  socket.write(
    `GET ${url.pathname || '/'} HTTP/1.1\r\n`
    + `Host: ${url.host}\r\n`
    + 'Upgrade: websocket\r\n'
    + 'Connection: Upgrade\r\n'
    + `Sec-WebSocket-Key: ${key}\r\n`
    + 'Sec-WebSocket-Version: 13\r\n\r\n',
  );

  // 2955bs: the auth proof is bound to this line — first ask the server for
  // the line's nonce (auth_challenge_request), then sign it (auth_v 3). The
  // old `<id>auth<ts>` frame is refused.
  const lineIdentity = { id: deviceId, jwk: identity.publicKeyJwk, priv: identity.privateKey };
  const challengeFrame = maskedTextFrame(JSON.stringify({ type: 'auth_challenge_request' }));

  return new Promise((res, rej) => {
    let buf = Buffer.alloc(0);
    let upgraded = false;
    const frist = setTimeout(() => rej(new Error('Ziel-Socket: kein auth_ok binnen 5 s')), 5000);
    const onData = (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      if (!upgraded) {
        const ende = buf.indexOf('\r\n\r\n');
        if (ende === -1) return;
        const kopf = buf.subarray(0, ende).toString('latin1');
        if (!kopf.startsWith('HTTP/1.1 101')) {
          clearTimeout(frist);
          rej(new Error(`Ziel-Socket: kein 101, sondern ${kopf.split('\r\n')[0]}`));
          return;
        }
        // Der Server muss den Schlüssel korrekt beantworten — sonst wäre der
        // Handschlag nur zufällig durchgegangen.
        const erwartet = createHash('sha1')
          .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
        if (!kopf.includes(`Sec-WebSocket-Accept: ${erwartet}`)) {
          clearTimeout(frist);
          rej(new Error('Ziel-Socket: Sec-WebSocket-Accept stimmt nicht'));
          return;
        }
        upgraded = true;
        buf = buf.subarray(ende + 4);
        socket.write(challengeFrame);
      }
      const { texts, rest } = readServerFrames(buf);
      buf = rest;
      for (const text of texts) {
        let msg;
        try { msg = JSON.parse(text); } catch { continue; }
        if (msg.type === 'auth_challenge' && typeof msg.nonce === 'string') {
          lineProof(null, lineIdentity, 'auth', { nonce: msg.nonce })
            .then((proof) => socket.write(maskedTextFrame(JSON.stringify({ type: 'auth', ...proof }))))
            .catch((err) => { clearTimeout(frist); rej(err); });
          continue;
        }
        if (msg.type === 'auth_ok') {
          clearTimeout(frist);
          socket.off('data', onData);
          res(socket);
          return;
        }
      }
    };
    socket.on('data', onData);
    socket.once('error', (err) => { clearTimeout(frist); rej(err); });
  });
}

// Signierter authOwner-Handshake: ws offen halten + Session-Token einsammeln.
async function signedUserAuthCapture(wsUrl, deviceId, identity) {
  const ws = await openWs(wsUrl);
  // 2955bs: the proof is bound to THIS line (auth_v 3, nonce from the server)
  // instead of the refused `<id>auth<ts>` signature.
  const proof = await lineProof(ws, { id: deviceId, jwk: identity.publicKeyJwk, priv: identity.privateKey }, 'auth');
  ws.send(JSON.stringify({ type: 'auth', ...proof }));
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
  const server = spawnServer('rate', await smokePort(), { SPACE_SYNC_RATE_LIMIT_PER_MIN: '3' });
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

// ── Test 1b: the production default, without the env override ────────────────
// Test 1 sets SPACE_SYNC_RATE_LIMIT_PER_MIN=3 to hit the limit cheaply — which
// leaves the number a real server runs with unmeasured (`|| 600` -> `|| 100000`
// stayed green, 2373). Here the server starts with the variable EMPTY (so the
// fallback itself is what applies) and the caller spends the whole budget:
// exactly 600 requests in the window pass, the 601st gets 429. Sent in parallel
// batches — the check is per arrival, so the order within a batch is irrelevant.
const SPACE_SYNC_DEFAULT_PER_MIN = 600;
async function testRateLimitDefault() {
  const server = spawnServer('rate-default', await smokePort(), { SPACE_SYNC_RATE_LIMIT_PER_MIN: '' });
  try {
    await waitForReady(server);
    const idA = await generateDaemonIdentity();
    const A = await deriveDeviceId(idA.publicKeyJwk);
    const { ws, sessionToken: tokenA } = await signedUserAuthCapture(server.wsUrl, A, idA);
    assertTrue(!!tokenA, 'default rate limit: caller got session_token');
    const TARGET = 'AC-OF-FL-IN-E0-00';
    const statuses = [];
    const BATCH = 50;
    for (let sent = 0; sent < SPACE_SYNC_DEFAULT_PER_MIN; sent += BATCH) {
      const n = Math.min(BATCH, SPACE_SYNC_DEFAULT_PER_MIN - sent);
      const rs = await Promise.all(Array.from({ length: n }, () =>
        postSync(server.base, tokenA, { target_user_id: TARGET, space_id: 'sp-2373', enc: smallEnc(A) })
          .then(async (r) => { await r.arrayBuffer(); return r.status; })));
      statuses.push(...rs);
    }
    const passed = statuses.filter((s) => s === 200).length;
    assertEq(passed, SPACE_SYNC_DEFAULT_PER_MIN,
      `default rate limit: all ${SPACE_SYNC_DEFAULT_PER_MIN} requests within the default budget pass (statuses seen: ${[...new Set(statuses)].join(',')})`);
    const over = await postSync(server.base, tokenA, { target_user_id: TARGET, space_id: 'sp-2373', enc: smallEnc(A) });
    assertEq(over.status, 429, `default rate limit: request ${SPACE_SYNC_DEFAULT_PER_MIN + 1} without env override -> 429`);
    assertEq((await over.json()).error, 'rate_limit', 'default rate limit: the 429 carries error=rate_limit');
    try { ws.close(); } catch {}
    console.log(`  ✓ Rate-Limit default (no env): ${SPACE_SYNC_DEFAULT_PER_MIN} pass, the next one -> 429`);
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
  const server = spawnServer('backpressure', await smokePort(), {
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
    const targetSocket = await openStuckTarget(server.wsUrl, TARGET, idT);

    // Ziel-Socket auf Client-Seite pausieren: der Leser liest nicht mehr,
    // die Frames stauen sich → server-seitig steigt bufferedAmount dieses Sockets
    // und bleibt oben (nichts leert ihn), bis er die Grenze reißt.
    assertTrue(!targetSocket.destroyed, 'backpressure: Ziel-Socket steht');
    targetSocket.pause();

    // ~800 KB je Body (unter dem 1-MiB-Body-Limit inkl. JSON-Overhead), an das
    // pausierte Ziel senden — so viele, dass der Stau die Puffer des
    // Betriebssystems sicher übersteigt (40 × 800 KB = 32 MB).
    //
    // 1377f: Gemessen wird am ZIEL, nicht an der Antwort (die sagt nichts mehr
    // über die Zustellung). Die Bytes, die nach dem Freigeben ankommen, sind
    // die Frames, die der Server NICHT verworfen hat.
    const bigBody = 'B'.repeat(800_000);
    const GESENDET = 40;
    let angekommen = 0;
    targetSocket.on('data', (chunk) => { angekommen += chunk.length; });
    for (let i = 0; i < GESENDET; i++) {
      const enc = { v: 1, sender_device_id: SENDER, signal_message: { type: 1, body: bigBody } };
      const r = await postSync(server.base, sessionToken, { target_user_id: TARGET, space_id: 'sp-857-bp', enc });
      assertEq(r.status, 200, `backpressure: Sende-Anfrage ${i + 1} → 200 (Endpoint akzeptiert, Zustellung getrennt)`);
      const body = await r.json();
      assertEq(body.delivered, undefined, 'backpressure: die Antwort sagt nichts über die Zustellung (1377f)');
    }
    targetSocket.resume();
    // Warten, bis der Strom versiegt ist (1 s ohne neue Bytes, Deckel 15 s).
    {
      const ende = Date.now() + 15_000;
      let zuletzt = -1;
      while (Date.now() < ende && angekommen !== zuletzt) {
        zuletzt = angekommen;
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
    const frames = angekommen / 800_000;
    // Ein gesunder Socket nimmt zuerst an, dann kippt der volle Puffer auf
    // Verwerfen: mindestens ein ganzer Frame kam an, aber längst nicht alle.
    assertTrue(frames >= 1, `backpressure: mindestens ein Frame wurde zugestellt (Socket anfangs gesund) — ${angekommen} Bytes`);
    assertTrue(frames < GESENDET / 2, `backpressure: der überlaufende Socket bekommt die meisten Frames NICHT mehr — ${frames.toFixed(1)} von ${GESENDET} kamen an`);

    try { targetSocket.destroy(); } catch {}
    try { targetWs.terminate(); } catch {}
    console.log('  ✓ Backpressure: voller Ziel-Socket-Puffer → Frame verworfen, kein Weiter-Puffern (am Ziel gemessen)');
  } catch (err) {
    dumpServer(server);
    throw err;
  } finally {
    cleanup(server);
  }
}

async function run() {
  await testRateLimit();
  await testRateLimitDefault();
  await testBackpressure();
  console.log('space-sync-limits smoke: all assertions passed ✓');
}

run()
  .then(() => { setTimeout(() => process.exit(0), 150); })
  .catch((err) => {
    process.stderr.write(`\nspace-sync-limits smoke FAILED: ${err.stack || err}\n`);
    setTimeout(() => process.exit(1), 150);
  });
