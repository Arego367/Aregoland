// Smoke-Test für Aufgabe 1217 Sub b — Daemon-Sub-Prozess + Pairing + Empfang
// eines Test-Pakets. Spinnt Signaling-Server und Daemon-Sub-Prozesse auf
// freien Ports hoch, simuliert das UI-Claim, lässt den Daemon authentifizieren
// + einem Raum beitreten, schickt ein Test-Paket vom Server an den Raum, und
// prüft, dass der Daemon es empfängt — und (3510ds) nichts davon auf seinem
// Datenträger ablegt.

import { spawn } from 'child_process';
import { existsSync, unlinkSync, mkdirSync, rmSync, writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from './websocket-client.js';
import Database from 'better-sqlite3';
import { smokePort } from '../signaling-server/test-port.mjs';
import { verankereHaus, gebundeneHausKennung } from '../signaling-server/test-space-anchor.mjs';
import { smokeDbPath } from '../signaling-server/test-db.mjs';
import { lineProof } from '../signaling-server/test-child-identity.mjs';
import { nestKeyHalf, encryptNestHandoverForTest } from './nest/account-crypto.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '..');
const SIGNALING_DIR = resolve(REPO_ROOT, 'signaling-server');

// Der Horch-Port kommt aus der Vergabe (signaling-server/test-port.mjs) — der
// Daemon-Smoke bootet denselben Signaling-Server wie die Smokes daneben und
// zieht darum aus demselben Fenster.
const SERVER_PORT = await smokePort();
const SERVER_BASE = `http://127.0.0.1:${SERVER_PORT}`;
const SERVER_WS = `ws://127.0.0.1:${SERVER_PORT}`;
const SERVER_DB = smokeDbPath('daemon-smoke-server.db');
const DAEMON_DATA = smokeDbPath('daemon-smoke-data');
const CODE_A_FILE = resolve(DAEMON_DATA, 'code-a');

for (const p of [SERVER_DB, SERVER_DB + '-wal', SERVER_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}
try { rmSync(DAEMON_DATA, { recursive: true, force: true }); } catch {}
mkdirSync(DAEMON_DATA, { recursive: true });

function assertEq(actual, expected, label) {
  if (actual !== expected) {
    throw new Error(`assertion failed: ${label} — expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

function assertTrue(cond, label) {
  if (!cond) throw new Error(`assertion failed: ${label}`);
}

/** The app's `decryptStringWithCode` (short-code-crypto.ts), for the info block. */
async function openWithCode(code, sealed) {
  const { subtle } = globalThis.crypto;
  const base = await subtle.importKey('raw', new TextEncoder().encode(code), { name: 'PBKDF2' }, false, ['deriveKey']);
  const key = await subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode('aregoland/short-code/sc1'), iterations: 200_000 },
    base, { name: 'AES-GCM', length: 256 }, false, ['decrypt'],
  );
  const bytes = Buffer.from(String(sealed).slice('enc:sc1:'.length), 'base64');
  const plain = await subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12) }, key, bytes.subarray(12));
  return new TextDecoder().decode(plain);
}

// Spiegelt server.js deriveDeviceIdFromJwk — die ID ist der Fingerabdruck des
// Public-Keys, damit der selbst-zertifizierende WS-Auth-Pfad (Aufgabe 283/288)
// greift und der Server den vorgelegten Schlüssel als bewiesen annimmt.
// 374: Der Server zertifiziert NUR noch die VOLLE 96-Bit-ID (12 Byte in
// 2-Byte-Gruppen). Die frühere 48-Bit-Kurzform lehnt deviceIdSelfCertifies
// hart ab (`claimed.length !== 24`) — dann bleibt authOwner false und der
// Schlüssel wird nie gebunden.
async function deriveDeviceId(publicKeyJwk) {
  const key = await globalThis.crypto.subtle.importKey(
    'jwk', publicKeyJwk, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['verify'],
  );
  const raw = new Uint8Array(await globalThis.crypto.subtle.exportKey('raw', key));
  const hash = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', raw));
  const toHex = (bytes) => Array.from(bytes).map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join('');
  const groups = [];
  for (let i = 0; i < 12; i += 2) groups.push(toHex(hash.slice(i, i + 2)));
  return `AC-${groups.join('-')}`;
}

const subprocesses = [];
const allOutput = [];

function captureOutput(tag, child) {
  child.stdout.on('data', (b) => allOutput.push([tag + ':out', b.toString()]));
  child.stderr.on('data', (b) => allOutput.push([tag + ':err', b.toString()]));
  child.on('exit', (code) => {
    if (code !== null && code !== 0) allOutput.push([tag + ':exit', `code=${code}\n`]);
  });
}

async function waitForServer(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${SERVER_BASE}/api/health`);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('signaling-server hat nicht rechtzeitig geantwortet');
}

async function waitForDaemonPaired(timeoutMs = 15000) {
  const dbPath = resolve(DAEMON_DATA, 'daemon.db');
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (existsSync(dbPath)) {
      try {
        const db = new Database(dbPath, { readonly: true });
        const row = db.prepare(`SELECT value FROM pairing WHERE key = ?`).get('node_id');
        db.close();
        if (row?.value) return row.value;
      } catch {}
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('daemon ist nicht rechtzeitig in den paired-Zustand übergegangen');
}

// 3510ds: the daemon keeps no house frame on its disk — that it got one is
// read from its own line naming kind and room (never the content).
async function waitForDaemonFrame(type, room, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  const needle = `Rahmen „${type}“ @ ${room}`;
  while (Date.now() < deadline) {
    if (allOutput.some(([tag, text]) => tag === 'daemon:out' && text.includes(needle))) return true;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Daemon hat Paket ${type} nicht empfangen`);
}
function daemonDbRows(daemonDbPath, type) {
  const db = new Database(daemonDbPath, { readonly: true });
  try { return db.prepare(`SELECT COUNT(*) AS c FROM messages WHERE type = ?`).get(type).c; } finally { db.close(); }
}

async function run() {
  // 1273 Schritt R: Der Server nimmt einen Knoten nur noch von jemandem an, der
  // dem genannten Haus nachweislich angehört — vorher stand die Haus-Kennung im
  // Claim auf blosse Behauptung, und ein Fremder band seinen Knoten an ein
  // fremdes Haus. Der Gründer muss darum VOR dem Server-Start feststehen (seine
  // Stufe kommt per Hand-Freischaltung, sonst scheitert schon der Anker-Weg am
  // Alters-Riegel) und sein Haus unten verankert werden.
  const founderKp = await globalThis.crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']
  );
  const founderPubJwk = await globalThis.crypto.subtle.exportKey('jwk', founderKp.publicKey);
  const founderPub = { kty: founderPubJwk.kty, crv: founderPubJwk.crv, x: founderPubJwk.x, y: founderPubJwk.y };
  // Aufgabe 342: FOUNDER muss der Fingerabdruck des Founder-Pubkeys sein, sonst
  // greift der selbst-zertifizierende WS-Auth-Pfad (288) nicht und der Schlüssel
  // wird nie gebunden → die spätere claim-Signaturprüfung scheitert (401).
  const FOUNDER = await deriveDeviceId(founderPub);

  // 1. Signaling-Server hochfahren
  const server = spawn(process.execPath, [resolve(SIGNALING_DIR, 'server.js')], {
    env: {
      ...process.env,
      DB_PATH: SERVER_DB,
      PORT: SERVER_PORT,
      NODE_ENV: 'test',
      S3_BUCKET: '',
      AREGOLAND_ACCOUNT_FSK: JSON.stringify({ [FOUNDER]: 18 }),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  subprocesses.push(server);
  captureOutput('server', server);

  await waitForServer();

  // 2. Daemon hochfahren — wird beim Erststart Pairing starten und auf Claim
  //    warten (Token wird auf stdout gedruckt; wir parsen ihn aus dem Stream).
  const daemon = spawn(process.execPath, [resolve(__dirname, 'index.js')], {
    env: {
      ...process.env,
      AREGOLAND_SERVER_URL: SERVER_BASE,
      AREGOLAND_WS_URL: SERVER_WS,
      DAEMON_DATA_DIR: DAEMON_DATA,
      DAEMON_LABEL: 'smoke-daemon',
      DAEMON_PAIRING_POLL_MS: '300',
      // 3510al: no terminal here — Code A comes through this file.
      DAEMON_PAIR_CODE_A_FILE: CODE_A_FILE,
      DAEMON_RECONNECT_DELAY_MS: '500',
      S3_BUCKET: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  subprocesses.push(daemon);

  // 3510al: the daemon prints Code S (6 – 6 characters), never the token.
  let codeS = null;
  let daemonReady = false;
  daemon.stdout.on('data', (b) => {
    const s = b.toString();
    allOutput.push(['daemon:out', s]);
    if (!codeS) {
      const m = s.match(/^\s{4,}((?:[A-Z2-9] ){5}[A-Z2-9]) – ((?:[A-Z2-9] ){5}[A-Z2-9])\s*$/m);
      if (m) codeS = [m[1].replace(/ /g, ''), m[2].replace(/ /g, '')];
    }
    if (s.includes('node_auth_ok')) daemonReady = true;
  });
  daemon.stderr.on('data', (b) => allOutput.push(['daemon:err', b.toString()]));
  daemon.on('exit', (code) => {
    if (code !== null && code !== 0) allOutput.push(['daemon:exit', `code=${code}\n`]);
  });

  // Warten auf Code S (max 5 s)
  const codeDeadline = Date.now() + 5000;
  while (Date.now() < codeDeadline && !codeS) {
    await new Promise((r) => setTimeout(r, 100));
  }
  assertTrue(!!codeS, 'daemon hat Code S in der Konsole gezeigt');

  // The app's half: redeem Code S, check the key half, open the info.
  const redeemed = await (await fetch(`${SERVER_BASE}/code/${codeS[0]}`)).json();
  const rendezvous = JSON.parse(Buffer.from(redeemed.payload, 'base64').toString('utf8'));
  assertEq(rendezvous.v, 'node1', 'rendezvous ist ein Knoten-Code');
  assertEq(await nestKeyHalf(rendezvous.publicKeyJwk, codeS[0]), codeS[1], 'zweite Hälfte passt zum Schlüssel des Knotens');
  const info = JSON.parse(await openWithCode(codeS[0], redeemed.sealed));
  assertEq(info.kind, 'house-node', 'info: Haus-Knoten');
  const pairingToken = info.token;
  assertTrue(typeof pairingToken === 'string' && pairingToken.length >= 32, 'token reist nur versiegelt mit');
  assertTrue(!allOutput.some(([tag, line]) => tag.startsWith('daemon') && line.includes(pairingToken)), 'der Token steht nicht in der Konsole');

  // 3. UI-Simulation ruft claim — 1220b: Founder-Pubkey registrieren + signieren
  // 1525 Schritt C: Dieses Haus wird ueber den Anker angelegt und ist fuer den
  // Server neu — seine Kennung muss darum an den Gruender gebunden sein
  // (`spaceIdBindsTo` in server.js). Eine frei gewaehlte wie `sp-daemon-smoke`
  // weist der Anker seither mit 403 `kennung_ohne_bindung` ab.
  const SPACE_ID = gebundeneHausKennung(FOUNDER, 'daemon-smoke');
  const ROOMS = ['room-test-1'];

  // WS-Auth mit Eigentümer-Nachweis (Aufgabe 288; seit 2955 an die Leitung gebunden).
  //
  // 374: Der Server hält KEINEN Schlüssel mehr dauerhaft. Der beim WS-Login
  // bewiesene Identitäts-Schlüssel liegt nur im Arbeitsspeicher und hängt an der
  // OFFENEN Verbindung (onlineIdentityKeys) — mit dem letzten Socket des Geräts
  // fällt er weg. `verifyEcdsaSignature` am Claim-Endpoint liest genau dort;
  // die Leitung muss also über den Claim hinaus offen bleiben, sonst 401.
  // Gleiches Muster wie signaling-server/space-node.smoke.mjs (`online`).
  const wsAuth = new WebSocket(SERVER_WS);
  wsAuth.on('error', (err) => allOutput.push(['wsAuth:err', `${err?.message ?? err}\n`]));
  await new Promise((r, j) => {
    wsAuth.once('open', r);
    wsAuth.once('error', j);
  });
  // 2955bs: der alte Nachweis `<id>auth<ts>` zählt nicht mehr — nur noch der
  // an DIESE Leitung gebundene Sitzungs-Nachweis (`auth_v: 3`, Nonce aus
  // `auth_challenge`), gebaut erst nach dem Öffnen und auf demselben Socket.
  const authProof = await lineProof(wsAuth, { id: FOUNDER, jwk: founderPub, priv: founderKp.privateKey }, 'auth');
  wsAuth.send(JSON.stringify({ type: 'auth', ...authProof }));
  // Auf `auth_ok` warten statt blind zu schlafen — erst danach steht der
  // Schlüssel im Arbeitsspeicher des Servers.
  await new Promise((r, j) => {
    const timer = setTimeout(() => j(new Error('WS-Auth des Gründers wurde nicht bestätigt (kein auth_ok)')), 5000);
    wsAuth.on('message', (raw) => {
      try {
        if (JSON.parse(raw.toString())?.type === 'auth_ok') { clearTimeout(timer); r(); }
      } catch {}
    });
  });

  // 1273 Schritt R: Das Haus verankern, bevor der Knoten gebunden wird — ohne
  // Anker kennt der Server keinen Gründer und niemand gilt als zugehörig. In der
  // App macht das `initSpaceSubscription` bei jedem Öffnen eines eigenen Hauses.
  await verankereHaus(SERVER_BASE, SPACE_ID, FOUNDER, { privateKey: founderKp.privateKey, publicKeyJwk: founderPub });

  const claimTs = Date.now();
  const claimSigBuf = await globalThis.crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, founderKp.privateKey,
    new TextEncoder().encode(`claim|${pairingToken}|${SPACE_ID}|${FOUNDER}|${claimTs}`),
  );
  const claimSig = Buffer.from(claimSigBuf).toString('base64');
  const claimRes = await fetch(`${SERVER_BASE}/space-node/claim`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
    body: JSON.stringify({
      token: pairingToken,
      space_id: SPACE_ID,
      scoped_rooms: ROOMS,
      label: 'smoke-daemon',
      claimed_by: FOUNDER,
      signature: claimSig,
      timestamp: claimTs,
      propose: true,
    }),
  });
  assertEq(claimRes.status, 200, 'claim status');
  const claimBody = await claimRes.json();
  assertEq(claimBody.awaiting_confirm, true, 'claim ist ein Vorschlag');

  // 3510al: Code A, sealed to the node's key — a stranger's anchor first (he
  // read Code S too), then the founder's. Only the typed code decides.
  const send = async (anchor) => {
    const sealed = await encryptNestHandoverForTest(rendezvous.deviceId, rendezvous.publicKeyJwk, anchor);
    const ws = new WebSocket(SERVER_WS);
    await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
    ws.send(JSON.stringify({ type: 'join', roomId: `inbox:${rendezvous.deviceId}` }));
    await new Promise((r) => setTimeout(r, 200));
    ws.send(JSON.stringify({ type: 'node_pair_anchor', sealed, from: FOUNDER }));
    await new Promise((r) => setTimeout(r, 200));
    ws.close();
  };
  const anchorDeadline = Date.now() + 5000;
  while (Date.now() < anchorDeadline && !allOutput.some(([, l]) => l.includes('Warte auf das Annehmen'))) {
    await new Promise((r) => setTimeout(r, 100));
  }
  await send({ v: 1, code_a: 'ZZZZZZ', space_id: gebundeneHausKennung(FOUNDER, 'fremd'), name: 'Fremd' });
  await send({ v: 1, code_a: 'K7M2PQ', space_id: SPACE_ID, name: 'Smoke' });
  await new Promise((r) => setTimeout(r, 500));
  writeFileSync(CODE_A_FILE, 'K7M2PQ\n');

  // 4. Daemon übernimmt Pairing per Polling — wir warten, bis daemon.db den
  //    node_id schreibt UND wir die node_auth_ok-Zeile im stdout sehen.
  const pairedNodeId = await waitForDaemonPaired();
  const listed = await (await fetch(`${SERVER_BASE}/space-node/announce-status?token=${encodeURIComponent(pairingToken)}`)).json();
  assertEq(listed.status, 'claimed', 'Knoten besteht erst nach seiner Bestätigung');
  assertEq(listed.node.space_id, SPACE_ID, 'Knoten gehört dem Haus aus dem Anker mit dem getippten Code');
  const nodeId = listed.node.id;
  assertEq(pairedNodeId, nodeId, 'daemon hat Server-vergebene node_id übernommen');

  // node_auth_ok abwarten (max 3 s)
  const authDeadline = Date.now() + 3000;
  while (Date.now() < authDeadline && !daemonReady) {
    await new Promise((r) => setTimeout(r, 100));
  }
  assertTrue(daemonReady, 'daemon hat node_auth_ok empfangen und ist im Raum');

  // 5. Test-Paket in den scoped_room senden — wir spielen einen anderen
  //    Mitnutzer, der ebenfalls im Raum sitzt und ein Paket schickt. Der
  //    Daemon muss das Paket im messages-Store sehen. (3510cq: die alten
  //    `mls_*`-Rahmen loggt er nicht mehr — sein MLS läuft über node-mls.js.)
  const peerWs = new WebSocket(SERVER_WS);
  await new Promise((r, j) => {
    peerWs.once('open', r);
    peerWs.once('error', j);
  });
  peerWs.send(JSON.stringify({ type: 'join', roomId: ROOMS[0] }));
  // 'joined'-Bestätigung abwarten
  await new Promise((r) => peerWs.once('message', r));
  peerWs.send(JSON.stringify({
    type: 'tasks_update',
    room: ROOMS[0],
    sender: 'aid-peer-smoke',
    epoch: 1,
    payload: { ciphertext: 'opaque-blob-AAA' },
  }));

  // 6. Der Daemon bekommt das Paket — und legt nichts davon auf seinem
  //    Datenträger ab (3510ds: keine Haus-Daten auf der Platte des Knotens).
  await waitForDaemonFrame('tasks_update', ROOMS[0]);
  assertEq(daemonDbRows(resolve(DAEMON_DATA, 'daemon.db'), 'tasks_update'), 0, 'daemon-store: nichts davon auf dem Datenträger');
  assertTrue(!allOutput.some(([, text]) => text.includes('opaque-blob-AAA')), 'daemon-log: der Inhalt steht in keiner Zeile');

  // 7. Daemon-Restart — er muss aus identity.json + daemon.db hochfahren und
  //    SOFORT WS authentifizieren (kein zweites Pairing).
  daemon.kill('SIGTERM');
  await new Promise((r) => daemon.once('exit', r));

  const daemon2 = spawn(process.execPath, [resolve(__dirname, 'index.js')], {
    env: {
      ...process.env,
      AREGOLAND_SERVER_URL: SERVER_BASE,
      AREGOLAND_WS_URL: SERVER_WS,
      DAEMON_DATA_DIR: DAEMON_DATA,
      DAEMON_LABEL: 'smoke-daemon',
      DAEMON_PAIRING_POLL_MS: '300',
      // 3510al: no terminal here — Code A comes through this file.
      DAEMON_PAIR_CODE_A_FILE: CODE_A_FILE,
      DAEMON_RECONNECT_DELAY_MS: '500',
      S3_BUCKET: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  subprocesses.push(daemon2);
  let daemon2Ready = false;
  let daemon2RepairedPairing = false;
  daemon2.stdout.on('data', (b) => {
    const s = b.toString();
    allOutput.push(['daemon2:out', s]);
    if (s.includes('node_auth_ok')) daemon2Ready = true;
    if (s.includes('Pairing-Flow startet')) daemon2RepairedPairing = true;
  });
  daemon2.stderr.on('data', (b) => allOutput.push(['daemon2:err', b.toString()]));
  daemon2.on('exit', (code) => {
    if (code !== null && code !== 0) allOutput.push(['daemon2:exit', `code=${code}\n`]);
  });

  const auth2Deadline = Date.now() + 5000;
  while (Date.now() < auth2Deadline && !daemon2Ready) {
    await new Promise((r) => setTimeout(r, 100));
  }
  assertTrue(daemon2Ready, 'daemon-restart authentifiziert sich ohne Re-Pairing');
  assertTrue(!daemon2RepairedPairing, 'daemon-restart hat KEINEN Pairing-Flow gestartet');

  peerWs.close();
  wsAuth.close();
  console.log('OK — daemon.smoke 1217b (8 Checks)');
}

try {
  await run();
  for (const p of subprocesses) {
    try { p.kill('SIGTERM'); } catch {}
  }
  process.exit(0);
} catch (err) {
  console.error('FAIL:', err.message);
  for (const [k, v] of allOutput) process.stderr.write(`[${k}] ${v}`);
  for (const p of subprocesses) {
    try { p.kill('SIGTERM'); } catch {}
  }
  process.exit(1);
}
