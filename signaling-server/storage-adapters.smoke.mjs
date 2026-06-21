// Smoke-Test für Aufgabe 1224d — Protokoll-Adapter (S3, WebDAV, SFTP).
//
// Drei Test-Schichten:
//   (1) Offline-Checks: Adapter-Factory baut korrekt für jeden Provider,
//       Cred-Encryption rundläuft, Provider-Akzeptanz aus storage.js stimmt.
//   (2) Eingebettete Roundtrips: In-Prozess-WebDAV-Server (Mini-Impl) und
//       In-Prozess-SFTP-Server (über `ssh2.Server`) — pro Protokoll ein
//       echter Roundtrip Upload → Download → byte-identisch, plus
//       deleteFile-Check. SFTP zusätzlich mit Password und Public-Key.
//   (3) Live-Roundtrip (env-gated): wenn `WEBDAV_TEST_URL`, `SFTP_TEST_HOST`
//       bzw. `S3_TEST_ENDPOINT` gesetzt sind, läuft der Roundtrip gegen den
//       echten Server.
//
// Lauf: `node signaling-server/storage-adapters.smoke.mjs`.

import { readFileSync, existsSync } from 'fs';
import { createServer } from 'http';
import { fileURLToPath } from 'url';
import { dirname } from 'path';
import { generateKeyPairSync } from 'crypto';
import ssh2pkg from 'ssh2';
const ssh2 = ssh2pkg;
const ssh2utils = ssh2pkg.utils;

import {
  createStorageAdapter,
  KNOWN_STORAGE_PROVIDERS,
  ACCEPTED_STORAGE_PROVIDERS,
  encryptConfigJson,
  decryptConfigJson,
  maybeEncryptConfigJson,
  providerNeedsCredentialEncryption,
  adapterKindFor,
} from './storage.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

let passed = 0;
let failed = 0;
function ok(label) {
  passed++;
  console.log(`  ✓ ${label}`);
}
function fail(label, detail) {
  failed++;
  console.log(`  ✗ ${label}${detail ? ' — ' + detail : ''}`);
}
function assertEq(a, b, label) {
  if (a === b) ok(label);
  else fail(label, `erwartet ${JSON.stringify(b)}, bekam ${JSON.stringify(a)}`);
}
function assertTrue(cond, label, detail) {
  if (cond) ok(label);
  else fail(label, detail);
}

// ── Block 1: Provider-Liste und Adapter-Factory (offline) ─────────────────
console.log('Block 1: Provider-Liste + Adapter-Factory');

assertTrue(KNOWN_STORAGE_PROVIDERS.includes('webdav'), 'webdav in KNOWN_STORAGE_PROVIDERS');
assertTrue(KNOWN_STORAGE_PROVIDERS.includes('sftp'), 'sftp in KNOWN_STORAGE_PROVIDERS');
assertTrue(ACCEPTED_STORAGE_PROVIDERS.includes('custom-s3'), 'custom-s3 in ACCEPTED_STORAGE_PROVIDERS');
assertTrue(ACCEPTED_STORAGE_PROVIDERS.includes('webdav'), 'webdav in ACCEPTED_STORAGE_PROVIDERS');
// 524bq: sftp ist Endkunden nicht mehr angeboten (raus aus ACCEPTED), der
// Adapter bleibt aber server-intern in KNOWN bis A6b/524j.
assertTrue(!ACCEPTED_STORAGE_PROVIDERS.includes('sftp'), 'sftp NICHT mehr in ACCEPTED_STORAGE_PROVIDERS');
assertEq(adapterKindFor('webdav'), 'webdav', 'adapterKindFor(webdav)');
assertEq(adapterKindFor('sftp'), 'sftp', 'adapterKindFor(sftp)');
assertEq(adapterKindFor('custom-s3'), 's3', 'adapterKindFor(custom-s3)');
assertTrue(
  providerNeedsCredentialEncryption('webdav') &&
  providerNeedsCredentialEncryption('sftp') &&
  providerNeedsCredentialEncryption('custom-s3'),
  'providerNeedsCredentialEncryption deckt alle drei',
);
assertTrue(
  !providerNeedsCredentialEncryption('aregoland-hetzner'),
  'aregoland-hetzner braucht keine Encryption',
);

