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
import { open, stat, rm } from 'fs/promises';

const KEY_PREFIX = 'nest/'; // knoten-interne Objekte klar abgegrenzt

// Teilgröße beim mehrteiligen Upload: S3 verlangt mindestens 5 MiB je Teil (bis
// auf den letzten) und höchstens 10 000 Teile. 16 MiB trägt so 160 GB; darüber
// wächst der Teil mit, damit die Zahl unter 9 000 bleibt.
const PART_MIN_BYTES = 16 * 1024 * 1024;
const PART_MAX_COUNT = 9000;
const MIB = 1024 * 1024;

function partBytesFor(size) {
  return Math.max(PART_MIN_BYTES, Math.ceil(size / PART_MAX_COUNT / MIB) * MIB);
}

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
    /**
     * Eine fertige Upload-Datei übernehmen (2916b): Teil für Teil aus der Datei
     * gelesen und als mehrteiliger S3-Upload geschickt — nie die ganze Datei im
     * RAM. Kleine Dateien gehen in einem Stück. Danach ist die Temp-Datei weg;
     * scheitert S3, bleiben keine halben Teile im Bucket liegen.
     */
    async putFile(key, srcPath) {
      const { size } = await stat(srcPath);
      const partBytes = partBytesFor(size);
      const fh = await open(srcPath, 'r');
      try {
        if (size <= partBytes) {
          const buf = Buffer.alloc(size);
          await fh.read(buf, 0, size, 0);
          await s3.putObject(k(key), buf, 'application/octet-stream');
        } else {
          const uploadId = await s3.createMultipartUpload(k(key), 'application/octet-stream');
          try {
            const etags = [];
            for (let offset = 0; offset < size; offset += partBytes) {
              const len = Math.min(partBytes, size - offset);
              const buf = Buffer.alloc(len);
              await fh.read(buf, 0, len, offset);
              etags.push(await s3.uploadPart(k(key), uploadId, etags.length + 1, buf));
            }
            await s3.completeMultipartUpload(k(key), uploadId, etags);
          } catch (err) {
            try { await s3.abortMultipartUpload(k(key), uploadId); } catch { /* best effort */ }
            throw err;
          }
        }
      } finally {
        await fh.close();
      }
      await rm(srcPath, { force: true });
    },
    async getBytes(key) {
      return s3.getObject(k(key));
    },
    /** Bytes `[offset, offset+length)` — Ausliefern in Stücken (2916b). */
    async readRange(key, offset, length) {
      return s3.getObjectRange(k(key), offset, length);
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
