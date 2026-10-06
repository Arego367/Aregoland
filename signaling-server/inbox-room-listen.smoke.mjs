// Smoke-Test Deckblatt 1315 — im Raum `inbox:<id>` hört nur mit, wer <id> ist.
//
// DER BEFUND (gemessen, nicht gelesen). Ein Client stellt direkt an ein anderes
// Gerät zu, indem er dem Raum `inbox:<ziel>` beitritt und hineinsendet
// (`src/app/lib/inbox-relay.ts` → `relayToInbox`). Der Relay-Zweig gab jeden
// Rahmen an ALLE Mitglieder des Raums weiter, und dem Beitritt stand kein Riegel
// entgegen. Ein fremdes Konto — sauber unter seiner EIGENEN, nachgewiesenen
// Kennung angemeldet, ohne irgendetwas zu behaupten — trat `inbox:<opfer>` bei
// und bekam ab da alles in Kopie, was ein Dritter dorthin relayt: die Kind→
// Verwalter-Bridge, `child_pull_contact_revokes` samt `child_id` im Klartext,
// Kontakt-Widerrufe. Der Inhalt der Umschläge bleibt PWCv1-verschlossen (S1
// hält), offen lag die Verkehrs-Beziehung (S13).
//
// DER RIEGEL SITZT AN DER ZUSTELLUNG, NICHT AM BEITRITT. Der Absender MUSS dem
// Raum seines Ziels beitreten, um überhaupt senden zu können — ein
// Beitritts-Verbot „nur der Inhaber" nähme jede Bridge mit. Also treten Absender
// weiter bei und senden weiter, empfangen aber nichts: zugestellt wird nur an
// eine Leitung, die genau die Kennung im Raumnamen nachgewiesen hat.
//
// Die Halte, und was je Halt fällt:
//   1. Anker: das Opfer (nachgewiesen, Kennung in der Schreibweise der App —
//      reines Hex, klein) bekommt seine Post. Ohne ihn wären alle Abwesenheits-
//      Halte darunter trivial wahr. Es meldet sich in der Reihenfolge der App an
//      (`auth` und `join` ohne Warten) — damit fällt hier auch ein Riegel, der
//      den Nachweis beim BEITRITT festhält statt beim Zustellen.
//   2. Ein fremdes Konto unter EIGENER, nachgewiesener Kennung bekommt nichts
//      (der Befund selbst, wie 1315b ihn gefahren hat).
//   3. Dasselbe unsigniert unter eigener Kennung (der Befund des Deckblatts).
//   4. Eine unsignierte Sitzung, die die Kennung des Opfers nur BEHAUPTET, bekommt
//      nichts — dieselbe Grenze wie 1247 (`onlineUsers`), jetzt auch im Raum.
//   5. Ein zweiter Absender im selben Raum hört den ersten nicht mit.
//   6. Der Absender kann weiter beitreten (`joined`) — die Bridge bleibt heil.
//   7. Multi-Device-Fallback: sitzt nur ein Fremder im Raum des offline Ziels,
//      darf er die Zustellung nicht „schlucken". Vorher zählte seine Kopie als
//      zugestellt, und der Fallback an das nachgewiesene Geschwister-Gerät
//      unterblieb — der Fremde bekam die Post, der Mensch nicht.
//   8. Der Nest-Knoten beim Koppeln hat keine Anmeldung, nur einen Nachweis im
//      `join` (`daemon/nest/account-pairing.js`, `buildInboxListenJoin`) — er
//      bekommt seinen Anker weiter. Der Rahmen kommt aus dem ECHTEN Daemon-Code,
//      nicht aus einer Nachbildung hier.
//   9. Ein gültiger `join`-Nachweis für die EIGENE Kennung trägt nicht in einen
//      fremden Inbox-Raum. Davor ein Anker, dass der Nachweis wirklich steht
//      (dieselbe Leitung bekommt eigene Post) — der `join`-Nachweis wird ohne
//      Warten geprüft, und ohne Anker maß der Halt die leere Lage.
//  10. Ein ungültiger (abgelaufener) `join`-Nachweis wird ausgesprochen
//      (`inbox_listen_refused`, P14) statt still hängen zu lassen, und die
//      Leitung bekommt nichts.
//
// Lauf: node signaling-server/inbox-room-listen.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync, mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { fileURLToPath } from 'url';
import { dirname, resolve, join } from 'path';
import { WebSocket } from './websocket-client.js';
import { makeIdentity, signWsAuth, signIdentityLink, askLineNonce } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { loadOrCreateIdentity } from '../daemon/identity.js';
import { deriveDeviceIdFromJwk as deriveNestDeviceId } from '../daemon/nest/account-crypto.js';
import { buildInboxListenJoin } from '../daemon/nest/account-pairing.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('inbox-room-listen.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}/ws-signal`;
const EUDI_HASH = 'eudi-hash-1315-konto';

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const childOutput = [];
let childExit = null;
const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
child.on('exit', (code, signal) => { childExit = { code, signal }; });

async function waitForReady(timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code}, signal=${childExit.signal})`);
    try {
      const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) });
      if (r.ok) return;
    } catch {}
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

