// Smoke-Test Aufgabe 1247 — die Zustell-Tabelle hängt am NACHWEIS, nicht an der
// Behauptung.
//
// Befund: Der WS-Handshake `auth` legte jede Verbindung in `onlineUsers` unter
// der Geräte-ID ab, die sie NENNT — ohne Eigentums-Nachweis. `onlineUsers` ist
// aber die Routing-Tabelle der Inbox-Zustellung (`deliverLiveOnly`). Wer eine
// fremde Aregoland-ID kannte (die ist öffentlich: Verzeichnis, Kontakt, QR),
// meldete sich unsigniert als dieses Gerät an und bekam ab da dessen Live-Inbox
// IN KOPIE — ohne Schlüssel, ohne Signatur. Das Opfer merkte nichts: die Sockets
// sind ein Set, seine eigene Verbindung blieb unberührt und bekam alles weiter.
//
// Mitgelesen wurde alles über `deliverLiveOnly`: `sym_pairing`,
// `contact_request`, `contact_share`, `contact_removed`. Der `sym_pairing`-
// Umschlag ist dabei kein Ciphertext, sondern base64-JSON mit `deviceId` und
// `publicKeyJwk` des Anfragenden — der Mitleser sah also nicht nur, DASS jemand
// Kontakt sucht, sondern WER. Das ist genau der Fall, den S17 verbietet: was ein
// Aufrufer über sich behauptet, gilt nicht.
//
// Erwartung nach Fix:
//   1. Opfer signiert online, Angreifer unsigniert unter DERSELBEN ID: der
//      `sym_pairing`-Umschlag eines Dritten erreicht das Opfer (kein Rückschritt)
//      und den Angreifer NICHT.
//   2. `auth_ok.proven` sagt den Zustand aus — true bei Nachweis, false ohne.
//      (P14: die App zeigt daraus einen stehenden Hinweis, statt still nichts
//      mehr zu empfangen.)
//   3. Multi-Device-Fallback (`getOnlineLinkedFallbackSockets`) hängt an
//      derselben Tabelle: eine unsigniert behauptete Geschwister-ID fängt die
//      Zustellung fürs offline Ziel NICHT ab; ein signiertes Geschwister-Gerät
//      bekommt sie weiterhin. (Abgelesen am Empfänger: seit 1377f sagt der
//      Server einem Absender ohne Grund weder `delivered` noch `viaFallback`.)
//   4. Anwesenheit: eine unsignierte Sitzung legt den Sichtbarkeits-Zustand der
//      genannten ID nicht um — weder im Handshake noch per `update_presence` —
//      und meldet ihren Beobachtern kein „ist jetzt online".
//   5. Der Haus-Helfer (`space-helper.ts`) bleibt heil. Er meldet sich
//      ABSICHTLICH ohne Nachweis an; die frühere Fassung des Riegel-Kommentars
//      hielt genau deshalb einen Riegel an `onlineUsers` für unmöglich. Er
//      empfängt aber über `helperSocketsBySpaceId`, und dort kommt er nur mit
//      gültiger Signatur hinein (`helper_sub`) — der Riegel nimmt ihm nichts.
//
// Lauf: node signaling-server/ws-inbox-proof.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto } from 'crypto';
import { WebSocket } from './websocket-client.js';
import { makeIdentity, signWsAuth, signIdentityLink } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { saeAnkerZeile } from './test-space-anchor.mjs';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('ws-inbox-proof.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}/ws-signal`;
const EUDI_HASH = 'eudi-hash-1247-opfer';

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

// 2957 B2: `helper_sub` admits only founder devices and the founder-published
// helper list. The helper device of step 5 is therefore the founder of an
// anchored house — seeded before the server starts (`saeAnkerZeile`).
const HELPER_SPACE = 'space-1247-smoke';
const helferGeraet = await makeIdentity();
saeAnkerZeile(TEST_DB, HELPER_SPACE, helferGeraet.id);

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

const sockets = [];

/**
 * Verbindet, meldet sich an und sammelt ALLE Frames mit. `identity` signiert den
 * Handshake (Nachweis); ohne `identity` wird die ID nur behauptet — genau der
 * Angriff. Die Verbindung bleibt offen, bis `closeAll()` sie schließt.
 */
async function connect(deviceId, { identity = null, hideOnlineStatus = true, watchIds = [] } = {}) {
  const ws = new WebSocket(WS_URL);
  sockets.push(ws);
  await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
  const frames = [];
  ws.on('message', (raw) => {
    let m; try { m = JSON.parse(raw.toString()); } catch { return; }
    frames.push(m);
  });
  // 2955bs: der Nachweis ist an DIESE Leitung gebunden (auth_v 3, Nonce vom Server).
  const proof = identity ? await signWsAuth(identity, ws) : {};
  const authOk = await new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), 2000);
    const onMsg = (raw) => {
      let m; try { m = JSON.parse(raw.toString()); } catch { return; }
      if (m.type === 'auth_ok') { clearTimeout(timer); ws.off('message', onMsg); resolve(m); }
    };
    ws.on('message', onMsg);
    ws.send(JSON.stringify({ type: 'auth', deviceId, hideOnlineStatus, watchIds, ...proof }));
  });
  return { ws, frames, authOk, of: (type) => frames.filter((f) => f.type === type) };
}

