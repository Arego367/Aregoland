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

// Liste der Provider-Identifier, die der Server kennt (Adapter-Factory + Resolver
// können sie aufbauen). Endpoint-Validation lehnt unbekannte Provider ab.
// `aregoland-hetzner` bleibt hier registriert für server-interne Pfade
// (Raum-Anhänge-Default in Card 6.73 Sub e, Backup-Pfade, Aras' Test-Account)
// — der Endkunden-Auswahl-Pfad nutzt seit 1227b nur noch die ACCEPTED-Liste.
export const KNOWN_STORAGE_PROVIDERS = Object.freeze([
  'aregoland-hetzner',
  'custom-s3',
  'onedrive',
  'google-drive',
  'nextcloud',
  'webdav',
  'sftp',
  'aregoland-desktop',
]);

// Provider, die Endkunden in der Chain-Auswahl angeboten bekommen
// (PUT /space-storage-provider, /user-cloud-folder/:id/providers,
// /space-cloud-folder/:id/providers). 1224d schaltet die drei generischen
// Protokoll-Adapter frei; 1224c die drei großen Anbieter — OneDrive und
// Google Drive über OAuth 2.0, NextCloud als vor-konfigurierter WebDAV-Pfad
// mit App-Password. Credentials liegen im `user_cloud_provider_accounts`-
// Wallet (Verwaltung über /user-cloud-provider), die Chain-Konfig verweist
// nur noch via `account_id` darauf.
//
// **1227b (Mai 2026):** `aregoland-hetzner` wurde aus der Endkunden-Auswahl
// entfernt. Aras-Strategie-Entscheidung im Cluster 1227: Aregoland verkauft
// keinen Speicher mehr — der Bucket bleibt server-intern (Raum-Anhänge,
// Backups, Test-Account, ~1 TB hart begrenzt). Der Adapter ist weiterhin in
// `KNOWN_STORAGE_PROVIDERS` und voll funktional; nur die Endkunden-Chain-
// Validierung lehnt ihn jetzt ab. Bestehende Top-Ordner mit `aregoland-
// hetzner` in der Chain laufen unverändert weiter — die Validierung greift
// erst beim nächsten PUT.
// **524bq (Juni 2026):** `sftp` wurde aus der Endkunden-Auswahl entfernt
// (Aras-Entscheidung: SFTP erstmal weglassen, keine Hinweise in der App). SFTP
// braucht für den Direkt-Transfer einen geprüften SSH-Baustein, den wir nicht
// selbst nachbauen — also vorerst gar nicht anbieten. Der Adapter bleibt wie bei
// `aregoland-hetzner` server-intern in `KNOWN_STORAGE_PROVIDERS` und fällt mit
// dem Server-Byte-Proxy (A6b/524ak, samt `ssh2-sftp-client`/524j) ganz weg.
export const ACCEPTED_STORAGE_PROVIDERS = Object.freeze([
  'custom-s3',
  'webdav',
  'onedrive',
  'google-drive',
  'nextcloud',
  'aregoland-desktop',
]);

// Provider, deren Account-Auflösung über `user_cloud_provider_accounts` läuft
// (statt Klartext-Config in der Chain). Chain-Config-Format für diese Provider
// ist `{ "account_id": "<uuid>" }`. Sub d-Adapter (custom-s3, webdav, sftp)
// bleiben bei Klartext-Config in der Chain — der Setup-Dialog dort gibt direkt
// Endpoint/Credentials ein, ohne Wallet-Indirection. NextCloud nutzt das Wallet
// damit der Nutzer denselben NextCloud-Account in mehreren Ordnern wiederverwenden
// kann, ohne URL+App-Password mehrfach einzutippen.
export const ACCOUNT_BASED_PROVIDERS = Object.freeze(['onedrive', 'google-drive', 'nextcloud']);

// 266c (Card 10.2 Sicherheit): Cred-basierte Provider tragen Klartext-Secrets
// in ihrer Chain-Config. Diese Felder dürfen die API **nie** ausliefern — die
// Provider-GETs maskieren sie über `maskCredConfig` zu `publicConfig`. Beim
// Speichern (PUT) füllt `mergeCredSecrets` ein leeres Feld wieder aus dem
// gespeicherten Stand auf, sodass der Editor (ProviderChainSheet) mit leeren
// Passwort-Feldern arbeiten kann, ohne ein vorhandenes Secret zu verlieren.
export const CRED_SECRET_FIELDS = Object.freeze({
  'custom-s3': ['secretKey'],
  'webdav': ['password'],
  'sftp': ['password', 'privateKey', 'passphrase'],
});

// Liefert die Frontend-sichere Form einer Cred-Provider-Config: alle Secret-
// Felder entfernt. Non-Secret-Felder (endpoint/bucket/accessKey, url/username,
// host/port/username/basePath) bleiben, damit der Editor sie wieder anzeigt.
export function maskCredConfig(provider, cfg) {
  const secrets = CRED_SECRET_FIELDS[String(provider)];
  if (!secrets || !cfg || typeof cfg !== 'object') return cfg;
  const out = {};
  for (const [k, v] of Object.entries(cfg)) {
    if (!secrets.includes(k)) out[k] = v;
  }
  return out;
}