/** Die Kennung so geschrieben, wie die App sie heute erzeugt: reines Hex, klein. */
function appForm(identity) {
  return { ...identity, id: identity.id.replace(/^AC-/i, '').replace(/-/g, '').toLowerCase() };
}

const sockets = [];

/** Eine offene Leitung, die ALLE Rahmen mitschreibt. */
async function open() {
  const ws = new WebSocket(WS_URL);
  sockets.push(ws);
  await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
  const frames = [];
  ws.on('message', (raw) => {
    let m; try { m = JSON.parse(raw.toString()); } catch { return; }
    frames.push(m);
  });
  const waitFor = (pred, ms = 2000) => new Promise((resolve) => {
    const hit = frames.find(pred);
    if (hit) { resolve(hit); return; }
    const timer = setTimeout(() => { ws.off('message', onMsg); resolve(null); }, ms);
    const onMsg = (raw) => {
      let m; try { m = JSON.parse(raw.toString()); } catch { return; }
      if (pred(m)) { clearTimeout(timer); ws.off('message', onMsg); resolve(m); }
    };
    ws.on('message', onMsg);
  });
  return { ws, frames, waitFor };
}

/**
 * Anmelden. `identity` signiert (Nachweis); ohne `identity` ist die Kennung nur
 * behauptet. Mit `eigeneInbox` in der Reihenfolge von `use-inbox-listener.ts`:
 * `auth` und `join inbox:<me>` unmittelbar hintereinander, OHNE auf `auth_ok` zu
 * warten. Das ist der Grund, warum der Server erst beim Zustellen nach dem
 * Nachweis fragt — beim Beitritt ist die Signatur des `auth` meist noch in
 * Prüfung (Mutant M11 unten im Card-Text).
 */
async function anmelden(deviceId, { identity = null, eigeneInbox = false } = {}) {
  const c = await open();
  // 2955bs: der Nachweis ist an DIESE Leitung gebunden (auth_v 3) — die
  // Nonce-Frage läuft vor `auth`, die App-Reihenfolge `auth` + `join` bleibt.
  const proof = identity ? await signWsAuth(identity, c.ws) : {};
  c.ws.send(JSON.stringify({ type: 'auth', deviceId, hideOnlineStatus: true, watchIds: [], ...proof }));
  if (eigeneInbox) c.ws.send(JSON.stringify({ type: 'join', roomId: `inbox:${deviceId}` }));
  c.authOk = await c.waitFor((m) => m.type === 'auth_ok');
  if (eigeneInbox) c.joined = await c.waitFor((m) => m.type === 'joined' && m.room === `inbox:${deviceId}`);
  return c;
}

/** Einem Raum beitreten und auf `joined` warten (null = nicht beigetreten). */
async function beitreten(c, roomId, extra = {}) {
  c.ws.send(JSON.stringify({ type: 'join', roomId, ...extra }));
  return c.waitFor((m) => m.type === 'joined' && m.room === roomId);
}

/** Wie `relayToInbox`: eigene, NIE angemeldete Leitung, Beitritt, Rahmen ohne `room`. */
async function absender(zielId) {
  const c = await open();
  c.joined = await beitreten(c, `inbox:${zielId}`);
  c.senden = (marker) => c.ws.send(JSON.stringify({
    type: 'child_pull_contact_revokes', child_id: 'AC-KIND-1315', probe: marker,
  }));
  return c;
}

