// Smoke-Test 740 — Signaling-Multiplex: EINE WebSocket trägt MEHRERE Rooms.
//
// Hintergrund (Deckblatt 740): Bisher hielt der Client pro Chat-/Geräte-Room
// eine eigene WS (6-7 parallel, Verbindungs-Sturm beim App-Aufwachen). Der
// Server lernt jetzt, mehrere Rooms auf EINER Leitung zu multiplexen — additiv
// und rückwärtskompatibel: Ein Legacy-Client (ein Room pro WS, Relay-Frames
// ohne `room`-Feld) läuft unverändert weiter.
//
// Prüft:
//   1. Eine WS joint mehrere Pair-Rooms mit `mux:true` → je ein `joined` mit
//      `room`+`peers`.
//   2. Ein zweiter (Legacy-)Client joint Room R1 → der Mux-Client bekommt
//      `peer_joined` mit `room:R1`+`peers:2`; der Legacy-Client `joined peers:2`.
//   3. Relay MIT `room`-Feld landet NUR im adressierten Room (Demux korrekt),
//      nicht in den anderen Rooms derselben Mux-Leitung.
//   4. Sicherheit: Ein Mux-Client darf NICHT in einen Room senden, dem er nicht
//      beigetreten ist — der Frame wird verworfen.
//   5. peer_left trägt `room`+`peers`; schließt ein Room-Peer, sieht der
//      Mux-Client den Abgang NUR für diesen Room.
//   6. Legacy-Regression: zwei Ein-Room-Clients OHNE `mux`/`room`-Feld tauschen
//      wie bisher (byte-kompatible Nachrichtenform).
//
// Lauf: node signaling-server/mux-multiroom.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from './websocket-client.js';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('mux-multiroom.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}`;

// Pair-Rooms (kein Sonderpräfix → Server-Limit 2, gleiche Mechanik wie id1:id2).
const R1 = 'muxroom-a:r1';
const R2 = 'muxroom-b:r2';
const FOREIGN = 'muxroom-x:foreign';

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
  return new Promise((res) => { child.once('exit', () => res()); child.kill('SIGKILL'); });
}