// Stabiler Identitäts-Schlüssel eines Cred-Provider-Eintrags aus seinen Non-
// Secret-Identitäts-Feldern (z.B. „custom-s3|endpoint|bucket|accessKey"). Dient
// dem PUT-Merge: ein eingehender Eintrag wird dem gespeicherten Eintrag mit
// gleichem Schlüssel zugeordnet, um dessen Secret zu übernehmen. Ändert der
// Nutzer ein Identitäts-Feld (anderer Server/Bucket/Account), ändert sich der
// Schlüssel — das Secret wird dann nicht übernommen und muss neu gesetzt werden.
const CRED_IDENTITY_FIELDS = Object.freeze({
  'custom-s3': ['endpoint', 'bucket', 'accessKey'],
  'webdav': ['url', 'username'],
  'sftp': ['host', 'port', 'username'],
});
export function credIdentityKey(provider, cfg) {
  const prov = String(provider);
  const fields = CRED_IDENTITY_FIELDS[prov];
  if (!fields || !cfg || typeof cfg !== 'object') return null;
  return prov + '|' + fields.map((f) => String(cfg[f] ?? '')).join('|');
}

// PUT-Merge: kommt ein Secret-Feld leer/fehlend rein (Editor hatte es maskiert),
// wird der gespeicherte Wert aus `existingCfg` übernommen. Ein nicht-leerer
// neuer Wert überschreibt. So bleibt ein Passwort erhalten, wenn der Nutzer nur
// ein Non-Secret-Feld ändert, lässt sich aber jederzeit neu setzen.
export function mergeCredSecrets(provider, incomingCfg, existingCfg) {
  const secrets = CRED_SECRET_FIELDS[String(provider)];
  if (!secrets || !existingCfg || typeof existingCfg !== 'object') return incomingCfg;
  const out = { ...(incomingCfg && typeof incomingCfg === 'object' ? incomingCfg : {}) };
  for (const field of secrets) {
    const incoming = out[field];
    if ((incoming === undefined || incoming === null || incoming === '') && existingCfg[field]) {
      out[field] = existingCfg[field];
    }
  }
  return out;
}

// Server-interner Fallback-Provider. Wird genutzt von Code-Pfaden ohne Nutzer-
// Kontext: Raum-Anhänge-Default (`resolveSpaceAdapter`-Fallback in
// `signaling-server/server.js`, Card 6.73 Sub e), Backup-Schreiber,
// Migration-Pfade. **Endkunden bekommen diesen Wert nicht angezeigt** — der
// Erst-Setup-Wizard (1227e, Folge-Aufgabe) führt durch eine explizite Wahl
// zwischen PC-Wolke (1227a), OneDrive/Google Drive (1224c) und Eigener Server
// (1224d). Übergangsfenster bis der Wizard live ist: neue Setups ohne Wahl
// fallen auf diesen Wert zurück — temporär OK, weil keine Strategie-Lücke
// entsteht (siehe 1227-Cluster-Eltern und 1227b-Verlauf).
export const DEFAULT_STORAGE_PROVIDER = 'aregoland-hetzner';