const bekam = (c, marker) => c.frames.filter((f) => f.type === 'child_pull_contact_revokes' && f.probe === marker).length;

/**
 * Senden, bis es beim Empfänger ankommt — wie `relayToInbox`, das mehrfach
 * sendet. Nur für ANKER (etwas MUSS ankommen), nie vor einer Abwesenheits-
 * Prüfung auf denselben Marker.
 *
 * Warum überhaupt: der Nachweis im `join` wird ohne Warten geprüft (mehrere
 * Krypto-Schritte im Hintergrund), und ein Rahmen, der davor kommt, geht an
 * dieser Leitung vorbei. In echt ist das kein Fall — der Nest wartet auf einen
 * Menschen, der Absender wiederholt. Im Prüflauf kam der Rahmen gemessen oft
 * davor an: ein einmaliges Senden machte Halt 8 flackernd und Halt 9 blind
 * (0 von 10 gegen seinen Mutanten, weil der Nachweis noch gar nicht stand).
 */
async function zustellenBis(sender, marker, empfaenger, versuche = 15) {
  for (let i = 0; i < versuche; i++) {
    sender.senden(marker);
    if (await empfaenger.waitFor((f) => f.type === 'child_pull_contact_revokes' && f.probe === marker, 200)) return true;
  }
  return false;
}

function closeAll() { for (const ws of sockets) { try { ws.close(); } catch {} } }
const settle = (ms = 600) => new Promise((r) => setTimeout(r, ms));