function openWs() {
  return new Promise((r, j) => {
    const ws = new WebSocket(WS_URL);
    ws._msgs = [];
    ws.on('message', (raw) => { try { ws._msgs.push(JSON.parse(raw.toString())); } catch {} });
    ws.once('open', () => r(ws));
    ws.once('error', j);
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Wartet, bis in ws._msgs eine Nachricht das Prädikat erfüllt (oder Timeout). */
async function waitFor(ws, pred, ms = 1500) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const hit = ws._msgs.find(pred);
    if (hit) return hit;
    await sleep(30);
  }
  return null;
}

function assert(cond, label) {
  if (!cond) throw new Error(`FAIL ${label}`);
  console.log(`  ok: ${label}`);
}
function assertEq(a, e, label) {
  if (a !== e) throw new Error(`FAIL ${label}: expected ${JSON.stringify(e)}, got ${JSON.stringify(a)}`);
  console.log(`  ok: ${label} = ${JSON.stringify(a)}`);
}

let child = startServer();
let failed = false;
try {
  await waitForReady();
  console.log('server gestartet');

  // ── 1. Eine WS joint mehrere Rooms mit mux:true ──────────────────────────
  const mux = await openWs();
  mux.send(JSON.stringify({ type: 'join', roomId: R1, selfId: 'mux-line', mux: true }));
  mux.send(JSON.stringify({ type: 'join', roomId: R2, selfId: 'mux-line', mux: true }));
  const j1 = await waitFor(mux, (m) => m.type === 'joined' && m.room === R1);
  const j2 = await waitFor(mux, (m) => m.type === 'joined' && m.room === R2);
  assert(!!j1, 'Mux-Leitung: joined für R1 (mit room-Feld)');
  assert(!!j2, 'Mux-Leitung: joined für R2 (mit room-Feld)');
  assertEq(j1.peers, 1, 'R1 peers=1 (nur wir)');
  assertEq(j2.peers, 1, 'R2 peers=1 (nur wir)');

  // ── 2. Legacy-Peer joint R1 → Mux-Leitung sieht peer_joined für R1 ──────────
  const peer1 = await openWs();
  peer1.send(JSON.stringify({ type: 'join', roomId: R1, selfId: 'peer1' }));
  const pj1 = await waitFor(mux, (m) => m.type === 'peer_joined' && m.room === R1);
  assert(!!pj1, 'Mux sieht peer_joined für R1');
  assertEq(pj1.peers, 2, 'peer_joined R1 peers=2');
  const pjLegacy = await waitFor(peer1, (m) => m.type === 'joined');
  assertEq(pjLegacy.peers, 2, 'Legacy-Peer joined peers=2');

  // ── 3. Relay MIT room-Feld landet NUR im adressierten Room ─────────────────
  const peer2 = await openWs();
  peer2.send(JSON.stringify({ type: 'join', roomId: R2, selfId: 'peer2' }));
  await waitFor(mux, (m) => m.type === 'peer_joined' && m.room === R2);
  peer1._msgs.length = 0; peer2._msgs.length = 0;
  mux.send(JSON.stringify({ type: 'offer', room: R1, sdp: 'sdp-for-r1' }));
  const gotR1 = await waitFor(peer1, (m) => m.type === 'offer' && m.sdp === 'sdp-for-r1');
  assert(!!gotR1, 'Offer mit room:R1 erreicht den R1-Peer');
  await sleep(250);
  const leakToR2 = peer2._msgs.find((m) => m.type === 'offer' && m.sdp === 'sdp-for-r1');
  assert(!leakToR2, 'Offer für R1 leakt NICHT in R2 (Demux korrekt)');

  // ── 4. Sicherheit: Mux darf nicht in einen nicht-gejointen Room senden ─────
  const foreignHolder = await openWs();
  foreignHolder.send(JSON.stringify({ type: 'join', roomId: FOREIGN, selfId: 'foreign' }));
  await waitFor(foreignHolder, (m) => m.type === 'joined');
  foreignHolder._msgs.length = 0;
  mux.send(JSON.stringify({ type: 'offer', room: FOREIGN, sdp: 'sneaky' }));
  await sleep(300);
  const sneaky = foreignHolder._msgs.find((m) => m.type === 'offer' && m.sdp === 'sneaky');
  assert(!sneaky, 'Frame in nicht-gejointen Room wird verworfen (kein Room-übergreifendes Spammen)');

  // ── 5. peer_left trägt room+peers; Abgang nur für den betroffenen Room ─────
  mux._msgs.length = 0;
  peer1.close();
  const pl1 = await waitFor(mux, (m) => m.type === 'peer_left' && m.room === R1);
  assert(!!pl1, 'Mux sieht peer_left für R1');
  assertEq(pl1.peers, 1, 'peer_left R1 peers=1');
  await sleep(200);
  const plR2 = mux._msgs.find((m) => m.type === 'peer_left' && m.room === R2);
  assert(!plR2, 'Kein peer_left für R2 (nur R1-Peer ging)');

  // ── 6. Legacy-Regression: zwei Ein-Room-Clients OHNE mux/room ──────────────
  const legA = await openWs();
  const legB = await openWs();
  legA.send(JSON.stringify({ type: 'join', roomId: 'legacy:pair', selfId: 'legA' }));
  legB.send(JSON.stringify({ type: 'join', roomId: 'legacy:pair', selfId: 'legB' }));
  await waitFor(legA, (m) => m.type === 'peer_joined');
  legB._msgs.length = 0;
  legA.send(JSON.stringify({ type: 'offer', sdp: 'legacy-sdp' })); // KEIN room-Feld
  const legGot = await waitFor(legB, (m) => m.type === 'offer' && m.sdp === 'legacy-sdp');
  assert(!!legGot, 'Legacy: Relay ohne room-Feld erreicht den Room-Peer (byte-kompatibel)');

  mux.close(); peer2.close(); foreignHolder.close(); legA.close(); legB.close();

  // ── 7. Reconnect/Eviction über MEHRERE Mux-Rooms (selfId, 654 pro Room) ─────
  // Eine Mux-Leitung hält RA+RB. Eine frische Leitung mit DERSELBEN selfId joint
  // NUR RA neu → verdrängt die alte aus RA (Partner A darf KEIN spurious peer_left
  // sehen, nur peer_joined). Die alte Leitung wird gekappt; RB hat sie NICHT neu
  // gejoint → Partner B MUSS ein peer_left sehen (echter Abgang, nicht evicted).
  const RA = 'muxroom-reco-a:ra';
  const RB = 'muxroom-reco-b:rb';
  const partA = await openWs();
  const partB = await openWs();
  partA.send(JSON.stringify({ type: 'join', roomId: RA, selfId: 'partA' }));
  partB.send(JSON.stringify({ type: 'join', roomId: RB, selfId: 'partB' }));
  await waitFor(partA, (m) => m.type === 'joined');
  await waitFor(partB, (m) => m.type === 'joined');

  const muxOld = await openWs();
  muxOld.send(JSON.stringify({ type: 'join', roomId: RA, selfId: 'reco-line', mux: true }));
  muxOld.send(JSON.stringify({ type: 'join', roomId: RB, selfId: 'reco-line', mux: true }));
  await waitFor(partA, (m) => m.type === 'peer_joined' && m.room === RA);
  await waitFor(partB, (m) => m.type === 'peer_joined' && m.room === RB);
  partA._msgs.length = 0; partB._msgs.length = 0;

  const muxNew = await openWs();
  muxNew.send(JSON.stringify({ type: 'join', roomId: RA, selfId: 'reco-line', mux: true })); // nur RA
  // Partner A: der frische Socket erbt den Platz → peer_joined, KEIN peer_left.
  const aRejoin = await waitFor(partA, (m) => m.type === 'peer_joined' && m.room === RA);
  assert(!!aRejoin, 'Reconnect: Partner A sieht peer_joined für re-gejointes RA');
  assertEq(aRejoin.peers, 2, 'RA peers=2 (frischer Socket erbt den Platz)');
  await sleep(300);
  const aSpurious = partA._msgs.find((m) => m.type === 'peer_left');
  assert(!aSpurious, 'Reconnect: Partner A sieht KEIN spurious peer_left (Eviction pro Room unterdrückt)');
  // Partner B: RB wurde NICHT neu gejoint → echter Abgang der alten Leitung.
  const bLeft = await waitFor(partB, (m) => m.type === 'peer_left' && m.room === RB, 2000);
  assert(!!bLeft, 'Reconnect: Partner B sieht peer_left für NICHT re-gejointes RB (kein verschluckter Abgang)');
  assertEq(bLeft.peers, 1, 'RB peers=1 nach Abgang der alten Leitung');
  partA.close(); partB.close(); muxNew.close();

  // ── 8. Room-full auf einer Mux-Leitung lässt die Leitung stehen (vs. Legacy) ─
  const RG = 'muxroom-full-g:rg';
  const RF = 'muxroom-full-f:rf';
  const f1 = await openWs();
  const f2 = await openWs();
  f1.send(JSON.stringify({ type: 'join', roomId: RF, selfId: 'f1' }));
  f2.send(JSON.stringify({ type: 'join', roomId: RF, selfId: 'f2' })); // RF jetzt voll (limit 2)
  await waitFor(f2, (m) => m.type === 'joined');

  const muxFull = await openWs();
  const rgPeer = await openWs();
  rgPeer.send(JSON.stringify({ type: 'join', roomId: RG, selfId: 'rgPeer' }));
  muxFull.send(JSON.stringify({ type: 'join', roomId: RG, selfId: 'full-line', mux: true }));
  await waitFor(muxFull, (m) => m.type === 'joined' && m.room === RG);
  muxFull.send(JSON.stringify({ type: 'join', roomId: RF, selfId: 'full-line', mux: true })); // voll!
  const rejected = await waitFor(muxFull, (m) => m.type === 'join_rejected' && m.room === RF);
  assert(!!rejected, 'Mux: voller Room → join_rejected (statt Leitungs-Schließung)');
  assertEq(rejected.reason, 'full', 'join_rejected reason=full');
  // Leitung lebt weiter: ein Relay in RG erreicht den RG-Peer.
  rgPeer._msgs.length = 0;
  muxFull.send(JSON.stringify({ type: 'offer', room: RG, sdp: 'still-alive' }));
  const stillAlive = await waitFor(rgPeer, (m) => m.type === 'offer' && m.sdp === 'still-alive');
  assert(!!stillAlive, 'Mux: nach join_rejected bleibt die Leitung offen, andere Rooms funktionieren');

  // Legacy: ein dritter Ein-Room-Client auf den vollen RF wird mit 1008 geschlossen.
  const leg3 = new WebSocket(WS_URL);
  const legClose = await new Promise((r) => {
    leg3.on('open', () => leg3.send(JSON.stringify({ type: 'join', roomId: RF, selfId: 'leg3' })));
    leg3.on('close', (code) => r(code));
    setTimeout(() => r(0), 3000);
  });
  assertEq(legClose, 1008, 'Legacy: voller Room → 1008 Room full (Leitung = ein Room)');

  // ── 8. 1847: dieselbe Leitung meldet sich für einen Raum, in dem sie schon
  //    steht, noch einmal an (die App wiederholt einen `join` ohne Antwort).
  //    RG ist mit muxFull + rgPeer voll (Limit 2). Gegenprobe gegen den Stand
  //    vor 1847: dort kam `join_rejected:full`, und rgPeer bekam ein zweites
  //    `peer_joined`.
  muxFull._msgs.length = 0;
  rgPeer._msgs.length = 0;
  muxFull.send(JSON.stringify({ type: 'join', roomId: RG, selfId: 'full-line', mux: true }));
  const rejoined = await waitFor(muxFull, (m) => (m.type === 'joined' || m.type === 'join_rejected') && m.room === RG);
  assertEq(rejoined?.type, 'joined', '1847: wiederholter join einer Leitung, die schon drin steht → joined, nicht full');
  assertEq(rejoined.peers, 2, '1847: wiederholter join ändert die Raum-Größe nicht');
  // Anker: rgPeer hört diese Leitung weiter — ohne ihn hieße „kein peer_joined"
  // auch „rgPeer bekommt gar nichts mehr".
  muxFull.send(JSON.stringify({ type: 'offer', room: RG, sdp: 'after-rejoin' }));
  assert(!!(await waitFor(rgPeer, (m) => m.type === 'offer' && m.sdp === 'after-rejoin')), '1847: Relay nach wiederholtem join kommt an');
  assertEq(rgPeer._msgs.filter((m) => m.type === 'peer_joined').length, 0, '1847: Gegenseite bekommt KEIN zweites peer_joined');

  f1.close(); f2.close(); muxFull.close(); rgPeer.close();
  console.log('\nPASS: Signaling-Multiplex — mehrere Rooms auf einer WS, Demux + Sicherheit + Eviction + Room-full + Legacy grün (740).');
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
