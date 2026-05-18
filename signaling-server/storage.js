/**
 * Arego Chat — Storage-Adapter-Schicht (Card 6.73 Sub e, Aufgabe 1217e)
 *
 * Storage-Backends sind austauschbar. Der Hetzner-S3-Pfad bleibt der erste
 * Adapter — gleichzeitig Default für Nutzer ohne eigenen Speicher. Pro Haus
 * (und optional pro Raum) hinterlegbar in `space_storage_providers`. Weitere
 * Adapter (OneDrive, Google Drive, NextCloud, eigener S3) kommen mit der
 * Dokumente-Kachel als eigene Folge-Welle.
 *
 * Aras-Linie: „wir bauen keinen Storage-Stack, wir verbinden Storage-Stacks."
 * Adapter-Interface: uploadFile / getFileUrl / getUploadUrl / deleteFile /
 * testConnection — identisch zur daemon/storage.js, sodass beide Verbraucher
 * gegen dieselbe API arbeiten.
 *
 * Aufgabe 1224b (Phase 2): pro Top-Ordner-Chain. `resolveCloudFolderAdapter
 * Chain` löst die geordnete Provider-Liste auf; der Upload-Endpoint reicht
 * alle Kandidaten an den Client durch, der bei Voll-Fehler des Storage-PUT
 * (S3 InsufficientStorage / HTTP 507, OneDrive quotaLimitReached, …) den
 * nächsten Kandidaten nimmt. Klassifizierung pro Adapter-Kind via `isFullError`.
 *
 * Aufgabe 1224d (Sub d): drei generische Protokoll-Adapter — `custom-s3`,
 * `webdav`, `sftp`. Decken zwanzig Anbieter ab ohne pro Anbieter eigenen
 * Adapter (MinIO, Wasabi, Backblaze, Hetzner Storage Box, DigitalOcean
 * Spaces, Strato HiDrive, mailbox.org, jeder Linux-Server mit SSH-Zugang).
 * S3 kann presigned-URLs liefern; WebDAV/SFTP nutzen den Server-Proxy
 * (`/user-cloud-proxy/{upload,download}`), weil Credentials nicht an den
 * Client gehen dürfen. Klartext fließt nie durch den Server — der Aregoland-
 * Crypto-Layer (Sub c) verschlüsselt vor dem Upload, der Proxy reicht den
 * Brei nur weiter.
 */

import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  HeadBucketCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { createClient as createWebDAVClient } from 'webdav';
import SftpClient from 'ssh2-sftp-client';
import { Buffer } from 'buffer';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';

// Liste der Provider-Identifier, die heute bekannt sind. Die UI bietet aktuell
// nur 'aregoland-hetzner' an — die übrigen Einträge sind Platzhalter für die
// Dokumente-Welle. Endpoint-Validation lehnt unbekannte Provider ab.
export const KNOWN_STORAGE_PROVIDERS = Object.freeze([
  'aregoland-hetzner',
  'custom-s3',
  'onedrive',
  'google-drive',
  'nextcloud',
  'webdav',
  'sftp',
]);

// Aktuell vom Server akzeptierte Provider (PUT /space-storage-provider /
// /user-cloud-folder/:id/providers). 1224d schaltet die drei generischen
// Protokoll-Adapter zusätzlich zum Default frei. OneDrive/Google Drive folgen
// in Sub c (OAuth-Pfad), NextCloud nutzt den webdav-Adapter.
export const ACCEPTED_STORAGE_PROVIDERS = Object.freeze([
  'aregoland-hetzner',
  'custom-s3',
  'webdav',
  'sftp',
]);

export const DEFAULT_STORAGE_PROVIDER = 'aregoland-hetzner';

function createNullAdapter(reason) {
  return {
    kind: 'null',
    provider: 'null',
    async uploadFile() { throw new Error(`Storage nicht konfiguriert: ${reason}`); },
    async getFileUrl() { throw new Error(`Storage nicht konfiguriert: ${reason}`); },
    async getUploadUrl() { throw new Error(`Storage nicht konfiguriert: ${reason}`); },
    async deleteFile() { throw new Error(`Storage nicht konfiguriert: ${reason}`); },
    async testConnection() {
      console.warn(`[Storage] Null-Adapter aktiv (${reason})`);
      return false;
    },
  };
}

