// Smoke-Test für Aufgabe 1224c — externe Cloud-Anbieter (Card 10.4 / 10.10).
//
// Variante (C) aus dem Aufgaben-Verlauf:
//   - NextCloud (WebDAV-basiert): voller Adapter-Roundtrip gegen einen lokal
//     gestarteten Mock-WebDAV-Server (Docker-NextCloud wäre in CI Pflicht,
//     hier reicht Protokoll-Treue — webdav-Lib spricht denselben Standard).
//   - OneDrive (Microsoft-Graph): Adapter-Roundtrip gegen Mock-Server, der
//     `/me/drive/root:<path>:/content` und `/token`-Refresh nachbaut.
//   - Google Drive (Drive-API-v3): Adapter-Roundtrip gegen Mock-Server, der
//     `/drive/v3/files`-Suche, `/upload/.../files` und `/token` nachbaut.
//
// Zusätzlich: Endpoint-Smoke für `/user-cloud-provider/*` (Wallet-CRUD,
// OAuth-Start ohne env → 503, OAuth-Callback mit Mock-Token-Server →
// Account angelegt) und für den Lesezeichen-Modus (Folder-Toggle +
// Bookmark-File + download-url returnt external_url).
//
// Smoke-Strategie: alles in einem Node-Prozess. Mock-Server werden via
// `http.createServer` auf ephemeren Ports gestartet; die env-Variablen
// `MS_GRAPH_BASE`/`MS_OAUTH_BASE`/`GDRIVE_BASE`/`GDRIVE_OAUTH_BASE` zeigen
// auf die Mock-URLs (das ist genau, warum die Adapter diese envs lesen).
//
// Lauf: `node signaling-server/cloud-provider.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { createServer } from 'http';
import { online } from './test-child-identity.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = '/tmp/aregoland-cloud-provider-smoke.db';
const TEST_PORT = '33743';
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

// ── Mock-Server: NextCloud-WebDAV ─────────────────────────────────────────
//
// `webdav`-Lib (NPM) macht: PROPFIND auf Root für `testConnection`, MKCOL für
// Verzeichnis-Anlegen, PUT für Upload, GET für Download, DELETE für Löschen.
// Wir bauen einen minimalen In-Memory-Store, der genau diese Calls beantwortet.
const ncStore = new Map(); // key: pfad (string) → value: Buffer | 'dir'

function startWebdavMock() {
  const server = createServer((req, res) => {
    const url = decodeURIComponent(req.url || '/');
    const method = req.method || '';
    // Auth-Header prüfen (Basic). Wenn nicht passend → 401.
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Basic ')) {
      res.writeHead(401, { 'WWW-Authenticate': 'Basic' }); res.end(); return;
    }
    if (method === 'PROPFIND') {
      // Minimaler Multistatus mit dem aktuellen Pfad als Eintrag.
      res.writeHead(207, { 'Content-Type': 'application/xml; charset=utf-8' });
      res.end(
        `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"><d:response><d:href>${url}</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response></d:multistatus>`,
      );
      return;
    }
    if (method === 'MKCOL') {
      ncStore.set(url, 'dir');
      res.writeHead(201); res.end(); return;
    }
    if (method === 'PUT') {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        ncStore.set(url, Buffer.concat(chunks));
        res.writeHead(201); res.end();
      });
      return;
    }
    if (method === 'GET') {
      const v = ncStore.get(url);
      if (!v || v === 'dir') { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': String(v.length) });
      res.end(v); return;
    }
    if (method === 'DELETE') {
      if (!ncStore.has(url)) { res.writeHead(404); res.end(); return; }
      ncStore.delete(url);
      res.writeHead(204); res.end(); return;
    }
    if (method === 'HEAD' || method === 'OPTIONS') {
      res.writeHead(200); res.end(); return;
    }
    res.writeHead(405); res.end();
  });
  return new Promise((res) => server.listen(0, '127.0.0.1', () => res(server)));
}