let failed = false;
let nestDir = null;
try {
  await waitForReady();
  console.log('server ready');

  const opfer = appForm(await makeIdentity());
  const fremd = await makeIdentity();
  const fremd2 = await makeIdentity();

  // ── Aufbau: das Opfer so online, wie die App es macht ─────────────────────
  const victim = await anmelden(opfer.id, { identity: opfer, eigeneInbox: true });
  assertEq(victim.authOk?.proven, true, 'Vorbedingung: Opfer ist nachgewiesen');
  assertTrue(victim.joined, 'Vorbedingung: Opfer sitzt in seinem Inbox-Raum');

  // ── Die Lauscher ──────────────────────────────────────────────────────────
  const lauscherBewiesen = await anmelden(fremd.id, { identity: fremd });
  assertEq(lauscherBewiesen.authOk?.proven, true, 'Vorbedingung: der Fremde ist ein sauberes, nachgewiesenes Konto');
  assertTrue(await beitreten(lauscherBewiesen, `inbox:${opfer.id}`), 'nachgewiesener Fremder darf beitreten (Absender-Rolle bleibt)');

  const lauscherUnsigniert = await anmelden(fremd2.id);
  assertEq(lauscherUnsigniert.authOk?.proven, false, 'Vorbedingung: zweiter Fremder ist unsigniert');
  assertTrue(await beitreten(lauscherUnsigniert, `inbox:${opfer.id}`), 'unsignierter Fremder darf beitreten');

  const behauptet = await anmelden(opfer.id); // nennt die Kennung des Opfers, ohne Nachweis
  assertEq(behauptet.authOk?.proven, false, 'Vorbedingung: behauptete Opfer-Kennung ist unbewiesen');
  assertTrue(await beitreten(behauptet, `inbox:${opfer.id}`), 'behauptende Sitzung darf beitreten');

  // ── 1–4 und 6: ein Dritter relayt an das Opfer ─────────────────────────────
  console.log('--- Ein Dritter relayt in inbox:<opfer> ---');
  const s1 = await absender(opfer.id);
  assertTrue(s1.joined, 'Halt 6: der Absender kann beitreten');
  s1.senden('M1');
  await settle();
  assertEq(bekam(victim, 'M1'), 1, 'Halt 1 (Anker): das Opfer bekommt seine Post');
  assertEq(bekam(lauscherBewiesen, 'M1'), 0, 'Halt 2: nachgewiesener Fremder unter eigener Kennung bekommt NICHTS');
  assertEq(bekam(lauscherUnsigniert, 'M1'), 0, 'Halt 3: unsignierter Fremder unter eigener Kennung bekommt NICHTS');
  assertEq(bekam(behauptet, 'M1'), 0, 'Halt 4: bloß behauptete Opfer-Kennung bekommt NICHTS');

  // ── 5: zwei Absender hören einander nicht ─────────────────────────────────
  console.log('--- Zwei Absender im selben Raum ---');
  const s2 = await absender(opfer.id);
  assertTrue(s2.joined, 'Vorbedingung: zweiter Absender sitzt im Raum');
  s1.senden('M2');
  await settle();
  assertEq(bekam(victim, 'M2'), 1, 'Anker: das Opfer bekommt auch M2');
  assertEq(bekam(s2, 'M2'), 0, 'Halt 5: der zweite Absender hört den ersten nicht mit');

  // ── 7: ein Fremder schluckt den Multi-Device-Fallback nicht ────────────────
  console.log('--- Multi-Device-Fallback mit Fremdem im Raum ---');
  const geraetA = await makeIdentity();
  const geraetB = await makeIdentity();
  assertEq((await post('/identity/link', await signIdentityLink(geraetA, EUDI_HASH, { device_name: 'A' }))).status,
    200, 'Vorbedingung: Gerät A verknüpft');
  assertEq((await post('/identity/link', await signIdentityLink(geraetB, EUDI_HASH, { device_name: 'B' }))).status,
    200, 'Vorbedingung: Gerät B verknüpft');
  const echtB = await anmelden(geraetB.id, { identity: geraetB });
  assertEq(echtB.authOk?.proven, true, 'Vorbedingung: Geschwister B ist nachgewiesen online');
  // A bleibt offline. Im Raum von A sitzt nur der (nachgewiesene) Fremde.
  assertTrue(await beitreten(lauscherBewiesen, `inbox:${geraetA.id}`), 'Vorbedingung: der Fremde sitzt im Raum von A');
  const s3 = await absender(geraetA.id);
  s3.senden('M3');
  await settle();
  assertEq(bekam(lauscherBewiesen, 'M3'), 0, 'Halt 7a: der Fremde im Raum des offline Ziels bekommt NICHTS');
  assertEq(bekam(echtB, 'M3'), 1, 'Halt 7b: der Fallback an das nachgewiesene Geschwister greift trotzdem');

  // ── 8: der Nest-Knoten beim Koppeln ───────────────────────────────────────
  console.log('--- Nest: Nachweis im join statt Anmeldung ---');
  nestDir = mkdtempSync(join(tmpdir(), 'nest-1315-'));
  const nest = await loadOrCreateIdentity(nestDir);
  const nestId = await deriveNestDeviceId(nest.publicKeyJwk);
  // 2955bs: der Nachweis im `join` ist an die Nonce DIESER Leitung gebunden —
  // erst die Leitung, dann der Rahmen.
  const nestLeitung = await open();
  const nestJoin = await buildInboxListenJoin({
    deviceId: nestId, publicKeyJwk: nest.publicKeyJwk, privateKeyJwk: nest.privateKeyJwk,
    nonce: await askLineNonce(nestLeitung.ws),
  });
  assertEq(nestJoin.roomId, `inbox:${nestId}`, 'Vorbedingung: der Daemon-Rahmen nennt seinen eigenen Inbox-Raum');
  nestLeitung.ws.send(JSON.stringify(nestJoin));
  assertTrue(await nestLeitung.waitFor((m) => m.type === 'joined' && m.room === nestJoin.roomId),
    'Vorbedingung: der Nest sitzt in seinem Inbox-Raum');
  const s4 = await absender(nestId);
  assertTrue(await zustellenBis(s4, 'M4', nestLeitung), 'Halt 8: der Nest bekommt seinen Anker über den join-Nachweis');
  assertEq(nestLeitung.frames.filter((f) => f.type === 'inbox_listen_refused').length, 0,
    'Halt 8: ein gültiger Nachweis wird nicht als abgelehnt gemeldet');

  // ── 9: ein Nachweis der EIGENEN Kennung trägt nicht in fremde Räume ─────────
  console.log('--- Gültiger join-Nachweis, fremder Raum ---');
  const fremdNestDir = mkdtempSync(join(tmpdir(), 'nest-1315-fremd-'));
  try {
    const fremdNest = await loadOrCreateIdentity(fremdNestDir);
    const fremdNestId = await deriveNestDeviceId(fremdNest.publicKeyJwk);
    // 2955bs: der eigene Nachweis ist an die Nonce der Leitung gebunden, über
    // die er geht — darum zuerst die Leitung, dann der Rahmen.
    const fremdLeitung = await open();
    const eigenerRahmen = await buildInboxListenJoin({
      deviceId: fremdNestId, publicKeyJwk: fremdNest.publicKeyJwk, privateKeyJwk: fremdNest.privateKeyJwk,
      nonce: await askLineNonce(fremdLeitung.ws),
    });
    assertTrue(await beitreten(fremdLeitung, `inbox:${opfer.id}`, {
      deviceId: eigenerRahmen.deviceId, publicKeyJwk: eigenerRahmen.publicKeyJwk,
      signature: eigenerRahmen.signature, timestamp: eigenerRahmen.timestamp,
      auth_v: eigenerRahmen.auth_v, session_jwk: eigenerRahmen.session_jwk, binding: eigenerRahmen.binding,
    }), 'Vorbedingung: mit eigenem Nachweis in inbox:<opfer> beigetreten');
    // Anker VOR dem Abwesenheits-Halt: der Nachweis dieser Leitung steht. Sie
    // sitzt dafür auch in ihrem EIGENEN Inbox-Raum und bekommt dort etwas
    // zugestellt — das geht nur mit geprüftem Nachweis. Ohne diesen Anker lief
    // `M5` gemessen vor der Prüfung ein, und Halt 9 war grün, weil der
    // Nachweis noch gar nicht stand (0 von 10 gegen seinen Mutanten).
    assertTrue(await beitreten(fremdLeitung, `inbox:${fremdNestId}`),
      'Vorbedingung: dieselbe Leitung sitzt auch in ihrem eigenen Inbox-Raum');
    const s5 = await absender(fremdNestId);
    assertTrue(await zustellenBis(s5, 'M5a', fremdLeitung), 'Anker: ihr Nachweis steht (eigene Post kommt an)');
    s1.senden('M5');
    await settle();
    assertEq(bekam(victim, 'M5'), 1, 'Anker: das Opfer bekommt M5');
    assertEq(bekam(fremdLeitung, 'M5'), 0, 'Halt 9: eigener Nachweis trägt NICHT in einen fremden Inbox-Raum');
  } finally {
    try { rmSync(fremdNestDir, { recursive: true, force: true }); } catch {}
  }

  // ── 10: ein ungültiger Nachweis wird ausgesprochen ────────────────────────
  console.log('--- Abgelaufener join-Nachweis ---');
  // 2955bs: richtig an die Leitung gebunden — ungültig ist NUR der Stempel.
  const altLeitung = await open();
  const alt = await buildInboxListenJoin({
    deviceId: nestId, publicKeyJwk: nest.publicKeyJwk, privateKeyJwk: nest.privateKeyJwk,
    nonce: await askLineNonce(altLeitung.ws),
    now: Date.now() - 10 * 60 * 1000,
  });
  altLeitung.ws.send(JSON.stringify(alt));
  const abgelehnt = await altLeitung.waitFor((m) => m.type === 'inbox_listen_refused');
  assertTrue(abgelehnt && abgelehnt.room === alt.roomId, 'Halt 10a: abgelaufener Nachweis → inbox_listen_refused mit Raum');
  assertEq(abgelehnt?.reason, 'proof_invalid', 'Halt 10a: Grund proof_invalid');
  s4.senden('M6');
  await settle();
  assertEq(bekam(nestLeitung, 'M6'), 1, 'Anker: der gültig nachgewiesene Nest bekommt M6');
  assertEq(bekam(altLeitung, 'M6'), 0, 'Halt 10b: die Leitung mit ungültigem Nachweis bekommt NICHTS');
} catch (e) {
  failed = true;
  console.error(e.message);
  for (const [stream, text] of childOutput.slice(-30)) {
    process.stderr.write(`[server ${stream}] ${text}`);
  }
} finally {
  closeAll();
  if (nestDir) { try { rmSync(nestDir, { recursive: true, force: true }); } catch {} }
  child.kill('SIGTERM');
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
}

console.log(failed ? 'inbox-room-listen: FAIL' : 'inbox-room-listen: OK');
process.exit(failed ? 1 : 0);