function createS3Adapter({ endpoint, region, accessKey, secretKey, bucket }, label) {
  if (!endpoint || !bucket || !accessKey || !secretKey) {
    return createNullAdapter(`${label}: endpoint/bucket/accessKey/secretKey unvollständig`);
  }
  const client = new S3Client({
    endpoint,
    region: region || 'eu-central',
    credentials: { accessKeyId: accessKey, secretAccessKey: secretKey },
    forcePathStyle: true,
  });
  return {
    kind: 's3',
    provider: label,
    endpoint,
    bucket,
    async uploadFile(key, buffer, contentType) {
      await client.send(new PutObjectCommand({
        Bucket: bucket, Key: key, Body: buffer, ContentType: contentType,
      }));
    },
    async getFileUrl(key) {
      return getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn: 3600 });
    },
    async getUploadUrl(key, contentType) {
      return getSignedUrl(
        client,
        new PutObjectCommand({ Bucket: bucket, Key: key, ContentType: contentType }),
        { expiresIn: 900 },
      );
    },
    async deleteFile(key) {
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    },
    async testConnection() {
      try {
        await client.send(new HeadBucketCommand({ Bucket: bucket }));
        console.log(`[Storage] Verbunden mit Bucket "${bucket}" via ${endpoint} (${label})`);
        return true;
      } catch (err) {
        console.error(`[Storage] Verbindung fehlgeschlagen (${label}): ${err.message}`);
        return false;
      }
    },
  };
}

// ── WebDAV-Adapter (Aufgabe 1224d) ─────────────────────────────────────────
//
// Generischer WebDAV-Client (`webdav`-Paket). Funktioniert für jeden WebDAV-
// kompatiblen Server: eigener Apache/nginx mit mod_dav, Strato HiDrive,
// mailbox.org, NextCloud (URL `/remote.php/dav/files/<user>/`), ownCloud,
// Synology WebDAV, etc. Credentials gehen nie an den Client — Upload/Download
// laufen über den Server-Proxy (siehe `/user-cloud-proxy/*`-Endpoints im
// server.js). `getUploadUrl`/`getFileUrl` werfen darum bewusst — der Aufrufer
// erkennt das am `kind === 'webdav'` und mintet einen Proxy-URL.
function createWebDAVAdapter({ url, username, password }, label) {
  if (!url || !username) {
    return createNullAdapter(`${label}: url/username unvollständig`);
  }
  // `webdav`-Lib normalisiert die URL; ein trailing-Slash würde später beim
  // Pfad-Join doppeln, drum trimmen wir hier einmal.
  const baseUrl = String(url).replace(/\/$/, '');
  const client = createWebDAVClient(baseUrl, {
    username: String(username),
    password: String(password || ''),
  });
  // Pfade müssen mit `/` beginnen — `storage_key` ist ohne Leading-Slash, also
  // hier einmal normalisieren.
  const normPath = (key) => '/' + String(key).replace(/^\/+/, '');
  return {
    kind: 'webdav',
    provider: label,
    url: baseUrl,
    async uploadFile(key, buffer, contentType) {
      const path = normPath(key);
      // Verzeichnis-Hierarchie auf Anbieter-Seite anlegen, falls noch nicht da.
      // Pattern: `/a/b/c.bin` → ensure `/a` und `/a/b` existieren.
      const segments = path.split('/').filter(Boolean);
      let cur = '';
      for (let i = 0; i < segments.length - 1; i++) {
        cur += '/' + segments[i];
        try {
          if (!(await client.exists(cur))) await client.createDirectory(cur);
        } catch (err) {
          if (!String(err?.message || '').includes('409')) throw err;
        }
      }
      await client.putFileContents(path, buffer, {
        contentLength: buffer.length,
        overwrite: true,
        headers: contentType ? { 'Content-Type': String(contentType) } : undefined,
      });
    },
    async downloadFile(key) {
      const path = normPath(key);
      const data = await client.getFileContents(path, { format: 'binary' });
      return Buffer.isBuffer(data) ? data : Buffer.from(data);
    },
    async getFileUrl(/* key */) {
      throw new Error('webdav: kein presigned URL — Server-Proxy nutzen (getUploadUrl/downloadFile)');
    },
    async getUploadUrl(/* key, contentType */) {
      throw new Error('webdav: kein presigned URL — Server-Proxy nutzen (uploadFile/downloadFile)');
    },
    async deleteFile(key) {
      const path = normPath(key);
      try {
        await client.deleteFile(path);
      } catch (err) {
        // 404 ist idempotent — beim wiederholten Löschen kein Fehler.
        if (!String(err?.message || '').includes('404')) throw err;
      }
    },
    async testConnection() {
      try {
        // PROPFIND auf Root reicht — wenn die Auth/URL passt, kommen Items
        // (oder eine leere Liste) zurück. `getDirectoryContents('/')` ist die
        // Standard-Variante in der `webdav`-Lib.
        await client.getDirectoryContents('/');
        return true;
      } catch (err) {
        console.error(`[Storage] WebDAV-Verbindung fehlgeschlagen (${label}): ${err.message}`);
        return false;
      }
    },
  };
}