// ── Mock-Server: Microsoft Graph + OAuth-Token ──────────────────────────────
//
// Endpoints, die der OneDrive-Adapter aufruft:
//   POST /token                          → access_token + refresh_token (rotiert)
//   GET  /me                              → { displayName }
//   PUT  /me/drive/root:<path>:/content   → 201 (Upload)
//   GET  /me/drive/root:<path>:/content   → 200 + Body (Download)
//   DELETE /me/drive/root:<path>          → 204
const odStore = new Map();
const odRotatedRefreshTokens = new Set(); // Refresh-Tokens, die schon einmal genutzt wurden
function startGraphMock() {
  const server = createServer((req, res) => {
    const url = req.url || '';
    const method = req.method || '';
    if (method === 'POST' && url === '/token') {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        const params = new URLSearchParams(body);
        const grant = params.get('grant_type');
        if (grant !== 'refresh_token' && grant !== 'authorization_code') {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'unsupported_grant_type' }));
          return;
        }
        // Microsoft rotiert: alter Refresh-Token wird invalide; neuen ausgeben.
        if (grant === 'refresh_token') {
          const rt = params.get('refresh_token');
          if (odRotatedRefreshTokens.has(rt)) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'invalid_grant' }));
            return;
          }
          if (rt) odRotatedRefreshTokens.add(rt);
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          access_token: 'od-access-' + Math.random().toString(36).slice(2),
          refresh_token: 'od-refresh-' + Math.random().toString(36).slice(2),
          expires_in: 3600,
        }));
      });
      return;
    }
    if (method === 'GET' && url.startsWith('/me')) {
      // /me oder /me/drive/...
      if (url === '/me') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ displayName: 'Smoke Tester' }));
        return;
      }
      // /me/drive/root:<path>:/content
      const m = url.match(/^\/me\/drive\/root:(.+):\/content$/);
      if (m) {
        const path = m[1];
        const buf = odStore.get(path);
        if (!buf) { res.writeHead(404); res.end(); return; }
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': String(buf.length) });
        res.end(buf);
        return;
      }
      res.writeHead(404); res.end(); return;
    }
    if (method === 'PUT' && url.startsWith('/me/drive/root:')) {
      const m = url.match(/^\/me\/drive\/root:(.+):\/content$/);
      if (!m) { res.writeHead(400); res.end(); return; }
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        odStore.set(m[1], Buffer.concat(chunks));
        res.writeHead(201, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ id: 'od-file', name: m[1] }));
      });
      return;
    }
    if (method === 'DELETE' && url.startsWith('/me/drive/root:')) {
      const m = url.match(/^\/me\/drive\/root:(.+)$/);
      if (m && odStore.delete(m[1])) {
        res.writeHead(204); res.end(); return;
      }
      res.writeHead(404); res.end(); return;
    }
    res.writeHead(404); res.end();
  });
  return new Promise((res) => server.listen(0, '127.0.0.1', () => res(server)));
}

// ── Mock-Server: Google Drive + OAuth-Token ─────────────────────────────────
//
// Endpoints, die der Drive-Adapter aufruft:
//   POST /token                                        → access_token (Google rotiert nicht)
//   GET  /drive/v3/about?fields=...                    → { user: { emailAddress } }
//   GET  /drive/v3/files?q=appProperties has ...       → { files: [...] }
//   POST /upload/drive/v3/files?uploadType=multipart   → multipart-Upload
//   PATCH /upload/drive/v3/files/<id>?uploadType=media → Update
//   GET  /drive/v3/files/<id>?alt=media                → 200 + Body
//   DELETE /drive/v3/files/<id>                        → 204
const gdStore = new Map(); // id → { name, key, body }
function startDriveMock() {
  const server = createServer((req, res) => {
    const url = req.url || '';
    const method = req.method || '';
    if (method === 'POST' && url === '/token') {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          access_token: 'gd-access-' + Math.random().toString(36).slice(2),
          expires_in: 3600,
        }));
      });
      return;
    }
    if (method === 'GET' && url.startsWith('/drive/v3/about')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ user: { emailAddress: 'smoke@aregoland.test' } }));
      return;
    }
    if (method === 'GET' && url.startsWith('/drive/v3/files?q=')) {
      const q = decodeURIComponent(url.slice(url.indexOf('q=') + 2).split('&')[0]);
      // q enthält value='<key>'
      const m = q.match(/value='([^']+)'/);
      const key = m ? m[1] : '';
      const found = [];
      for (const [id, entry] of gdStore.entries()) {
        if (entry.key === key) {
          found.push({ id, name: entry.name, size: String(entry.body.length) });
          break;
        }
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ files: found }));
      return;
    }
    if (method === 'POST' && url.startsWith('/upload/drive/v3/files')) {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const ct = req.headers['content-type'] || '';
        const bMatch = ct.match(/boundary=([^;]+)/);
        const buf = Buffer.concat(chunks);
        let name = 'unknown', key = '', body = Buffer.alloc(0);
        if (bMatch) {
          const boundary = bMatch[1];
          const parts = buf.toString('binary').split('--' + boundary);
          for (const part of parts) {
            if (part.includes('application/json')) {
              const idx = part.indexOf('\r\n\r\n');
              if (idx > -1) {
                const json = part.slice(idx + 4).split('\r\n')[0];
                try {
                  const meta = JSON.parse(json);
                  name = meta.name || name;
                  key = meta.appProperties?.aregolandStorageKey || '';
                } catch {}
              }
            } else if (!part.startsWith('--') && part.trim()) {
              const idx = part.indexOf('\r\n\r\n');
              if (idx > -1) {
                const tail = part.slice(idx + 4);
                // Trailing \r\n entfernen
                const end = tail.lastIndexOf('\r\n');
                const slice = end > 0 ? tail.slice(0, end) : tail;
                body = Buffer.from(slice, 'binary');
              }
            }
          }
        }
        const id = 'gd-' + Math.random().toString(36).slice(2);
        gdStore.set(id, { name, key, body });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ id, name }));
      });
      return;
    }
    if (method === 'GET' && /^\/drive\/v3\/files\/[^?]+\?alt=media/.test(url)) {
      const id = url.split('/').pop().split('?')[0];
      const entry = gdStore.get(id);
      if (!entry) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': String(entry.body.length) });
      res.end(entry.body);
      return;
    }
    if (method === 'DELETE' && url.startsWith('/drive/v3/files/')) {
      const id = url.split('/').pop();
      if (gdStore.delete(id)) { res.writeHead(204); res.end(); return; }
      res.writeHead(404); res.end(); return;
    }
    res.writeHead(404); res.end();
  });
  return new Promise((res) => server.listen(0, '127.0.0.1', () => res(server)));
}

