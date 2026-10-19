// Smoke-Test Aufgabe 503 — zweites Kind-Gerät erbt die Verwalter-Beziehung.
//
// Aufbau: Verwalter A (eigener EUDI-Hash). Kind mit Gerät C1 (EUDI-Hash des Kindes).
// A verknüpft C1 als Kind. Danach linkt das Kind ein ZWEITES Gerät C2 unter
// denselben Kind-EUDI-Hash (/identity/link). Erwartung:
//   1) /whoami/A listet BEIDE Kind-Geräte (C1 UND C2) als linked_children
//      → der Verwalter sieht das neu hinzugefügte Gerät (Symptom 1 behoben).
//   2) /whoami/C2 (Eigentümer-signiert) meldet is_child = true und guardian_1 = A
//      → das zweite Gerät kennt seinen Verwalter und greift damit in den
//        Kinderschutz (Symptom 2 behoben).
//   3) A bekommt live `child_linked` für C2 beim Verknüpfen des zweiten Geräts.
//
// Gegenprobe: Ein Erwachsenen-Konto (kein Verwalter) bleibt beim Zweitgerät-Link
// unberührt — keine erfundene Verwalter-Beziehung.
//
// Lauf: node signaling-server/child-second-device.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from './websocket-client.js';
import { makeChildIdentity, makeIdentity, signChildLink, whoamiOwnerRequest, signIdentityLink, signWsAuth } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('child-second-device-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}/ws-signal`;
const EUDI_PARENT = 'eudi-parent-hash-503';
const EUDI_CHILD = 'eudi-child-hash-503';
const EUDI_ADULT = 'eudi-adult-hash-503';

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
async function whoami(id, signer) {
  const init = signer ? await whoamiOwnerRequest(signer) : undefined;
  const r = await fetch(`${BASE}/whoami/${encodeURIComponent(id)}`, init);
  return r.json();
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
  async connect(fsk) {
    this.ws = new WebSocket(WS_URL);
    await new Promise((r, j) => { this.ws.once('open', r); this.ws.once('error', j); });
    this.ws.on('message', (raw) => { try { this.events.push(JSON.parse(raw.toString())); } catch {} });
    const proof = this.identity ? { publicKeyJwk: this.identity.jwk, ...(await signWsAuth(this.identity, this.ws)) } : {};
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

  const A = await makeIdentity();         // Verwalter
  const C1 = await makeChildIdentity();   // Kind, erstes Gerät
  const C2 = await makeChildIdentity();   // Kind, zweites Gerät (gleicher Mensch)

  // Verwalter A unter EUDI_PARENT, Kind-Gerät C1 unter EUDI_CHILD.
  assertEq((await post('/identity/link', await signIdentityLink(A, EUDI_PARENT, { device_name: 'Verwalter' }))).status, 200, 'link A status');
  assertEq((await post('/identity/link', await signIdentityLink(C1, EUDI_CHILD, { device_name: 'Kind Gerät 1' }))).status, 200, 'link C1 status');

  // A online, damit der child_linked-Push beim Zweitgerät-Link ankommt.
  const devA = new Device(A.id, A); await devA.connect(18);

  // A verknüpft C1 als Kind.
  console.log('--- A verknüpft Kind-Gerät C1 ---');
  assertEq((await post('/child-link', await signChildLink(C1, A))).status, 200, 'child-link C1 status');
  await new Promise((r) => setTimeout(r, 200));

  // Kind linkt ZWEITES Gerät C2 unter denselben Kind-EUDI-Hash.
  console.log('--- Kind fügt zweites Gerät C2 hinzu ---');
  assertEq((await post('/identity/link', await signIdentityLink(C2, EUDI_CHILD, { device_name: 'Kind Gerät 2' }))).status, 200, 'link C2 status');
  await new Promise((r) => setTimeout(r, 300));

  // Symptom 1: Der Verwalter sieht BEIDE Kind-Geräte.
  const whoA = await whoami(A.id, A);
  const childIds = (whoA.linked_children || []).map((k) => k.child_id);
  assertTrue(childIds.includes(C1.id), 'A sieht erstes Kind-Gerät C1');
  assertTrue(childIds.includes(C2.id), 'A sieht zweites Kind-Gerät C2 (Symptom 1 behoben)');

  // 503c: Beide Kind-Geräte teilen denselben Gruppen-Schlüssel (group_id) — der
  // Verwalter zeigt sie als EIN Kind mit zwei Geräten, nicht als zwei Einträge.
  const entries = whoA.linked_children || [];
  const eC1 = entries.find((k) => k.child_id === C1.id);
  const eC2 = entries.find((k) => k.child_id === C2.id);
  assertTrue(!!eC1?.group_id, 'C1 hat eine group_id');
  assertEq(eC2.group_id, eC1.group_id, 'C2 teilt dieselbe group_id wie C1 (eine Kind-Karte)');
  assertTrue(childIds.includes(eC1.group_id), 'group_id verweist auf ein reales Kind-Gerät (primär)');

  // Symptom 2: Das zweite Gerät kennt seinen Verwalter.
  const whoC2 = await whoami(C2.id, C2);
  assertEq(whoC2.is_child, true, 'C2 ist Kind-Konto (Symptom 2 behoben)');
  assertEq(whoC2.guardian_1, A.id, 'C2 trägt Verwalter A als guardian_1');

  // Push: A bekommt live child_linked für C2.
  const aLinked = devA.received('child_linked');
  assertTrue(aLinked.some((e) => e.child_id === C2.id), 'A erhielt live child_linked für C2');

  // Gegenprobe: Erwachsener (kein Verwalter) — Zweitgerät-Link erfindet keine Beziehung.
  console.log('--- Gegenprobe: Erwachsenen-Konto bleibt ohne Verwalter ---');
  const D1 = await makeIdentity();
  const D2 = await makeIdentity();
  assertEq((await post('/identity/link', await signIdentityLink(D1, EUDI_ADULT, { device_name: 'Erw. 1' }))).status, 200, 'link D1 status');
  assertEq((await post('/identity/link', await signIdentityLink(D2, EUDI_ADULT, { device_name: 'Erw. 2' }))).status, 200, 'link D2 status');
  const whoD2 = await whoami(D2.id, D2);
  assertEq(whoD2.is_child, false, 'D2 bleibt Erwachsenen-Konto (kein erfundener Verwalter)');

  devA.disconnect();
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