// ── SFTP-Adapter (Aufgabe 1224d) ───────────────────────────────────────────
//
// Datei-Transfer über SSH (`ssh2-sftp-client`). Authentifizierungs-Varianten:
//   - Password: `password` gesetzt
//   - Public-Key: `privateKey` (PEM-String) gesetzt, optional `passphrase`
// Beide Pfade laufen über dasselbe Adapter-Interface; `testConnection`
// versucht eine Connect+List und schließt sauber.
//
// SFTP hat keinen presigned-URL-Mechanismus — wie WebDAV läuft alles über
// den Server-Proxy. `uploadFile`/`downloadFile` öffnen eine Connection pro
// Aufruf (Pool-Optimierung könnte in einer späteren Welle kommen, aber für
// die übliche Datei-pro-Minute-Belastung im Wolke-Modul tut's eine direkte
// Connect/Operate/Close-Schleife).
function createSFTPAdapter({ host, port, username, password, privateKey, passphrase, basePath }, label) {
  if (!host || !username || (!password && !privateKey)) {
    return createNullAdapter(`${label}: host/username/password|privateKey unvollständig`);
  }
  const sshOpts = {
    host: String(host),
    port: Number(port) || 22,
    username: String(username),
    readyTimeout: 10_000,
  };
  if (privateKey) {
    sshOpts.privateKey = String(privateKey);
    if (passphrase) sshOpts.passphrase = String(passphrase);
  } else {
    sshOpts.password = String(password);
  }
  // basePath = absoluter Pfad auf dem Remote-Host, unter dem Aregoland seine
  // Storage-Keys ablegt. Wenn nicht gesetzt: `/aregoland-cloud` als
  // Default — der Nutzer kann es im Setup ändern.
  const root = String(basePath || '/aregoland-cloud').replace(/\/$/, '') || '';
  const normPath = (key) => {
    const rel = String(key).replace(/^\/+/, '');
    return root + '/' + rel;
  };

  async function withClient(fn) {
    const client = new SftpClient();
    try {
      await client.connect(sshOpts);
      return await fn(client);
    } finally {
      try { await client.end(); } catch {}
    }
  }

  return {
    kind: 'sftp',
    provider: label,
    host: String(host),
    port: Number(port) || 22,
    async uploadFile(key, buffer, _contentType) {
      const target = normPath(key);
      const dir = target.split('/').slice(0, -1).join('/');
      await withClient(async (client) => {
        if (dir) {
          try {
            const exists = await client.exists(dir);
            if (!exists) await client.mkdir(dir, true);
          } catch (err) {
            if (!String(err?.message || '').toLowerCase().includes('exist')) throw err;
          }
        }
        await client.put(buffer, target);
      });
    },
    async downloadFile(key) {
      const target = normPath(key);
      return withClient(async (client) => {
        const buf = await client.get(target);
        return Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
      });
    },
    async getFileUrl(/* key */) {
      throw new Error('sftp: kein presigned URL — Server-Proxy nutzen (downloadFile)');
    },
    async getUploadUrl(/* key, contentType */) {
      throw new Error('sftp: kein presigned URL — Server-Proxy nutzen (uploadFile)');
    },
    async deleteFile(key) {
      const target = normPath(key);
      await withClient(async (client) => {
        try {
          await client.delete(target);
        } catch (err) {
          // ssh2-sftp-client wirft bei No-Such-File einen Error mit `code` 2
          if (err?.code !== 2) throw err;
        }
      });
    },
    async testConnection() {
      try {
        await withClient(async (client) => {
          // List des Roots (oder Anlegen, wenn nicht da) reicht zur Verifikation.
          try {
            await client.list(root || '/');
          } catch (err) {
            if (err?.code === 2 && root) {
              await client.mkdir(root, true);
            } else {
              throw err;
            }
          }
        });
        return true;
      } catch (err) {
        console.error(`[Storage] SFTP-Verbindung fehlgeschlagen (${label}): ${err.message}`);
        return false;
      }
    },
  };
}