for (const prov of ['custom-s3', 'webdav', 'sftp']) {
  const adapter = createStorageAdapter(prov, {});
  assertTrue(
    typeof adapter.uploadFile === 'function' &&
    typeof adapter.deleteFile === 'function' &&
    typeof adapter.testConnection === 'function',
    `${prov}: Adapter-Interface vollständig`,
  );
  assertEq(adapter.kind, 'null', `${prov} ohne Config → Null-Adapter`);
}
const s3Adapter = createStorageAdapter('custom-s3', {
  endpoint: 'https://s3.example.com', bucket: 'test', accessKey: 'A', secretKey: 'B', region: 'eu-central',
});
assertEq(s3Adapter.kind, 's3', 'custom-s3 mit Config → kind=s3');
const webdavAdapter = createStorageAdapter('webdav', {
  url: 'https://webdav.example.com/dav', username: 'alice', password: 'secret',
});
assertEq(webdavAdapter.kind, 'webdav', 'webdav mit Config → kind=webdav');
let webdavThrew = false;
try { await webdavAdapter.getUploadUrl('x.bin', 'application/octet-stream'); } catch { webdavThrew = true; }
assertTrue(webdavThrew, 'webdav.getUploadUrl wirft (Proxy-Pfad)');
const sftpAdapter = createStorageAdapter('sftp', {
  host: 'sftp.example.com', port: 22, username: 'bob', password: 'pw',
});
assertEq(sftpAdapter.kind, 'sftp', 'sftp mit Password → kind=sftp');
const sftpKeyAdapter = createStorageAdapter('sftp', {
  host: 'sftp.example.com', username: 'bob',
  privateKey: '-----BEGIN OPENSSH PRIVATE KEY-----\nfake\n-----END OPENSSH PRIVATE KEY-----\n',
});
assertEq(sftpKeyAdapter.kind, 'sftp', 'sftp mit Public-Key → kind=sftp');
const sftpEmpty = createStorageAdapter('sftp', { host: 'h', username: 'u' });
assertEq(sftpEmpty.kind, 'null', 'sftp ohne password|privateKey → Null-Adapter');

// ── Block 2: Cred-Encryption-at-Rest (offline) ────────────────────────────
console.log('\nBlock 2: Cred-Encryption-at-Rest');

const plain = JSON.stringify({ url: 'https://x', username: 'alice', password: 's3cret' });
const cipher = encryptConfigJson(plain);
assertTrue(cipher.startsWith('enc:v1:'), 'enc:v1:-Präfix');
assertTrue(!cipher.includes('s3cret'), 'Ciphertext enthält Klartext-Passwort nicht');
assertEq(decryptConfigJson(cipher), plain, 'Decrypt liefert byte-identisches JSON');
assertTrue(encryptConfigJson(plain) !== cipher, 'IV randomisiert (Ciphertexte unterschiedlich)');
assertEq(maybeEncryptConfigJson('aregoland-hetzner', '{}'), '{}', 'aregoland-hetzner bleibt plain');
assertTrue(
  maybeEncryptConfigJson('webdav', plain).startsWith('enc:v1:'),
  'webdav-Config wird verschlüsselt persistiert',
);
assertEq(decryptConfigJson('{"foo":"bar"}'), '{"foo":"bar"}', 'Plain-JSON bleibt unverändert');
assertEq(decryptConfigJson('enc:v1:zzz:zzz'), '{}', 'kaputter Ciphertext → leeres JSON');

// ── Block 3: Embedded WebDAV-Server + Roundtrip ───────────────────────────
console.log('\nBlock 3: Embedded WebDAV-Roundtrip');

