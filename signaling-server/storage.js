/**
 * Aregoland — Server-Storage (nur noch Hetzner-S3-Presigned-Fallback)
 *
 * ABWURF-HINWEIS (Aras, 661): Der Hetzner-Plattform-Fallback (Modell b) ist
 * eine dauerhafte Server-Ablage und verstößt gegen „Server speichert nichts"
 * (auch verschlüsselt zählt). Entscheidung: ABWERFEN — aber erst bei der
 * Haus-Generalüberholung, bis dahin nichts umbauen. Beim Haus-Umbau diese
 * Datei samt Endpoint /room-task-attachments/* (server.js) und Tabelle
 * room_task_attachment_owners ersatzlos entfernen. Nicht erweitern.
 *
 * Stand 536p (Juni 2026): Der Server leitet KEINE Datei-Bytes mehr durch
 * (eiserne Regel „Server speichert nichts"). Raum-Anhänge laufen client-direkt
 * in den Per-Haus-Anhang-Speicher (src/app/lib/space-attachment-transfer.ts);
 * nur der abwerfbare Plattform-Fallback (Modell b) signiert hier noch eine
 * Hetzner-S3-Adresse, zu der der Client direkt PUT/GET macht — kein Byte über
 * den Server. Backups (cloud-backup-transfer.ts) signieren ebenfalls client-
 * direkt; die Top-Level-Funktionen unten bedienen alte server-interne Pfade.
 *
 * Mit 536p entfallen die Server-Adapter für Nicht-S3-Speicher (WebDAV/SFTP/
 * OneDrive/Google-Drive/NextCloud), der Server-Byte-Proxy, `resolveSpaceAdapter`
 * und die server-gehaltenen Speicher-Zugangsdaten (Tabelle
 * `space_storage_providers`) — samt der Fremd-Libs `webdav` und
 * `ssh2-sftp-client` (Rest aus 524j). Geblieben ist allein der S3-Adapter für
 * den Hetzner-Default; er läuft seit 992a auf unserem eigenen S3-Client
 * (`s3-client.js`) statt auf dem AWS-SDK.
 *
 * Adapter-Interface: uploadFile / getFileUrl / getUploadUrl / deleteFile /
 * testConnection — identisch zur daemon/storage.js, sodass beide Verbraucher
 * gegen dieselbe API arbeiten.
 */

import { createS3Client } from './s3-client.js';

// Server-interner Default-Provider (Hetzner-S3). Endkunden bekommen ihn nicht
// angeboten — den Per-Haus-Anhang-Speicher wählt der Verwalter client-direkt
// (src/app/components/settings/SpaceAttachmentStorageSection.tsx, 536k).
export const DEFAULT_STORAGE_PROVIDER = 'aregoland-hetzner';

function createNullAdapter(reason) {
  return {
    kind: 'null',
    provider: 'null',
    async uploadFile() { throw new Error(`Storage nicht konfiguriert: ${reason}`); },
    async getFileUrl() { throw new Error(`Storage nicht konfiguriert: ${reason}`); },
    async getUploadUrl() { throw new Error(`Storage nicht konfiguriert: ${reason}`); },
    async deleteFile() { throw new Error(`Storage nicht konfiguriert: ${reason}`); },
    async listFiles() { throw new Error(`Storage nicht konfiguriert: ${reason}`); },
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
  const client = createS3Client({ endpoint, region, accessKey, secretKey, bucket });
  return {
    kind: 's3',
    provider: label,
    endpoint,
    bucket,
    async uploadFile(key, buffer, contentType) {
      await client.putObject(key, buffer, contentType);
    },
    async getFileUrl(key) {
      return client.presignGet(key, 3600);
    },
    // `contentType` geht bewusst nicht in die Signatur ein: die vorsignierte
    // Adresse deckt nur `host`, damit der Hochladende seinen eigenen Typ
    // mitschicken darf (siehe s3-client.js → presignUrl).
    async getUploadUrl(key, _contentType) {
      return client.presignPut(key, 900);
    },
    async deleteFile(key) {
      await client.deleteObject(key);
    },
    // 3402: Schlüssel + LastModified unter einem Präfix (Aufräumen verwaister Anhänge).
    async listFiles(prefix) {
      return client.listObjects(prefix);
    },
    async testConnection() {
      try {
        await client.headBucket();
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
 * Adapter aus Provider-Identifier bauen. Seit 536p sind nur noch die beiden
 * S3-Pfade übrig: `aregoland-hetzner` (Default, Creds aus Env) und `custom-s3`
 * (generischer S3, Config im Aufruf). Alles andere → Null-Adapter.
 *
 * @param {string} provider — z.B. 'aregoland-hetzner'
 * @param {object} config — für aregoland-hetzner ignoriert (aus Env)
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

// Default-Adapter aus Umgebungs-Variablen — bedient alles ohne expliziten
// Provider (Backups, Plattform-Fallback der Raum-Anhänge, alte Aufrufer).
export const defaultAdapter = createStorageAdapter(DEFAULT_STORAGE_PROVIDER);

// ── Top-Level-Funktionen (Default-Adapter) ─────────────────────────────────
// Server-interne Pfade ohne Provider-Kontext: /backup/* und der presigned
// Plattform-Fallback der Raum-Anhänge (/room-task-attachments/upload-url|
// download-url|delete) delegieren hierauf.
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
export async function listFiles(prefix) {
  return defaultAdapter.listFiles(prefix);
}
export async function testConnection() {
  return defaultAdapter.testConnection();
}
