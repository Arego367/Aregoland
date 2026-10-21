// Smoke-Test für Aufgabe 50 — Netzwerk-Helfer (Card 2.4.22).
//
// Bringt den Signaling-Server in einem Sub-Prozess auf einem freien Port hoch
// und prüft den Helfer-Geräte-Code-Pfad:
//
//  1. helper_sub ohne vorherige Auth → helper_sub_error: not_authenticated.
//  2. helper_sub mit falscher Signatur → helper_sub_error: invalid_signature.
//  3. helper_sub mit Zeitstempel-Skew → helper_sub_error: timestamp_skew.
//  4. helper_sub gültig → helper_sub_ok.
//  5. Chat-Fan-Out: Helfer (kein Knoten) erhält Kopie eines space-chat-Frames.
//  6. Knoten-Vorrang: mit Haus-weitem Knoten online erhält der Helfer KEINE
//     Chat-Kopie (Reihenfolge Knoten → Helfer, danach kein Puffer mehr).
//  7. Call-Fan-Out: Helfer (kein Knoten) erhält space_call_joined-Kopie.
//  8. Call-Knoten-Vorrang: mit Knoten erhält der Helfer KEINE Call-Kopie.
//  9. helper_unsub → helper_unsub_ok; danach keine Kopien mehr.
// 11. 379a: Kein Server-Puffer mehr — ein frisch dazukommender Helfer bekommt
//     KEINEN Replay zuvor gesendeten Raum-Verkehrs (nur Live-Fan-Out).
// 12. Helfer-Disconnect: weiterhin kein Puffer — auch nach Helfer-WS-Close
//     wird ein frischer Helfer nichts Nachgereichtes bekommen.
//
// Lauf: `node signaling-server/space-helper-routing.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from './websocket-client.js';
import { lineProof } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { verankereHaus, gebundeneHausKennung, publiziereAnwesenheitsListe } from './test-space-anchor.mjs';
import { smokeDbPath } from './test-db.mjs';
import { confirmNodeClaim } from './test-node-confirm.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('space-helper-routing-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

