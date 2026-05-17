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
 */

import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  HeadBucketCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

// Liste der Provider-Identifier, die heute bekannt sind. Die UI bietet aktuell
// nur 'aregoland-hetzner' an — die übrigen Einträge sind Platzhalter für die
// Dokumente-Welle. Endpoint-Validation lehnt unbekannte Provider ab.
export const KNOWN_STORAGE_PROVIDERS = Object.freeze([
  'aregoland-hetzner',
  'custom-s3',
  'onedrive',
  'google-drive',
  'nextcloud',
]);

// Aktuell vom Server akzeptierte Provider (PUT /space-storage-provider).
// Sub e schaltet nur den Default frei; Folge-Wellen erweitern diese Liste.
export const ACCEPTED_STORAGE_PROVIDERS = Object.freeze(['aregoland-hetzner']);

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
    // Foundation-Schicht — UI bietet das aktuell nicht an, aber die Factory
    // kann custom-s3 schon erzeugen. Aktiviert wird das mit der Dokumente-Welle.
    return createS3Adapter({
      endpoint: config.endpoint,
      region: config.region,
      accessKey: config.accessKey,
      secretKey: config.secretKey,
      bucket: config.bucket,
    }, 'custom-s3');
  }
  return createNullAdapter(`unbekannter Provider "${provider}"`);
}

// Default-Adapter aus Umgebungs-Variablen — bedient alles, was nicht pro
// Space anders konfiguriert ist (Backups, alte Aufrufer ohne Space-Bezug).
export const defaultAdapter = createStorageAdapter(DEFAULT_STORAGE_PROVIDER);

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