/**
 * Adapter aus Provider-Identifier + Config-Objekt bauen. Unbekannte Provider
 * fallen auf einen Null-Adapter zurück (Aufrufer-Fehler — die Endpoint-Schicht
 * lehnt unbekannte Provider beim Schreiben bereits ab).
 *
 * @param {string} provider — z.B. 'aregoland-hetzner'
 * @param {object} config — provider-spezifisch (für aregoland-hetzner ignoriert; aus env)
 * @returns {{uploadFile, getFileUrl, getUploadUrl, deleteFile, testConnection, kind, provider}}
 */
export function createStorageAdapter(provider, config = {}) {
  if (provider === 'aregoland-hetzner') {
    return createS3Adapter({
      endpoint: process.env.S3_ENDPOINT,
      region: process.env.S3_REGION || 'eu-central',
      accessKey: process.env.S3_ACCESS_KEY,
      secretKey: process.env.S3_SECRET_KEY,
      bucket: process.env.S3_BUCKET || 'aregoland',
    }, 'aregoland-hetzner');
  }
  if (provider === 'custom-s3') {
    // 1224d: vollwertiger Custom-S3-Pfad (MinIO, Wasabi, Backblaze, …).
    return createS3Adapter({
      endpoint: config.endpoint,
      region: config.region,
      accessKey: config.accessKey,
      secretKey: config.secretKey,
      bucket: config.bucket,
    }, 'custom-s3');
  }
  if (provider === 'webdav') {
    return createWebDAVAdapter({
      url: config.url,
      username: config.username,
      password: config.password,
    }, 'webdav');
  }
  if (provider === 'sftp') {
    return createSFTPAdapter({
      host: config.host,
      port: config.port,
      username: config.username,
      password: config.password,
      privateKey: config.privateKey,
      passphrase: config.passphrase,
      basePath: config.basePath,
    }, 'sftp');
  }
  return createNullAdapter(`unbekannter Provider "${provider}"`);
}

// Default-Adapter aus Umgebungs-Variablen — bedient alles, was nicht pro
// Space anders konfiguriert ist (Backups, alte Aufrufer ohne Space-Bezug).
export const defaultAdapter = createStorageAdapter(DEFAULT_STORAGE_PROVIDER);

