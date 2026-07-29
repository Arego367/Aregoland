// Smoke-Test — Aregoland-Desktop Cross-Device-Relay (Aufgabe 1227c).
//
// STAND NACH A6b (Commit 234520be, Aufgabe 524cs)
// ------------------------------------------------
// Die Nutzer-/Haus-Wolke läuft client-direkt (`cloud-transfer-engine.ts`,
// `cloud-index-sync.ts`) — der Server hält weder Index noch Bytes. Die alten
// Wolke-Routen (`/user-cloud-folder`, `/user-cloud-folder/:id/providers`,
// `/user-cloud-file/upload-url|commit|download-url`) sind ersatzlos entfernt;
// dieser Test prüft sie nicht mehr.
//
// Erhalten geblieben ist der Desktop-Relay — der Weg, auf dem ein Browser-Gerät
// Bytes zur Tauri-PC-Wolke desselben Menschen durchreicht, wenn es nicht selbst
// im Tauri-Webview läuft:
//   POST   /aregoland-desktop/bridge-request   (server.js ~9667)
//   PUT    /aregoland-desktop/relay/upload     (~9758)
//   GET    /aregoland-desktop/relay/download   (~9911)
//   DELETE /aregoland-desktop/relay/delete     (~10024)
//
// WARUM DER TEST DAS BRIDGE-TOKEN SELBST AUSSTELLT
// ------------------------------------------------
// Das Bridge-Token (scope `aregoland-desktop-bridge`) wurde früher von den
// upload-/download-url-Routen ausgegeben — die sind mit A6b weggefallen. Im
// Server steht nur noch der Prüfer (`verifyDesktopBridgeToken`, ~4134), kein
// Aussteller. Damit der verbliebene Relay überhaupt prüfbar bleibt, stellt der
// Test das Token selbst aus: er startet den Server mit einem bekannten
// `CREDENTIAL_KEY` und baut das Token exakt so, wie `mintProxyToken` es tut
// (HMAC-SHA256 über base64url(JSON), Domäne `aregoland-cloud-proxy/v1`).
// Das ist ein Stellvertreter für den weggefallenen Aussteller — geprüft wird
// die Relay-Maschinerie dahinter, die im Server real läuft.
//
// Aufbau (eine Aregoland-ID, zwei „Geräte"):
//   Tauri-Gerät:   WebSocket-Auth mit `client_type: 'aregoland-desktop'`, spielt
//                  die PC-Wolke (Map<storage_key, Buffer>) und beantwortet die
//                  `desktop_relay_*`-Frames — Spiegel von `tauri-bridge.ts`.
//   Browser-Gerät: kein Tauri. Holt per Bridge-Request eine `relay_url` und
//                  pipet die Bytes dort durch.
//
// Geprüft wird:
//   1  PC offline    → mode:'offline', KEIN request_id (373: kein Server-Puffer)
//   2  PC reconnect  → KEIN `desktop_back_online`-Replay (kein Server-Puffer)
//   3  PC online     → mode:'live' + relay_url
//   4  Upload        → Bytes kommen byte-identisch am PC an
//   5  Download      → Bytes kommen byte-identisch zurück
//   6  Delete        → Datei ist am PC weg
//   7+ Das Tor ist zu: ohne/mit falschem Token kommt niemand an den Relay.
//      Der Server ist hier blinder Bote — ein offenes Relay wäre ein echter
//      Schaden, darum liegt der Schwerpunkt auf den Negativ-Pfaden.
//
// Lauf: `node signaling-server/desktop-cross-device.smoke.mjs`

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { createHash, createHmac } from 'crypto';
import { WebSocket } from 'ws';
import { online } from './test-child-identity.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = '/tmp/aregoland-desktop-cross-device-smoke.db';
const TEST_PORT = '33758';
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}`;
// Bekanntes Server-Geheimnis, damit der Test das Bridge-Token ausstellen kann.
// `CREDENTIAL_KEY` speist im Server ausschließlich `proxyTokenSecret()`.
const CREDENTIAL_KEY = 'desktop-cross-device-smoke-credential-key';
const STORAGE_KEY = 'pc-wolke/sonnenuntergang.jpg';
const MIME = 'image/jpeg';

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: {
    ...process.env,
    DB_PATH: TEST_DB,
    PORT: TEST_PORT,
    NODE_ENV: 'test',
    S3_BUCKET: '',
    CREDENTIAL_KEY,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});

const childOutput = [];
let serverExitCode = null;
child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
child.on('exit', (code) => {
  serverExitCode = code;
  if (code !== null && code !== 0) {
    process.stderr.write(`\nserver subprocess exited unexpectedly (code=${code})\n`);
    for (const [k, v] of childOutput) process.stderr.write(`[${k}] ${v}`);
  }
});

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    // Fällt der eigene Server weg (typisch: Port belegt, EADDRINUSE), sofort mit
    // klarer Ursache abbrechen. Sonst antwortet ein FREMDER Server auf dem Port
    // und der Test bricht viel später mit einer irreführenden Meldung ab.
    if (serverExitCode !== null) {
      throw new Error(`server subprocess died before ready (code=${serverExitCode}) — Port ${TEST_PORT} belegt?`);
    }
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server did not become ready in time');
}

// WebSockets IMMER mit 'error'-Listener öffnen: `ws` ist ein EventEmitter, ein
// 'error' ohne Listener fliegt als uncaught exception am try/catch vorbei —
// dann läuft das `finally` nicht, der Server-Kindprozess bleibt als Waise
// zurück und hält den Port. Auf 33758 liegen noch vier weitere Smokes.
async function openSocket(url = WS_URL) {
  const ws = new WebSocket(url);
  await new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', reject);
  });
  ws.on('error', () => {}); // spätere Fehler dürfen den Lauf nicht sprengen
  return ws;
}

let checks = 0;
function assertEq(actual, expected, label) {
  if (actual !== expected) {
    throw new Error(`assertion failed: ${label} — expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
  checks++;
}
function assertTrue(cond, label) {
  if (!cond) throw new Error(`assertion failed: ${label}`);
  checks++;
}
function assertJsonContentType(res, label) {
  const ct = res.headers.get('content-type') || '';
  if (!ct.includes('application/json')) {
    throw new Error(`assertion failed: ${label} — expected application/json, got "${ct}"`);
  }
  checks++;
}

