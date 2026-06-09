// Smoke-Test für Aufgabe 1227c — Aregoland-Desktop Cross-Device-Pfad.
//
// Aufbau (eine Aregoland-ID, zwei „Geräte"):
//
//   Tauri-Gerät: WebSocket-Auth mit `client_type: 'aregoland-desktop'`.
//                Spielt die PC-Wolke. Lokales Mini-Storage = Map<string,Buffer>.
//                Reagiert auf `desktop_relay_*`-Nachrichten:
//                  upload_open → ack, sammelt Chunks → speichert Buffer
//                  download_open → ack mit total_bytes, sendet Chunks
//                  delete → entfernt Eintrag
//
//   Browser-Gerät: kein WebSocket (Browser-only). Holt upload-url für einen
//                aregoland-desktop-Top-Ordner, sieht `desktop_bridge_token`,
//                ruft `/aregoland-desktop/bridge-request`, lädt Bytes per
//                Relay-URL hoch, später Download genauso.
//
// Drei Szenarien:
//   1) Live-Pfad: Tauri online, Browser-Upload + -Download byte-identisch.
//   2) Offline-Pfad: Tauri WS geschlossen, Browser-Upload → mode:'offline'.
//      373: KEIN Server-Puffer mehr — die Antwort trägt kein `request_id`.
//   3) Reconnect: Tauri verbindet wieder. 373: KEIN `desktop_back_online`-
//      Replay mehr — die Anfrager-Inbox bleibt still, der Anfrager wiederholt
//      selbst (hier: erneuter Bridge-Request → mode:'live').
//
// Lauf: `node signaling-server/desktop-cross-device.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from 'ws';
import { online } from './test-child-identity.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = '/tmp/aregoland-desktop-cross-device-smoke.db';
const TEST_PORT = '33758';
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}`;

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
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});

const childOutput = [];
child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
child.on('exit', (code) => {
  if (code !== null && code !== 0) {
    process.stderr.write(`\nserver subprocess exited unexpectedly (code=${code})\n`);
    for (const [k, v] of childOutput) process.stderr.write(`[${k}] ${v}`);
  }
});

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server did not become ready in time');
}

function assertEq(actual, expected, label) {
  if (actual !== expected) {
    throw new Error(`assertion failed: ${label} — expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}
function assertTrue(cond, label) {
  if (!cond) throw new Error(`assertion failed: ${label}`);
}
function assertJsonContentType(res, label) {
  const ct = res.headers.get('content-type') || '';
  if (!ct.includes('application/json')) {
    throw new Error(`assertion failed: ${label} — expected application/json, got "${ct}"`);
  }
}

// Spiegelt server.js deriveDeviceIdFromJwk — die ID ist der Fingerabdruck des
// Public-Keys, damit der selbst-zertifizierende WS-Auth-Pfad (Aufgabe 283/288)
// greift und der Schlüssel im user_directory landet (Voraussetzung für die
// verifyEcdsaSignature-Prüfung der Bridge-/Cloud-Anfragen).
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
    this.ws = new WebSocket(WS_URL);
    await new Promise((r) => this.ws.once('open', r));
    const ts = Date.now();
    const signature = await signCanonical(this.identity.privateKey, `${this.deviceId}auth${ts}`);
    this.ws.send(JSON.stringify({
      type: 'auth',
      deviceId: this.deviceId,
      publicKeyJwk: this.publicKeyJwk,
      signature,
      timestamp: ts,
      client_type: 'aregoland-desktop',
    }));
    this.ws.on('message', (raw) => this._onMessage(raw.toString()));
    await new Promise((r) => setTimeout(r, 200));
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
// HTTP-Anfrage (hier auch den Bridge-Request) gegen den LIVE im WS-Login
// bewiesenen, nur im Arbeitsspeicher an die offene Verbindung gebundenen
// Identitäts-Schlüssel (onlineIdentityKeys). Der erste Bridge-Request läuft, bevor
// das Tauri-Gerät/der Inbox-WS verbunden ist — daher muss OWNER über eine eigene
// offene WS-Verbindung online sein. `online()` erwartet die {id,jwk,priv}-Form.
const sockets = [];
async function bringOnline(id) {
  sockets.push(await online(TEST_PORT, {
    id: id.deviceId, jwk: id.publicKeyJwk, priv: id.privateKey,
  }));
}

