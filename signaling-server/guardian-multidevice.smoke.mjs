// Smoke-Test Aufgabe 79 — Verwalter-Beziehung pro MENSCH (EUDI-Hash) statt pro Gerät.
//
// Aufbau: Zwei Verwalter-Geräte (A, B) unter EINEM EUDI-Hash. Gerät A verknüpft
// ein Kind C. Erwartung:
//   Sub a (Lesen):        /whoami/B listet C als linked_children.
//   Sub a (Berechtigung): Kind-Verwaltung von Gerät B aus klappt (nicht 403).
//   Sub a (Striktheit):   Fremdes Gerät X (anderer EUDI-Hash) bleibt 403.
//   986:                  POST /child-settings ist ECDSA-signiert — unsigniert 400,
//                         B erst nach eigener EUDI-Bestätigung, Fremd-X korrekt
//                         signiert und trotzdem 403 not_guardian.
//   Sub b (Push):         B bekommt live `child_linked` beim Verknüpfen durch A.
//   Sub b (Push):         seit 1859 entfallen — `POST /child-profile` ist ausgebaut (kein Nachweis).
//
// Lauf: node signaling-server/guardian-multidevice.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from './websocket-client.js';
import {
  makeChildIdentity, makeIdentity, signChildLink, whoamiOwnerRequest, signIdentityLink,
  signWsAuth, signDeviceConfirm, signChildSettings,
} from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('guardian-multidevice-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}/ws-signal`;
const EUDI_PARENT = 'eudi-parent-hash-79';
const EUDI_STRANGER = 'eudi-stranger-hash-79';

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
// Aufgabe 280: sensible Felder (linked_children etc.) nur gegen Eigentümer-
// Nachweis. `signer` (Identität mit priv/jwk) signiert; ohne `signer` unsigniert.
async function whoami(id, signer) {
  const init = signer ? await whoamiOwnerRequest(signer) : undefined;
  const r = await fetch(`${BASE}/whoami/${encodeURIComponent(id)}`, init);
  return r.json();
}

class Device {
  // 986: nimmt die volle Identität ({id, jwk, priv}) statt nur der ID — der
  // WS-Handshake wird signiert, damit der Server den Identitäts-Schlüssel live
  // an die Verbindung bindet (`onlineIdentityKeys`). Ohne ihn scheitert jede
  // signierte HTTP-Anfrage dieses Geräts mit `invalid_signature`.
  constructor(ident) { this.ident = ident; this.id = ident.id; this.events = []; this.ws = null; }
  async connect(fsk) {
    this.ws = new WebSocket(WS_URL);
    await new Promise((r, j) => { this.ws.once('open', r); this.ws.once('error', j); });
    this.ws.on('message', (raw) => { try { this.events.push(JSON.parse(raw.toString())); } catch {} });
    // 2955bs: Nachweis an DIESE Leitung gebunden (signWsAuth braucht die ws).
    const auth = await signWsAuth(this.ident, this.ws);
    this.ws.send(JSON.stringify({
      type: 'auth', deviceId: this.id, publicKeyJwk: this.ident.jwk, fsk_stufe: fsk, ...auth,
    }));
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

  // Aufgabe 280: A und B brauchen echte Schlüsselpaare, um ihren /whoami-Lesezugriff
  // signieren zu können (Eigentümer-Nachweis). Die ID ist der Fingerabdruck des Keys.
  const A = await makeIdentity();  // Verwalter, Gerät A
  const B = await makeIdentity();  // Verwalter, Gerät B (gleicher EUDI-Hash)
  const childIdent = await makeChildIdentity();
  const C = childIdent.id;       // Kind (selbst-zertifizierende ID)
  const xIdent = await makeIdentity(); // fremder Verwalter, anderer EUDI-Hash
  const X = xIdent.id;

  // Verwalter-Geräte A+B unter denselben EUDI-Hash, X unter eigenen.
  // Aufgabe 289: jedes Gerät signiert seine eigene /identity/link-Verknüpfung.
  assertEq((await post('/identity/link', await signIdentityLink(A, EUDI_PARENT, { device_name: 'Gerät A' }))).status, 200, 'link A status');
  assertEq((await post('/identity/link', await signIdentityLink(B, EUDI_PARENT, { device_name: 'Gerät B' }))).status, 200, 'link B status');
  assertEq((await post('/identity/link', await signIdentityLink(xIdent, EUDI_STRANGER, { device_name: 'Fremd X' }))).status, 200, 'link X status');

  // A, B, X und das Kind online — damit Live-Pushes ankommen und die signierten
  // HTTP-Aufrufe (986) gegen den live bewiesenen Schlüssel prüfbar sind.
  const devA = new Device(A); await devA.connect(18);
  const devB = new Device(B); await devB.connect(18);
  const devC = new Device(childIdent); await devC.connect(6);
  const devX = new Device(xIdent); await devX.connect(18);

  // --- Verknüpfen durch Gerät A ---
  console.log('--- A verknüpft Kind C ---');
  const link = await post('/child-link', await signChildLink(childIdent, A));
  assertEq(link.status, 200, 'child-link status');
  await new Promise((r) => setTimeout(r, 300));

  // Sub b: B bekommt live child_linked, obwohl A verknüpft hat.
  const bLinked = devB.received('child_linked');
  assertTrue(bLinked.length >= 1, 'B erhielt live child_linked (Sub b)');
  assertEq(bLinked[bLinked.length - 1].child_id, C, 'child_linked trägt child_id C');

  // Sub a (Lesen): /whoami/B sieht das Kind, obwohl A verknüpft hat.
  const whoB = await whoami(B.id, B);
  assertTrue(Array.isArray(whoB.linked_children) && whoB.linked_children.some((k) => k.child_id === C),
    'B sieht C in linked_children (Sub a Lesen)');
  // Gegenprobe: A sieht es natürlich auch.
  const whoA = await whoami(A.id, A);
  assertTrue(whoA.linked_children.some((k) => k.child_id === C), 'A sieht C ebenfalls');

  // Aufgabe 280: OHNE Eigentümer-Nachweis darf B die Kinderliste NICHT mehr sehen.
  const whoBLeak = await whoami(B.id);
  assertTrue(whoBLeak.linked_children === undefined, 'B unsigniert: KEIN linked_children (280)');

  // Sub a (Berechtigung): Kind-Verwaltung von Gerät B aus klappt.
  console.log('--- B verwaltet das Kind ---');
  // 986/593a: B ist ein NACHTRÄGLICH angehängtes Gerät (eudi_verified=0) und
  // kommt darum — wie bei jeder anderen Verwalter-Aktion — erst nach der
  // eigenen EUDI-Bestätigung an die Kind-Schalter.
  const setFromBUnconfirmed = await post('/child-settings', await signChildSettings(B, C, { nickname_self_edit: true }));
  assertEq(setFromBUnconfirmed.status, 403, 'child-settings von unbestätigtem B = 403 (986)');
  assertEq(setFromBUnconfirmed.json?.error, 'device_not_verified', 'child-settings von unbestätigtem B: device_not_verified');
  assertEq((await post('/identity/confirm-device', await signDeviceConfirm(B, EUDI_PARENT))).status, 200, 'B per EUDI bestätigt');

  const setFromB = await post('/child-settings', await signChildSettings(B, C, { nickname_self_edit: true }));
  assertEq(setFromB.status, 200, 'child-settings von B = 200 (Sub a Berechtigung)');

  // 986: unsigniert wird hart abgewiesen — der nackte ID-Vergleich reicht nicht
  // mehr, auch nicht von einem echten Verwalter-Gerät.
  const setFromBUnsigned = await post('/child-settings', { child_id: C, parent_id: B.id, nickname_self_edit: false });
  assertEq(setFromBUnsigned.status, 400, 'child-settings unsigniert = 400 (986)');

  // 1859: `POST /child-profile` ist ausgebaut — er nahm `parent_id` ohne jeden
  // Nachweis. Das Profil erreicht die eigenen Geräte über den Geräte-Abgleich
  // (368i), das Kind Ende-zu-Ende (`child_profile_sync`).
  const profFromB = await post('/child-profile', { child_id: C, parent_id: B.id, firstName: 'Lina', lastName: 'Muster', nickname: 'Lini' });
  assertTrue(profFromB.status === 404, `child-profile gibt es nicht mehr (Status ${profFromB.status})`);
  await new Promise((r) => setTimeout(r, 300));
  assertEq(devA.received('child_profile_updated').length, 0, 'A bekam KEIN child_profile_updated');

  // Sub a (Striktheit): fremdes Gerät X (anderer EUDI-Hash) bleibt 403 — keine Lockerung.
  // 986: X signiert KORREKT und ist EUDI-bestätigt (eigener Hash, Gründungsgerät);
  // es scheitert also nachweislich an der Verwalter-Relation, nicht schon an der
  // Signatur — sonst prüfte dieser Fall die Striktheit gar nicht mehr.
  console.log('--- Fremdes Gerät X darf NICHT verwalten ---');
  const setFromX = await post('/child-settings', await signChildSettings(xIdent, C, { nickname_self_edit: false }));
  assertEq(setFromX.status, 403, 'child-settings von Fremd-X = 403 (striktes EUDI-Matching)');
  assertEq(setFromX.json?.error, 'not_guardian', 'child-settings von Fremd-X: not_guardian (nicht an der Signatur gescheitert)');
  // X sieht das Kind auch nicht.
  const whoX = await whoami(X);
  assertTrue(!(whoX.linked_children || []).some((k) => k.child_id === C), 'X sieht C NICHT in linked_children');

  devA.disconnect(); devB.disconnect(); devC.disconnect(); devX.disconnect();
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