// ── Aufgabe 1224b: Voll-Fehler-Klassifikation (pro Adapter-Kind) ─────────────
//
// Beim Schreiben durchläuft die Upload-Logik die Provider-Chain in Reihenfolge.
// Wenn ein Provider „voll" signalisiert, springt der Client auf den nächsten.
// Die Klassifizierung ist Adapter-spezifisch, weil jedes Backend „voll" anders
// nennt:
//   - S3 (inkl. Hetzner, MinIO, Wasabi, Backblaze): HTTP 507 InsufficientStorage,
//     413 PayloadTooLarge, oder per Error-Name `InsufficientStorage` /
//     `EntityTooLarge` / `QuotaExceeded`.
//   - OneDrive (Microsoft Graph): HTTP 507 oder Code `quotaLimitReached`.
//   - Google Drive: HTTP 403 mit Reason `storageQuotaExceeded`.
//   - WebDAV/NextCloud: HTTP 507 oder `insufficient-storage`-Body.
//   - SFTP: SSH-Error-Code 13 (quota exceeded) je nach Server.
// Sub c/d füllen die OneDrive/GDrive/NextCloud/SFTP-Pfade. Hier in Sub b sind
// die Branches schon angelegt, damit die Adapter sie übernehmen können.
export function isFullError(err, providerKind) {
  if (!err) return false;
  const name = String(err.name || err.Code || err.code || '');
  const status = err.$metadata?.httpStatusCode ?? err.statusCode ?? err.status;
  const message = String(err.message || '').toLowerCase();

  if (providerKind === 's3') {
    if (name === 'InsufficientStorage' || name === 'EntityTooLarge' || name === 'QuotaExceeded') return true;
    if (status === 507 || status === 413) return true;
    if (message.includes('insufficient storage') || message.includes('quota')) return true;
    return false;
  }
  if (providerKind === 'onedrive') {
    if (name === 'quotaLimitReached' || name === 'insufficientStorage') return true;
    if (status === 507) return true;
    return false;
  }
  if (providerKind === 'google-drive') {
    if (name === 'storageQuotaExceeded') return true;
    if (status === 403 && message.includes('quota')) return true;
    return false;
  }
  if (providerKind === 'webdav' || providerKind === 'nextcloud') {
    if (status === 507) return true;
    if (message.includes('insufficient-storage') || message.includes('quota')) return true;
    return false;
  }
  if (providerKind === 'sftp') {
    // ssh2-sftp-client Fehler: code 4 = failure, code 13 = quota exceeded
    if (err.code === 13 || name === 'QuotaExceeded') return true;
    if (message.includes('disk full') || message.includes('quota')) return true;
    return false;
  }
  // Null-Adapter / unbekannt: konservativ false — nicht versehentlich
  // weiterspringen, sondern den Fehler dem Caller geben.
  return false;
}

// Pro Provider-Identifier das passende Adapter-Kind (für isFullError).
export function adapterKindFor(provider) {
  if (provider === 'aregoland-hetzner' || provider === 'custom-s3') return 's3';
  if (provider === 'onedrive') return 'onedrive';
  if (provider === 'google-drive') return 'google-drive';
  if (provider === 'nextcloud') return 'nextcloud';
  if (provider === 'webdav') return 'webdav';
  if (provider === 'sftp') return 'sftp';
  return 'unknown';
}

// Provider, deren `config` Credentials enthält (S3-Secret, WebDAV-Password,
// SSH-Key-Material). Diese Configs werden auf der DB-Seite verschlüsselt
// (siehe `encryptConfig`/`decryptConfig` unten). Der Default-Provider und
// noch nicht angebundene Provider stehen hier explizit nicht drin.
export function providerNeedsCredentialEncryption(provider) {
  return provider === 'custom-s3' || provider === 'webdav' || provider === 'sftp';
}

// ── Aufgabe 1224d: Credential-Encryption-at-Rest ───────────────────────────
//
// Provider-Configs für `custom-s3`/`webdav`/`sftp` enthalten Credentials
// (Access/Secret-Keys, Passwörter, SSH-Privatschlüssel). Die landen in den
// `*_cloud_folder_providers`-Tabellen — also in der SQLite-Datei. Damit ein
// gestohlener DB-Dump nicht direkt die Creds preisgibt, werden Config-JSONs
// für diese Provider mit AES-256-GCM verschlüsselt, bevor sie geschrieben
// werden. Schlüssel: Server-Env `CREDENTIAL_KEY` (32-Byte-Wert; akzeptiert
// hex, base64 oder Klartext — Letzteres wird mit SHA-256 auf 32 Byte
// gekürzt, damit Aras' Server-Setup nicht hex-Magie braucht). Ohne gesetzten
// `CREDENTIAL_KEY` läuft der Server mit einem aus dem Hostnamen abgeleiteten
// Default-Schlüssel; das ist nur für lokale Smoke-Tests gedacht und logt
// beim Start eine Warnung.
//
// Format auf Disk: `enc:v1:<base64-iv12>:<base64-ciphertext+tag16>`. Wird
// vom Resolver beim Lesen wieder zu JSON entschlüsselt. Plaintext-JSON
// (alte Einträge oder solche von Providern ohne Cred-Encryption) bleibt
// erkennbar (beginnt mit `{`).
function resolveCredentialKey() {
  const raw = process.env.CREDENTIAL_KEY || '';
  if (!raw) {
    if (!resolveCredentialKey._warned) {
      console.warn('[Storage] CREDENTIAL_KEY nicht gesetzt — Fallback-Key aus Hostname (nur Dev/Smoke)');
      resolveCredentialKey._warned = true;
    }
    return createHash('sha256').update(`aregoland-dev-${process.env.HOSTNAME || 'local'}`).digest();
  }
  // Hex (64 chars) oder base64 (44 chars mit Padding) erkennen, sonst SHA-256.
  if (/^[0-9a-fA-F]{64}$/.test(raw)) return Buffer.from(raw, 'hex');
  try {
    const b = Buffer.from(raw, 'base64');
    if (b.length === 32) return b;
  } catch {}
  return createHash('sha256').update(raw).digest();
}