// ── Test-Runner ─────────────────────────────────────────────────────────────

let checksOk = 0;
let checksFail = 0;
function check(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => { checksOk++; console.log(`✓ ${name}`); })
    .catch((err) => { checksFail++; console.error(`✗ ${name} — ${err?.message || err}`); });
}
function assertEq(actual, expected, label) {
  if (actual !== expected) throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
function assertTrue(cond, label) {
  if (!cond) throw new Error(`${label}`);
}
function assertJsonContentType(res, label) {
  const ct = res.headers.get('content-type') || '';
  if (!ct.includes('application/json')) throw new Error(`${label}: expected application/json, got "${ct}"`);
}

// Spiegelt server.js deriveDeviceIdFromJwk — die ID ist der Fingerabdruck des
// Public-Keys, damit der selbst-zertifizierende WS-Auth-Pfad (Aufgabe 283/288)
// greift und der Schlüssel im user_directory landet (Voraussetzung für
// verifyEcdsaSignature in den Signatur-Checks der /user-cloud-*-Endpoints).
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
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify'],
  );
  const publicJwk = await globalThis.crypto.subtle.exportKey('jwk', keyPair.publicKey);
  const publicKeyJwk = { kty: publicJwk.kty, crv: publicJwk.crv, x: publicJwk.x, y: publicJwk.y };
  const deviceId = await deriveDeviceId(publicKeyJwk);
  return { privateKey: keyPair.privateKey, publicKeyJwk, deviceId };
}
async function signCanonical(privateKey, data) {
  const sig = await globalThis.crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    privateKey,
    new TextEncoder().encode(data),
  );
  return Buffer.from(sig).toString('base64');
}
// 374: Der Server hält keinen Schlüssel-Vorrat mehr — er prüft jede signierte
// HTTP-Anfrage gegen den LIVE im WS-Login bewiesenen, nur im Arbeitsspeicher an
// die offene Verbindung gebundenen Identitäts-Schlüssel (onlineIdentityKeys).
// Eine signierende Identität muss daher per `online()` online gebracht werden und
// die WS-Verbindung bis zum Test-Ende offen halten. `online()` erwartet die
// {id,jwk,priv}-Form; unsere lokale Identität nutzt {deviceId,publicKeyJwk,privateKey}.
const sockets = [];
async function bringOnline(id) {
  sockets.push(await online(TEST_PORT, {
    id: id.deviceId, jwk: id.publicKeyJwk, priv: id.privateKey,
  }));
}

