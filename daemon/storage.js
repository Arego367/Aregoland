// Storage-Adapter für Anhänge. Hetzner-S3 ist der Default — Sub e wird die
// Schicht später austauschbar machen (OneDrive, Google Drive, NextCloud,
// eigener S3, ...). Der Daemon hier ist der erste Verbraucher dieser
// Abstraktion; die API spiegelt absichtlich signaling-server/storage.js
// (uploadFile/getFileUrl/getUploadUrl/deleteFile/testConnection), sodass Sub
// e beide Verbraucher einheitlich umrüsten kann.
//
// Wenn keine S3-Konfiguration vorliegt, liefert die Funktion einen Null-
// Adapter — der Daemon läuft weiter, kann aber keine Anhänge auflösen. Sub
// d/e konfigurieren das pro Haus.

import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  HeadBucketCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

function createNullAdapter(log) {
  return {
    kind: 'null',
    async uploadFile() { throw new Error('Storage nicht konfiguriert'); },
    async getFileUrl() { throw new Error('Storage nicht konfiguriert'); },
    async getUploadUrl() { throw new Error('Storage nicht konfiguriert'); },
    async deleteFile() { throw new Error('Storage nicht konfiguriert'); },
    async testConnection() {
      log('[storage] keine S3-Konfiguration — Null-Adapter aktiv');
      return false;
    },
  };
}

export function createStorageAdapter(cfg, log) {
  if (!cfg?.endpoint || !cfg?.bucket || !cfg?.accessKey || !cfg?.secretKey) {
    return createNullAdapter(log);
  }
  const s3 = new S3Client({
    endpoint: cfg.endpoint,
    region: cfg.region || 'eu-central',
    credentials: { accessKeyId: cfg.accessKey, secretAccessKey: cfg.secretKey },
    forcePathStyle: true,
  });
  const BUCKET = cfg.bucket;
  return {
    kind: 's3',
    async uploadFile(key, buffer, contentType) {
      await s3.send(new PutObjectCommand({
        Bucket: BUCKET,
        Key: key,
        Body: buffer,
        ContentType: contentType,
      }));
    },
    async getFileUrl(key) {
      return getSignedUrl(s3, new GetObjectCommand({ Bucket: BUCKET, Key: key }), { expiresIn: 3600 });
    },
    async getUploadUrl(key, contentType) {
      return getSignedUrl(
        s3,
        new PutObjectCommand({ Bucket: BUCKET, Key: key, ContentType: contentType }),
        { expiresIn: 900 }
      );
    },
    async deleteFile(key) {
      await s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: key }));
    },
    async testConnection() {
      try {
        await s3.send(new HeadBucketCommand({ Bucket: BUCKET }));
        log(`[storage] Verbunden mit Bucket "${BUCKET}" via ${cfg.endpoint}`);
        return true;
      } catch (err) {
        log(`[storage] Verbindung fehlgeschlagen: ${err.message}`);
        return false;
      }
    },
  };
}
