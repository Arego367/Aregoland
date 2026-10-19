// Smoke-Test Aufgabe 36 — FSK-Synchronisation über Geräte desselben Kontos.
//
// Aufbau: zwei Geräte (A, B) mit eigenen Aregoland-IDs, verknüpft unter EINEM
// EUDI-Hash. Die Stufe kommt seit 1056b NICHT mehr vom Gerät: A steht in der
// hand-geprüften Freischalt-Liste (AREGOLAND_ACCOUNT_FSK) und bekommt seine
// Stufe beim Login.
// Erwartung:
//   1) B erhält live einen `account_fsk_synced`-Push mit der neuen Stufe.
//   2) /whoami/A und /whoami/B melden beide die neue Stufe (DB-Verteilung).
//   3) Reconnect von B mit veralteter (niedriger) Stufe darf nicht herabstufen.
//   4) 1056b: Ein Gerät, das im Login eine Stufe BEHAUPTET, bekommt sie nicht —
//      weder nach oben (Angriff) noch nach unten (veraltetes Gerät).
//
// Lauf: node signaling-server/fsk-multidevice.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from './websocket-client.js';
import { makeIdentity, signIdentityLink, signWsAuth, whoamiOwnerRequest } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('fsk-multidevice-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}/ws-signal`;
const EUDI = 'eudi-test-hash-aufgabe-36';

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

// 1056b: Die Identitäten entstehen VOR dem Server-Start — ihre Aregoland-IDs
// sind Fingerabdrücke frisch erzeugter Schlüssel und müssen in die
// Freischalt-Liste, die der Server beim Start einliest. Nur A steht drin; B holt
// sich die Stufe über die kontoweite Verteilung.
const aIdentity = await makeIdentity();
const bIdentity = await makeIdentity();
const A = aIdentity.id;
const B = bIdentity.id;

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: {
    ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
    AREGOLAND_ACCOUNT_FSK: JSON.stringify({ [A]: 16 }),
  },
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
// 1276: /whoami gibt die Stufe nur noch dem Eigentümer — der Helfer fragt signiert.
async function whoamiFsk(identity) {
  const r = await fetch(`${BASE}/whoami/${encodeURIComponent(identity.id)}`, await whoamiOwnerRequest(identity));
  const j = await r.json();
  return j.fsk_stufe;
}

// 1247: Der Server stellt nur noch an eine Sitzung zu, die ihre Aregoland-ID
// bewiesen hat (Card 4.100). Dieser Helfer meldete sich unsigniert an — das war
// ein Kurzweg des Tests, nie das Verhalten der App: `use-inbox-listener.ts`
// signiert den Handshake. Ohne Nachweis kommt jetzt kein Push mehr an, also
// signiert der Helfer wie die App. `identity` ist die volle Form aus
// makeIdentity ({id,jwk,priv}); fehlt sie (ID ohne Schlüsselpaar), bleibt die
// Anmeldung unsigniert — dann darf der Test aber auch keine Zustellung erwarten.
class Device {
  constructor(id, identity = null) { this.id = id; this.identity = identity; this.events = []; this.ws = null; }
  // `fsk` ist die vom Gerät BEHAUPTETE Stufe. Der Server ignoriert sie seit
  // 1056b — das Feld bleibt hier drin, damit genau das geprüft werden kann.
  async connect(fsk) {
    this.ws = new WebSocket(WS_URL);
    await new Promise((r, j) => { this.ws.once('open', r); this.ws.once('error', j); });
    this.ws.on('message', (raw) => { try { this.events.push(JSON.parse(raw.toString())); } catch {} });
    // 2955bs: Nachweis an DIESE Leitung gebunden — erst nach dem Öffnen gebaut.
    const proof = this.identity ? await signWsAuth(this.identity, this.ws) : {};
    this.ws.send(JSON.stringify({ type: 'auth', deviceId: this.id, fsk_stufe: fsk, ...proof }));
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

  // Beide Geräte unter denselben EUDI-Hash verknüpfen (jedes signiert selbst,
  // Aufgabe 289 — daher echte selbst-zertifizierende Identitäten oben).
  const linkA = await post('/identity/link', await signIdentityLink(aIdentity, EUDI, { device_name: 'Gerät A' }));
  assertEq(linkA.status, 200, 'link A status');
  const linkB = await post('/identity/link', await signIdentityLink(bIdentity, EUDI, { device_name: 'Gerät B' }));
  assertEq(linkB.status, 200, 'link B status');

  // B geht zuerst online und BEHAUPTET dabei FSK 6. Es steht nicht in der
  // Freischalt-Liste — also bleibt es auf 0. Das ist der Kern von 1056b.
  const devB = new Device(B, bIdentity); await devB.connect(6);
  assertEq(await whoamiFsk(bIdentity), 0, 'B bleibt auf 0 (behauptete Stufe zählt nicht)');

  // A geht online und ist hand-freigeschaltet (16). Die Stufe greift beim Login.
  console.log('--- A: Login mit Hand-Freischaltung auf FSK 16 ---');
  const devA = new Device(A, aIdentity); await devA.connect(0);
  await new Promise((r) => setTimeout(r, 300));

  // 1) B bekommt Live-Push.
  const pushes = devB.received('account_fsk_synced');
  assertTrue(pushes.length >= 1, 'B erhielt account_fsk_synced Push');
  assertEq(pushes[0].fsk_stufe, 16, 'Push-Stufe = 16');

  // A bekommt KEINEN eigenen Push (Origin ausgenommen).
  assertEq(devA.received('account_fsk_synced').length, 0, 'A bekommt keinen eigenen Push');

  // 2) DB-Verteilung: beide IDs melden 16.
  assertEq(await whoamiFsk(aIdentity), 16, '/whoami A = 16');
  assertEq(await whoamiFsk(bIdentity), 16, '/whoami B = 16 (verteilt)');

  // 3) Veraltetes Gerät B darf bei Reconnect nicht herabstufen.
  console.log('--- B reconnect mit veralteter Stufe 6 ---');
  devB.disconnect();
  await new Promise((r) => setTimeout(r, 150));
  const devB2 = new Device(B); await devB2.connect(6); // meldet veraltet 6
  assertEq(await whoamiFsk(bIdentity), 16, 'B bleibt 16 trotz Reconnect mit 6 (kein Downgrade)');

  // 4) 1056b — der Angriff: B behauptet im Login FSK 18. Früher hob der Server
  // die Stufe mit MAX(gemeldet, Konto) an; wer eine fremde Aregoland-ID kannte,
  // konnte jedes Konto auf 18 heben. Jetzt bleibt es bei der Server-Wahrheit.
  console.log('--- B reconnect mit BEHAUPTETER Stufe 18 (Angriff) ---');
  devB2.disconnect();
  await new Promise((r) => setTimeout(r, 150));
  const devB3 = new Device(B); await devB3.connect(18);
  assertEq(await whoamiFsk(bIdentity), 16, 'B bleibt 16 — behauptete 18 greift nicht');

  // Einzelgerät ohne Verknüpfung und ohne Freischaltung: bleibt auf 0.
  const soloIdentity = await makeIdentity();
  const solo = new Device(soloIdentity.id, soloIdentity); await solo.connect(12);
  assertEq(await whoamiFsk(soloIdentity), 0, 'Einzelgerät bleibt 0 (behauptete 12 zählt nicht)');

  devA.disconnect(); devB3.disconnect(); solo.disconnect();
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