// Minimaler in-process WebDAV-Server. Implementiert nur die Verben, die der
// Aregoland-Adapter (`webdav`-Lib) tatsächlich nutzt: PUT, GET, DELETE,
// MKCOL, PROPFIND, HEAD. Speichert Dateien im RAM. Auth via Basic.
function makeWebDAVServer({ user, password }) {
  const files = new Map(); // path → Buffer
  const dirs = new Set(['/']);
  const okAuth = (req) => {
    const h = req.headers['authorization'] || '';
    if (!h.startsWith('Basic ')) return false;
    const decoded = Buffer.from(h.slice(6), 'base64').toString('utf8');
    return decoded === `${user}:${password}`;
  };
  const server = createServer((req, res) => {
    if (!okAuth(req)) {
      res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="dav"' });
      res.end();
      return;
    }
    const path = decodeURIComponent(req.url || '/');
    const method = req.method || '';
    if (method === 'PUT') {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        files.set(path, Buffer.concat(chunks));
        res.writeHead(201);
        res.end();
      });
      return;
    }
    if (method === 'GET') {
      const buf = files.get(path);
      if (!buf) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': buf.length });
      res.end(buf);
      return;
    }
    if (method === 'DELETE') {
      if (!files.has(path)) { res.writeHead(404); res.end(); return; }
      files.delete(path);
      res.writeHead(204);
      res.end();
      return;
    }
    if (method === 'MKCOL') {
      dirs.add(path);
      res.writeHead(201);
      res.end();
      return;
    }
    if (method === 'HEAD') {
      if (files.has(path) || dirs.has(path) || dirs.has(path + '/') || dirs.has(path.replace(/\/$/, ''))) {
        res.writeHead(200);
      } else {
        res.writeHead(404);
      }
      res.end();
      return;
    }
    if (method === 'PROPFIND') {
      // Minimaler Multistatus-Response — webdav-Lib akzeptiert leere Liste,
      // testConnection braucht nur status=207 und valide XML.
      const xml = `<?xml version="1.0" encoding="utf-8" ?>
<D:multistatus xmlns:D="DAV:">
  <D:response>
    <D:href>${path}</D:href>
    <D:propstat>
      <D:prop>
        <D:resourcetype><D:collection/></D:resourcetype>
      </D:prop>
      <D:status>HTTP/1.1 200 OK</D:status>
    </D:propstat>
  </D:response>
</D:multistatus>`;
      res.writeHead(207, { 'Content-Type': 'application/xml; charset=utf-8' });
      // Body lesen, dann antworten — manche Clients erwarten Body-Read.
      req.on('data', () => {});
      req.on('end', () => res.end(xml));
      return;
    }
    if (method === 'OPTIONS') {
      res.writeHead(200, { 'DAV': '1,2', 'Allow': 'GET, PUT, DELETE, MKCOL, PROPFIND, OPTIONS' });
      res.end();
      return;
    }
    res.writeHead(405);
    res.end();
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

const dav = await makeWebDAVServer({ user: 'alice', password: 'pw' });
try {
  const adapter = createStorageAdapter('webdav', {
    url: `http://127.0.0.1:${dav.port}`,
    username: 'alice',
    password: 'pw',
  });
  assertEq(await adapter.testConnection(), true, 'webdav-Roundtrip: testConnection ok');
  const payload = Buffer.from('Aregoland-WebDAV-Roundtrip-' + Math.random());
  await adapter.uploadFile('roundtrip/test.bin', payload, 'application/octet-stream');
  ok('webdav-Roundtrip: uploadFile');
  const got = await adapter.downloadFile('roundtrip/test.bin');
  assertTrue(Buffer.compare(got, payload) === 0, 'webdav-Roundtrip: byte-identisch');
  await adapter.deleteFile('roundtrip/test.bin');
  ok('webdav-Roundtrip: deleteFile');
  // Wrong-creds → testConnection=false
  const badAuth = createStorageAdapter('webdav', {
    url: `http://127.0.0.1:${dav.port}`, username: 'alice', password: 'wrong',
  });
  assertEq(await badAuth.testConnection(), false, 'webdav-Roundtrip: falsche Creds → false');
} finally {
  dav.server.close();
}

// ── Block 4: Embedded SFTP-Server + Roundtrip (Password + Public-Key) ────
console.log('\nBlock 4: Embedded SFTP-Roundtrip');

const SFTP_USER = 'alice';
const SFTP_PASSWORD = 'pw';

// Host-Key generieren (Server-Identität)
const { privateKey: hostKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});