export function encryptConfigJson(plainJson) {
  if (typeof plainJson !== 'string' || plainJson.length === 0) return plainJson;
  const key = resolveCredentialKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plainJson, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  const payload = Buffer.concat([enc, tag]);
  return `enc:v1:${iv.toString('base64')}:${payload.toString('base64')}`;
}

export function decryptConfigJson(value) {
  if (typeof value !== 'string' || value.length === 0) return value;
  if (!value.startsWith('enc:v1:')) return value;
  const parts = value.split(':');
  // ["enc", "v1", "<iv>", "<payload>"]
  if (parts.length !== 4) return '{}';
  try {
    const iv = Buffer.from(parts[2], 'base64');
    const payload = Buffer.from(parts[3], 'base64');
    if (iv.length !== 12 || payload.length < 17) return '{}';
    const tag = payload.subarray(payload.length - 16);
    const ciphertext = payload.subarray(0, payload.length - 16);
    const key = resolveCredentialKey();
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return plain.toString('utf8');
  } catch (err) {
    console.error('[Storage] decryptConfigJson:', err.message);
    return '{}'; // Defensiv: kaputter Eintrag → Null-Adapter
  }
}

// Beim Schreiben pro Eintrag entscheiden, ob verschlüsselt werden soll.
// `aregoland-hetzner` braucht keine Encryption (Config ist immer leeres
// Objekt, Creds aus Env). Provider in `providerNeedsCredentialEncryption`
// werden verschlüsselt, alle übrigen plain abgelegt.
export function maybeEncryptConfigJson(provider, plainJson) {
  if (providerNeedsCredentialEncryption(provider)) return encryptConfigJson(plainJson);
  return plainJson;
}

// Pro-Space-Adapter werden gecacht, um S3Client-Instanzen nicht bei jedem
// Request neu zu bauen. Cache-Key ist provider + Config-Hash. Bei 'aregoland-
// hetzner' (Default) wird stets der gemeinsame `defaultAdapter` zurückgeliefert.
const adapterCache = new Map();

function configHash(config) {
  if (!config || typeof config !== 'object') return '';
  return JSON.stringify(Object.keys(config).sort().map(k => [k, config[k]]));
}

function getOrBuildAdapter(provider, config) {
  if (provider === DEFAULT_STORAGE_PROVIDER) return defaultAdapter;
  const key = `${provider}:${configHash(config)}`;
  const cached = adapterCache.get(key);
  if (cached) return cached;
  const built = createStorageAdapter(provider, config);
  adapterCache.set(key, built);
  return built;
}

/**
 * Provider-Auflösung für einen Space (optional Raum-Override).
 * Reihenfolge: (space_id, room_id) → (space_id, '') → Default.
 *
 * @param {object} db sql.js-Instanz (server.js)
 * @param {string} spaceId
 * @param {string} [roomId] leer = Haus-weit
 */
export function resolveSpaceAdapter(db, spaceId, roomId = '') {
  if (!spaceId) return defaultAdapter;
  try {
    // Raum-Override zuerst
    if (roomId) {
      const r = db.exec(
        `SELECT provider, config FROM space_storage_providers WHERE space_id = ? AND room_id = ?`,
        [String(spaceId), String(roomId)],
      );
      if (r.length && r[0].values.length) {
        const [provider, configJson] = r[0].values[0];
        let cfg = {};
        try { cfg = configJson ? JSON.parse(configJson) : {}; } catch { cfg = {}; }
        return getOrBuildAdapter(String(provider), cfg);
      }
    }
    // Haus-weiter Eintrag
    const r2 = db.exec(
      `SELECT provider, config FROM space_storage_providers WHERE space_id = ? AND room_id = ''`,
      [String(spaceId)],
    );
    if (r2.length && r2[0].values.length) {
      const [provider, configJson] = r2[0].values[0];
      let cfg = {};
      try { cfg = configJson ? JSON.parse(configJson) : {}; } catch { cfg = {}; }
      return getOrBuildAdapter(String(provider), cfg);
    }
  } catch (err) {
    console.error('[Storage] resolveSpaceAdapter:', err.message);
  }
  return defaultAdapter;
}

