// Aufgabe 577e — Tests für den dopplungsfreien Upload + die Fingerabdruck-Helfer.
//
//   1) md5Hex stimmt mit node:crypto überein.
//   2) expectedS3ETag: Ein-Teil == hex(MD5), Multipart == MD5-Summe-`-n` (gegen
//      die echte S3-Multipart-ETag-Bildung mit node:crypto geprüft).
//   3) uploadFile({conditional}): Objekt liegt schon (exists→true) → KEIN Upload,
//      { deduped:true }.
//   4) uploadFile({conditional}) Voll-PUT: putWhole wirft 412 → { deduped:true }.
//   5) uploadFile({conditional}) Multipart: completeMultipart wirft 412 →
//      abortMultipart wird gerufen, { deduped:true }.
//   6) uploadFile({conditional}) frei → lädt regulär, { deduped:false }.
//
// Lauf:  npx tsx tests/cloud-dedup-upload.smoke.mjs

import { createHash } from 'node:crypto';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};

let failed = false;
const expect = (label, actual, expected) => {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) { console.log(`✗ ${label}  (erwartet ${e}, war ${a})`); failed = true; }
  else console.log(`✓ ${label}`);
};

const { uploadFile, DEFAULT_CHUNK_SIZE } = await import('../src/app/lib/cloud-transfer-engine.ts');
const { md5Hex, expectedS3ETag } = await import('../src/app/lib/md5.ts');

// ── 1) md5Hex ────────────────────────────────────────────────────────────────
const enc = (s) => new TextEncoder().encode(s);
expect('md5Hex("abc")', md5Hex(enc('abc')), createHash('md5').update('abc').digest('hex'));
const big = new Uint8Array(2_000_003);
for (let i = 0; i < big.length; i++) big[i] = (i * 13 + 7) & 0xff;
expect('md5Hex(2MB)', md5Hex(big), createHash('md5').update(Buffer.from(big)).digest('hex'));

// ── 2) expectedS3ETag ──────────────────────────────────────────────────────────
// Ein-Teil (≤ chunkSize): schlichter MD5.
const small = enc('hello world');
expect('etag ein-teil', expectedS3ETag(small, DEFAULT_CHUNK_SIZE), createHash('md5').update('hello world').digest('hex'));
// Multipart: 20 MiB in 8-MiB-Teilen → 3 Teile.
const cs = DEFAULT_CHUNK_SIZE;
const data = new Uint8Array(20 * 1024 * 1024 + 123);
for (let i = 0; i < data.length; i++) data[i] = (i * 31) & 0xff;
const pc = Math.ceil(data.length / cs);
const partDigests = [];
for (let i = 0; i < pc; i++) partDigests.push(createHash('md5').update(Buffer.from(data.subarray(i * cs, Math.min((i + 1) * cs, data.length)))).digest());
const refEtag = createHash('md5').update(Buffer.concat(partDigests)).digest('hex') + '-' + pc;
expect('etag multipart', expectedS3ETag(data, cs), refEtag);

// ── Mock-Adapter ────────────────────────────────────────────────────────────
function err412() { const e = new Error('precondition'); e.status = 412; e.name = 'StorageAdapterError'; return e; }

class MockAdapter {
  constructor(opts = {}) {
    this.kind = 's3';
    this.capabilities = { resumableUpload: opts.resumable ?? true, rangeDownload: true };
    this.objects = new Map();
    this.multiparts = new Map();
    this.idc = 0;
    this.preExists = opts.preExists ?? false;     // exists() liefert sofort true
    this.put412 = opts.put412 ?? false;           // putWhole wirft 412
    this.complete412 = opts.complete412 ?? false; // completeMultipart wirft 412
    this.calls = { exists: 0, putWhole: 0, createMultipart: 0, uploadPart: 0, completeMultipart: 0, abortMultipart: 0 };
  }
  async exists(key) { this.calls.exists++; return this.preExists || this.objects.has(key); }
  async putWhole(key, body, _ct, _signal, cond) {
    this.calls.putWhole++;
    if (this.put412 && cond?.ifNoneMatch) throw err412();
    this.objects.set(key, body.slice());
  }
  async createMultipart(key) { this.calls.createMultipart++; const uploadId = `up-${++this.idc}`; this.multiparts.set(uploadId, { key, parts: new Map() }); return { uploadId, parts: [] }; }
  async uploadPart(key, session, partNumber, body) { this.calls.uploadPart++; this.multiparts.get(session.uploadId).parts.set(partNumber, body.slice()); return { etag: `"e-${partNumber}"` }; }
  async completeMultipart(key, session, _signal, cond) {
    this.calls.completeMultipart++;
    if (this.complete412 && cond?.ifNoneMatch) throw err412();
    this.objects.set(key, new Uint8Array(1));
  }
  async abortMultipart(key, session) { this.calls.abortMultipart++; this.multiparts.delete(session.uploadId); }
}

// ── 3) Objekt liegt schon → exists fängt es ab, kein Upload ──────────────────
{
  store.clear();
  const a = new MockAdapter({ preExists: true });
  const res = await uploadFile(a, 'k1', enc('payload'), { conditional: true });
  expect('preExists → deduped', res, { deduped: true });
  expect('preExists → kein putWhole', a.calls.putWhole, 0);
  expect('preExists → kein multipart', a.calls.createMultipart, 0);
}

// ── 4) Voll-PUT, 412 vom Storage → deduped ───────────────────────────────────
{
  store.clear();
  const a = new MockAdapter({ put412: true });
  const res = await uploadFile(a, 'k2', enc('payload'), { conditional: true });
  expect('put 412 → deduped', res, { deduped: true });
  expect('put 412 → exists vorab geprüft', a.calls.exists, 1);
  expect('put 412 → putWhole versucht', a.calls.putWhole, 1);
}

// ── 5) Multipart, 412 beim Abschluss → abort + deduped ───────────────────────
{
  store.clear();
  const a = new MockAdapter({ complete412: true });
  // großen Body erzwingen, damit der Multipart-Weg greift (> chunkSize)
  const res = await uploadFile(a, 'k3', data, { conditional: true });
  expect('complete 412 → deduped', res, { deduped: true });
  expect('complete 412 → uploadPart lief', a.calls.uploadPart, pc);
  expect('complete 412 → abortMultipart gerufen', a.calls.abortMultipart, 1);
}

// ── 6) Schlüssel frei → regulärer Upload, deduped:false ──────────────────────
{
  store.clear();
  const a = new MockAdapter();
  const res = await uploadFile(a, 'k4', enc('payload'), { conditional: true });
  expect('frei → nicht deduped', res, { deduped: false });
  expect('frei → putWhole lief', a.calls.putWhole, 1);
}

console.log(failed ? '\nFEHLER' : '\nAlle Dedup-Smokes OK');
process.exit(failed ? 1 : 0);