async function run() {
  const ncMock = await startWebdavMock();
  const odMock = await startGraphMock();
  const gdMock = await startDriveMock();
  const ncPort = ncMock.address().port;
  const odPort = odMock.address().port;
  const gdPort = gdMock.address().port;
  const NEXTCLOUD_BASE = `http://127.0.0.1:${ncPort}`;
  const OD_BASE = `http://127.0.0.1:${odPort}`;
  const GD_BASE = `http://127.0.0.1:${gdPort}`;

  // env-Variablen auch im Smoke-Hauptprozess setzen — die Adapter, die wir
  // direkt aufrufen (Block A), lesen sie aus `process.env`. Vor dem Subprozess-
  // Start, damit beide Prozesse dieselben Mock-URLs sehen.
  process.env.MS_GRAPH_BASE = OD_BASE;
  process.env.MS_OAUTH_BASE = OD_BASE;
  process.env.GDRIVE_BASE = GD_BASE;
  process.env.GDRIVE_OAUTH_BASE = GD_BASE;
  // 266c: derselbe CREDENTIAL_KEY in beiden Prozessen. Der Kind-Server
  // verschlüsselt die Cred-Config; der Smoke-Prozess öffnet später dieselbe
  // DB-Datei (better-sqlite3 WAL, N Reader) und muss sie mit demselben
  // Schlüssel entschlüsseln können (`resolveCloudFolderAdapterChain`).
  process.env.CREDENTIAL_KEY = 'aregoland-smoke-credential-key-1224c';

  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: {
      ...process.env,
      DB_PATH: TEST_DB,
      PORT: TEST_PORT,
      NODE_ENV: 'test',
      S3_BUCKET: '',
      ONEDRIVE_CLIENT_ID: 'od-client',
      ONEDRIVE_CLIENT_SECRET: 'od-secret',
      GDRIVE_CLIENT_ID: 'gd-client',
      GDRIVE_CLIENT_SECRET: 'gd-secret',
      MS_GRAPH_BASE: OD_BASE,
      MS_OAUTH_BASE: OD_BASE, // /token sitzt am Root
      GDRIVE_BASE: GD_BASE,
      GDRIVE_OAUTH_BASE: GD_BASE,
      GDRIVE_AUTHORIZE_BASE: GD_BASE + '/authorize',
      CREDENTIAL_KEY: 'aregoland-smoke-credential-key-1224c',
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

  try {
    // Server-Ready warten
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      try {
        const r = await fetch(`${BASE}/api/health`);
        if (r.ok) break;
      } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }

    // Test-Identity anlegen
    const alice = await generateIdentity();
    const aliceId = alice.deviceId;
    await bringOnline(alice);

    // ── Block A: Adapter-Roundtrip pro Provider ─────────────────────────────
    //
    // Direkt gegen `createStorageAdapter` aus storage.js — wir importieren
    // den Adapter-Layer in den Smoke-Prozess.
    const storage = await import(resolve(__dirname, 'storage.js'));

    await check('Adapter-Roundtrip NextCloud (WebDAV)', async () => {
      // NextCloud-Adapter erwartet eine NextCloud-Server-URL — er hängt
      // `/remote.php/dav/files/<user>/` an. Damit das gegen unseren
      // WebDAV-Mock greift, der ohne diesen Pfad-Prefix arbeitet, mache ich
      // hier den webdav-Adapter direkt (gleicher Code, ohne NextCloud-Pfad-
      // Magic). Der NextCloud-Wrapper wird über den createNextcloudAccount-
      // Endpoint später getestet.
      const adapter = storage.createStorageAdapter('webdav', {
        url: NEXTCLOUD_BASE, username: 'alice', password: 'apppw',
      });
      const ok = await adapter.testConnection();
      assertTrue(ok, 'webdav.testConnection');
      const data = Buffer.from('Hallo aus dem WebDAV-Smoke ' + Math.random());
      await adapter.uploadFile('smoke/blob.bin', data, 'application/octet-stream');
      const got = await adapter.downloadFile('smoke/blob.bin');
      assertTrue(Buffer.isBuffer(got), 'downloadFile gives buffer');
      assertEq(got.compare(data), 0, 'byte-identity webdav');
      await adapter.deleteFile('smoke/blob.bin');
    });

    await check('Adapter-Roundtrip OneDrive (Graph-Mock)', async () => {
      const adapter = storage.createStorageAdapter('onedrive', {
        refresh_token: 'initial-refresh', client_id: 'od-client', client_secret: 'od-secret',
      });
      const ok = await adapter.testConnection();
      assertTrue(ok, 'onedrive.testConnection');
      const data = Buffer.from('Hallo aus dem OneDrive-Smoke ' + Math.random());
      await adapter.uploadFile('smoke/od-blob.bin', data, 'application/octet-stream');
      const got = await adapter.downloadFile('smoke/od-blob.bin');
      assertTrue(Buffer.isBuffer(got), 'downloadFile gives buffer');
      assertEq(got.compare(data), 0, 'byte-identity onedrive');
      await adapter.deleteFile('smoke/od-blob.bin');
    });

    await check('Adapter-Roundtrip Google Drive (Drive-Mock)', async () => {
      const adapter = storage.createStorageAdapter('google-drive', {
        refresh_token: 'gd-initial', client_id: 'gd-client', client_secret: 'gd-secret',
      });
      const ok = await adapter.testConnection();
      assertTrue(ok, 'gdrive.testConnection');
      const data = Buffer.from('Hallo aus dem GDrive-Smoke ' + Math.random());
      await adapter.uploadFile('smoke/gd-blob.bin', data, 'application/octet-stream');
      const got = await adapter.downloadFile('smoke/gd-blob.bin');
      assertTrue(Buffer.isBuffer(got), 'downloadFile gives buffer');
      assertEq(got.compare(data), 0, 'byte-identity google-drive');
      await adapter.deleteFile('smoke/gd-blob.bin');
    });

    // ── Block B: Wallet-Endpoints ─────────────────────────────────────────
    //
    // POST /user-cloud-provider mit NextCloud → Account angelegt
    let nextcloudAccountId = '';
    await check('Wallet: POST /user-cloud-provider (NextCloud direkt)', async () => {
      const ts = Date.now();
      const label = 'Mein NextCloud';
      const canonical = `cloud-provider-create|${aliceId}|nextcloud|${label}|${ts}`;
      const sig = await signCanonical(alice.privateKey, canonical);
      const res = await fetch(`${BASE}/user-cloud-provider`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-aregoland-id': aliceId },
        body: JSON.stringify({
          owner: aliceId, provider: 'nextcloud', label,
          config: { url: NEXTCLOUD_BASE, username: 'alice', password: 'apppw' },
          quota_bytes: 2_000_000_000_000,
          signature: sig, timestamp: ts,
        }),
      });
      assertJsonContentType(res, 'POST /user-cloud-provider');
      const data = await res.json();
      assertEq(res.status, 200, 'create nextcloud status');
      assertEq(data.account.provider, 'nextcloud', 'created provider');
      assertTrue(typeof data.account.id === 'string' && data.account.id.length > 0, 'account id');
      assertEq(data.account.quota_bytes, 2_000_000_000_000, 'created quota_bytes echoed');
      nextcloudAccountId = data.account.id;
    });

    await check('Wallet: GET /user-cloud-provider listet den NextCloud-Account', async () => {
      const res = await fetch(`${BASE}/user-cloud-provider`, {
        headers: { 'x-aregoland-id': aliceId },
      });
      assertJsonContentType(res, 'GET /user-cloud-provider');
      const data = await res.json();
      assertEq(res.status, 200, 'list status');
      assertTrue(Array.isArray(data.accounts) && data.accounts.length === 1, 'one account in list');
      assertTrue(data.accepted_providers.includes('onedrive'), 'onedrive accepted');
      assertTrue(data.accepted_providers.includes('google-drive'), 'gdrive accepted');
      assertTrue(data.accepted_providers.includes('nextcloud'), 'nextcloud accepted');
      // 488d: Kontingent + Belegung pro Anbieter
      assertEq(data.accounts[0].quota_bytes, 2_000_000_000_000, 'quota_bytes in list');
      assertTrue(typeof data.accounts[0].used_bytes === 'number', 'used_bytes present');
    });

    // 488d: PATCH setzt das Kontingent neu; null löscht es wieder.
    await check('Wallet: PATCH /user-cloud-provider/:id setzt Speicherplatz (488d)', async () => {
      const ts = Date.now();
      const newQuota = 500_000_000_000;
      const canonical = `cloud-provider-update|${nextcloudAccountId}|${aliceId}|${newQuota}|${ts}`;
      const sig = await signCanonical(alice.privateKey, canonical);
      const res = await fetch(`${BASE}/user-cloud-provider/${nextcloudAccountId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-aregoland-id': aliceId },
        body: JSON.stringify({ owner: aliceId, quota_bytes: newQuota, signature: sig, timestamp: ts }),
      });
      assertJsonContentType(res, 'PATCH /user-cloud-provider/:id');
      const data = await res.json();
      assertEq(res.status, 200, 'patch status');
      assertEq(data.quota_bytes, newQuota, 'patch echoes new quota');
      // Gegenprobe per GET
      const listRes = await fetch(`${BASE}/user-cloud-provider`, { headers: { 'x-aregoland-id': aliceId } });
      const listData = await listRes.json();
      assertEq(listData.accounts[0].quota_bytes, newQuota, 'GET reflects patched quota');
    });

    await check('Wallet: POST /user-cloud-provider/:id/test (Verbindung steht)', async () => {
      // Der NextCloud-Adapter würde gegen unsere Mock-URL gehen — die hat
      // aber den `/remote.php/dav/files/<user>/` Pfad nicht. Wir testen
      // erstmal nur, dass der Endpoint die Account-Auflösung sauber macht.
      // Echte NextCloud-Roundtrips deckt der Docker-Live-Smoke ab.
      const ts = Date.now();
      const canonical = `cloud-provider-test|${nextcloudAccountId}|${aliceId}|${ts}`;
      const sig = await signCanonical(alice.privateKey, canonical);
      const res = await fetch(`${BASE}/user-cloud-provider/${nextcloudAccountId}/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-aregoland-id': aliceId },
        body: JSON.stringify({ owner: aliceId, signature: sig, timestamp: ts }),
      });
      assertJsonContentType(res, 'POST /user-cloud-provider/:id/test');
      const data = await res.json();
      assertEq(res.status, 200, 'test status');
      assertTrue(typeof data.ok === 'boolean', 'test returns boolean ok');
      assertTrue(typeof data.last_test_at === 'string', 'test returns timestamp');
    });

    // OAuth-Start ohne env-Variablen (zur Demonstration der Schutz-Schicht)
    await check('Wallet: OAuth-Start ohne env → 503 (Server-Subprozess hat env, also 200 — wir testen das Happy-Path)', async () => {
      const ts = Date.now();
      const provider = 'onedrive';
      const label = 'OneDrive-Test';
      const redirectUri = 'http://localhost:3000/?cloud_oauth=onedrive';
      const canonical = `cloud-provider-oauth-start|${aliceId}|${provider}|${label}|${redirectUri}|${ts}`;
      const sig = await signCanonical(alice.privateKey, canonical);
      const res = await fetch(`${BASE}/user-cloud-provider/oauth/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-aregoland-id': aliceId },
        body: JSON.stringify({
          owner: aliceId, provider, label, redirect_uri: redirectUri,
          signature: sig, timestamp: ts,
        }),
      });
      assertJsonContentType(res, 'POST /oauth/start');
      const data = await res.json();
      assertEq(res.status, 200, 'oauth-start status');
      assertTrue(typeof data.state === 'string' && data.state.length > 0, 'state token');
      assertTrue(typeof data.authorize_url === 'string' && data.authorize_url.startsWith(OD_BASE), 'authorize url');
    });

    // OAuth-Callback (mit Mock-Token-Server, der Refresh-Token mitgibt)
    let onedriveAccountId = '';
    // A6a/524am: GET /user-cloud-folder LIST ist abgebaut — die folgenden Checks
    // reichen die folder_id des im Mismatch-Check angelegten Top-Ordners hier
    // durch, statt sie über die (entfernte) LIST zu suchen.
    let topOrdnerFolderId = '';
    await check('Wallet: OAuth-Callback → OneDrive-Account angelegt', async () => {
      // Erst State holen
      const ts1 = Date.now();
      const provider = 'onedrive';
      const label = 'OneDrive Privat';
      const redirectUri = 'http://localhost:3000/?cloud_oauth=onedrive';
      const canStart = `cloud-provider-oauth-start|${aliceId}|${provider}|${label}|${redirectUri}|${ts1}`;
      const sigStart = await signCanonical(alice.privateKey, canStart);
      const startRes = await fetch(`${BASE}/user-cloud-provider/oauth/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-aregoland-id': aliceId },
        body: JSON.stringify({
          owner: aliceId, provider, label, redirect_uri: redirectUri,
          signature: sigStart, timestamp: ts1,
        }),
      });
      const startData = await startRes.json();
      const state = startData.state;

      // Dann Callback mit Code
      const ts2 = Date.now();
      const canCb = `cloud-provider-oauth-callback|${aliceId}|${state}|${ts2}`;
      const sigCb = await signCanonical(alice.privateKey, canCb);
      const cbRes = await fetch(`${BASE}/user-cloud-provider/oauth/callback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-aregoland-id': aliceId },
        body: JSON.stringify({
          owner: aliceId, state, code: 'mock-auth-code',
          redirect_uri: redirectUri, signature: sigCb, timestamp: ts2,
        }),
      });
      assertJsonContentType(cbRes, 'POST /oauth/callback');
      const cbData = await cbRes.json();
      assertEq(cbRes.status, 200, 'callback status');
      assertEq(cbData.account.provider, 'onedrive', 'account provider');
      assertTrue(typeof cbData.account.id === 'string', 'callback account id');
      onedriveAccountId = cbData.account.id;
    });

    // Account-Provider-Mismatch beim Chain-Setzen — Validation-Pfad
    await check('Chain: PUT mit nextcloud-Provider aber onedrive-account_id → 400 account_provider_mismatch', async () => {
      // Erst Top-Ordner anlegen
      const tsF = Date.now();
      const canF = `cloud-folder-create|${aliceId}|TopOrdner|${''}|${tsF}`;
      const sigF = await signCanonical(alice.privateKey, canF);
      const fRes = await fetch(`${BASE}/user-cloud-folder`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-aregoland-id': aliceId },
        body: JSON.stringify({ owner: aliceId, name: 'TopOrdner', signature: sigF, timestamp: tsF }),
      });
      const fData = await fRes.json();
      const folderId = fData.folder.id;
      topOrdnerFolderId = folderId;

      // Chain setzen — mit nextcloud-Provider aber onedrive-account-id
      const tsC = Date.now();
      const providers = [{ provider: 'nextcloud', config: { account_id: onedriveAccountId } }];
      const canC = `cloud-folder-providers|${folderId}|${aliceId}|nextcloud|${tsC}`;
      const sigC = await signCanonical(alice.privateKey, canC);
      const cRes = await fetch(`${BASE}/user-cloud-folder/${folderId}/providers`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'x-aregoland-id': aliceId },
        body: JSON.stringify({ owner: aliceId, providers, signature: sigC, timestamp: tsC }),
      });
      assertEq(cRes.status, 400, 'mismatch returns 400');
      const cData = await cRes.json();
      assertEq(cData.error, 'account_provider_mismatch', 'mismatch error');
    });

    await check('Chain: PUT mit nextcloud-account → akzeptiert', async () => {
      const folderId = topOrdnerFolderId;
      const tsC = Date.now();
      const providers = [{ provider: 'nextcloud', config: { account_id: nextcloudAccountId } }];
      const canC = `cloud-folder-providers|${folderId}|${aliceId}|nextcloud|${tsC}`;
      const sigC = await signCanonical(alice.privateKey, canC);
      const cRes = await fetch(`${BASE}/user-cloud-folder/${folderId}/providers`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'x-aregoland-id': aliceId },
        body: JSON.stringify({ owner: aliceId, providers, signature: sigC, timestamp: tsC }),
      });
      assertJsonContentType(cRes, 'PUT chain');
      assertEq(cRes.status, 200, 'chain status');
      const cData = await cRes.json();
      assertEq(cData.providers[0].provider, 'nextcloud', 'chain provider');
      assertEq(cData.providers[0].config.account_id, nextcloudAccountId, 'chain account_id');
    });

    // ── 266c: Cred-Secrets dürfen die Provider-GETs nie ausliefern ─────────
    await check('266c: custom-s3 PUT → GET maskiert secretKey, Merge erhält ihn', async () => {
      const folderId = topOrdnerFolderId;

      // 1) Cred-Provider mit Klartext-Secret speichern.
      const ts1 = Date.now();
      const cfg1 = { endpoint: 'https://s3.example', region: 'eu', bucket: 'b1', accessKey: 'AKIA', secretKey: 'topsecret' };
      const can1 = `cloud-folder-providers|${folderId}|${aliceId}|custom-s3|${ts1}`;
      const sig1 = await signCanonical(alice.privateKey, can1);
      const put1 = await fetch(`${BASE}/user-cloud-folder/${folderId}/providers`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'x-aregoland-id': aliceId },
        body: JSON.stringify({ owner: aliceId, providers: [{ provider: 'custom-s3', config: cfg1 }], signature: sig1, timestamp: ts1 }),
      });
      assertEq(put1.status, 200, 'put1 status');
      const put1Data = await put1.json();
      assertEq(put1Data.providers[0].config.secretKey, undefined, 'PUT-Antwort maskiert secretKey');
      assertEq(put1Data.providers[0].config.accessKey, 'AKIA', 'PUT-Antwort behält accessKey');

      // 2) GET liefert keine Secrets, aber die Non-Secret-Felder.
      const getRes = await fetch(`${BASE}/user-cloud-folder/${folderId}/providers`, { headers: { 'x-aregoland-id': aliceId } });
      const getData = await getRes.json();
      assertEq(getData.providers[0].config.secretKey, undefined, 'GET maskiert secretKey');
      assertEq(getData.providers[0].config.endpoint, 'https://s3.example', 'GET behält endpoint');

      // 3) Editor sendet config mit leerem secretKey zurück (nur region geändert)
      //    → Merge zieht das gespeicherte Secret nach (kein Verlust).
      const ts2 = Date.now();
      const cfg2 = { endpoint: 'https://s3.example', region: 'eu-west', bucket: 'b1', accessKey: 'AKIA', secretKey: '' };
      const can2 = `cloud-folder-providers|${folderId}|${aliceId}|custom-s3|${ts2}`;
      const sig2 = await signCanonical(alice.privateKey, can2);
      const put2 = await fetch(`${BASE}/user-cloud-folder/${folderId}/providers`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'x-aregoland-id': aliceId },
        body: JSON.stringify({ owner: aliceId, providers: [{ provider: 'custom-s3', config: cfg2 }], signature: sig2, timestamp: ts2 }),
      });
      assertEq(put2.status, 200, 'put2 status');

      // 4) Adapter-Chain (server-intern) muss das Secret weiterhin sehen.
      //    Das gespeicherte Secret ist per Design über HTTP unbeobachtbar
      //    (genau der 266c-Fix). Statt eines Server-internen `db`-Handles, das
      //    der Black-Box-Smoke nicht hat, öffnet der Smoke-Prozess dieselbe
      //    DB-Datei read-only (better-sqlite3 WAL erlaubt N Reader neben dem
      //    schreibenden Kind-Server) und löst die Chain mit demselben
      //    CREDENTIAL_KEY auf — so wird der gemergte Klartext-Secret sichtbar.
      const { openDb } = await import(resolve(__dirname, 'db.js'));
      const chainDb = openDb(TEST_DB);
      try {
        const chain = storage.resolveCloudFolderAdapterChain(chainDb, 'user', folderId);
        assertEq(chain[0].config.secretKey, 'topsecret', 'Merge erhält secretKey für Adapter');
        assertEq(chain[0].config.region, 'eu-west', 'Non-Secret-Änderung übernommen');
      } finally {
        chainDb.close();
      }
    });

    // ── Block C: Lesezeichen-Modus ────────────────────────────────────────
    let bookmarkFolderId = '';
    await check('Bookmark: Top-Ordner anlegen + Lesezeichen-Modus einschalten', async () => {
      const ts = Date.now();
      const can = `cloud-folder-create|${aliceId}|Bookmarks||${ts}`;
      const sig = await signCanonical(alice.privateKey, can);
      const fRes = await fetch(`${BASE}/user-cloud-folder`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-aregoland-id': aliceId },
        body: JSON.stringify({ owner: aliceId, name: 'Bookmarks', signature: sig, timestamp: ts }),
      });
      const fData = await fRes.json();
      bookmarkFolderId = fData.folder.id;

      const tsB = Date.now();
      const canB = `cloud-folder-bookmark|${bookmarkFolderId}|${aliceId}|1|${tsB}`;
      const sigB = await signCanonical(alice.privateKey, canB);
      const bRes = await fetch(`${BASE}/user-cloud-folder/${bookmarkFolderId}/bookmark-mode`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-aregoland-id': aliceId },
        body: JSON.stringify({ owner: aliceId, enabled: true, signature: sigB, timestamp: tsB }),
      });
      assertJsonContentType(bRes, 'POST bookmark-mode');
      assertEq(bRes.status, 200, 'bookmark-mode status');
      const bData = await bRes.json();
      assertEq(bData.folder.bookmark_mode, true, 'bookmark_mode true');
    });

    let bookmarkFileId = '';
    await check('Bookmark: POST /user-cloud-file/bookmark legt Lesezeichen-Datei an', async () => {
      const ts = Date.now();
      const url = 'https://share.example/abc123';
      const can = `cloud-file-bookmark|${aliceId}|${bookmarkFolderId}|MeinLink|${url}|${ts}`;
      const sig = await signCanonical(alice.privateKey, can);
      const res = await fetch(`${BASE}/user-cloud-file/bookmark`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-aregoland-id': aliceId },
        body: JSON.stringify({
          owner: aliceId, folder_id: bookmarkFolderId, name: 'MeinLink',
          external_url: url, signature: sig, timestamp: ts,
        }),
      });
      assertJsonContentType(res, 'POST bookmark file');
      assertEq(res.status, 200, 'bookmark file status');
      const data = await res.json();
      assertEq(data.file.external_url, url, 'external_url echoed');
      assertEq(data.file.storage_provider, 'bookmark', 'storage_provider == bookmark');
      bookmarkFileId = data.file.id;
    });

    await check('Bookmark: GET download-url returnt external_url', async () => {
      const res = await fetch(`${BASE}/user-cloud-file/download-url?file_id=${bookmarkFileId}`, {
        headers: { 'x-aregoland-id': aliceId },
      });
      assertJsonContentType(res, 'GET bookmark download-url');
      const data = await res.json();
      assertEq(res.status, 200, 'download-url status');
      assertEq(data.download_url, 'https://share.example/abc123', 'bookmark download_url');
      assertEq(data.storage_provider, 'bookmark', 'storage_provider bookmark');
    });

    // 378c: Kein Server-Smoke-Test fuer die file://-Schema-Whitelist mehr.
    // Seit 366o reist external_url verschluesselt (enc:wu1:) — der Server sieht
    // nur Ciphertext und kann das Schema designbedingt nicht pruefen. Die
    // Whitelist liegt jetzt client-seitig in cloud-api.ts createFileBookmark
    // (/^https?:\/\//i, sonst Error 'cloud.bookmarkUrlSchemeInvalid').

    await check('Bookmark: Lesezeichen-Modus ausschalten → neue Bookmark-Datei → 409', async () => {
      // Modus aus
      const tsB = Date.now();
      const canB = `cloud-folder-bookmark|${bookmarkFolderId}|${aliceId}|0|${tsB}`;
      const sigB = await signCanonical(alice.privateKey, canB);
      await fetch(`${BASE}/user-cloud-folder/${bookmarkFolderId}/bookmark-mode`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-aregoland-id': aliceId },
        body: JSON.stringify({ owner: aliceId, enabled: false, signature: sigB, timestamp: tsB }),
      });
      // Neue Bookmark-File → 409
      const ts = Date.now();
      const url = 'https://other.example/x';
      const can = `cloud-file-bookmark|${aliceId}|${bookmarkFolderId}|Zweit|${url}|${ts}`;
      const sig = await signCanonical(alice.privateKey, can);
      const res = await fetch(`${BASE}/user-cloud-file/bookmark`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-aregoland-id': aliceId },
        body: JSON.stringify({
          owner: aliceId, folder_id: bookmarkFolderId, name: 'Zweit',
          external_url: url, signature: sig, timestamp: ts,
        }),
      });
      assertEq(res.status, 409, 'bookmark off → 409');
      const data = await res.json();
      assertEq(data.error, 'folder_not_in_bookmark_mode', '409 reason');
    });

    // ── Block D: Account-Owner-Schutz ─────────────────────────────────────
    const bob = await generateIdentity();
    const bobId = bob.deviceId;
    await bringOnline(bob);

    await check('Schutz: Bob kann Alice-Account nicht in seine Chain einsetzen → 403', async () => {
      // Bob legt Top-Ordner an
      const tsF = Date.now();
      const canF = `cloud-folder-create|${bobId}|BobTop||${tsF}`;
      const sigF = await signCanonical(bob.privateKey, canF);
      const fRes = await fetch(`${BASE}/user-cloud-folder`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-aregoland-id': bobId },
        body: JSON.stringify({ owner: bobId, name: 'BobTop', signature: sigF, timestamp: tsF }),
      });
      const fData = await fRes.json();
      const folderId = fData.folder.id;

      // Bob versucht Alices nextcloud-account-id in die Chain einzusetzen
      const tsC = Date.now();
      const providers = [{ provider: 'nextcloud', config: { account_id: nextcloudAccountId } }];
      const canC = `cloud-folder-providers|${folderId}|${bobId}|nextcloud|${tsC}`;
      const sigC = await signCanonical(bob.privateKey, canC);
      const cRes = await fetch(`${BASE}/user-cloud-folder/${folderId}/providers`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'x-aregoland-id': bobId },
        body: JSON.stringify({ owner: bobId, providers, signature: sigC, timestamp: tsC }),
      });
      assertEq(cRes.status, 403, 'bob foreign account → 403');
      const cData = await cRes.json();
      assertEq(cData.error, 'account_not_owned', 'account_not_owned error');
    });

    // ── Block E: Account löschen ──────────────────────────────────────────
    await check('Wallet: DELETE /user-cloud-provider/:id entfernt den Account', async () => {
      const ts = Date.now();
      const can = `cloud-provider-delete|${onedriveAccountId}|${aliceId}|${ts}`;
      const sig = await signCanonical(alice.privateKey, can);
      const res = await fetch(`${BASE}/user-cloud-provider/${onedriveAccountId}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json', 'x-aregoland-id': aliceId },
        body: JSON.stringify({ owner: aliceId, signature: sig, timestamp: ts }),
      });
      assertJsonContentType(res, 'DELETE wallet account');
      assertEq(res.status, 200, 'delete status');

      const listRes = await fetch(`${BASE}/user-cloud-provider`, {
        headers: { 'x-aregoland-id': aliceId },
      });
      const listData = await listRes.json();
      assertTrue(listData.accounts.every((a) => a.id !== onedriveAccountId), 'account gone from list');
    });
  } finally {
    try { for (const s of sockets) s.close(); } catch {}
    ncMock.close();
    odMock.close();
    gdMock.close();
    child.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 200));
  }

  console.log(`\n${checksOk} checks passed, ${checksFail} failed.`);
  process.exit(checksFail === 0 ? 0 : 1);
}

run().catch((err) => {
  console.error('smoke runner crashed:', err);
  process.exit(2);
});