// Aufgabe 1227a: client-seitiger Adapter für die Aregoland-Desktop-App
// (Tauri-PC-Wolke). Die eigentlichen Bytes liegen auf dem PC des Nutzers, im
// Ordner, den er beim Tauri-Erststart ausgewählt hat — der Aregoland-Server
// fasst sie nie an. Upload-/Download-URL-Endpoints geben hier einen
// `tauri-bridge:<storage_key>`-Marker zurück; die Tauri-Frontend-Bridge
// (window.__TAURI__ vorhanden) fängt diese URL-Form ab und ruft die eigenen
// Rust-Befehle (`desktop_write_file`, `desktop_read_file`, …) über
// `@tauri-apps/api/core` (`invoke`) auf — kein `@tauri-apps/api/fs`.
//
// Web-Browser-Clients ohne Tauri sehen den Marker und liefern eine ehrliche
// "Datei liegt auf deinem PC — öffne Aregoland-Desktop, um sie zu erreichen"
// -Meldung. Cross-Device-Zugriff (anderes Aregoland-Gerät → Tauri-PC) folgt
// in 1227c über einen WebSocket-Proxy plus Inbox-Anfrage-Pufferung.
function createDesktopBridgeAdapter() {
  return {
    kind: 'desktop',
    provider: 'aregoland-desktop',
    async uploadFile() {
      throw new Error('aregoland-desktop: Bytes liegen auf dem Endgerät, kein Server-Upload-Pfad');
    },
    async getUploadUrl(key /* , contentType */) {
      return `tauri-bridge:${key}`;
    },
    async getFileUrl(key) {
      return `tauri-bridge:${key}`;
    },
    async deleteFile(/* key */) {
      // Server-seitig kein Bytes-Löschen — die Tauri-App räumt den lokalen
      // Ordner selbst, beim nächsten Öffnen (oder in 1227c über den WS-Pfad).
      // Idempotent ohne Throw, damit kaskadierende Ordner-Löschungen nicht
      // an einem nicht-erreichbaren Endgerät scheitern.
    },
    async testConnection() {
      // Der Adapter selbst ist immer verfügbar — ob eine Tauri-App offen ist,
      // entscheidet sich erst clientseitig. Test-Pfad meldet "ok".
      return true;
    },
  };
}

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
    // 488d: Gesamt-Kontingent in Bytes (used + available), wenn der Server es per
    // WebDAV-Quota meldet (NextCloud tut das). `available` kann "unknown"/
    // "unlimited" sein → dann kein verlässliches Limit, wir geben null zurück.
    async getQuota() {
      try {
        const q = await client.getQuota();
        if (!q || typeof q.available !== 'number') return null;
        const used = Number(q.used) || 0;
        const total = used + q.available;
        return total > 0 ? total : null;
      } catch (err) {
        console.error(`[Storage] WebDAV-Quota nicht ermittelbar (${label}): ${err.message}`);
        return null;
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

// ── NextCloud-Adapter (Aufgabe 1224c) ──────────────────────────────────────
//
// NextCloud spricht WebDAV unter `<server>/remote.php/dav/files/<username>/`.
// Setup ist denkbar einfach: Nutzer kopiert seine NextCloud-URL, gibt Username
// und ein App-Password an (Settings → Sicherheit → Geräte & Sitzungen → App-
// Password generieren). Das ist der „klein-und-einfach"-Pfad für DSGVO-konformen
// Selbst-Host und kostet null Klick-Arbeit bei Microsoft/Google.
//
// Konstruktion: der NextCloud-Adapter delegiert intern an `createWebDAVAdapter`
// mit der voll aufgelösten URL. Identisches Adapter-Interface, identische
// Proxy-Anbindung (kein presigned URL, weil Credentials nie an den Client gehen).
// Der einzige Unterschied zum generischen `webdav`-Adapter ist die URL-Komposition
// und der `kind` für `isFullError` (`nextcloud` statt `webdav` — Server-Quirks
// können später unterschieden werden).
function createNextcloudAdapter({ url, username, password }, label) {
  if (!url || !username) {
    return createNullAdapter(`${label}: url/username unvollständig`);
  }
  const baseUrl = String(url).replace(/\/$/, '');
  const davUrl = `${baseUrl}/remote.php/dav/files/${encodeURIComponent(String(username))}`;
  const inner = createWebDAVAdapter({ url: davUrl, username, password }, 'nextcloud');
  // Falls die WebDAV-Konstruktion zum Null-Adapter zurückgefallen ist (z.B.
  // weil das Password fehlt), durchreichen — sonst die kind/provider-Felder
  // auf NextCloud-Werte schärfen.
  if (inner.kind === 'null') return inner;
  return {
    ...inner,
    kind: 'nextcloud',
    provider: label,
    url: baseUrl,
  };
}

// ── OneDrive-Adapter (Aufgabe 1224c) ──────────────────────────────────────
//
// Microsoft Graph API, OAuth 2.0 mit Refresh-Token-Rotation. Endpoints:
//   - Upload kleiner Dateien (<= 4 MiB):  PUT /me/drive/root:<path>:/content
//   - Upload große Dateien:               POST .../createUploadSession (chunked)
//   - Download:                           GET  /me/drive/root:<path>:/content
//   - Delete:                             DELETE /me/drive/root:<path>
//   - Test (whoami):                      GET /me
//
// Phase-1 nimmt nur den einfachen PUT-Pfad — passt für Aregoland-übliche
// Datei-Größen (Fotos, Dokumente, Akten). Chunked-Upload kommt in einer Folge-
// Welle wenn echte Bedarfsfälle (>4 MiB) auftauchen.
//
// Refresh-Token-Handling: Access-Tokens werden im RAM gehalten (5-Min-Skew vor
// Ablauf neu geholt). Bei 401 wird einmalig refresht und der Call wiederholt.
// `persistTokens(updated)` ist eine Callback, die der Server in
// `user_cloud_provider_accounts` schreibt — bei Microsoft rotiert auch das
// Refresh-Token, daher mitschreiben. Wenn `persistTokens` fehlt, läuft der
// Adapter trotzdem (RAM-only) und der nächste Server-Restart refresht erneut.
//
// `kind: 'onedrive'` → kein presigned URL. Upload/Download laufen wie bei
// WebDAV über `/user-cloud-proxy/{upload,download}` mit Token-Auth.
function createOneDriveAdapter({ refreshToken, clientId, clientSecret, accessToken, expiresAt, persistTokens }, label) {
  if (!refreshToken || !clientId || !clientSecret) {
    return createNullAdapter(`${label}: refreshToken/clientId/clientSecret unvollständig`);
  }
  let currentAccess = accessToken || null;
  let currentRefresh = String(refreshToken);
  let currentExpiresAt = Number(expiresAt) || 0;
  const graphBase = process.env.MS_GRAPH_BASE || 'https://graph.microsoft.com/v1.0';
  const oauthBase = process.env.MS_OAUTH_BASE || 'https://login.microsoftonline.com/common/oauth2/v2.0';
  const normPath = (key) => '/' + String(key).replace(/^\/+/, '');

  async function refreshAccessToken() {
    const params = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: currentRefresh,
      grant_type: 'refresh_token',
      scope: 'Files.ReadWrite offline_access',
    });
    const res = await fetch(`${oauthBase}/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      const err = new Error(`onedrive-token-refresh ${res.status}: ${text.slice(0, 200)}`);
      err.statusCode = res.status;
      throw err;
    }
    const json = await res.json();
    currentAccess = String(json.access_token || '');
    currentExpiresAt = Date.now() + Math.max(60, Number(json.expires_in || 3600)) * 1000;
    if (json.refresh_token) currentRefresh = String(json.refresh_token);
    if (typeof persistTokens === 'function') {
      try {
        await persistTokens({
          refresh_token: currentRefresh,
          access_token: currentAccess,
          expires_at: currentExpiresAt,
        });
      } catch (err) {
        console.warn(`[Storage] onedrive persistTokens: ${err.message}`);
      }
    }
    return currentAccess;
  }

  async function ensureAccessToken() {
    if (!currentAccess || Date.now() >= currentExpiresAt - 60_000) {
      await refreshAccessToken();
    }
    return currentAccess;
  }

  async function graphFetch(pathOrUrl, init = {}, { retryOn401 = true } = {}) {
    const token = await ensureAccessToken();
    const url = pathOrUrl.startsWith('http') ? pathOrUrl : `${graphBase}${pathOrUrl}`;
    const headers = { ...(init.headers || {}), Authorization: `Bearer ${token}` };
    const res = await fetch(url, { ...init, headers });
    if (res.status === 401 && retryOn401) {
      await refreshAccessToken();
      return graphFetch(pathOrUrl, init, { retryOn401: false });
    }
    return res;
  }

  return {
    kind: 'onedrive',
    provider: label,
    async uploadFile(key, buffer, contentType) {
      const path = normPath(key);
      // Pfad-Encoding für Graph: Pfade hinter `/me/drive/root:` werden URL-
      // encoded, Slashes bleiben Slashes.
      const encoded = path.split('/').map((s) => encodeURIComponent(s)).join('/');
      const res = await graphFetch(`/me/drive/root:${encoded}:/content`, {
        method: 'PUT',
        headers: { 'Content-Type': contentType || 'application/octet-stream' },
        body: buffer,
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        let parsed; try { parsed = JSON.parse(text); } catch {}
        const err = new Error(`onedrive-upload ${res.status}: ${text.slice(0, 200)}`);
        err.statusCode = res.status;
        err.code = parsed?.error?.code || '';
        err.name = err.code || err.name;
        throw err;
      }
    },
    async downloadFile(key) {
      const path = normPath(key);
      const encoded = path.split('/').map((s) => encodeURIComponent(s)).join('/');
      const res = await graphFetch(`/me/drive/root:${encoded}:/content`);
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        const err = new Error(`onedrive-download ${res.status}: ${text.slice(0, 200)}`);
        err.statusCode = res.status;
        throw err;
      }
      const ab = await res.arrayBuffer();
      return Buffer.from(ab);
    },
    async getFileUrl(/* key */) {
      throw new Error('onedrive: kein presigned URL — Server-Proxy nutzen (downloadFile)');
    },
    async getUploadUrl(/* key, contentType */) {
      throw new Error('onedrive: kein presigned URL — Server-Proxy nutzen (uploadFile)');
    },
    async deleteFile(key) {
      const path = normPath(key);
      const encoded = path.split('/').map((s) => encodeURIComponent(s)).join('/');
      const res = await graphFetch(`/me/drive/root:${encoded}`, { method: 'DELETE' });
      // 404 ist idempotent — schon weg.
      if (!res.ok && res.status !== 404) {
        const text = await res.text().catch(() => '');
        throw new Error(`onedrive-delete ${res.status}: ${text.slice(0, 200)}`);
      }
    },
    async testConnection() {
      try {
        const res = await graphFetch('/me');
        if (!res.ok) {
          const text = await res.text().catch(() => '');
          console.error(`[Storage] OneDrive-Verbindung fehlgeschlagen (${label}): ${res.status} ${text.slice(0, 100)}`);
          return false;
        }
        return true;
      } catch (err) {
        console.error(`[Storage] OneDrive-Verbindung fehlgeschlagen (${label}): ${err.message}`);
        return false;
      }
    },
    // 488d: Gesamt-Kontingent in Bytes — Microsoft Graph liefert `quota.total`
    // pro Drive. Null, wenn der Wert fehlt.
    async getQuota() {
      try {
        const res = await graphFetch('/me/drive');
        if (!res.ok) return null;
        const j = await res.json().catch(() => null);
        const total = j?.quota?.total;
        return (typeof total === 'number' && total > 0) ? total : null;
      } catch (err) {
        console.error(`[Storage] OneDrive-Quota nicht ermittelbar (${label}): ${err.message}`);
        return null;
      }
    },
  };
}

// ── Google-Drive-Adapter (Aufgabe 1224c) ───────────────────────────────────
//
// Google Drive API v3, OAuth 2.0. Google rotiert Refresh-Tokens nicht (anders
// als Microsoft) — `persistTokens` schreibt nur den Access-Token-Update.
//
// Drive operiert nicht auf Pfaden, sondern auf File-IDs. Aregoland-`storage_key`
// ist daher hier ein Drive-File-ID, kein Pfad. Beim Upload erzeugt der Adapter
// eine neue Drive-Datei (multipart-Upload mit `name = key`) und gibt **die
// File-ID als neuen storage_key** zurück. Damit das mit der bestehenden
// upload-url-Schicht zusammenpasst (die einen Storage-Key vor dem Upload
// erwartet), funktioniert der Drive-Upload nur über den Server-Proxy: der
// Server-Proxy ruft `uploadFile(storage_key, ...)` auf und benutzt
// `storage_key` einfach als Drive-Datei-Name. Beim Commit-Endpoint speichert
// der Server zusätzlich die zurückgegebene File-ID in `storage_key`, sodass
// Download/Delete daran arbeiten können.
//
// Phase-1-Vereinfachung: alle Drive-Dateien landen im Anbieter-Root (kein
// Aregoland-spezifischer Ordner). Folge-Welle kann pro Aregoland-Top-Ordner
// einen Drive-Ordner spiegeln. Funktioniert solange der Nutzer Aregoland-
// Dateien nicht selbst im Drive umsortiert.
//
// `kind: 'google-drive'` → kein presigned URL.
function createGoogleDriveAdapter({ refreshToken, clientId, clientSecret, accessToken, expiresAt, folderId, persistTokens }, label) {
  if (!refreshToken || !clientId || !clientSecret) {
    return createNullAdapter(`${label}: refreshToken/clientId/clientSecret unvollständig`);
  }
  let currentAccess = accessToken || null;
  let currentExpiresAt = Number(expiresAt) || 0;
  const driveBase = process.env.GDRIVE_BASE || 'https://www.googleapis.com';
  const oauthBase = process.env.GDRIVE_OAUTH_BASE || 'https://oauth2.googleapis.com';
  const parentFolderId = folderId || 'root';

  async function refreshAccessToken() {
    const params = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    });
    const res = await fetch(`${oauthBase}/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      const err = new Error(`google-drive-token-refresh ${res.status}: ${text.slice(0, 200)}`);
      err.statusCode = res.status;
      throw err;
    }
    const json = await res.json();
    currentAccess = String(json.access_token || '');
    currentExpiresAt = Date.now() + Math.max(60, Number(json.expires_in || 3600)) * 1000;
    if (typeof persistTokens === 'function') {
      try {
        await persistTokens({
          access_token: currentAccess,
          expires_at: currentExpiresAt,
        });
      } catch (err) {
        console.warn(`[Storage] google-drive persistTokens: ${err.message}`);
      }
    }
    return currentAccess;
  }

  async function ensureAccessToken() {
    if (!currentAccess || Date.now() >= currentExpiresAt - 60_000) {
      await refreshAccessToken();
    }
    return currentAccess;
  }

  async function driveFetch(path, init = {}, { retryOn401 = true } = {}) {
    const token = await ensureAccessToken();
    const url = path.startsWith('http') ? path : `${driveBase}${path}`;
    const headers = { ...(init.headers || {}), Authorization: `Bearer ${token}` };
    const res = await fetch(url, { ...init, headers });
    if (res.status === 401 && retryOn401) {
      await refreshAccessToken();
      return driveFetch(path, init, { retryOn401: false });
    }
    return res;
  }

  // Drive-File suchen anhand des `appProperties.aregolandStorageKey`-Tags.
  // Wir taggen jede Aregoland-Datei beim Upload, sodass Download/Delete sie
  // wiederfindet — wenn der Nutzer in Drive umbenennt oder verschiebt, bleibt
  // die App-Property erhalten.
  async function findByStorageKey(key) {
    const q = encodeURIComponent(`appProperties has { key='aregolandStorageKey' and value='${String(key).replace(/'/g, "\\'")}' } and trashed=false`);
    const res = await driveFetch(`/drive/v3/files?q=${q}&fields=files(id,name,size)&spaces=drive`);
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`google-drive-find ${res.status}: ${text.slice(0, 200)}`);
    }
    const json = await res.json();
    return Array.isArray(json.files) && json.files.length ? json.files[0] : null;
  }

  return {
    kind: 'google-drive',
    provider: label,
    async uploadFile(key, buffer, contentType) {
      // Multipart-Upload: ein JSON-Metadaten-Teil + Binär-Inhalt-Teil.
      // `appProperties.aregolandStorageKey` ist der Aregoland-eigene Schlüssel
      // (Drive eigene file-IDs sind opak).
      const metadata = {
        name: String(key).split('/').pop() || String(key),
        parents: [parentFolderId],
        appProperties: { aregolandStorageKey: String(key) },
      };
      const boundary = `aregoland-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
      const parts = [
        `--${boundary}\r\n`,
        'Content-Type: application/json; charset=UTF-8\r\n\r\n',
        JSON.stringify(metadata),
        `\r\n--${boundary}\r\n`,
        `Content-Type: ${contentType || 'application/octet-stream'}\r\n\r\n`,
      ];
      const body = Buffer.concat([
        Buffer.from(parts.join(''), 'utf8'),
        Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer),
        Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8'),
      ]);
      const existing = await findByStorageKey(key).catch(() => null);
      if (existing) {
        // Update statt Create — überschreibt den Inhalt, Metadata bleibt.
        const res = await driveFetch(`/upload/drive/v3/files/${existing.id}?uploadType=media`, {
          method: 'PATCH',
          headers: { 'Content-Type': contentType || 'application/octet-stream' },
          body: Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer),
        });
        if (!res.ok) {
          const text = await res.text().catch(() => '');
          const err = new Error(`google-drive-update ${res.status}: ${text.slice(0, 200)}`);
          err.statusCode = res.status;
          try { err.name = JSON.parse(text)?.error?.errors?.[0]?.reason || err.name; } catch {}
          throw err;
        }
        return;
      }
      const res = await driveFetch(`/upload/drive/v3/files?uploadType=multipart`, {
        method: 'POST',
        headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
        body,
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        const err = new Error(`google-drive-upload ${res.status}: ${text.slice(0, 200)}`);
        err.statusCode = res.status;
        try { err.name = JSON.parse(text)?.error?.errors?.[0]?.reason || err.name; } catch {}
        throw err;
      }
    },
    async downloadFile(key) {
      const file = await findByStorageKey(key);
      if (!file) {
        const err = new Error(`google-drive-download: storage_key "${key}" nicht gefunden`);
        err.statusCode = 404;
        throw err;
      }
      const res = await driveFetch(`/drive/v3/files/${file.id}?alt=media`);
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`google-drive-download ${res.status}: ${text.slice(0, 200)}`);
      }
      const ab = await res.arrayBuffer();
      return Buffer.from(ab);
    },
    async getFileUrl(/* key */) {
      throw new Error('google-drive: kein presigned URL — Server-Proxy nutzen (downloadFile)');
    },
    async getUploadUrl(/* key, contentType */) {
      throw new Error('google-drive: kein presigned URL — Server-Proxy nutzen (uploadFile)');
    },
    async deleteFile(key) {
      const file = await findByStorageKey(key).catch(() => null);
      if (!file) return; // 404 idempotent
      const res = await driveFetch(`/drive/v3/files/${file.id}`, { method: 'DELETE' });
      if (!res.ok && res.status !== 404) {
        const text = await res.text().catch(() => '');
        throw new Error(`google-drive-delete ${res.status}: ${text.slice(0, 200)}`);
      }
    },
    async testConnection() {
      try {
        const res = await driveFetch('/drive/v3/about?fields=user(emailAddress)');
        if (!res.ok) {
          const text = await res.text().catch(() => '');
          console.error(`[Storage] Google-Drive-Verbindung fehlgeschlagen (${label}): ${res.status} ${text.slice(0, 100)}`);
          return false;
        }
        return true;
      } catch (err) {
        console.error(`[Storage] Google-Drive-Verbindung fehlgeschlagen (${label}): ${err.message}`);
        return false;
      }
    },
    // 488d: Gesamt-Kontingent in Bytes — Drive `about.storageQuota.limit`.
    // Unbegrenzte Konten (Workspace) lassen `limit` weg → null.
    async getQuota() {
      try {
        const res = await driveFetch('/drive/v3/about?fields=storageQuota');
        if (!res.ok) return null;
        const j = await res.json().catch(() => null);
        const limit = j?.storageQuota?.limit;
        const n = limit != null ? Number(limit) : NaN;
        return Number.isFinite(n) && n > 0 ? n : null;
      } catch (err) {
        console.error(`[Storage] Google-Drive-Quota nicht ermittelbar (${label}): ${err.message}`);
        return null;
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
  if (provider === 'nextcloud') {
    return createNextcloudAdapter({
      url: config.url,
      username: config.username,
      password: config.password,
    }, 'nextcloud');
  }
  if (provider === 'onedrive') {
    return createOneDriveAdapter({
      refreshToken: config.refresh_token,
      clientId: config.client_id || process.env.ONEDRIVE_CLIENT_ID,
      clientSecret: config.client_secret || process.env.ONEDRIVE_CLIENT_SECRET,
      accessToken: config.access_token,
      expiresAt: config.expires_at,
      persistTokens: config.persist_tokens,
    }, 'onedrive');
  }
  if (provider === 'google-drive') {
    return createGoogleDriveAdapter({
      refreshToken: config.refresh_token,
      clientId: config.client_id || process.env.GDRIVE_CLIENT_ID,
      clientSecret: config.client_secret || process.env.GDRIVE_CLIENT_SECRET,
      accessToken: config.access_token,
      expiresAt: config.expires_at,
      folderId: config.folder_id,
      persistTokens: config.persist_tokens,
    }, 'google-drive');
  }
  if (provider === 'aregoland-desktop') {
    // 1227a: kein server-seitiger Storage — der Adapter mintet `tauri-bridge:`-
    // Marker, die Tauri-App löst sie auf den lokalen Wolke-Ordner auf.
    return createDesktopBridgeAdapter();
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
  if (provider === 'aregoland-desktop') return 'desktop';
  return 'unknown';
}

// Provider, deren `config` Credentials enthält (S3-Secret, WebDAV-Password,
// SSH-Key-Material, OAuth-Refresh-Token). Diese Configs werden auf der DB-Seite
// verschlüsselt (siehe `encryptConfig`/`decryptConfig` unten). Der Default-
// Provider steht hier explizit nicht drin (Config ist immer leer).
//
// 1224c: NextCloud, OneDrive und Google Drive haben Credentials im
// `user_cloud_provider_accounts`-Wallet — der Wallet-Eintrag wird mit
// derselben `encryptConfigJson`-Schicht verschlüsselt (siehe server.js).
// In `*_cloud_folder_providers.config` steht für diese Provider nur ein
// `{ "account_id": "<uuid>" }` (kein Geheimnis), drum hier nicht erwähnt.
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
//
// 267c: Bei Account-basierten Providern (OneDrive/Google-Drive/NextCloud)
// rotieren `access_token`/`expires_at` (OneDrive zusätzlich `refresh_token`)
// in der hydratisierten Config bei jedem Token-Refresh. Würde der Cache-Key
// die ganze Config hashen, gäbe es nach jedem Refresh einen Cache-Miss → ein
// neuer Adapter würde gebaut und der alte bliebe für immer im Cache (Zweck
// verfehlt + unbegrenztes Wachstum unter dem 128m-Container-Limit). Darum
// liefert der Chain-Resolver für diese Provider einen stabilen Key über die
// `account_id` (siehe `getOrBuildAdapter`-Aufruf). Die OAuth-Adapter halten
// ihren Token-Zustand selbst aktuell (`refreshAccessToken`/`ensureAccessToken`)
// und persistieren über `persist_tokens`, ein langlebiger Adapter ist also
// korrekt. Zusätzlich begrenzen Max-Größe + TTL das Wachstum für alle Provider.
const adapterCache = new Map();
const ADAPTER_CACHE_MAX = 256;
const ADAPTER_CACHE_TTL_MS = 30 * 60 * 1000; // 30 Min — fängt Re-Link/neue Creds

function configHash(config) {
  if (!config || typeof config !== 'object') return '';
  return JSON.stringify(Object.keys(config).sort().map(k => [k, config[k]]));
}

function getOrBuildAdapter(provider, config, cacheKey) {
  if (provider === DEFAULT_STORAGE_PROVIDER) return defaultAdapter;
  const key = cacheKey || `${provider}:${configHash(config)}`;
  const now = Date.now();
  const cached = adapterCache.get(key);
  if (cached && now < cached.expiresAt) {
    // LRU-Touch: jüngsten Treffer ans Map-Ende, damit die Größen-Grenze die
    // am längsten ungenutzten Einträge zuerst verwirft.
    adapterCache.delete(key);
    adapterCache.set(key, cached);
    return cached.adapter;
  }
  if (cached) adapterCache.delete(key); // abgelaufen → neu bauen
  const built = createStorageAdapter(provider, config);
  adapterCache.set(key, { adapter: built, expiresAt: now + ADAPTER_CACHE_TTL_MS });
  // Größen-Grenze: ältesten Eintrag (Map hält Einfügereihenfolge) verwerfen.
  while (adapterCache.size > ADAPTER_CACHE_MAX) {
    adapterCache.delete(adapterCache.keys().next().value);
  }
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

// ── Aufgabe 1224c: Account-Hydration aus dem Wallet ────────────────────────
//
// `*_cloud_folder_providers.config` enthält bei Account-basierten Providern
// nur `{ "account_id": "<uuid>" }`. Beim Adapter-Aufbau müssen die Klartext-
// Credentials aus `user_cloud_provider_accounts` nachgezogen werden. Hier die
// gemeinsame Helper-Funktion, die der Chain-Resolver vor `getOrBuildAdapter`
// aufruft.
//
// `walletOwner` ist die Aregoland-ID, deren Wallet der Account zugeordnet ist
// (bei Nutzer-Wolke: der Folder-Owner; bei Haus-Wolke: der Verwalter, der den
// Eintrag in die Chain geschoben hat — siehe `inserted_by` in der Tabelle).
//
// Rückgabe: hydratisierte Config-Kopie. Bei Fehlschlag (Account gelöscht,
// Owner-Mismatch) gibt's ein leeres Objekt, der Adapter fällt in den Null-
// Pfad und der Caller bekommt einen klaren Fehler.
//
// `persistTokens` ist eine Callback, die der Adapter beim Token-Refresh
// aufruft — sie schreibt die rotierten Tokens zurück in den Wallet-Eintrag.
export function hydrateAccountConfig(db, provider, accountId, walletOwner) {
  if (!db || !accountId) return null;
  try {
    const r = db.exec(
      `SELECT owner_device_id, config FROM user_cloud_provider_accounts
        WHERE id = ? AND provider = ?`,
      [String(accountId), String(provider)],
    );
    if (!r.length || !r[0].values.length) return null;
    const [ownerId, encConfig] = r[0].values[0];
    if (walletOwner && String(ownerId) !== String(walletOwner)) return null;
    let cfg = {};
    try {
      const plain = decryptConfigJson(String(encConfig || ''));
      cfg = plain ? JSON.parse(plain) : {};
    } catch { cfg = {}; }
    // Token-Refresh-Callback an den Adapter durchreichen, damit
    // OneDrive/Google-Drive ihre rotierten Tokens persistieren können.
    cfg.persist_tokens = (updated) => persistAccountTokens(db, accountId, updated);
    return cfg;
  } catch (err) {
    console.error('[Storage] hydrateAccountConfig:', err.message);
    return null;
  }
}

// Schreibt rotierte Tokens (access_token, refresh_token, expires_at) zurück
// in `user_cloud_provider_accounts.config` — mergt die neuen Felder in die
// bestehende Config und verschlüsselt neu.
export function persistAccountTokens(db, accountId, updates) {
  if (!db || !accountId || !updates || typeof updates !== 'object') return;
  try {
    const r = db.exec(
      `SELECT config FROM user_cloud_provider_accounts WHERE id = ?`,
      [String(accountId)],
    );
    if (!r.length || !r[0].values.length) return;
    const encConfig = String(r[0].values[0][0] || '');
    let cfg = {};
    try {
      const plain = decryptConfigJson(encConfig);
      cfg = plain ? JSON.parse(plain) : {};
    } catch { cfg = {}; }
    // Nur erlaubte Felder durchreichen — kein blindes Merge.
    if (typeof updates.access_token === 'string') cfg.access_token = updates.access_token;
    if (typeof updates.refresh_token === 'string') cfg.refresh_token = updates.refresh_token;
    if (typeof updates.expires_at === 'number') cfg.expires_at = updates.expires_at;
    const reencrypted = encryptConfigJson(JSON.stringify(cfg));
    db.run(
      `UPDATE user_cloud_provider_accounts SET config = ?, updated_at = ? WHERE id = ?`,
      [reencrypted, new Date().toISOString(), String(accountId)],
    );
  } catch (err) {
    console.error('[Storage] persistAccountTokens:', err.message);
  }
}

// ── Aufgabe 1224b: Chain-Resolver (`*_cloud_folder_providers`) ─────────────
//
// Geordnete Provider-Liste pro Top-Ordner. Schreib-Pfad probiert die Liste in
// Reihenfolge: Erfolg ist „erste Adapter, die nicht voll meldet". Fallback-
// Reihenfolge wenn kein Chain-Eintrag vorhanden:
//   1) Bei Haus-Wolke: Haus-Binding aus `space_storage_providers` (Sub e),
//      sonst Server-Default (`aregoland-hetzner`).
//   2) Bei Nutzer-Wolke: KEIN Fallback mehr (451y) — ein Ordner ohne eigene
//      Bindung liefert eine leere Chain (`[]`). Aregoland stellt keinen
//      Default-Speicher (Aras-Strategie): jeder bindet seinen eigenen an.
//
// Rückgabe: `[{ position, provider, config, adapter }, …]`.
//
// @param {object} db sql.js-Instanz
// @param {'user'|'space'} kind
// @param {string} folderId — Top-Ordner-ID
// @param {{spaceId?: string, walletOwner?: string}} [fallbackContext] —
//   bei kind='space' nötig für das Legacy-Space-Binding-Fallback;
//   `walletOwner` (Aregoland-ID) wird für Account-Hydration verwendet —
//   bei Nutzer-Wolke der Folder-Owner, bei Haus-Wolke der Verwalter.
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
  // 1224c: walletOwner für Account-Hydration — bei Nutzer-Wolke ist der
  // Account-Owner der Folder-Owner; bei Haus-Wolke muss der Aufrufer ihn
  // explizit mitgeben (Wallet-Inhaber == Verwalter, der den Chain-Eintrag
  // gemacht hat). Wenn nicht mitgegeben und kind=user, schlagen wir den
  // Owner aus `user_cloud_folders` nach — bestehende Aufrufer bleiben
  // kompatibel.
  let walletOwner = fallbackContext.walletOwner;
  if (!walletOwner && kind === 'user' && db && folderId) {
    try {
      const r = db.exec(
        `SELECT owner_device_id FROM user_cloud_folders WHERE id = ?`,
        [String(folderId)],
      );
      if (r.length && r[0].values.length) walletOwner = String(r[0].values[0][0]);
    } catch {}
  }
  // Fallback: Legacy-Binding aus Sub e (Haus-Wolke) oder Server-Default.
  // 451y: Die Nutzer-Wolke hat KEINEN Aregoland-eigenen Default-Speicher mehr
  // (Aras-Strategie — Aregoland verkauft/vermietet keinen Speicher). Ein
  // Nutzer-Top-Ordner ohne eigene Chain bleibt leer; die Schreib-Pfade melden
  // „kein Anbieter" (`adapter_unavailable`) statt still auf `aregoland-hetzner`
  // zu fallen. Der Server-interne Default-Fallback gilt nur noch für Nicht-
  // Nutzer-Pfade (Haus-Wolke ohne Binding, Raum-Anhänge, Backups).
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
    if (!rows.length && kind !== 'user') {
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
    // 1224c: Account-basierte Provider — `account_id` aus Chain → Wallet-
    // Credentials nachziehen. Sub d-Provider (custom-s3/webdav/sftp) bleiben
    // mit Klartext-Config direkt aus der Chain unberührt. `publicConfig` ist
    // die Frontend-sichere Form — bei Account-Based nur `{ account_id }`,
    // sodass der hydratisierte Refresh-Token nie ausserhalb des Adapters
    // sichtbar wird.
    const providerStr = String(provider);
    let publicConfig = cfg;
    let adapterCacheKey;
    // 488a: Auch Cred-Provider (custom-s3/webdav/sftp) dürfen jetzt per
    // `account_id` aufs zentrale Wallet verweisen — der Anbieter wird einmal
    // zentral eingerichtet und in der Ordner-Kette nur noch referenziert.
    // Inline-Cred-Configs (ohne `account_id`) bleiben über den else-Zweig
    // unverändert gültig, damit Bestands-Ordner weiterlaufen.
    const isWalletRef = (ACCOUNT_BASED_PROVIDERS.includes(providerStr) || CRED_SECRET_FIELDS[providerStr])
      && cfg && cfg.account_id;
    if (isWalletRef) {
      const accountId = String(cfg.account_id);
      publicConfig = { account_id: accountId };
      const hydrated = hydrateAccountConfig(db, providerStr, accountId, walletOwner);
      if (hydrated) {
        cfg = hydrated;
        // 267c: Stabiler Cache-Key über die account_id — NICHT über die
        // rotierenden Tokens in `cfg`. Nur bei erfolgreicher Hydration, sonst
        // würde der Null-Adapter unter dem Account-Key festgenagelt.
        adapterCacheKey = `${providerStr}:acct:${accountId}`;
      } else {
        cfg = {};
      }
    } else if (CRED_SECRET_FIELDS[providerStr]) {
      // 266c: Cred-Provider — Secrets nie ausliefern. `cfg` (mit Klartext-
      // Secrets) bleibt für den Adapter erhalten; `publicConfig` ist maskiert.
      publicConfig = maskCredConfig(providerStr, cfg);
    }
    const adapter = getOrBuildAdapter(providerStr, cfg, adapterCacheKey);
    return {
      position: Number(position) || 0,
      provider: providerStr,
      config: cfg,
      publicConfig,
      adapter,
      kind: adapterKindFor(providerStr),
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