// ── Token-Bau: Spiegelbild von mintProxyToken/proxyTokenSecret in server.js ──
function b64url(buf) {
  return buf.toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
}
function proxyTokenSecret() {
  return createHash('sha256').update(`aregoland-cloud-proxy/v1|${CREDENTIAL_KEY}`).digest();
}
function mintProxyToken(payload) {
  const body = b64url(Buffer.from(JSON.stringify(payload), 'utf8'));
  const sig = createHmac('sha256', proxyTokenSecret()).update(body).digest();
  return `${body}.${b64url(sig)}`;
}
// Stellvertreter für den mit A6b weggefallenen Aussteller (upload-/download-url).
function mintBridgeToken({ op, owner, requester, storageKey = STORAGE_KEY, ttlMs = 10 * 60 * 1000 }) {
  return mintProxyToken({
    scope: 'aregoland-desktop-bridge',
    op,
    owner_id: owner,
    requester_id: requester,
    storage_key: storageKey,
    mime_type: MIME,
    exp: Date.now() + ttlMs,
  });
}

// Spiegelt server.js deriveDeviceIdFromJwk — die ID ist der Fingerabdruck des
// Public-Keys, damit der selbst-zertifizierende WS-Auth-Pfad (Aufgabe 283/288)
// greift und der Schlüssel im user_directory landet (Voraussetzung für die
// verifyEcdsaSignature-Prüfung der Bridge-Anfragen).
async function deriveDeviceId(publicKeyJwk) {
  const key = await globalThis.crypto.subtle.importKey(
    'jwk', publicKeyJwk, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['verify'],
  );
  const raw = new Uint8Array(await globalThis.crypto.subtle.exportKey('raw', key));
  const hash = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', raw));
  const toHex = (bytes) => Array.from(bytes).map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join('');
  // 374: nur noch die VOLLE 96-Bit-ID (12 Byte, 24 Hex) zertifiziert sich selbst —
  // Spiegelbild von deriveDeviceIdFromJwk in server.js. Kurze 48-Bit-IDs werden
  // beim WS-Login abgelehnt und könnten nicht online gehen.
  const groups = [];
  for (let i = 0; i < 12; i += 2) groups.push(toHex(hash.slice(i, i + 2)));
  return `AC-${groups.join('-')}`;
}

