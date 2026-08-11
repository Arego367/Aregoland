// Smoke-Test Aufgabe 36 — FSK-Synchronisation über Geräte desselben Kontos.
//
// Aufbau: zwei Geräte (A, B) mit eigenen Aregoland-IDs, verknüpft unter EINEM
// EUDI-Hash. Beide WS-online. A stuft via /fsk/eudi-upgrade hoch.
// Erwartung:
//   1) B erhält live einen `account_fsk_synced`-Push mit der neuen Stufe.
//   2) /whoami/A und /whoami/B melden beide die neue Stufe (DB-Verteilung).
//   3) Reconnect von B mit veralteter (niedriger) Stufe darf nicht herabstufen.
//
// Lauf: node signaling-server/fsk-multidevice.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from './websocket-client.js';
import { makeIdentity, signEudiUpgrade, signIdentityLink } from './test-child-identity.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = '/tmp/aregoland-fsk-multidevice-smoke.db';
const TEST_PORT = '30861';
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}/ws-signal`;
const EUDI = 'eudi-test-hash-aufgabe-36';

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const childOutput = [];
child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
let childExit = null;
child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
child.on('exit', (code, signal) => { childExit = { code, signal }; });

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
function assertEq(a, e, label) {
  if (a !== e) throw new Error(`FAIL ${label}: expected ${JSON.stringify(e)}, got ${JSON.stringify(a)}`);
  console.log(`  ok: ${label} = ${JSON.stringify(a)}`);
}
function assertTrue(c, label) { if (!c) throw new Error(`FAIL ${label}`); console.log(`  ok: ${label}`); }

async function post(path, body) {
  const r = await fetch(`${BASE}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}
async function whoamiFsk(id) {
  const r = await fetch(`${BASE}/whoami/${encodeURIComponent(id)}`);
  const j = await r.json();
  return j.fsk_stufe;
}

class Device {
  constructor(id) { this.id = id; this.events = []; this.ws = null; }
  async connect(fsk) {
    this.ws = new WebSocket(WS_URL);
    await new Promise((r, j) => { this.ws.once('open', r); this.ws.once('error', j); });
    this.ws.on('message', (raw) => { try { this.events.push(JSON.parse(raw.toString())); } catch {} });
    this.ws.send(JSON.stringify({ type: 'auth', deviceId: this.id, fsk_stufe: fsk }));
    this.ws.send(JSON.stringify({ type: 'join', roomId: `inbox:${this.id}` }));
    await new Promise((r) => setTimeout(r, 250));
  }
  disconnect() { try { this.ws?.close(); } catch {} this.ws = null; }
  received(type) { return this.events.filter((e) => e.type === type); }
}

let failed = false;
try {
  await waitForReady();
  console.log('server ready');

  // A ist das hochstufende Gerät und muss die /fsk/eudi-upgrade-Anfrage
  // signieren (Aufgabe 284). Beide Geräte müssen ihre eigene /identity/link-
  // Verknüpfung signieren (Aufgabe 289) — daher echte selbst-zertifizierende
  // Identitäten, deren Fingerabdruck die Aregoland-ID ist.
  const aIdentity = await makeIdentity();
  const bIdentity = await makeIdentity();
  const A = aIdentity.id;
  const B = bIdentity.id;

  // Beide Geräte unter denselben EUDI-Hash verknüpfen (jedes signiert selbst).
  const linkA = await post('/identity/link', await signIdentityLink(aIdentity, EUDI, { device_name: 'Gerät A' }));
  assertEq(linkA.status, 200, 'link A status');
  const linkB = await post('/identity/link', await signIdentityLink(bIdentity, EUDI, { device_name: 'Gerät B' }));
  assertEq(linkB.status, 200, 'link B status');

  // Beide online, beide auf FSK 6.
  const devA = new Device(A); await devA.connect(6);
  const devB = new Device(B); await devB.connect(6);
  assertEq(await whoamiFsk(A), 6, 'A startet auf FSK 6');
  assertEq(await whoamiFsk(B), 6, 'B startet auf FSK 6');

  // A stuft hoch auf FSK 16.
  console.log('--- A: /fsk/eudi-upgrade verified_age=16 ---');
  const up = await post('/fsk/eudi-upgrade', await signEudiUpgrade(aIdentity, 16));
  assertEq(up.status, 200, 'upgrade status');
  assertEq(up.json.changed, true, 'upgrade changed');
  assertEq(up.json.fsk_stufe, 16, 'upgrade fsk_stufe');

  await new Promise((r) => setTimeout(r, 300));

  // 1) B bekommt Live-Push.
  const pushes = devB.received('account_fsk_synced');
  assertTrue(pushes.length >= 1, 'B erhielt account_fsk_synced Push');
  assertEq(pushes[0].fsk_stufe, 16, 'Push-Stufe = 16');

  // A bekommt KEINEN eigenen Push (Origin ausgenommen).
  assertEq(devA.received('account_fsk_synced').length, 0, 'A bekommt keinen eigenen Push');

  // 2) DB-Verteilung: beide IDs melden 16.
  assertEq(await whoamiFsk(A), 16, '/whoami A = 16');
  assertEq(await whoamiFsk(B), 16, '/whoami B = 16 (verteilt)');

  // 3) Veraltetes Gerät B darf bei Reconnect nicht herabstufen.
  console.log('--- B reconnect mit veralteter Stufe 6 ---');
  devB.disconnect();
  await new Promise((r) => setTimeout(r, 150));
  const devB2 = new Device(B); await devB2.connect(6); // meldet veraltet 6
  assertEq(await whoamiFsk(B), 16, 'B bleibt 16 trotz Reconnect mit 6 (kein Downgrade)');

  // Einzelgerät ohne Verknüpfung: kein Crash, eigener Wert gilt.
  const solo = new Device('are-solo-36'); await solo.connect(12);
  assertEq(await whoamiFsk('are-solo-36'), 12, 'Einzelgerät meldet eigenen Wert 12');

  devA.disconnect(); devB2.disconnect(); solo.disconnect();
  console.log('\nALL PASS');
} catch (err) {
  failed = true;
  console.error('\n' + (err?.stack || err));
  console.error('--- server output ---');
  for (const [k, v] of childOutput) process.stderr.write(`[${k}] ${v}`);
} finally {
  try { child.kill('SIGTERM'); } catch {}
  await new Promise((r) => setTimeout(r, 200));
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
