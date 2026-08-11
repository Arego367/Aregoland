// S3-Byte-Backend des Nest-Geräts (Aufgabe 577c) — „S3 als knoten-internes Ziel".
//
// Alternativ zur eigenen Platte (fs-storage.js) kann das Nest-Gerät seine Bytes
// in einen S3-Bucket legen, den der BESITZER selbst betreibt (eigener Hetzner-S3
// oder eine lokale MinUO/MinIO-Instanz auf demselben Knoten). Das bleibt
// regel-rein: das Ziel gehört dem Besitzer, kein fremder Server im Pfad. Anders
// als die App-seitige Wolke (Schicht 2) ist das hier ein knoten-INTERNES Ziel —
// dieselbe Trust-Domain wie die eigene Platte.
//
// Erfüllt dieselbe Byte-Backend-Schnittstelle wie fs-storage.js, damit der
// Aufrufer (Byte-Transport, Schritt H) das Backend nicht unterscheiden muss.

// S3 spricht seit 992a unser eigener Client (../s3-client.js) statt des AWS-SDK.
// Er liegt eine Ebene über nest/, weil ihn auch daemon/storage.js braucht; das
// Nest-Bundle kopiert ihn dorthin mit (scripts/publish-nest-installer.sh).
import { createS3Client } from '../s3-client.js';

const KEY_PREFIX = 'nest/'; // knoten-interne Objekte klar abgegrenzt

export function createS3Storage(cfg, log = () => {}) {
  const s3 = createS3Client({
    endpoint: cfg.endpoint,
    region: cfg.region,
    accessKey: cfg.accessKey,
    secretKey: cfg.secretKey,
    bucket: cfg.bucket,
  });
  const BUCKET = cfg.bucket;
  const k = (key) => `${KEY_PREFIX}${key}`;
  return {
    kind: 's3',
    async putBytes(key, buffer) {
      await s3.putObject(k(key), buffer, 'application/octet-stream');
    },
    async getBytes(key) {
      return s3.getObject(k(key));
    },
    async existsBytes(key) {
      try {
        await s3.headObject(k(key));
        return true;
      } catch {
        return false;
      }
    },
    async sizeBytes(key) {
      try {
        const out = await s3.headObject(k(key));
        return out.contentLength;
      } catch {
        return 0;
      }
    },
    async deleteBytes(key) {
      try { await s3.deleteObject(k(key)); } catch { /* schon weg */ }
    },
    async testConnection() {
      try {
        await s3.headBucket();
        log(`[nest-storage] S3-Ziel verbunden: Bucket "${BUCKET}" via ${cfg.endpoint}`);
        return true;
      } catch (err) {
        log(`[nest-storage] S3-Ziel NICHT erreichbar (${cfg.endpoint}/${BUCKET}): ${err.message}`);
        return false;
      }
    },
  };
}