async function generateIdentity() {
  const keyPair = await globalThis.crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'],
  );
  const publicJwk = await globalThis.crypto.subtle.exportKey('jwk', keyPair.publicKey);
  const publicKeyJwk = { kty: publicJwk.kty, crv: publicJwk.crv, x: publicJwk.x, y: publicJwk.y };
  const deviceId = await deriveDeviceId(publicKeyJwk);
  return { privateKey: keyPair.privateKey, publicKeyJwk, deviceId };
}

async function signCanonical(privateKey, data) {
  const sig = await globalThis.crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, privateKey, new TextEncoder().encode(data),
  );
  return Buffer.from(sig).toString('base64');
}

function decodeChunk(data) {
  return Buffer.from(data, 'base64');
}
function encodeChunk(buf) {
  return buf.toString('base64');
}

// Mock-Tauri-Gerät: hält ein Map<string, Buffer> als „lokale PC-Wolke" und
// implementiert die `desktop_relay_*`-Server-Seiten-Frames.
class MockTauriDevice {
  constructor(identity) {
    this.identity = identity;
    this.deviceId = identity.deviceId;
    this.publicKeyJwk = identity.publicKeyJwk;
    this.storage = new Map(); // storage_key → Buffer
    this.pendingUploads = new Map(); // request_id → {chunks, storage_key, mime}
    this.ws = null;
    this.events = [];
  }
  async connect() {
    this.ws = await openSocket();
    const ts = Date.now();
    const signature = await signCanonical(this.identity.privateKey, `${this.deviceId}auth${ts}`);
    // Auf die Auth-Bestätigung WARTEN, nicht blind schlafen: erst danach steht
    // die Sitzung in `desktopSessions` und `findDesktopSession` findet den PC.
    const authed = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('tauri auth_ok timeout')), 8000);
      this.ws.on('message', (raw) => {
        let msg; try { msg = JSON.parse(raw.toString()); } catch { return; }
        if (msg.type === 'auth_ok') { clearTimeout(timer); resolve(); }
        else if (msg.type === 'auth_error') { clearTimeout(timer); reject(new Error(`tauri auth_error: ${msg.error}`)); }
      });
    });
    this.ws.send(JSON.stringify({
      type: 'auth',
      deviceId: this.deviceId,
      publicKeyJwk: this.publicKeyJwk,
      signature,
      timestamp: ts,
      client_type: 'aregoland-desktop',
    }));
    this.ws.on('message', (raw) => this._onMessage(raw.toString()));
    await authed;
  }
  disconnect() {
    if (this.ws) {
      try { this.ws.close(); } catch {}
      this.ws = null;
    }
  }
  _send(payload) {
    if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(payload));
  }
  _onMessage(raw) {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    this.events.push(msg);
    if (msg.type === 'desktop_relay_upload_open') {
      this.pendingUploads.set(msg.request_id, {
        chunks: [], storageKey: msg.storage_key, mimeType: msg.mime_type,
      });
      this._send({ type: 'desktop_relay_ack', request_id: msg.request_id, ok: true });
    } else if (msg.type === 'desktop_relay_upload_chunk') {
      const state = this.pendingUploads.get(msg.request_id);
      if (!state) return;
      if (msg.data) state.chunks.push(decodeChunk(msg.data));
      if (msg.last) {
        this.pendingUploads.delete(msg.request_id);
        const buf = Buffer.concat(state.chunks);
        this.storage.set(state.storageKey, buf);
        this._send({ type: 'desktop_relay_done', request_id: msg.request_id, ok: true, bytes_written: buf.length });
      }
    } else if (msg.type === 'desktop_relay_download_open') {
      const buf = this.storage.get(msg.storage_key);
      if (!buf) {
        this._send({ type: 'desktop_relay_ack', request_id: msg.request_id, ok: false, error: 'not_found' });
        return;
      }
      this._send({ type: 'desktop_relay_ack', request_id: msg.request_id, ok: true, total_bytes: buf.length });
      const CHUNK = 64 * 1024;
      let seq = 0;
      for (let o = 0; o < buf.length; o += CHUNK) {
        const end = Math.min(o + CHUNK, buf.length);
        const slice = buf.subarray(o, end);
        const last = end >= buf.length;
        this._send({
          type: 'desktop_relay_chunk', request_id: msg.request_id,
          seq: seq++, data: encodeChunk(slice), ...(last ? { last: true } : {}),
        });
      }
      this._send({ type: 'desktop_relay_done', request_id: msg.request_id, ok: true });
    } else if (msg.type === 'desktop_relay_delete') {
      this.storage.delete(msg.storage_key);
      this._send({ type: 'desktop_relay_done', request_id: msg.request_id, ok: true });
    }
  }
}