// 1273 Schritt R: Der Server nimmt einen Knoten nur noch vom GRÜNDER des Hauses
// an. Der Gründer muss also VOR dem Start feststehen — seine Stufe kommt per
// Hand-Freischaltung, sonst scheitert schon der Anker-Weg am Alters-Riegel.
const founderIdentity = await generateIdentity();
// 2945o: every anchored house is gated by its level ({18}) — the house's
// devices need a level from the manual list, read at start, so they are
// created here instead of in run().
const helperIdentity = await generateIdentity();
const senderIdentity = await generateIdentity();
const callerIdentity = await generateIdentity();
const caller2Identity = await generateIdentity();
const probe1Identity = await generateIdentity(); // frisches Helfer-Gerät, eigener Schlüssel
const helper2Identity = await generateIdentity(); // frisches Helfer-Gerät, eigener Schlüssel

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: {
    ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
    AREGOLAND_ACCOUNT_FSK: JSON.stringify(Object.fromEntries(
      [founderIdentity, helperIdentity, senderIdentity, callerIdentity, caller2Identity, probe1Identity, helper2Identity]
        .map((x) => [x.deviceId, 18]),
    )),
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const childOutput = [];
child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
let childExit = null;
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
    try { const res = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (res.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server did not become ready in time');
}

function assertEq(actual, expected, label) {
  if (actual !== expected) {
    throw new Error(`assertion failed: ${label} — expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}
function assertTrue(cond, label) { if (!cond) throw new Error(`assertion failed: ${label}`); }

function generateToken() {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  return Buffer.from(bytes).toString('base64url');
}
// Spiegelt server.js deriveDeviceIdFromJwk — die ID ist der Fingerabdruck des
// Public-Keys, damit der selbst-zertifizierende WS-Auth-Pfad (Aufgabe 283/288)
// greift und der Schlüssel im user_directory landet (Voraussetzung für die
// verifyEcdsaSignature-Prüfung von helper_sub / claim).
async function deriveDeviceId(publicKeyJwk) {
  const key = await globalThis.crypto.subtle.importKey(
    'jwk', publicKeyJwk, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['verify'],
  );
  const raw = new Uint8Array(await globalThis.crypto.subtle.exportKey('raw', key));
  const hash = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', raw));
  const toHex = (bytes) => Array.from(bytes).map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join('');
  // 374: Server zertifiziert nur die volle 96-Bit-ID (12 Byte, 2-Byte-Gruppen).
  const groups = [];
  for (let i = 0; i < 12; i += 2) groups.push(toHex(hash.slice(i, i + 2)));
  return `AC-${groups.join('-')}`;
}
async function generateIdentity() {
  const keyPair = await globalThis.crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']
  );
  const publicJwk = await globalThis.crypto.subtle.exportKey('jwk', keyPair.publicKey);
  const publicKeyJwk = { kty: publicJwk.kty, crv: publicJwk.crv, x: publicJwk.x, y: publicJwk.y };
  const deviceId = await deriveDeviceId(publicKeyJwk);
  return { privateKey: keyPair.privateKey, publicKeyJwk, deviceId };
}
async function sign(privateKey, data) {
  const sig = await globalThis.crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, privateKey, new TextEncoder().encode(data)
  );
  return Buffer.from(sig).toString('base64');
}

function openWs() {
  return new Promise((r, j) => {
    const ws = new WebSocket(WS_URL);
    ws.once('open', () => r(ws));
    ws.once('error', j);
  });
}
function collectMessages(ws, durationMs = 200) {
  return new Promise((resolve) => {
    const arr = [];
    const on = (raw) => { try { arr.push(JSON.parse(raw.toString())); } catch {} };
    ws.on('message', on);
    setTimeout(() => { ws.off('message', on); resolve(arr); }, durationMs);
  });
}
function attachRecorder(ws) {
  const arr = [];
  ws.on('message', (raw) => { try { arr.push(JSON.parse(raw.toString())); } catch {} });
  return arr;
}
function waitFor(ws, predicate, timeoutMs = 600) {
  return new Promise((resolve) => {
    const on = (raw) => {
      let m; try { m = JSON.parse(raw.toString()); } catch { return; }
      if (predicate(m)) { ws.off('message', on); resolve(m); }
    };
    ws.on('message', on);
    setTimeout(() => { ws.off('message', on); resolve(null); }, timeoutMs);
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Aufgabe 288: WS-Auth setzt den Verzeichnis-Schlüssel nur mit Eigentümer-
// Nachweis (2955bs: zeilengebundener Beweis auth_v 3, nicht mehr `<id>auth<ts>`). Für fingerabdruck-gleiche IDs landet
// der Schlüssel im user_directory; reine Routing-IDs authentifizieren trotzdem.
async function authUser(deviceId, identity) {
  const ws = await openWs();
  // 2955bs: the proof is bound to THIS line (auth_v 3, nonce from the server)
  // instead of the refused `<id>auth<ts>` signature.
  const proof = await lineProof(ws, { id: deviceId, jwk: identity.publicKeyJwk, priv: identity.privateKey }, 'auth');
  ws.send(JSON.stringify({ type: 'auth', ...proof }));
  await collectMessages(ws, 150);
  return ws;
}
async function helperSub(ws, identity, deviceId, spaceId, { skewMs = 0, badSig = false } = {}) {
  const ts = Date.now() + skewMs;
  let sig = await sign(identity.privateKey, `helper-sub|${spaceId}|${deviceId}|${ts}`);
  if (badSig) sig = await sign(identity.privateKey, `helper-sub|${spaceId}|${deviceId}|${ts + 1}`);
  ws.send(JSON.stringify({ type: 'helper_sub', space_id: spaceId, timestamp: ts, signature: sig }));
}
async function joinRoom(ws, roomId) {
  ws.send(JSON.stringify({ type: 'join', roomId }));
  await sleep(60);
}

// Knoten anlegen (announce + claim) + node_auth — Vorlage aus
// space-call-routing.smoke.mjs.
async function pairNode({ spaceId, founder, founderIdentity }) {
  const identity = await generateIdentity();
  const token = generateToken();
  const announceTs = Date.now();
  const announceSig = await sign(identity.privateKey, `announce|${token}|${announceTs}`);
  let res = await fetch(`${BASE}/space-node/announce`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, public_key: identity.publicKeyJwk, label: 'haus-weit', signature: announceSig, timestamp: announceTs }),
  });
  assertEq(res.status, 200, 'node announce');
  const claimTs = Date.now();
  const claimSig = await sign(founderIdentity.privateKey, `claim|${token}|${spaceId}|${founder}|${claimTs}`);
  res = await fetch(`${BASE}/space-node/claim`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-aregoland-id': founder },
    body: JSON.stringify({ token, space_id: spaceId, scoped_rooms: [], label: 'haus-weit', claimed_by: founder, signature: claimSig, timestamp: claimTs }),
  });
  assertEq(res.status, 200, 'node claim');
  const { node } = await (await confirmNodeClaim(BASE, { token, spaceId, nodePrivateKey: identity.privateKey })).json();
  return { identity, node };
}
async function nodeAuth(identity, node) {
  const ws = await openWs();
  const ts = Date.now();
  const sig = await sign(identity.privateKey, `node-auth|${node.id}|${ts}`);
  ws.send(JSON.stringify({ type: 'node_auth', node_id: node.id, timestamp: ts, signature: sig }));
  const initial = await collectMessages(ws, 300);
  if (!initial.find((m) => m.type === 'node_auth_ok')) throw new Error('node_auth_ok missing');
  return ws;
}

async function run() {
  await waitForReady();

  const SPACE = gebundeneHausKennung(founderIdentity.deviceId, 'sp-helper-50');
  const CHAN = `space-chat:${SPACE}:ch-general`;
  const helperId = helperIdentity.deviceId;

  // — 1. helper_sub vor Auth → not_authenticated —
  const rawWs = await openWs();
  const rawLog = attachRecorder(rawWs);
  await helperSub(rawWs, helperIdentity, helperId, SPACE);
  await sleep(150);
  assertEq(rawLog.find((m) => m.type?.startsWith('helper_sub'))?.error, 'not_authenticated', 'helper_sub pre-auth → not_authenticated');
  rawWs.close();

  // Helfer-Gerät authentifizieren (publicKeyJwk → user_directory).
  const helperWs = await authUser(helperId, helperIdentity);
  const helperLog = attachRecorder(helperWs);

  // — 2. falsche Signatur → invalid_signature —
  await helperSub(helperWs, helperIdentity, helperId, SPACE, { badSig: true });
  let res = await waitFor(helperWs, (m) => m.type?.startsWith('helper_sub'));
  assertEq(res?.error, 'invalid_signature', 'bad signature → invalid_signature');

  // — 3. Zeitstempel-Skew → timestamp_skew —
  await helperSub(helperWs, helperIdentity, helperId, SPACE, { skewMs: 120_000 });
  res = await waitFor(helperWs, (m) => m.type?.startsWith('helper_sub'));
  assertEq(res?.error, 'timestamp_skew', 'skew → timestamp_skew');

  // — 4. gültig → helper_sub_ok —
  // 2957 B2: the server admits a helper only from founder devices or the
  // founder-published helper list (`__helper__`), so the house is anchored and
  // both lists are published before the first valid sub. The member list names
  // everyone who sends, calls or helps below (1670, see step 5).
  const founder = founderIdentity.deviceId;
  await (await authUser(founder, founderIdentity)); // pubkey registrieren
  await verankereHaus(BASE, SPACE, founder, founderIdentity);
  await publiziereAnwesenheitsListe(BASE, SPACE, founder, founderIdentity, [
    helperId, senderIdentity.deviceId, callerIdentity.deviceId, caller2Identity.deviceId,
    probe1Identity.deviceId, helper2Identity.deviceId,
  ], [{ channel_id: '__helper__', reader_ids: [helperId, probe1Identity.deviceId, helper2Identity.deviceId] }]);
  await helperSub(helperWs, helperIdentity, helperId, SPACE);
  res = await waitFor(helperWs, (m) => m.type?.startsWith('helper_sub'));
  assertEq(res?.type, 'helper_sub_ok', 'valid → helper_sub_ok');
  assertEq(res?.space_id, SPACE, 'helper_sub_ok carries space_id');

  // — 5. Chat-Fan-Out: Sender postet, Helfer (kein Knoten) erhält Kopie —
  //
  // 1670: Haus-Verkehr bekommt nur, wer zum Haus GEHÖRT — am Raum wie am
  // Helfer-Fan-Out. Das Haus wird darum hier verankert und die Anwesenheits-
  // Liste nennt jeden, der unten sendet, anruft oder Helfer ist. Ohne das wären
  // die Abwesenheits-Zeilen weiter unten („kein Replay", „keine Kopie nach
  // unsub") auch ohne Puffer-Freiheit grün — sie bekämen schlicht als Fremde
  // nichts. Dass ein FREMDER Helfer nichts bekommt, misst
  // `haus-kanal-mitgliedschaft.smoke.mjs`. Anchor and lists: see step 4.
  const sender = await authUser(senderIdentity.deviceId, senderIdentity);
  await joinRoom(sender, CHAN);
  helperLog.length = 0;
  sender.send(JSON.stringify({ _t: 'msg', id: 'm-chat-1', text: 'hallo haus' }));
  await sleep(180);
  assertTrue(helperLog.find((m) => m._t === 'msg' && m.id === 'm-chat-1'), 'helper received chat copy (no node)');

  // — 6. Knoten-Vorrang: mit Haus-Knoten online erhält Helfer KEINE Chat-Kopie —
  // 1273 Schritt R / 1660: Anker und Anwesenheits-Liste stehen seit 1670 schon
  // vor Schritt 5 — der Knoten braucht den Gründer, der Anruf die Liste.
  const node = await pairNode({ spaceId: SPACE, founder, founderIdentity });
  const nodeWs = await nodeAuth(node.identity, node.node);
  const nodeLog = attachRecorder(nodeWs);
  helperLog.length = 0;
  sender.send(JSON.stringify({ _t: 'msg', id: 'm-chat-2', text: 'mit knoten' }));
  await sleep(180);
  assertTrue(nodeLog.find((m) => m._t === 'msg' && m.id === 'm-chat-2'), 'node received chat copy');
  assertTrue(!helperLog.find((m) => m._t === 'msg' && m.id === 'm-chat-2'), 'helper did NOT receive chat copy when node present (node precedence)');

  // — 8. Call-Knoten-Vorrang: User joint Call, Knoten erhält, Helfer nicht —
  const caller = await authUser(callerIdentity.deviceId, callerIdentity);
  helperLog.length = 0;
  nodeLog.length = 0;
  await joinRoom(caller, `space-call:${SPACE}`);
  await sleep(180);
  assertTrue(nodeLog.find((m) => m.type === 'space_call_joined'), 'node got space_call_joined copy');
  assertTrue(!helperLog.find((m) => m.type === 'space_call_joined'), 'helper did NOT get call copy when node present');
  caller.send(JSON.stringify({ type: 'space_call_leave', spaceId: SPACE }));
  await sleep(120);
  nodeWs.close();
  await sleep(120);

  // — 7. Call-Fan-Out ohne Knoten: Helfer erhält space_call_joined-Kopie —
  const caller2 = await authUser(caller2Identity.deviceId, caller2Identity);
  helperLog.length = 0;
  await joinRoom(caller2, `space-call:${SPACE}`);
  await sleep(180);
  assertTrue(helperLog.find((m) => m.type === 'space_call_joined'), 'helper got space_call_joined copy (no node)');
  caller2.send(JSON.stringify({ type: 'space_call_leave', spaceId: SPACE }));
  await sleep(120);

  // — 11. 379a: Kein Server-Puffer. Sendet der sender Raum-Verkehr, während kein
  //  frischer Helfer da ist, bekommt ein DANACH dazukommender Helfer KEINEN
  //  Replay — der Server hält nichts vor. —
  sender.send(JSON.stringify({ _t: 'msg', id: 'm-suppress', text: 'kein-puffer' }));
  await sleep(150);
  const probe1 = await authUser(probe1Identity.deviceId, probe1Identity);
  // frischer Helfer für dasselbe Haus → bekäme Replay NUR wenn gepuffert würde (tut es nicht)
  const probe1Log = attachRecorder(probe1);
  await helperSub(probe1, probe1Identity, probe1Identity.deviceId, SPACE);
  await sleep(200);
  assertTrue(!probe1Log.find((m) => m._t === 'msg' && m.id === 'm-suppress'),
    'm-suppress NICHT nachgereicht (kein Server-Puffer, 379a)');
  probe1.close();

  // — 9. helper_unsub → helper_unsub_ok; danach keine Kopien mehr —
  helperWs.send(JSON.stringify({ type: 'helper_unsub', space_id: SPACE }));
  res = await waitFor(helperWs, (m) => m.type === 'helper_unsub_ok');
  assertEq(res?.type, 'helper_unsub_ok', 'helper_unsub → helper_unsub_ok');
  helperLog.length = 0;
  sender.send(JSON.stringify({ _t: 'msg', id: 'm-after-unsub', text: 'still?' }));
  await sleep(180);
  assertTrue(!helperLog.find((m) => m._t === 'msg' && m.id === 'm-after-unsub'), 'no copy after unsub');

  // — 12. 379a: weiterhin kein Puffer. m-after-unsub fand keinen Empfänger und
  //  wurde NICHT gepuffert → ein frischer Helfer bekommt es NICHT per Replay.
  const helper2 = await authUser(helper2Identity.deviceId, helper2Identity);
  const helper2Log = attachRecorder(helper2);
  await helperSub(helper2, helper2Identity, helper2Identity.deviceId, SPACE);
  await sleep(220);
  assertTrue(!helper2Log.find((m) => m._t === 'msg' && m.id === 'm-after-unsub'),
    'm-after-unsub NICHT nachgereicht (kein Server-Puffer, 379a)');

  helperWs.close();
  helper2.close();
  sender.close();

  console.log('OK — space-helper-routing.smoke 50 (14 Checks)');
}

try {
  await run();
  child.kill('SIGTERM');
  process.exit(0);
} catch (err) {
  console.error('FAIL:', err.message);
  for (const [k, v] of childOutput) process.stderr.write(`[${k}] ${v}`);
  child.kill('SIGTERM');
  process.exit(1);
}
