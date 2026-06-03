// Smoke-Test 358p — Multi-Device-Sync-Events überleben einen Server-Neustart/Deploy.
//
// Ausgangslage (der Bug): Ein auf Gerät A (z. B. Browser) hinzugefügter Kontakt
// wird per device-sync an die anderen Geräte desselben EUDI-Hashes verteilt. War
// Gerät B (z. B. Handy) gerade offline, pufferte der Server das Event NUR in einer
// In-Memory-Map (`inboxPending`). Jeder Server-Neustart (automatischer Deploy auf
// dev) wischte diesen Puffer → das Event kam nie auf Gerät B an, der Kontakt fehlte
// dort dauerhaft. Aras: „wenn ich es auf KZ eingefügt habe, sehe ich es nicht auf
// Handy."
//
// Prüft:
//   1. Gerät A joint device-sync-Channel + broadcastet ein (verschlüsseltes)
//      Envelope, während kein anderes Gerät online ist → Server puffert in SQLite.
//   2. Server killen + mit DERSELBEN DB neu starten (= Deploy/Neustart).
//   3. Gerät B joint denselben Channel → bekommt das gepufferte Envelope nachgeliefert.
//   4. Single-Channel, mehrere Geräte: KEIN delete-on-deliver — ein drittes Gerät C
//      bekommt dasselbe Envelope ebenfalls noch (TTL-basiert, nicht verbraucht).
//
// Lauf: node signaling-server/device-sync-persistence.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from 'ws';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = '/tmp/aregoland-device-sync-persistence.db';
const TEST_PORT = '33914';
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}`;
const ROOM = 'device-sync:smoke358pchannel';

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

function startServer() {
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stderr.on('data', (b) => process.env.DEBUG && console.error(b.toString()));
  return child;
}

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try { const r = await fetch(`${BASE}/api/health`); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not ready');
}

function stopServer(child) {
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
  id: 'env-358p-1',
  sender: 'AC-DEVICE-A',
  iv: 'AAAAAAAAAAAAAAAA',
  ciphertext: 'ZmFrZS1jaXBoZXJ0ZXh0LTM1OHA=',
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
  await new Promise((r) => setTimeout(r, 300)); // Server: delivered=0 → SQLite-Puffer
  wsA.close();
  console.log('Gerät A: Envelope broadcastet (kein Peer online) → sollte gepuffert sein');

  // ── Deploy/Neustart simulieren: killen + mit derselben DB neu starten ──
  await stopServer(child);
  console.log('server gekillt (Deploy/Neustart)');
  child = startServer();
  await waitForReady();
  console.log('server neu gestartet (2. Lauf, gleiche DB)');

  // ── Gerät B: joinen → muss das gepufferte Envelope nachgeliefert bekommen ──
  const wsB = await openWs();
  const msgsB = await joinAndCollect(wsB, 700);
  wsB.close();
  const gotB = msgsB.find((m) => m && m.id === ENVELOPE.id && m.sender === ENVELOPE.sender);
  assert(!!gotB, 'Gerät B empfängt gepuffertes Envelope nach Neustart');
  assertEq(gotB.ciphertext, ENVELOPE.ciphertext, 'Ciphertext unverändert durchgereicht');

  // ── Gerät C: gleicher Channel → bekommt es ebenfalls (kein delete-on-deliver) ──
  const wsC = await openWs();
  const msgsC = await joinAndCollect(wsC, 700);
  wsC.close();
  const gotC = msgsC.find((m) => m && m.id === ENVELOPE.id);
  assert(!!gotC, 'Drittes Gerät C bekommt dasselbe Envelope (Multi-Device, kein Verbrauch)');

  console.log('\nPASS: device-sync-Event überlebt Neustart und erreicht offline-Geräte.');
} catch (err) {
  failed = true;
  console.error('\n' + (err && err.message ? err.message : err));
} finally {
  await stopServer(child);
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