/** Der Umschlag, den ein Dritter über POST /sym-pairing/:ziel schickt. */
async function sendSymPairing(sender, targetId) {
  const payload = Buffer.from(JSON.stringify({
    deviceId: sender.id, publicKeyJwk: sender.jwk,
  })).toString('base64');
  const timestamp = Date.now();
  const sig = await subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, sender.priv,
    new TextEncoder().encode(`sym-pairing|${sender.id}|${targetId}|${timestamp}`),
  );
  return post(`/sym-pairing/${targetId}`, {
    payload, timestamp, signature: Buffer.from(sig).toString('base64'), public_key_jwk: sender.jwk,
  });
}

function closeAll() { for (const ws of sockets) { try { ws.close(); } catch {} } }
const settle = (ms = 700) => new Promise((r) => setTimeout(r, ms));

let failed = false;
try {
  await waitForReady();
  console.log('server ready');

  const opfer = await makeIdentity();
  const sender = await makeIdentity();

  // ── 1. Der Befund selbst ───────────────────────────────────────────────────
  console.log('--- Opfer signiert online, Angreifer unsigniert unter derselben ID ---');
  const victim = await connect(opfer.id, { identity: opfer });
  assertTrue(victim.authOk, 'Opfer: auth_ok empfangen');
  const attacker = await connect(opfer.id); // KEINE Signatur, nur die Behauptung
  assertTrue(attacker.authOk, 'Angreifer: auth_ok empfangen (Anmelden bleibt erlaubt)');

  const res = await sendSymPairing(sender, opfer.id);
  await settle();
  assertEq(res.status, 202, 'POST /sym-pairing Status');
  // 1377f: Der Absender hat zum Opfer keinen Grund (keine Beziehung) — die
  // Antwort sagt darum nichts über die Zustellung (`null`). Ob es ankam, liest
  // dieser Lauf am Empfänger ab, und das ist ohnehin die härtere Messung.
  assertEq(res.json?.delivered, null, 'Absender ohne Grund: keine Auskunft');
  assertEq(victim.of('sym_pairing').length, 1, 'Opfer bekommt seinen Umschlag (kein Rückschritt)');
  assertEq(attacker.of('sym_pairing').length, 0, 'Angreifer bekommt NICHTS (S17)');

  // ── 2. Der Zustand wird ausgesprochen, nicht erraten (P14) ────────────────
  console.log('--- auth_ok.proven ---');
  assertEq(victim.authOk.proven, true, 'signiert: proven=true');
  assertEq(attacker.authOk.proven, false, 'unsigniert: proven=false');

  // ── 3. Multi-Device-Fallback hängt an derselben Tabelle ───────────────────
  // Zwei Geräte EINES Kontos. A bleibt offline; die Zustellung an A sucht dann
  // ein online verknüpftes Geschwister-Gerät (getOnlineLinkedFallbackSockets).
  console.log('--- Multi-Device-Fallback ---');
  const geraetA = await makeIdentity();
  const geraetB = await makeIdentity();
  assertEq((await post('/identity/link', await signIdentityLink(geraetA, EUDI_HASH, { device_name: 'A' }))).status,
    200, 'Gerät A verknüpft');
  assertEq((await post('/identity/link', await signIdentityLink(geraetB, EUDI_HASH, { device_name: 'B' }))).status,
    200, 'Gerät B verknüpft');

  // B nur BEHAUPTET (unsigniert) — A ist offline, es gibt also kein anderes Ziel.
  const fakeB = await connect(geraetB.id);
  const fallbackAttack = await sendSymPairing(sender, geraetA.id);
  await settle();
  assertEq(fallbackAttack.json?.delivered, null, 'Absender ohne Grund: keine Auskunft');
  assertEq(fakeB.of('sym_pairing').length, 0, 'behauptetes Geschwister fängt den Fallback NICHT ab');
  try { fakeB.ws.close(); } catch {}
  await settle(300);

  // Dasselbe mit NACHGEWIESENEM Geschwister-Gerät → Fallback greift wie gehabt.
  const echtB = await connect(geraetB.id, { identity: geraetB });
  const fallbackOk = await sendSymPairing(sender, geraetA.id);
  await settle();
  assertEq(fallbackOk.json?.delivered, null, 'Absender ohne Grund: keine Auskunft');
  assertEq(fallbackOk.json?.viaFallback, undefined, 'viaFallback gibt es nicht mehr (1377f)');
  assertEq(echtB.of('sym_pairing').length, 1, 'nachgewiesenes Geschwister bekommt den Umschlag (Fallback greift)');

  // ── 4. Anwesenheit ────────────────────────────────────────────────────────
  // Ein Beobachter (sichtbar, nachgewiesen) abonniert das Opfer. Das Opfer ist
  // versteckt. Meldet sich jetzt eine fremde Sitzung unter der Opfer-ID mit
  // `hideOnlineStatus:false` an, dürfte sie den Beobachtern weder ein „online"
  // schicken noch das Opfer aus dem Versteck holen.
  console.log('--- Anwesenheit ---');
  // 1377f: Eine Auskunft gibt es nur mit GRUND. Das Opfer sitzt darum im
  // Paar-Raum mit jedem Beobachter (seine App hätte ihn als Chat) — sonst bekäme
  // der Beobachter nichts, und die Prüfung „nicht enttarnt" mäße nichts. Einen
  // Live-Push an Beobachter gibt es seit 1377f gar nicht mehr; die zwei
  // Push-Zeilen unten bleiben als Gegenprobe stehen, getragen wird der Halt von
  // der Momentaufnahme des frischen Beobachters.
  const paarRaumMitOpfer = async (other) => {
    victim.ws.send(JSON.stringify({ type: 'join', roomId: [opfer.id, other.id].sort().join(':'), mux: true }));
    await settle(300);
  };
  const beobachter = await makeIdentity();
  await paarRaumMitOpfer(beobachter);
  const watcher = await connect(beobachter.id, {
    identity: beobachter, hideOnlineStatus: false, watchIds: [opfer.id],
  });
  assertTrue(watcher.authOk, 'Beobachter: auth_ok empfangen');
  assertEq(watcher.authOk.statuses?.[opfer.id], null, 'Opfer gilt als versteckt (469)');
  // 1377: `null` heißt auch „offline" — der Schlüssel belegt, dass das Opfer online ist.
  assertTrue(watcher.authOk.keys?.[opfer.id], 'Anker: das Opfer ist online (Schlüssel kommt)');

  const vorher = watcher.of('presence_update').length;
  const presenceAttack = await connect(opfer.id, { hideOnlineStatus: false });
  await settle();
  assertEq(watcher.of('presence_update').length, vorher,
    'unsignierte Anmeldung meldet den Beobachtern KEIN „online"');

  // Zweiter Weg zur selben Wirkung: der laufende Umschalter.
  presenceAttack.ws.send(JSON.stringify({ type: 'update_presence', hideOnlineStatus: false, watchIds: [] }));
  await settle();
  assertEq(watcher.of('presence_update').length, vorher, 'update_presence einer unsignierten Sitzung wirkt nicht');

  // Gegenprobe von außen: ein frischer Beobachter sieht das Opfer weiter versteckt.
  const beobachter2 = await makeIdentity();
  await paarRaumMitOpfer(beobachter2);
  const watcher2 = await connect(beobachter2.id, {
    identity: beobachter2, hideOnlineStatus: false, watchIds: [opfer.id],
  });
  assertEq(watcher2.authOk.statuses?.[opfer.id], null, 'Opfer bleibt versteckt (nicht enttarnt)');
  assertTrue(watcher2.authOk.keys?.[opfer.id], 'Anker: das Opfer ist weiter online (Schlüssel kommt)');

  // ── 5. Der Haus-Helfer bleibt heil ────────────────────────────────────────
  // Er meldet sich absichtlich OHNE Nachweis an (space-helper.ts) — genau die
  // Sitzungsart, die der Riegel aus der Zustell-Tabelle hält. Sein Verkehr läuft
  // aber über helperSocketsBySpaceId, und dort führt nur eine gültige Signatur
  // hinein. Der Nachweis-Schlüssel stammt aus der signierten Inbox-Verbindung
  // desselben Geräts (onlineIdentityKeys, live gebunden).
  console.log('--- Haus-Helfer ---');
  await connect(helferGeraet.id, { identity: helferGeraet }); // Inbox-Verbindung, signiert
  const helper = await connect(helferGeraet.id); // Helfer-Verbindung, absichtlich unsigniert
  assertEq(helper.authOk.proven, false, 'Helfer-Sitzung ist erwartungsgemäß unbewiesen');

  const spaceId = HELPER_SPACE;
  const helperTs = Date.now();
  const helperSig = await subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, helferGeraet.priv,
    new TextEncoder().encode(`helper-sub|${spaceId}|${helferGeraet.id}|${helperTs}`),
  );
  helper.ws.send(JSON.stringify({
    type: 'helper_sub', space_id: spaceId,
    timestamp: helperTs, signature: Buffer.from(helperSig).toString('base64'),
  }));
  await settle(1000);
  assertEq(helper.of('helper_sub_ok').length, 1, 'Helfer-Abo geht weiterhin durch');
  assertEq(helper.of('helper_sub_error').length, 0, 'kein Helfer-Fehler');

  console.log('\nAlle Prüfungen bestanden.');
} catch (err) {
  failed = true;
  console.error('\n' + (err?.stack || err?.message || String(err)));
  const tail = childOutput.slice(-25).map(([k, v]) => `[${k}] ${v.trim()}`).join('\n');
  if (tail) console.error('\n--- Server-Ausgabe (Ende) ---\n' + tail);
} finally {
  closeAll();
  await settle(200);
  child.kill('SIGTERM');
  await settle(300);
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