// Client-Key-Paar für den Public-Key-Pfad. ssh2.utils.parseKey akzeptiert
// PKCS1-PEM-Private-Keys („-----BEGIN RSA PRIVATE KEY-----") — daraus liefert
// es ein Key-Objekt mit `getPublicSSH()` für den Server-seitigen Vergleich.
const userKey = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
  publicKeyEncoding: { type: 'pkcs1', format: 'pem' },
});
const userPubKey = ssh2utils.parseKey(userKey.privateKey);

function makeSftpServer() {
  const files = new Map(); // path → Buffer
  const dirs = new Set(['/']);
  const handles = new Map(); // handle → { path, writeBuf?, readBuf?, readPos? }
  let nextHandle = 1;
  const STATUS = ssh2utils.sftp.STATUS_CODE;
  const ATTRS = { mode: 0o644, uid: 1000, gid: 1000, size: 0, atime: 0, mtime: 0 };

  const server = new ssh2.Server({ hostKeys: [hostKey] }, (client) => {
    client.on('authentication', (ctx) => {
      if (ctx.method === 'password' && ctx.username === SFTP_USER && ctx.password === SFTP_PASSWORD) {
        return ctx.accept();
      }
      if (ctx.method === 'publickey' && ctx.username === SFTP_USER) {
        // ctx.key.algo darf 'ssh-rsa', 'rsa-sha2-256', 'rsa-sha2-512' sein —
        // alles RSA. Wir prüfen nur die Key-Bytes, nicht das Hash-Verfahren.
        if (Buffer.compare(ctx.key.data, userPubKey.getPublicSSH()) !== 0) return ctx.reject();
        if (ctx.signature) {
          if (userPubKey.verify(ctx.blob, ctx.signature, ctx.hashAlgo)) return ctx.accept();
          return ctx.reject();
        }
        return ctx.accept();
      }
      ctx.reject();
    });
    client.on('ready', () => {
      client.on('session', (accept) => {
        const session = accept();
        session.on('sftp', (acceptSftp) => {
          const sftp = acceptSftp();
          sftp.on('OPEN', (reqId, filename, flags) => {
            const h = Buffer.alloc(4);
            const id = nextHandle++;
            h.writeUInt32BE(id, 0);
            const isWrite = (flags & ssh2utils.sftp.OPEN_MODE.WRITE) !== 0;
            handles.set(id, isWrite
              ? { path: filename, writeChunks: [] }
              : { path: filename, readPos: 0 });
            sftp.handle(reqId, h);
          });
          sftp.on('WRITE', (reqId, handle, offset, data) => {
            const id = handle.readUInt32BE(0);
            const ctx = handles.get(id);
            if (!ctx) return sftp.status(reqId, STATUS.FAILURE);
            ctx.writeChunks.push(data);
            sftp.status(reqId, STATUS.OK);
          });
          sftp.on('READ', (reqId, handle, offset, length) => {
            const id = handle.readUInt32BE(0);
            const ctx = handles.get(id);
            if (!ctx) return sftp.status(reqId, STATUS.FAILURE);
            const buf = files.get(ctx.path);
            if (!buf) return sftp.status(reqId, STATUS.NO_SUCH_FILE);
            if (offset >= buf.length) return sftp.status(reqId, STATUS.EOF);
            const slice = buf.subarray(offset, Math.min(offset + length, buf.length));
            sftp.data(reqId, slice);
          });
          sftp.on('CLOSE', (reqId, handle) => {
            const id = handle.readUInt32BE(0);
            const ctx = handles.get(id);
            if (!ctx) return sftp.status(reqId, STATUS.FAILURE);
            if (ctx.writeChunks) {
              files.set(ctx.path, Buffer.concat(ctx.writeChunks));
            }
            handles.delete(id);
            sftp.status(reqId, STATUS.OK);
          });
          sftp.on('STAT', (reqId, path) => statHandler(sftp, reqId, path));
          sftp.on('LSTAT', (reqId, path) => statHandler(sftp, reqId, path));
          sftp.on('FSTAT', (reqId, handle) => {
            const id = handle.readUInt32BE(0);
            const ctx = handles.get(id);
            if (!ctx) return sftp.status(reqId, STATUS.FAILURE);
            const size = files.get(ctx.path)?.length || 0;
            sftp.attrs(reqId, { ...ATTRS, size });
          });
          sftp.on('MKDIR', (reqId, path) => {
            dirs.add(path);
            sftp.status(reqId, STATUS.OK);
          });
          sftp.on('REMOVE', (reqId, path) => {
            if (!files.has(path)) return sftp.status(reqId, STATUS.NO_SUCH_FILE);
            files.delete(path);
            sftp.status(reqId, STATUS.OK);
          });
          sftp.on('REALPATH', (reqId, path) => {
            const normalized = path === '.' ? '/' : path;
            sftp.name(reqId, [{ filename: normalized, longname: normalized, attrs: ATTRS }]);
          });
          sftp.on('OPENDIR', (reqId, path) => {
            const h = Buffer.alloc(4);
            const id = nextHandle++;
            h.writeUInt32BE(id, 0);
            handles.set(id, { dirPath: path, sent: false });
            sftp.handle(reqId, h);
          });
          sftp.on('READDIR', (reqId, handle) => {
            const id = handle.readUInt32BE(0);
            const ctx = handles.get(id);
            if (!ctx || ctx.sent) return sftp.status(reqId, STATUS.EOF);
            ctx.sent = true;
            const entries = [];
            for (const f of files.keys()) {
              if (f.startsWith(ctx.dirPath + '/') || ctx.dirPath === '/') {
                entries.push({ filename: f.split('/').pop() || f, longname: f, attrs: ATTRS });
              }
            }
            if (entries.length === 0) entries.push({ filename: '.', longname: '.', attrs: ATTRS });
            sftp.name(reqId, entries);
          });

          function statHandler(sftp, reqId, path) {
            if (files.has(path)) {
              sftp.attrs(reqId, { ...ATTRS, size: files.get(path).length });
              return;
            }
            if (dirs.has(path) || path === '/') {
              sftp.attrs(reqId, { ...ATTRS, mode: 0o040755 });
              return;
            }
            sftp.status(reqId, STATUS.NO_SUCH_FILE);
          }
        });
      });
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

const sftpEmbed = await makeSftpServer();
try {
  // Password-Auth
  const sftpPw = createStorageAdapter('sftp', {
    host: '127.0.0.1', port: sftpEmbed.port, username: SFTP_USER, password: SFTP_PASSWORD,
    basePath: '/upload',
  });
  assertEq(await sftpPw.testConnection(), true, 'sftp (password): testConnection ok');
  const payload = Buffer.from('Aregoland-SFTP-Roundtrip-' + Math.random());
  await sftpPw.uploadFile('rt/test.bin', payload, 'application/octet-stream');
  ok('sftp (password): uploadFile');
  const got = await sftpPw.downloadFile('rt/test.bin');
  assertTrue(Buffer.compare(got, payload) === 0, 'sftp (password): byte-identisch');
  await sftpPw.deleteFile('rt/test.bin');
  ok('sftp (password): deleteFile');

  // Public-Key-Auth
  const sftpKey = createStorageAdapter('sftp', {
    host: '127.0.0.1', port: sftpEmbed.port, username: SFTP_USER,
    privateKey: userKey.privateKey,
    basePath: '/upload',
  });
  assertEq(await sftpKey.testConnection(), true, 'sftp (public-key): testConnection ok');
  const payload2 = Buffer.from('Aregoland-SFTP-PubKey-Roundtrip-' + Math.random());
  await sftpKey.uploadFile('rt/test2.bin', payload2, 'application/octet-stream');
  ok('sftp (public-key): uploadFile');
  const got2 = await sftpKey.downloadFile('rt/test2.bin');
  assertTrue(Buffer.compare(got2, payload2) === 0, 'sftp (public-key): byte-identisch');
  await sftpKey.deleteFile('rt/test2.bin');
  ok('sftp (public-key): deleteFile');

  // Falsche Creds → testConnection=false
  const sftpBad = createStorageAdapter('sftp', {
    host: '127.0.0.1', port: sftpEmbed.port, username: SFTP_USER, password: 'wrong',
  });
  assertEq(await sftpBad.testConnection(), false, 'sftp: falsches Passwort → false');
} finally {
  sftpEmbed.server.close();
}

// ── Block 5: Live-Roundtrips (env-gated) ──────────────────────────────────
console.log('\nBlock 5: Live-Roundtrips (env-gated)');

const TEST_KEY = `aregoland-smoke/${Date.now()}-${Math.random().toString(36).slice(2)}.bin`;
const TEST_CONTENT = Buffer.from('Aregoland-Smoke-1224d: ' + Math.random().toString(36).slice(2));

async function liveRoundtrip(label, adapter) {
  const reachable = await adapter.testConnection();
  if (!reachable) {
    fail(`${label}: testConnection`, 'erreichbar=false');
    return;
  }
  ok(`${label}: testConnection`);
  try {
    await adapter.uploadFile(TEST_KEY, TEST_CONTENT, 'application/octet-stream');
    ok(`${label}: uploadFile`);
    const got = await adapter.downloadFile(TEST_KEY);
    assertTrue(Buffer.compare(got, TEST_CONTENT) === 0, `${label}: Roundtrip byte-identisch`);
    await adapter.deleteFile(TEST_KEY);
    ok(`${label}: deleteFile`);
  } catch (err) {
    fail(`${label}: Roundtrip`, err.message);
  }
}

if (process.env.S3_TEST_ENDPOINT && process.env.S3_TEST_BUCKET) {
  await liveRoundtrip('custom-s3', createStorageAdapter('custom-s3', {
    endpoint: process.env.S3_TEST_ENDPOINT,
    region: process.env.S3_TEST_REGION || 'eu-central',
    accessKey: process.env.S3_TEST_ACCESS_KEY,
    secretKey: process.env.S3_TEST_SECRET_KEY,
    bucket: process.env.S3_TEST_BUCKET,
  }));
} else {
  console.log('  · custom-s3 (live): skipped (S3_TEST_ENDPOINT/BUCKET nicht gesetzt)');
}
if (process.env.WEBDAV_TEST_URL && process.env.WEBDAV_TEST_USER) {
  await liveRoundtrip('webdav (live)', createStorageAdapter('webdav', {
    url: process.env.WEBDAV_TEST_URL,
    username: process.env.WEBDAV_TEST_USER,
    password: process.env.WEBDAV_TEST_PASSWORD || '',
  }));
} else {
  console.log('  · webdav (live): skipped (WEBDAV_TEST_URL/USER nicht gesetzt)');
}
if (process.env.SFTP_TEST_HOST && process.env.SFTP_TEST_USER && process.env.SFTP_TEST_PASSWORD) {
  await liveRoundtrip('sftp password (live)', createStorageAdapter('sftp', {
    host: process.env.SFTP_TEST_HOST, port: process.env.SFTP_TEST_PORT,
    username: process.env.SFTP_TEST_USER, password: process.env.SFTP_TEST_PASSWORD,
    basePath: process.env.SFTP_TEST_BASE_PATH,
  }));
} else {
  console.log('  · sftp password (live): skipped (SFTP_TEST_HOST/USER/PASSWORD nicht gesetzt)');
}
if (process.env.SFTP_TEST_HOST && process.env.SFTP_TEST_USER && process.env.SFTP_TEST_PRIVATE_KEY_PATH) {
  const keyPath = process.env.SFTP_TEST_PRIVATE_KEY_PATH;
  if (existsSync(keyPath)) {
    await liveRoundtrip('sftp public-key (live)', createStorageAdapter('sftp', {
      host: process.env.SFTP_TEST_HOST, port: process.env.SFTP_TEST_PORT,
      username: process.env.SFTP_TEST_USER,
      privateKey: readFileSync(keyPath, 'utf8'),
      passphrase: process.env.SFTP_TEST_PASSPHRASE || undefined,
      basePath: process.env.SFTP_TEST_BASE_PATH,
    }));
  } else {
    fail('sftp public-key (live): keyfile vorhanden', `nicht gefunden: ${keyPath}`);
  }
} else {
  console.log('  · sftp public-key (live): skipped (SFTP_TEST_PRIVATE_KEY_PATH nicht gesetzt)');
}

// ── Block 6: Aregoland-Desktop-Adapter (Aufgabe 1227a, Card 10.4 PC-Wolke) ──
console.log('\nBlock 6: Aregoland-Desktop-Adapter');

assertTrue(
  KNOWN_STORAGE_PROVIDERS.includes('aregoland-desktop'),
  'aregoland-desktop in KNOWN_STORAGE_PROVIDERS',
);
assertTrue(
  ACCEPTED_STORAGE_PROVIDERS.includes('aregoland-desktop'),
  'aregoland-desktop in ACCEPTED_STORAGE_PROVIDERS',
);
assertEq(adapterKindFor('aregoland-desktop'), 'desktop', 'adapterKindFor(aregoland-desktop)');
assertTrue(
  !providerNeedsCredentialEncryption('aregoland-desktop'),
  'aregoland-desktop braucht keine Cred-Encryption (Config ist immer leer)',
);

const desktopAdapter = createStorageAdapter('aregoland-desktop', {});
assertEq(desktopAdapter.kind, 'desktop', 'desktop-Adapter → kind=desktop');
assertEq(desktopAdapter.provider, 'aregoland-desktop', 'desktop-Adapter → provider=aregoland-desktop');
assertTrue(
  typeof desktopAdapter.uploadFile === 'function' &&
    typeof desktopAdapter.getUploadUrl === 'function' &&
    typeof desktopAdapter.getFileUrl === 'function' &&
    typeof desktopAdapter.deleteFile === 'function' &&
    typeof desktopAdapter.testConnection === 'function',
  'desktop-Adapter: Interface vollständig',
);

const desktopKey = 'user-cloud/alice-123/file-xyz';
assertEq(
  await desktopAdapter.getUploadUrl(desktopKey, 'application/octet-stream'),
  `tauri-bridge:${desktopKey}`,
  'desktop.getUploadUrl → tauri-bridge:<key>',
);
assertEq(
  await desktopAdapter.getFileUrl(desktopKey),
  `tauri-bridge:${desktopKey}`,
  'desktop.getFileUrl → tauri-bridge:<key>',
);
assertEq(await desktopAdapter.testConnection(), true, 'desktop.testConnection ok');

// uploadFile wirft — der Server hat keinen Pfad zum Bytes-Schreiben, die
// Tauri-Frontend-Bridge übernimmt das.
let desktopUploadThrew = false;
try {
  await desktopAdapter.uploadFile(desktopKey, Buffer.from('x'), 'application/octet-stream');
} catch {
  desktopUploadThrew = true;
}
assertTrue(desktopUploadThrew, 'desktop.uploadFile wirft (Server-Pfad existiert nicht)');

// deleteFile ist idempotent No-Op (Tauri-App räumt selbst).
let desktopDeleteThrew = false;
try {
  await desktopAdapter.deleteFile(desktopKey);
} catch {
  desktopDeleteThrew = true;
}
assertTrue(!desktopDeleteThrew, 'desktop.deleteFile ist No-Op (kein Throw)');

console.log(`\nErgebnis: ${passed} ok, ${failed} fehlgeschlagen.`);
process.exit(failed > 0 ? 1 : 0);
