// Storage-Adapter für Anhänge. Hetzner-S3 ist der Default — Sub e wird die
// Schicht später austauschbar machen (OneDrive, Google Drive, NextCloud,
// eigener S3, ...). Der Daemon hier ist der erste Verbraucher dieser
// Abstraktion (uploadFile/getFileUrl/getUploadUrl/deleteFile/testConnection).
// Das frühere Gegenstück signaling-server/storage.js ist seit 3475 weg — der
// Signaling-Server hält keinen Eimer mehr; ein Haus speichert auf seinem Knoten.
//
// Wenn keine S3-Konfiguration vorliegt, liefert die Funktion einen Null-
// Adapter — der Daemon läuft weiter, kann aber keine Anhänge auflösen. Sub
// d/e konfigurieren das pro Haus.

// S3 spricht seit 992a unser eigener Client (s3-client.js) statt des AWS-SDK.
import { createS3Client } from './s3-client.js';
import { s3Objects } from './house-store.js';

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
    // 3510df: no bucket, no house store — the node keeps no house data.
    objects: null,
  };
}

export function createStorageAdapter(cfg, log) {
  if (!cfg?.endpoint || !cfg?.bucket || !cfg?.accessKey || !cfg?.secretKey) {
    return createNullAdapter(log);
  }
  const s3 = createS3Client({
    endpoint: cfg.endpoint,
    region: cfg.region,
    accessKey: cfg.accessKey,
    secretKey: cfg.secretKey,
    bucket: cfg.bucket,
  });
  const BUCKET = cfg.bucket;
  return {
    kind: 's3',
    // 3510df: the house store's view of the bucket (house-store.js).
    objects: s3Objects(s3),
    async uploadFile(key, buffer, contentType) {
      await s3.putObject(key, buffer, contentType);
    },
    async getFileUrl(key) {
      return s3.presignGet(key, 3600);
    },
    // `contentType` bleibt aus der Signatur draußen — die vorsignierte Adresse
    // deckt nur `host`, damit der Hochladende seinen eigenen Typ mitschicken
    // darf (siehe s3-client.js → presignUrl).
    async getUploadUrl(key, _contentType) {
      return s3.presignPut(key, 900);
    },
    async deleteFile(key) {
      await s3.deleteObject(key);
    },
    async testConnection() {
      try {
        await s3.headBucket();
        log(`[storage] Verbunden mit Bucket "${BUCKET}" via ${cfg.endpoint}`);
        return true;
      } catch (err) {
        log(`[storage] Verbindung fehlgeschlagen: ${err.message}`);
        return false;
      }
    },
  };
}
