// Repro Aufgabe 55 / 483l — Verwalter-Profil-Sync zum Kind.
// Verwalter (parent) ist online, Kind frisch via /child-link verknüpft.
// Test 1: Kind online beim Save -> Live-Push child_profile_sync (Ciphertext durchgereicht,
//         kein Klartext-Name im Server-Payload).
// Test 2 (483l): Kind offline beim Save -> der Server PUFFERT NICHTS mehr
//         (pending_child_sync ausgebaut, eiserne Regel). Beim Reconnect kommt
//         vom Server KEIN child_profile_sync. Die dauerhafte Nachholung leistet
//         die client-seitige Hold-und-Pull-Outbox (guardian-delivery-outbox.ts),
//         die dieser server-only Smoke nicht abdeckt.
// Test 1b (1859): Die Befehlsform verlangt eine NACHGEWIESENE Verwalter-Sitzung —
//         der Rahmen geht beglaubigt hinaus, und eine bloß behauptete Kennung
//         darf diese Beglaubigung nicht bekommen.
// Test 3 (1707): … deren Zustellung aber durch den Server muss. Die gehaltene
//         Relay-Form (`encrypted_profile`, Leitung ohne Sitzung) erreicht das
//         Kind; die Befehlsform ohne Sitzung geht nirgends hin. Gegenprobe:
//         Befehls-Weiche wieder auf den Typ allein -> „gehaltene Zustellung
//         kommt beim Kind an" rot (vor der Reparatur so gemessen).

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from './websocket-client.js';
import { makeChildIdentity, signChildLink, signWsAuth } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('child-profile-sync-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}/ws-signal`;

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

// 1247: Der Server stellt nur noch an eine Sitzung zu, die ihre Aregoland-ID
// bewiesen hat (Card 4.100). Dieser Helfer meldete sich unsigniert an — das war
// ein Kurzweg des Tests, nie das Verhalten der App: `use-inbox-listener.ts`
// signiert den Handshake. Ohne Nachweis kommt jetzt kein Push mehr an, also
// signiert der Helfer wie die App. `identity` ist die volle Form aus
// makeIdentity ({id,jwk,priv}); fehlt sie (ID ohne Schlüsselpaar), bleibt die
// Anmeldung unsigniert — dann darf der Test aber auch keine Zustellung erwarten.
class Device {
  constructor(id, identity = null) { this.id = id; this.identity = identity; this.events = []; this.ws = null; }
  async connect(fsk = 0) {
    this.ws = new WebSocket(WS_URL);
    await new Promise((r, j) => { this.ws.once('open', r); this.ws.once('error', j); });
    this.ws.on('message', (raw) => { try { this.events.push(JSON.parse(raw.toString())); } catch {} });
    const proof = this.identity ? { publicKeyJwk: this.identity.jwk, ...(await signWsAuth(this.identity, this.ws)) } : {};
    this.ws.send(JSON.stringify({ type: 'auth', deviceId: this.id, fsk_stufe: fsk, ...proof }));
    this.ws.send(JSON.stringify({ type: 'join', roomId: `inbox:${this.id}` }));
    await new Promise((r) => setTimeout(r, 250));
  }
  send(obj) { this.ws.send(JSON.stringify(obj)); }
  disconnect() { try { this.ws?.close(); } catch {} this.ws = null; }
  received(type) { return this.events.filter((e) => e.type === type); }
}

let failed = false;
try {
  await waitForReady();
  console.log('server ready');

  // 1353d: `/child-link` verlangt auch die Unterschrift des Verwalters — die
  // Eltern-Seite braucht darum ein echtes Schlüsselpaar statt einer erfundenen
  // Kennung. 1859: Für die Befehlsform meldet sich der Verwalter jetzt WIE DIE
  // APP signiert an — eine unsignierte Sitzung wird unten als Gegenprobe gefahren.
  const parentIdent = await makeChildIdentity();
  const PARENT = parentIdent.id;
  const childIdent = await makeChildIdentity();
  const CHILD = childIdent.id;

  // Kind verknüpfen wie QRCodeScreen.handleLinkParent (Kind ruft /child-link
  // und signiert die Verknüpfung mit seinem privaten Schlüssel).
  const link = await post('/child-link', await signChildLink(childIdent, parentIdent));
  assertEq(link.status, 200, 'child-link status');

  // ── Test 1: Kind online beim Save -> Live-Sync ──────────────────────────
  console.log('--- Test 1: Kind online, Live-Sync ---');
  const parent = new Device(PARENT, parentIdent); await parent.connect(18);
  const childDev = new Device(CHILD, childIdent); await childDev.connect(0);

  // 1859: Gegenprobe zuerst — dieselbe Befehlsform von einer Sitzung, die die
  // Verwalter-Kennung nur BEHAUPTET, erreicht das Kind nicht. Der echte Rahmen
  // gleich danach zeigt, dass die Leitung zum Kind trägt.
  const claimed = new Device(PARENT); await claimed.connect(18);
  claimed.send({ type: 'child_profile_sync', child_id: CHILD, encrypted_profiles: { [CHILD]: 'PWv1::claimed-guardian' } });
  await new Promise((r) => setTimeout(r, 300));
  assertEq(childDev.received('child_profile_sync').length, 0, '1859: behauptete Verwalter-Kennung erreicht das Kind nicht');
  claimed.disconnect();

  // 368h: Das Profil läuft Ende-zu-Ende (PWCv1). Der Verwalter liefert pro
  // Empfänger einen Ciphertext; der Server leitet nur den passenden weiter und
  // speichert KEINEN Klartext-Namen. Der Test prüft den Server-Vertrag mit einem
  // opaken Blob (echte Krypto liegt im Client) — der Server darf den Inhalt
  // weder kennen noch verändern.
  const BLOB_1 = 'PWv1::ciphertext-for-max';
  parent.send({
    type: 'child_profile_sync',
    child_id: CHILD,
    encrypted_profiles: { [CHILD]: BLOB_1 },
  });
  await new Promise((r) => setTimeout(r, 300));

  const live = childDev.received('child_profile_sync');
  assertTrue(live.length >= 1, 'Kind erhielt Live child_profile_sync');
  assertEq(live[0]?.encrypted_profile, BLOB_1, 'Live: Ciphertext durchgereicht');
  assertTrue(live[0]?.profile === undefined, 'Live: kein Klartext-profile');
  assertEq(JSON.stringify(live[0] ?? {}).includes('Max'), false, 'Live: kein Klartext-Name im Server-Payload');

  // ── Test 2 (483l): Kind offline beim Save -> KEIN Server-Puffer ─────────
  // Der Server speichert das Profil nicht mehr zwischen (pending_child_sync ist
  // ausgebaut). Beim Reconnect darf vom Server NICHTS nachkommen — die dauerhafte
  // Zustellung läuft client-seitig über die Hold-und-Pull-Outbox.
  console.log('--- Test 2 (483l): Kind offline, kein Server-Puffer ---');
  childDev.disconnect();
  await new Promise((r) => setTimeout(r, 150));

  const BLOB_2 = 'PWv1::ciphertext-for-erika';
  parent.send({
    type: 'child_profile_sync',
    child_id: CHILD,
    encrypted_profiles: { [CHILD]: BLOB_2 },
  });
  await new Promise((r) => setTimeout(r, 300));

  // Kind kommt wieder online (App-Neustart).
  const childDev2 = new Device(CHILD, childIdent); await childDev2.connect(0);
  await new Promise((r) => setTimeout(r, 300));

  const caught = childDev2.received('child_profile_sync');
  assertEq(caught.length, 0, '483l: kein Server-Replay beim Reconnect (Puffer ausgebaut)');

  // ── Test 3 (1707): die GEHALTENE Zustellung erreicht das Kind ──────────
  // 1859: Die App schickt die gehaltene Zustellung nicht mehr so — sie geht über
  // die eigene nachgewiesene Leitung in der Befehlsform, und das Kind nimmt nur
  // noch den beglaubigten Rahmen an. Der Server bleibt aber ein blinder Relay
  // für eine Leitung, die in `inbox:<Kind>` sendet (ein Gerät auf altem Stand
  // tut das weiter), und genau das hält dieser Teil fest.
  // Die Outbox des Verwalters stellte über `relayToInbox` zu: eine eigene,
  // NICHT angemeldete Leitung tritt `inbox:<Kind>` bei und sendet die
  // Relay-Form — ein einzelnes `encrypted_profile`, kein `encrypted_profiles`.
  // Dieser Rahmen trägt denselben Typ wie der Server-Befehl. Fing der Server
  // ihn als Befehl ab, verwarf er ihn mangels Sitzung still, und ein Profil,
  // das der Verwalter bei ausgeschaltetem Kind-Gerät gespeichert hatte, kam
  // nie an (gemessen im Browser). Er muss durch den Relay.
  console.log('--- Test 3 (1707): gehaltene Zustellung über den Relay ---');
  const BLOB_3 = 'PWv1::ciphertext-held';
  const relay = new WebSocket(WS_URL);
  await new Promise((r, j) => { relay.once('open', r); relay.once('error', j); });
  relay.send(JSON.stringify({ type: 'join', roomId: `inbox:${CHILD}` }));
  await new Promise((r) => setTimeout(r, 150));
  relay.send(JSON.stringify({
    type: 'child_profile_sync',
    child_id: CHILD,
    from: PARENT,
    encrypted_profile: BLOB_3,
  }));
  // Kontrolle über dieselbe Leitung: eine gehaltene Einstellung (kein
  // gleichnamiger Server-Befehl) kommt an — sonst mäße dieser Test nur, dass
  // der Relay gar nicht trägt.
  relay.send(JSON.stringify({ type: 'child_settings_update', child_id: CHILD, payload_encrypted: 'PWv1::control' }));
  await new Promise((r) => setTimeout(r, 300));
  assertEq(childDev2.received('child_settings_update').length, 1, '1707: Kontrolle — der Relay trägt');
  const held = childDev2.received('child_profile_sync').filter((e) => e.encrypted_profile === BLOB_3);
  assertEq(held.length, 1, '1707: gehaltene Zustellung kommt beim Kind an');
  assertEq(held[0]?.from, PARENT, '1707: Absender-Feld unverändert');
  // Gegenprobe: die Befehlsform bleibt ein Befehl — von einer Leitung ohne
  // Sitzung geht sie weder durch den Befehl noch durch den Relay hinaus.
  relay.send(JSON.stringify({
    type: 'child_profile_sync',
    child_id: CHILD,
    encrypted_profiles: { [CHILD]: 'PWv1::ciphertext-command-without-session' },
  }));
  await new Promise((r) => setTimeout(r, 300));
  const leaked = childDev2.received('child_profile_sync').filter((e) => JSON.stringify(e).includes('command-without-session'));
  assertEq(leaked.length, 0, '1707: Befehlsform ohne Sitzung geht nicht hinaus');
  try { relay.close(); } catch {}

  parent.disconnect(); childDev2.disconnect();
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