async function run() {
  await waitForReady();

  const ownerIdentity = await generateIdentity();
  const OWNER = ownerIdentity.deviceId;
  await bringOnline(ownerIdentity);

  // ── 1) Top-Ordner mit aregoland-desktop-Chain ───────────────────────────
  let ts = Date.now();
  let canonical = `cloud-folder-create|${OWNER}|PCFotos||${ts}`;
  let sig = await signCanonical(ownerIdentity.privateKey, canonical);
  let res = await fetch(`${BASE}/user-cloud-folder`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({ owner: OWNER, name: 'PCFotos', signature: sig, timestamp: ts }),
  });
  assertEq(res.status, 200, 'POST folder');
  const top = (await res.json()).folder;
  console.log('  ✓ Top-Ordner angelegt');

  ts = Date.now();
  canonical = `cloud-folder-providers|${top.id}|${OWNER}|aregoland-desktop|${ts}`;
  sig = await signCanonical(ownerIdentity.privateKey, canonical);
  res = await fetch(`${BASE}/user-cloud-folder/${top.id}/providers`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({
      owner: OWNER,
      providers: [{ provider: 'aregoland-desktop', config: {} }],
      signature: sig, timestamp: ts,
    }),
  });
  assertEq(res.status, 200, 'PUT chain aregoland-desktop');
  console.log('  ✓ Chain auf aregoland-desktop gesetzt');

  // ── 2) Browser fordert upload-url an, bekommt tauri-bridge: + desktop_bridge_token
  ts = Date.now();
  canonical = `cloud-file-upload-url|${OWNER}|${top.id}|${ts}`;
  sig = await signCanonical(ownerIdentity.privateKey, canonical);
  res = await fetch(`${BASE}/user-cloud-file/upload-url`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({
      owner: OWNER, folder_id: top.id,
      mime_type: 'image/jpeg',
      signature: sig, timestamp: ts,
    }),
  });
  assertEq(res.status, 200, 'upload-url status');
  const uploadBody = await res.json();
  const cand = uploadBody.candidates[0];
  assertEq(cand.provider, 'aregoland-desktop', 'Provider aregoland-desktop');
  assertTrue(cand.upload_url.startsWith('tauri-bridge:'), 'upload_url tauri-bridge-Marker');
  assertTrue(typeof cand.desktop_bridge_token === 'string' && cand.desktop_bridge_token.length > 0,
    '1227c: candidate enthält desktop_bridge_token');
  const bridgeToken = cand.desktop_bridge_token;
  console.log('  ✓ upload-url-Antwort enthält desktop_bridge_token');

  // ── 3) Tauri-Gerät noch nicht verbunden → Bridge-Request → mode:'offline'
  // 373: KEIN Server-Puffer mehr — sofort ehrliche Offline-Meldung, kein
  // request_id, der Server pufft nichts.
  {
    const requester = OWNER;
    const tsq = Date.now();
    const sigq = await signCanonical(ownerIdentity.privateKey,
      `desktop-bridge|${requester}|${bridgeToken}|${tsq}`);
    res = await fetch(`${BASE}/aregoland-desktop/bridge-request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token: bridgeToken, requester, signature: sigq, timestamp: tsq,
      }),
    });
    assertJsonContentType(res, 'bridge-request offline');
    assertEq(res.status, 200, 'bridge-request status (offline)');
    const body = await res.json();
    assertEq(body.ok, false, 'bridge-request ok=false (offline)');
    assertEq(body.mode, 'offline', 'bridge-request mode=offline');
    assertEq(body.error, 'desktop_offline', 'bridge-request error=desktop_offline');
    assertTrue(body.request_id === undefined, '373: kein request_id (kein Server-Puffer)');
    console.log('  ✓ Tauri offline → mode:offline, kein Server-Puffer');
  }

  // ── 4) Tauri-Gerät verbindet wieder. 373: KEIN desktop_back_online-Replay.
  // Wir hängen einen Inbox-WS für OWNER an und prüfen, dass der Reconnect
  // GENAU NICHTS in die Anfrager-Inbox spielt (kein Server-Puffer).
  const inboxWs = new WebSocket(WS_URL);
  await new Promise((r) => inboxWs.once('open', r));
  {
    const aTs = Date.now();
    const aSig = await signCanonical(ownerIdentity.privateKey, `${OWNER}auth${aTs}`);
    inboxWs.send(JSON.stringify({
      type: 'auth', deviceId: OWNER, publicKeyJwk: ownerIdentity.publicKeyJwk,
      signature: aSig, timestamp: aTs,
    }));
  }
  await new Promise((r) => setTimeout(r, 200));
  inboxWs.send(JSON.stringify({ type: 'join', roomId: `inbox:${OWNER}` }));
  await new Promise((r) => setTimeout(r, 150));
  const inboxMessages = [];
  inboxWs.on('message', (raw) => {
    try { inboxMessages.push(JSON.parse(raw.toString())); } catch {}
  });

  const tauri = new MockTauriDevice(ownerIdentity);
  await tauri.connect();
  await new Promise((r) => setTimeout(r, 250));

  const backOnline = inboxMessages.find(m => m.type === 'desktop_back_online');
  assertTrue(!backOnline, '373: KEIN desktop_back_online im Anfrager-Inbox (kein Puffer)');
  console.log('  ✓ Tauri reconnect → kein Replay (Server-Puffer ist raus)');

  // ── 5) Bridge-Request erneut → mode:'live' + relay_url
  let relayUrl;
  {
    const tsq = Date.now();
    const sigq = await signCanonical(ownerIdentity.privateKey,
      `desktop-bridge|${OWNER}|${bridgeToken}|${tsq}`);
    res = await fetch(`${BASE}/aregoland-desktop/bridge-request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: bridgeToken, requester: OWNER, signature: sigq, timestamp: tsq }),
    });
    assertEq(res.status, 200, 'bridge-request status (live)');
    const body = await res.json();
    assertEq(body.ok, true, 'bridge-request ok=true (live)');
    assertEq(body.mode, 'live', 'bridge-request mode=live');
    assertTrue(typeof body.relay_url === 'string' && body.relay_url.includes('/aregoland-desktop/relay/upload'),
      'relay_url hat upload-Pfad');
    relayUrl = body.relay_url;
    console.log('  ✓ Tauri online → mode:live + relay_url');
  }

  // ── 6) Browser-Upload: PUT Bytes an relay_url → live durch WS pipen
  // Test-Foto: 5 KB Pseudo-Bytes (deterministisch, byte-identisch zu prüfen).
  const photo = Buffer.alloc(5 * 1024);
  for (let i = 0; i < photo.length; i++) photo[i] = (i * 17 + 3) & 0xff;
  res = await fetch(`${BASE}${relayUrl}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'image/jpeg' },
    body: photo,
  });
  assertJsonContentType(res, 'relay/upload');
  assertEq(res.status, 200, 'relay/upload status');
  const uploadResult = await res.json();
  assertEq(uploadResult.ok, true, 'relay/upload ok');
  assertEq(uploadResult.bytes_written, photo.length, 'bytes_written == photo.length');

  // Tauri-Storage prüfen: gleiche Bytes
  const storedBuf = tauri.storage.get(cand.storage_key);
  assertTrue(!!storedBuf, 'Tauri-Storage hat Datei');
  assertEq(storedBuf.length, photo.length, 'Tauri-Storage Länge');
  assertEq(storedBuf.compare(photo), 0, 'Tauri-Storage byte-identisch');
  console.log('  ✓ Browser→Server-Relay→Tauri Upload byte-identisch');

  // ── 7) Commit der Datei
  ts = Date.now();
  canonical = `cloud-file-commit|${OWNER}|${uploadBody.file_id}|${top.id}|${cand.storage_key}|aregoland-desktop||${ts}`;
  sig = await signCanonical(ownerIdentity.privateKey, canonical);
  res = await fetch(`${BASE}/user-cloud-file/commit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({
      owner: OWNER, file_id: uploadBody.file_id, folder_id: top.id,
      name: 'sonnenuntergang.jpg', mime_type: 'image/jpeg',
      size_bytes: photo.length, storage_provider: 'aregoland-desktop',
      storage_key: cand.storage_key, signature: sig, timestamp: ts,
    }),
  });
  assertEq(res.status, 200, 'commit status');
  console.log('  ✓ Commit erfolgreich');

  // ── 8) Browser-Download via Relay → byte-identisch
  res = await fetch(`${BASE}/user-cloud-file/download-url?file_id=${encodeURIComponent(uploadBody.file_id)}`,
    { headers: { 'x-aregoland-id': OWNER } });
  assertEq(res.status, 200, 'download-url status');
  const downBody = await res.json();
  assertTrue(downBody.download_url.startsWith('tauri-bridge:'), 'download_url tauri-bridge-Marker');
  assertTrue(typeof downBody.desktop_bridge_token === 'string', '1227c: download-url enthält desktop_bridge_token');
  const downBridgeToken = downBody.desktop_bridge_token;

  // Bridge-Request für download
  {
    const tsq = Date.now();
    const sigq = await signCanonical(ownerIdentity.privateKey,
      `desktop-bridge|${OWNER}|${downBridgeToken}|${tsq}`);
    res = await fetch(`${BASE}/aregoland-desktop/bridge-request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: downBridgeToken, requester: OWNER, signature: sigq, timestamp: tsq }),
    });
    assertEq(res.status, 200, 'bridge-request download status');
    const body = await res.json();
    assertEq(body.mode, 'live', 'download bridge-request mode=live');
    const downloadRelay = body.relay_url;
    assertTrue(downloadRelay.includes('/aregoland-desktop/relay/download'), 'download relay path');

    // Bytes über Relay ziehen
    res = await fetch(`${BASE}${downloadRelay}`);
    assertEq(res.status, 200, 'relay/download status');
    const got = Buffer.from(await res.arrayBuffer());
    assertEq(got.length, photo.length, 'download Länge');
    assertEq(got.compare(photo), 0, 'download byte-identisch');
    console.log('  ✓ Browser-Download via Relay byte-identisch');
  }

  // ── 9) Negativ: Bridge-Request ohne Signatur → 401
  {
    res = await fetch(`${BASE}/aregoland-desktop/bridge-request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: bridgeToken, requester: OWNER }),
    });
    assertEq(res.status, 401, 'bridge-request ohne Sig → 401');
    console.log('  ✓ Negativ: kein Signatur-Pfad → 401');
  }

  // ── 10) Negativ: Bridge-Request mit fremdem Requester → 403
  {
    const tsq = Date.now();
    const sigq = await signCanonical(ownerIdentity.privateKey,
      `desktop-bridge|fremd-id|${bridgeToken}|${tsq}`);
    res = await fetch(`${BASE}/aregoland-desktop/bridge-request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: bridgeToken, requester: 'fremd-id', signature: sigq, timestamp: tsq }),
    });
    assertEq(res.status, 403, 'bridge-request mit fremdem Requester → 403');
    console.log('  ✓ Negativ: Requester-Mismatch → 403');
  }

  // ── 11) Negativ: Bridge-Request mit kaputtem Token → 401
  {
    const tsq = Date.now();
    const sigq = await signCanonical(ownerIdentity.privateKey,
      `desktop-bridge|${OWNER}|broken-token|${tsq}`);
    res = await fetch(`${BASE}/aregoland-desktop/bridge-request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'broken-token', requester: OWNER, signature: sigq, timestamp: tsq }),
    });
    assertEq(res.status, 401, 'bridge-request mit kaputtem Token → 401');
    console.log('  ✓ Negativ: invalider Token → 401');
  }

  // ── 12) Negativ: Relay-URL ohne Token → 401
  {
    res = await fetch(`${BASE}/aregoland-desktop/relay/upload`, {
      method: 'PUT', body: Buffer.from('x'),
    });
    assertEq(res.status, 401, 'relay/upload ohne Token → 401');
    console.log('  ✓ Negativ: relay/upload ohne Token → 401');
  }

  // ── 13) Disconnect Tauri, neue Bridge-Request → offline; Datei-Download
  // jetzt scheitert mit desktop_offline (zweite Bridge-Request, Token immer
  // noch frisch — Server nimmt einfach den neuen Status auf, ohne zu puffern).
  tauri.disconnect();
  await new Promise((r) => setTimeout(r, 200));
  {
    const tsq = Date.now();
    const sigq = await signCanonical(ownerIdentity.privateKey,
      `desktop-bridge|${OWNER}|${downBridgeToken}|${tsq}`);
    res = await fetch(`${BASE}/aregoland-desktop/bridge-request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: downBridgeToken, requester: OWNER, signature: sigq, timestamp: tsq }),
    });
    assertEq(res.status, 200, 'bridge-request nach disconnect status');
    const body = await res.json();
    assertEq(body.mode, 'offline', 'nach disconnect mode=offline');
    console.log('  ✓ Tauri-Disconnect → Folge-Bridge-Request wieder offline');
  }

  try { inboxWs.close(); } catch {}
}

let failed = false;
try {
  await run();
  console.log('\nAlle Checks erfolgreich.');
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