// ── Aufgabe 1224b: Chain-Resolver (`*_cloud_folder_providers`) ─────────────
//
// Geordnete Provider-Liste pro Top-Ordner. Schreib-Pfad probiert die Liste in
// Reihenfolge: Erfolg ist „erste Adapter, die nicht voll meldet". Fallback-
// Reihenfolge wenn kein Chain-Eintrag vorhanden:
//   1) Bei Haus-Wolke: Haus-Binding aus `space_storage_providers` (Sub e)
//   2) Sonst: Server-Default (`aregoland-hetzner`)
//
// Rückgabe: `[{ position, provider, config, adapter }, …]`.
//
// @param {object} db sql.js-Instanz
// @param {'user'|'space'} kind
// @param {string} folderId — Top-Ordner-ID
// @param {{spaceId?: string}} [fallbackContext] — bei kind='space' nötig für
//   das Legacy-Space-Binding-Fallback
export function resolveCloudFolderAdapterChain(db, kind, folderId, fallbackContext = {}) {
  const table = kind === 'space' ? 'space_cloud_folder_providers' : 'user_cloud_folder_providers';
  let rows = [];
  if (db && folderId) {
    try {
      const r = db.exec(
        `SELECT position, provider, config FROM ${table} WHERE folder_id = ? ORDER BY position ASC`,
        [String(folderId)],
      );
      rows = r.length && r[0].values.length ? r[0].values : [];
    } catch (err) {
      console.error('[Storage] resolveCloudFolderAdapterChain:', err.message);
    }
  }
  // Fallback: Legacy-Binding aus Sub e (Haus-Wolke) oder Server-Default
  if (!rows.length) {
    if (kind === 'space' && fallbackContext.spaceId) {
      try {
        const sr = db.exec(
          `SELECT provider, config FROM space_storage_providers WHERE space_id = ? AND room_id = ''`,
          [String(fallbackContext.spaceId)],
        );
        if (sr.length && sr[0].values.length) {
          rows = [[0, sr[0].values[0][0], sr[0].values[0][1]]];
        }
      } catch {}
    }
    if (!rows.length) {
      rows = [[0, DEFAULT_STORAGE_PROVIDER, '{}']];
    }
  }
  return rows.map(([position, provider, configJson]) => {
    let cfg = {};
    try {
      // 1224d: Config kann verschlüsselt sein (enc:v1:…) — Resolver
      // entschlüsselt transparent, sodass Verbraucher die Klartext-Config
      // sehen. Plain-JSON-Einträge (aregoland-hetzner, Legacy, Migration)
      // gehen ungetroffen durch.
      const json = configJson ? decryptConfigJson(String(configJson)) : '';
      cfg = json ? JSON.parse(json) : {};
    } catch { cfg = {}; }
    const adapter = getOrBuildAdapter(String(provider), cfg);
    return {
      position: Number(position) || 0,
      provider: String(provider),
      config: cfg,
      adapter,
      kind: adapterKindFor(String(provider)),
    };
  });
}

// ── Backward-kompatible Top-Level-Funktionen ───────────────────────────────
// Diese werden weiter für Endpoints ohne Space-Kontext genutzt (Backup-Upload/
// -Download in /backup/*). Sie delegieren auf den Default-Adapter.
export async function uploadFile(key, buffer, contentType) {
  return defaultAdapter.uploadFile(key, buffer, contentType);
}
export async function getFileUrl(key) {
  return defaultAdapter.getFileUrl(key);
}
export async function getUploadUrl(key, contentType) {
  return defaultAdapter.getUploadUrl(key, contentType);
}
export async function deleteFile(key) {
  return defaultAdapter.deleteFile(key);
}
export async function testConnection() {
  return defaultAdapter.testConnection();
}
