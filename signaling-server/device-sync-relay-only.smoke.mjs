// Smoke-Test 370 — Geräte-Abgleich läuft rein P2P, der Server puffert NICHT mehr.
//
// Gegenstück zum früheren 358p-Test (Server-Puffer `pending_device_sync`). Aras'
// harte Regel: der Server ist nur Vermittler, nie Speicher (Aregoland.md). Der
// 24h-SQLite-Puffer für device-sync ist mit Aufgabe 370 ersatzlos raus.
//
// Prüft:
//   1. Gerät A joint den device-sync-Channel + broadcastet ein (verschlüsseltes)
//      Envelope, während kein anderes Gerät online ist → der Server verwirft es,
//      puffert NICHT (auch nicht über einen Neustart hinweg).
//   2. Server killen + mit DERSELBEN DB neu starten (= Deploy/Neustart).
//   3. Gerät B joint denselben Channel → bekommt NICHTS nachgeliefert.
//   4. Live-Relay bleibt: sind A und B gleichzeitig online, erreicht ein Broadcast
//      von A das Gerät B sofort (reines Signaling/Relay).
//
// Lauf: node signaling-server/device-sync-relay-only.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from './websocket-client.js';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('device-sync-relay-only.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}`;
const ROOM = 'device-sync:smoke370channel';

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const childOutput = [];
let childExit = null;
function startServer() {
  childExit = null; // frischer Start: alter Merker gilt nicht mehr
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
  child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
  child.on('exit', (code, signal) => { childExit = { code, signal }; });
  return child;
}

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    // Schnellabbruch: ist der Server schon tot, ist Weiterpollen sinnlos —
    // der echte Grund (z. B. EADDRINUSE) steht dann in childOutput.
    if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code}, signal=${childExit.signal})`);
    // Eigene Frist je Versuch: haelt ein fremder Prozess den Port und nimmt die
    // Verbindung an, ohne je zu antworten, haengt fetch sonst unbegrenzt — dann
    // wird weder die Gesamtfrist noch childExit je wieder geprueft.
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not ready');
}

function stopServer(child) {
  // Ist der Server schon tot (Fehlstart, z. B. EADDRINUSE), kommt kein
  // 'exit' mehr — ohne diese Abkuerzung haengt das Warten fuer immer und der
  // Smoke endet mit "unsettled top-level await" statt mit dem echten Grund.
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((res) => {
    child.once('exit', () => res());
    child.kill('SIGKILL');
  });
}

function openWs() {
  return new Promise((r, j) => {
    const ws = new WebSocket(WS_URL);
    ws.once('open', () => r(ws));
    ws.once('error', j);
  });
}

/** Joint den Raum und sammelt alle ab dann eingehenden Nachrichten. */
async function joinAndCollect(ws, durationMs = 600) {
  const arr = [];
  ws.on('message', (raw) => { try { arr.push(JSON.parse(raw.toString())); } catch {} });
  ws.send(JSON.stringify({ type: 'join', roomId: ROOM }));
  await new Promise((r) => setTimeout(r, durationMs));
  return arr;
}

function assertEq(a, e, label) {
  if (a !== e) throw new Error(`FAIL ${label}: expected ${JSON.stringify(e)}, got ${JSON.stringify(a)}`);
  console.log(`  ok: ${label} = ${JSON.stringify(a)}`);
}
function assert(cond, label) {
  if (!cond) throw new Error(`FAIL ${label}`);
  console.log(`  ok: ${label}`);
}

// Verschlüsselter Inhalt ist für den Server opak — der Test nutzt Platzhalter-
// Base64-Strings; der Server prüft den Klartext nie.
const ENVELOPE = {
  id: 'env-370-1',
  sender: 'AC-DEVICE-A',
  iv: 'AAAAAAAAAAAAAAAA',
  ciphertext: 'ZmFrZS1jaXBoZXJ0ZXh0LTM3MA==',
};

let child = startServer();
let failed = false;
try {
  await waitForReady();
  console.log('server gestartet (1. Lauf)');

  // ── Gerät A: joinen + broadcasten, während kein anderes Gerät online ist ──
  const wsA = await openWs();
  await joinAndCollect(wsA, 200);
  wsA.send(JSON.stringify(ENVELOPE));
  await new Promise((r) => setTimeout(r, 300)); // Server: delivered=0 → KEIN Puffer (370)
  wsA.close();
  console.log('Gerät A: Envelope broadcastet (kein Peer online) → darf NICHT gepuffert werden');

  // ── Deploy/Neustart simulieren: killen + mit derselben DB neu starten ──
  await stopServer(child);
  console.log('server gekillt (Deploy/Neustart)');
  child = startServer();
  await waitForReady();
  console.log('server neu gestartet (2. Lauf, gleiche DB)');

  // ── Gerät B: joinen → darf NICHTS nachgeliefert bekommen ──
  const wsB = await openWs();
  const msgsB = await joinAndCollect(wsB, 700);
  const gotB = msgsB.find((m) => m && m.id === ENVELOPE.id);
  assert(!gotB, 'Gerät B bekommt KEIN gepuffertes Envelope (Server puffert nicht)');

  // ── Live-Relay: A kommt online, broadcastet → B (bereits im Raum) bekommt es ──
  const wsA2 = await openWs();
  await joinAndCollect(wsA2, 200);
  const liveEnvelope = { ...ENVELOPE, id: 'env-370-live' };
  wsA2.send(JSON.stringify(liveEnvelope));
  await new Promise((r) => setTimeout(r, 400));
  wsA2.close();
  wsB.close();
  const gotLive = msgsB.find((m) => m && m.id === liveEnvelope.id && m.sender === liveEnvelope.sender);
  assert(!!gotLive, 'Live-Relay: B empfängt A-Broadcast, solange beide online sind');
  assertEq(gotLive.ciphertext, liveEnvelope.ciphertext, 'Ciphertext unverändert durchgereicht');

  console.log('\nPASS: Server relayt device-sync nur live und puffert keinen Inhalt (Aufgabe 370).');
} catch (err) {
  failed = true;
  console.error('\n' + (err && err.message ? err.message : err));
  for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
} finally {
  await stopServer(child);
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