// 374: Der Server hält keinen Schlüssel-Vorrat mehr — er prüft jede signierte
// HTTP-Anfrage (hier den Bridge-Request) gegen den LIVE im WS-Login bewiesenen,
// nur im Arbeitsspeicher an die offene Verbindung gebundenen Identitäts-
// Schlüssel (onlineIdentityKeys). Der erste Bridge-Request läuft, bevor das
// Tauri-Gerät verbunden ist — daher muss der ANFRAGER über eine eigene offene
// WS-Verbindung online sein. `online()` erwartet die {id,jwk,priv}-Form.
const sockets = [];
async function bringOnline(id) {
  sockets.push(await online(TEST_PORT, {
    id: id.deviceId, jwk: id.publicKeyJwk, priv: id.privateKey,
  }));
}

async function run() {
  await waitForReady();

  // ZWEI echte Identitäten — sonst prüft ein „Cross-Device"-Test nichts:
  //   OWNER     = das Tauri-Gerät, die PC-Wolke (`owner_id` im Token).
  //   REQUESTER = das Browser-Gerät, das die Bytes schiebt (`requester_id`).
  // Der Server prüft die Signatur gegen den REQUESTER, nicht gegen den Owner.
  // Fallen beide zusammen, wäre diese Unterscheidung unsichtbar.
  const ownerIdentity = await generateIdentity();
  const requesterIdentity = await generateIdentity();
  const OWNER = ownerIdentity.deviceId;
  const REQUESTER = requesterIdentity.deviceId;
  await bringOnline(requesterIdentity);

  // Signierter Bridge-Request wie in `desktop-cross-device.ts`:
  // `desktop-bridge|<requester>|<token>|<timestamp>`.
  async function bridgeRequest(token, opts = {}) {
    const {
      requester = REQUESTER,
      signer = requesterIdentity,   // wessen privater Schlüssel unterschreibt
      canonicalAs = requester,      // welche ID im signierten String steht
      timestamp = Date.now(),
      sign = true,
      signature: rawSignature,
    } = opts;
    const body = { token, requester };
    if (sign) {
      body.signature = rawSignature ?? await signCanonical(
        signer.privateKey, `desktop-bridge|${canonicalAs}|${token}|${timestamp}`,
      );
      body.timestamp = timestamp;
    }
    const res = await fetch(`${BASE}/aregoland-desktop/bridge-request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { res, json: await res.json().catch(() => null) };
  }

  // ── 1) PC-Wolke offline → mode:'offline', KEIN Server-Puffer ──────────────
  // 373: Der Server puffert nichts. Er meldet ehrlich offline und weckt den PC
  // inhaltsfrei; der Anfrager wiederholt selbst.
  const uploadToken = mintBridgeToken({ op: 'upload', owner: OWNER, requester: REQUESTER });
  {
    const { res, json } = await bridgeRequest(uploadToken);
    assertJsonContentType(res, 'bridge-request offline');
    assertEq(res.status, 200, 'bridge-request status (offline)');
    assertEq(json.ok, false, 'bridge-request ok=false (offline)');
    assertEq(json.mode, 'offline', 'bridge-request mode=offline');
    assertEq(json.error, 'desktop_offline', 'bridge-request error=desktop_offline');
    assertTrue(json.request_id === undefined, '373: kein request_id (kein Server-Puffer)');
    console.log('  ✓ PC offline → mode:offline, kein Server-Puffer');
  }

  // ── 2) PC verbindet → KEIN desktop_back_online-Replay in der Anfrager-Inbox
  // Der frühere Replay ging an `inbox:<requester_id>` — also die Inbox des
  // ANFRAGERS mithören, nicht die des PCs.
  const inboxWs = await openSocket();
  {
    const aTs = Date.now();
    const aSig = await signCanonical(requesterIdentity.privateKey, `${REQUESTER}auth${aTs}`);
    inboxWs.send(JSON.stringify({
      type: 'auth', deviceId: REQUESTER, publicKeyJwk: requesterIdentity.publicKeyJwk,
      signature: aSig, timestamp: aTs,
    }));
  }
  await new Promise((r) => setTimeout(r, 200));
  inboxWs.send(JSON.stringify({ type: 'join', roomId: `inbox:${REQUESTER}` }));
  await new Promise((r) => setTimeout(r, 150));
  const inboxMessages = [];
  inboxWs.on('message', (raw) => {
    try { inboxMessages.push(JSON.parse(raw.toString())); } catch {}
  });

  const tauri = new MockTauriDevice(ownerIdentity);
  await tauri.connect();
  await new Promise((r) => setTimeout(r, 250));

  assertTrue(!inboxMessages.find((m) => m.type === 'desktop_back_online'),
    '373: KEIN desktop_back_online in der Anfrager-Inbox (kein Puffer)');
  console.log('  ✓ PC reconnect → kein Replay (Server-Puffer ist raus)');

  // ── 3) PC online → mode:'live' + relay_url ────────────────────────────────
  let relayUrl;
  {
    const { res, json } = await bridgeRequest(uploadToken);
    assertEq(res.status, 200, 'bridge-request status (live)');
    assertEq(json.ok, true, 'bridge-request ok=true (live)');
    assertEq(json.mode, 'live', 'bridge-request mode=live');
    assertTrue(typeof json.relay_url === 'string' && json.relay_url.includes('/aregoland-desktop/relay/upload'),
      'relay_url hat upload-Pfad');
    relayUrl = json.relay_url;
    console.log('  ✓ PC online → mode:live + relay_url');
  }

  // ── 4) Upload: Bytes durch den Server zum PC — byte-identisch ─────────────
  // Test-Foto: 200 KB Pseudo-Bytes (deterministisch, byte-identisch zu prüfen).
  // BEWUSST über der Chunk-Größe (DESKTOP_CHUNK_SIZE = 64 KiB): nur mit mehreren
  // Chunks werden Reihenfolge (`seq`), base64-Grenzen und der Rückstau-Pfad
  // überhaupt durchlaufen. Bei 5 KB lief alles in einem einzigen Chunk.
  const photo = Buffer.alloc(200 * 1024);
  for (let i = 0; i < photo.length; i++) photo[i] = (i * 17 + 3) & 0xff;
  {
    const res = await fetch(`${BASE}${relayUrl}`, {
      method: 'PUT', headers: { 'Content-Type': MIME }, body: photo,
    });
    assertJsonContentType(res, 'relay/upload');
    assertEq(res.status, 200, 'relay/upload status');
    const json = await res.json();
    assertEq(json.ok, true, 'relay/upload ok');
    assertEq(json.bytes_written, photo.length, 'bytes_written == photo.length');

    const storedBuf = tauri.storage.get(STORAGE_KEY);
    assertTrue(!!storedBuf, 'PC-Wolke hat die Datei');
    assertEq(storedBuf.length, photo.length, 'PC-Wolke Länge');
    assertEq(storedBuf.compare(photo), 0, 'PC-Wolke byte-identisch');
    console.log('  ✓ Browser→Server-Relay→PC Upload byte-identisch');
  }

  // ── 5) Download: Bytes zurück durch den Server — byte-identisch ───────────
  {
    const token = mintBridgeToken({ op: 'download', owner: OWNER, requester: REQUESTER });
    const { res, json } = await bridgeRequest(token);
    assertEq(res.status, 200, 'bridge-request download status');
    assertEq(json.mode, 'live', 'download bridge-request mode=live');
    assertTrue(json.relay_url.includes('/aregoland-desktop/relay/download'), 'download relay path');

    const dl = await fetch(`${BASE}${json.relay_url}`);
    assertEq(dl.status, 200, 'relay/download status');
    // Der Antwort-Kopf trägt den MIME-Typ aus dem Token durch die ganze Kette
    // (Bridge-Token → Relay-Token → Antwort) und die Länge aus der PC-Meldung.
    assertEq(dl.headers.get('content-type'), MIME, 'download Content-Type aus dem Token');
    assertEq(dl.headers.get('content-length'), String(photo.length), 'download Content-Length');
    const got = Buffer.from(await dl.arrayBuffer());
    assertEq(got.length, photo.length, 'download Länge');
    assertEq(got.compare(photo), 0, 'download byte-identisch');
    console.log('  ✓ PC→Server-Relay→Browser Download byte-identisch');
  }

  // ── 6) Delete: Datei am PC entfernen ──────────────────────────────────────
  {
    const token = mintBridgeToken({ op: 'delete', owner: OWNER, requester: REQUESTER });
    const { res, json } = await bridgeRequest(token);
    assertEq(res.status, 200, 'bridge-request delete status');
    assertTrue(json.relay_url.includes('/aregoland-desktop/relay/delete'), 'delete relay path');

    const del = await fetch(`${BASE}${json.relay_url}`, { method: 'DELETE' });
    assertEq(del.status, 200, 'relay/delete status');
    assertEq((await del.json()).ok, true, 'relay/delete ok');
    assertTrue(!tauri.storage.has(STORAGE_KEY), 'Datei am PC entfernt');
    console.log('  ✓ Delete räumt die Datei am PC weg');
  }

  // ── 7) Negativ: Bridge-Request ohne Signatur → 401 ────────────────────────
  {
    const { res } = await bridgeRequest(uploadToken, { sign: false });
    assertEq(res.status, 401, 'bridge-request ohne Signatur → 401');
    console.log('  ✓ Negativ: keine Signatur → 401');
  }

  // ── 7b) Negativ: DAS Kernstück — die Signatur wird wirklich geprüft ───────
  // Ohne diese Prüfungen würde ein gestohlenes Bridge-Token ohne den privaten
  // Schlüssel eine relay_url bekommen. Drei Varianten:
  //   a) Signatur ist Müll               → 401
  //   b) der FALSCHE Schlüssel unterschreibt (der PC statt des Anfragers) → 401
  //   c) richtige Signatur, aber alter Zeitstempel (Replay)              → 401
  {
    const { res: garbage } = await bridgeRequest(uploadToken, {
      signature: Buffer.alloc(64, 9).toString('base64'),
    });
    assertEq(garbage.status, 401, 'Müll-Signatur → 401');

    const { res: wrongKey } = await bridgeRequest(uploadToken, { signer: ownerIdentity });
    assertEq(wrongKey.status, 401, 'Signatur mit fremdem Schlüssel → 401');

    const { res: stale } = await bridgeRequest(uploadToken, { timestamp: Date.now() - 5 * 60_000 });
    assertEq(stale.status, 401, 'alter Zeitstempel (Replay) → 401');
    console.log('  ✓ Negativ: Müll-/Fremdschlüssel-Signatur + Replay → 401');
  }

  // ── 8) Negativ: fremder Anfrager am Token eines anderen → 403 ─────────────
  // Das Token ist auf REQUESTER ausgestellt; ein anderer darf es nicht einlösen.
  {
    const { res, json } = await bridgeRequest(uploadToken, { requester: 'fremd-id' });
    assertEq(res.status, 403, 'fremder Requester → 403');
    assertEq(json.error, 'requester_mismatch', 'fremder Requester → requester_mismatch');
    console.log('  ✓ Negativ: Requester-Mismatch → 403');
  }

  // ── 9) Negativ: kaputtes / abgelaufenes Bridge-Token → 401 ────────────────
  {
    const { res } = await bridgeRequest('broken-token');
    assertEq(res.status, 401, 'kaputtes Token → 401');

    const expired = mintBridgeToken({ op: 'upload', owner: OWNER, requester: OWNER, ttlMs: -1000 });
    const { res: res2, json: json2 } = await bridgeRequest(expired);
    assertEq(res2.status, 401, 'abgelaufenes Token → 401');
    assertEq(json2.error, 'invalid_bridge_token', 'abgelaufenes Token → invalid_bridge_token');
    console.log('  ✓ Negativ: kaputtes + abgelaufenes Token → 401');
  }

  // ── 10) Negativ: Token mit falschem Geheimnis (gefälscht) → 401 ───────────
  // Belegt, dass die HMAC-Prüfung wirklich greift — sonst wäre der Relay offen.
  {
    const body = b64url(Buffer.from(JSON.stringify({
      scope: 'aregoland-desktop-bridge', op: 'upload', owner_id: OWNER,
      requester_id: OWNER, storage_key: STORAGE_KEY, mime_type: MIME,
      exp: Date.now() + 60_000,
    }), 'utf8'));
    const forgedSig = createHmac('sha256', Buffer.alloc(32, 7)).update(body).digest();
    const { res } = await bridgeRequest(`${body}.${b64url(forgedSig)}`);
    assertEq(res.status, 401, 'gefälschtes Token (fremdes Geheimnis) → 401');
    console.log('  ✓ Negativ: gefälschtes Token → 401');
  }

  // ── 11) Negativ: Relay-Endpunkte ohne Token → 401 ─────────────────────────
  {
    const up = await fetch(`${BASE}/aregoland-desktop/relay/upload`, { method: 'PUT', body: Buffer.from('x') });
    assertEq(up.status, 401, 'relay/upload ohne Token → 401');
    const down = await fetch(`${BASE}/aregoland-desktop/relay/download`);
    assertEq(down.status, 401, 'relay/download ohne Token → 401');
    const del = await fetch(`${BASE}/aregoland-desktop/relay/delete`, { method: 'DELETE' });
    assertEq(del.status, 401, 'relay/delete ohne Token → 401');
    console.log('  ✓ Negativ: Relay ohne Token → 401');
  }

  // ── 12) Negativ: Bridge-Token ist kein Relay-Token (Scope-Trennung) ───────
  // Die zwei Scopes existieren genau dafür: wer ein Bridge-Token hat, darf noch
  // lange nicht direkt am Relay Bytes schieben.
  {
    const res = await fetch(
      `${BASE}/aregoland-desktop/relay/upload?token=${encodeURIComponent(uploadToken)}`,
      { method: 'PUT', body: Buffer.from('x') },
    );
    assertEq(res.status, 401, 'Bridge-Token am Relay → 401 (Scope-Trennung)');
    console.log('  ✓ Negativ: Bridge-Token taugt nicht als Relay-Token');
  }

  // ── 13) Negativ: Relay-Token für upload am download-Endpunkt → 400 ────────
  {
    const { json } = await bridgeRequest(uploadToken);
    const token = new URL(json.relay_url, 'http://x').searchParams.get('token');
    const res = await fetch(`${BASE}/aregoland-desktop/relay/download?token=${encodeURIComponent(token)}`);
    assertEq(res.status, 400, 'upload-Relay-Token am download-Endpunkt → 400');
    assertEq((await res.json()).error, 'op_mismatch', 'op_mismatch gemeldet');
    console.log('  ✓ Negativ: Relay-Token gilt nur für seine eigene Aktion');
  }

  // ── 14) PC-Disconnect: Relay läuft ins Leere, Folge-Anfrage wieder offline
  // Noch mit online-PC eine relay_url holen, dann den PC trennen — das gültige
  // Relay-Token darf danach keine Bytes mehr durchreichen, sondern muss ehrlich
  // 503 melden (kein Puffern, kein stilles Verschlucken).
  const staleRelay = (await bridgeRequest(uploadToken)).json.relay_url;
  tauri.disconnect();
  await new Promise((r) => setTimeout(r, 200));
  {
    const res = await fetch(`${BASE}${staleRelay}`, {
      method: 'PUT', headers: { 'Content-Type': MIME }, body: Buffer.from('x'),
    });
    assertEq(res.status, 503, 'relay/upload bei offline-PC → 503');
    assertEq((await res.json()).error, 'desktop_offline', 'relay meldet desktop_offline');

    const { res: br, json } = await bridgeRequest(uploadToken);
    assertEq(br.status, 200, 'bridge-request nach disconnect status');
    assertEq(json.mode, 'offline', 'nach disconnect mode=offline');
    assertTrue(json.request_id === undefined, 'nach disconnect kein request_id');
    console.log('  ✓ PC-Disconnect → Relay 503, Folge-Anfrage wieder offline');
  }

  try { inboxWs.close(); } catch {}

  // Untergrenze statt fester Zahl: fällt ein ganzer Block still weg (früher
  // `return`, Block auskommentiert), wäre der Lauf sonst grün mit weniger
  // Prüfungen. Neue Checks dürfen dazukommen, ohne dass hier nachgezogen wird.
  const MIN_CHECKS = 52;
  assertTrue(checks >= MIN_CHECKS, `mindestens ${MIN_CHECKS} Checks gelaufen (waren ${checks})`);
}

let failed = false;
try {
  await run();
  console.log(`\nAlle Checks erfolgreich (${checks} Checks).`);
} catch (err) {
  failed = true;
  console.error('\nFAIL:', err.message);
  console.error(err.stack);
  if (childOutput.length) {
    process.stderr.write('--- server output ---\n');
    for (const [k, v] of childOutput) process.stderr.write(`[${k}] ${v}`);
  }
} finally {
  try { for (const s of sockets) s.close(); } catch {}
  try { child.kill('SIGTERM'); } catch {}
  await new Promise((r) => setTimeout(r, 200));
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
