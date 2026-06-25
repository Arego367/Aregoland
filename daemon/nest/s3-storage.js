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

import {
  S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand, HeadObjectCommand, HeadBucketCommand,
} from '@aws-sdk/client-s3';

const KEY_PREFIX = 'nest/'; // knoten-interne Objekte klar abgegrenzt

async function streamToBuffer(body) {
  if (!body) return Buffer.alloc(0);
  if (typeof body.transformToByteArray === 'function') {
    return Buffer.from(await body.transformToByteArray());
  }
  const chunks = [];
  for await (const chunk of body) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

export function createS3Storage(cfg, log = () => {}) {
  const s3 = new S3Client({
    endpoint: cfg.endpoint,
    region: cfg.region || 'eu-central',
    credentials: { accessKeyId: cfg.accessKey, secretAccessKey: cfg.secretKey },
    forcePathStyle: true,
  });
  const BUCKET = cfg.bucket;
  const k = (key) => `${KEY_PREFIX}${key}`;
  return {
    kind: 's3',
    async putBytes(key, buffer) {
      await s3.send(new PutObjectCommand({ Bucket: BUCKET, Key: k(key), Body: buffer, ContentType: 'application/octet-stream' }));
    },
    async getBytes(key) {
      const out = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: k(key) }));
      return streamToBuffer(out.Body);
    },
    async existsBytes(key) {
      try {
        await s3.send(new HeadObjectCommand({ Bucket: BUCKET, Key: k(key) }));
        return true;
      } catch {
        return false;
      }
    },
    async sizeBytes(key) {
      try {
        const out = await s3.send(new HeadObjectCommand({ Bucket: BUCKET, Key: k(key) }));
        return Number(out.ContentLength) || 0;
      } catch {
        return 0;
      }
    },
    async deleteBytes(key) {
      try { await s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: k(key) })); } catch { /* schon weg */ }
    },
    async testConnection() {
      try {
        await s3.send(new HeadBucketCommand({ Bucket: BUCKET }));
        log(`[nest-storage] S3-Ziel verbunden: Bucket "${BUCKET}" via ${cfg.endpoint}`);
        return true;
      } catch (err) {
        log(`[nest-storage] S3-Ziel NICHT erreichbar (${cfg.endpoint}/${BUCKET}): ${err.message}`);
        return false;
      }
    },
  };
}
