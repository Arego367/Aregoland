#!/usr/bin/env node
// 3278n — a local S3 bucket for a node on a check seat.
//
// Since 3510df a node keeps a house's posts only in the house's S3 bucket
// (daemon/house-store.js); a node without one logs „kein Haus-Speicher (S3)
// eingerichtet" and the catch-up (card 6.73, checklist P156) has nothing to
// hand over. dev has no bucket (Vision 1B.2D.3A The servers), so a check seat starts
// this one beside its node:
//
//   node scripts/s3-standin.mjs [port] [folder]
//
// It prints the four lines to start the node with. Path style
// (`/<bucket>/<key>`), the calls the daemon's client makes (daemon/s3-client.js):
// HEAD bucket, PUT/GET/HEAD/DELETE object (GET with `Range`), ListObjectsV2.
// No multipart, no signature check — it listens on 127.0.0.1 only and holds
// sealed bytes of a test house. Objects lie as files under the folder (default
// a fresh one under the system temp folder), so a restarted node finds them.

import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const STANDIN_BUCKET = 'pruef-haus';

const xml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Every file under `dir`, as keys relative to it (forward slashes). */
function walk(dir, base = dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p, base));
    else out.push(relative(base, p).split(sep).join('/'));
  }
  return out;
}

/** Starts the stand-in; resolves with its address and a `close`. */
export function startS3Standin({ port = 0, folder = mkdtempSync(join(tmpdir(), 's3-standin-')) } = {}) {
  const root = join(folder, STANDIN_BUCKET);
  mkdirSync(root, { recursive: true });
  const fileOf = (key) => {
    const p = join(root, ...key.split('/'));
    if (relative(root, p).startsWith('..')) throw new Error('key leaves the bucket');
    return p;
  };
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
    const send = (status, body = '', headers = {}) => { res.writeHead(status, headers); res.end(body); };
    if (parts[0] !== STANDIN_BUCKET) return send(404, '<Error><Code>NoSuchBucket</Code></Error>');
    const key = parts.slice(1).join('/');
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      try {
        if (!key) {
          if (req.method === 'HEAD') return send(200);
          if (req.method === 'GET' && url.searchParams.get('list-type') === '2') {
            const prefix = url.searchParams.get('prefix') ?? '';
            const keys = walk(root).filter((k) => k.startsWith(prefix)).sort();
            const now = new Date().toISOString();
            return send(200, `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><Name>${STANDIN_BUCKET}</Name>`
              + keys.map((k) => `<Contents><Key>${xml(k)}</Key><LastModified>${now}</LastModified></Contents>`).join('')
              + '<IsTruncated>false</IsTruncated></ListBucketResult>', { 'content-type': 'application/xml' });
          }
          return send(400);
        }
        const file = fileOf(key);
        if (req.method === 'PUT') {
          mkdirSync(dirname(file), { recursive: true });
          writeFileSync(file, Buffer.concat(chunks));
          return send(200, '', { etag: '"standin"' });
        }
        if (req.method === 'DELETE') { rmSync(file, { force: true }); return send(204); }
        if (!existsSync(file)) return send(404, '<Error><Code>NoSuchKey</Code></Error>');
        const bytes = readFileSync(file);
        if (req.method === 'HEAD') return send(200, '', { 'content-length': String(bytes.length) });
        if (req.method === 'GET') {
          const m = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range ?? '');
          if (m) return send(206, bytes.subarray(Number(m[1]), Number(m[2]) + 1));
          return send(200, bytes);
        }
        return send(405);
      } catch {
        return send(500);
      }
    });
  });
  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => {
      const endpoint = `http://127.0.0.1:${server.address().port}`;
      resolve({ endpoint, bucket: STANDIN_BUCKET, folder, close: () => new Promise((r) => server.close(r)) });
    });
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [port, folder] = process.argv.slice(2);
  const s = await startS3Standin({ port: port ? Number(port) : 9900, ...(folder ? { folder } : {}) });
  console.log(`S3-Stellvertreter läuft (Ordner ${s.folder}). Den Knoten so starten:`);
  console.log(`S3_ENDPOINT=${s.endpoint}`);
  console.log(`S3_BUCKET=${s.bucket}`);
  console.log('S3_ACCESS_KEY=pruef');
  console.log('S3_SECRET_KEY=pruef');
}
