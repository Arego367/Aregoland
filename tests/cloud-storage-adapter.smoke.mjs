// Aufgabe 524 Baustein 0 — Tests für die Eigenbau-Speicher-Adapter
// (cloud-storage-adapter.ts). Der Direkt-Transfer signiert jede S3-Anfrage selbst
// (SigV4) — am Server vorbei. Hier abgesichert:
//
//   1) Eine unabhängige Referenz-SigV4 reproduziert den offiziellen AWS-Doku-
//      Vektor (GET examplebucket/test.txt mit Range) — die Referenz ist damit
//      vertrauenswürdig.
//   2) Der generische signS3() des Moduls erzeugt für Objekt-PUT/GET/DELETE
//      EXAKT dieselbe Signatur wie die Referenz UND wie der bereits produktive
//      Backup-Signer (signS3Request) — kein Regress.
//   3) Multipart-Query-Signatur (uploadId/partNumber, ?uploads) stimmt mit der
//      Referenz überein (kanonischer Query, RFC-3986).
//   4) Resolver: S3/WebDAV/NextCloud/Google-Drive → Adapter, sftp/onedrive/
//      unbekannt → null (Server-Proxy-Fallback). Fähigkeiten stimmen.
//
// Lauf:  npx tsx tests/cloud-storage-adapter.smoke.mjs

import { createHash, createHmac } from 'node:crypto';

// ── Browser-Globals (vor dem Import setzen) ──────────────────────────────────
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
globalThis.location = { protocol: 'https:', host: 'localhost', hostname: 'localhost', href: 'https://localhost/', origin: 'https://localhost' };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};

let failed = false;
const expect = (label, actual, expected) => {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) { console.log(`✗ ${label}  (erwartet ${e}, war ${a})`); failed = true; }
  else console.log(`✓ ${label}`);
};

// ── Unabhängige Referenz-SigV4 (node:crypto), mit Query-Unterstützung ─────────
const sha256hex = (s) => createHash('sha256').update(s).digest('hex');
const hmac = (key, s) => createHmac('sha256', key).update(s).digest();
function refSign({ method, canonicalUri, query = '', headers, payloadHash, region, amzDate, secret }) {
  const sortedKeys = Object.keys(headers).map((k) => k.toLowerCase()).sort();
  const canonicalHeaders = sortedKeys.map((k) => `${k}:${headers[k]}\n`).join('');
  const signedHeaders = sortedKeys.join(';');
  const canonicalRequest = [method, canonicalUri, query, canonicalHeaders, signedHeaders, payloadHash].join('\n');
  const dateStamp = amzDate.slice(0, 8);
  const scope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256hex(canonicalRequest)].join('\n');
  const kDate = hmac(`AWS4${secret}`, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, 's3');
  const kSigning = hmac(kService, 'aws4_request');
  return createHmac('sha256', kSigning).update(stringToSign).digest('hex');
}

const AWS_SECRET = 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY';
const EMPTY = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

// 1) Referenz gegen offiziellen AWS-Vektor.
const awsSig = refSign({
  method: 'GET', canonicalUri: '/test.txt',
  headers: { host: 'examplebucket.s3.amazonaws.com', range: 'bytes=0-9', 'x-amz-content-sha256': EMPTY, 'x-amz-date': '20130524T000000Z' },
  payloadHash: EMPTY, region: 'us-east-1', amzDate: '20130524T000000Z', secret: AWS_SECRET,
});
expect('Referenz reproduziert AWS-Doku-Signatur', awsSig, 'f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41');

// ── Module laden ─────────────────────────────────────────────────────────────
const mod = await import('../src/app/lib/cloud-storage-adapter.ts');
const backup = await import('../src/app/lib/cloud-backup-transfer.ts');
const { __test, resolveStorageAdapter, isDirectTransferSupported, readS3Config } = mod;
const { signS3 } = __test;

const cfg = { endpoint: 'https://fsn1.your-objectstorage.com', region: 'eu-central-1', bucket: 'mein-backup', accessKey: 'AKIAIOSFODNN7EXAMPLE', secretKey: AWS_SECRET };
const fixedDate = new Date('2026-06-17T08:09:10.123Z');
const amzDate = '20260617T080910Z';
const key = 'Aregoland/Wolke/foto.UEMtZGV2.bin';
const encodedUri = `/${encodeURIComponent(cfg.bucket)}/${key.split('/').map(encodeURIComponent).join('/')}`;
const host = 'fsn1.your-objectstorage.com';

const sigOf = (auth) => /Signature=([0-9a-f]+)/.exec(auth)?.[1];

// 2a) Objekt-PUT: signS3 == Referenz == Backup-Signer.
const bodyHash = sha256hex(Buffer.from('hello-bytes'));
const put = await signS3({ cfg, method: 'PUT', objectKey: key, payloadHash: bodyHash, now: fixedDate });
const putRef = refSign({ method: 'PUT', canonicalUri: encodedUri, headers: { host, 'x-amz-content-sha256': bodyHash, 'x-amz-date': amzDate }, payloadHash: bodyHash, region: cfg.region, amzDate, secret: cfg.secretKey });
const putBackup = await backup.signS3Request(cfg, 'PUT', key, bodyHash, fixedDate);
expect('PUT signS3 == Referenz', sigOf(put.headers.Authorization), putRef);
expect('PUT signS3 == Backup-Signer', sigOf(put.headers.Authorization), sigOf(putBackup.headers.Authorization));
expect('PUT URL Pfad-Stil', put.url, `https://${host}${encodedUri}`);

// 2b) Objekt-GET (Leer-Hash) == Backup-Signer.
const get = await signS3({ cfg, method: 'GET', objectKey: key, payloadHash: EMPTY, now: fixedDate });
const getBackup = await backup.signS3Request(cfg, 'GET', key, EMPTY, fixedDate);
expect('GET signS3 == Backup-Signer', sigOf(get.headers.Authorization), sigOf(getBackup.headers.Authorization));

// 2c) DELETE == Backup-Signer.
const del = await signS3({ cfg, method: 'DELETE', objectKey: key, payloadHash: EMPTY, now: fixedDate });
const delBackup = await backup.signS3Request(cfg, 'DELETE', key, EMPTY, fixedDate);
expect('DELETE signS3 == Backup-Signer', sigOf(del.headers.Authorization), sigOf(delBackup.headers.Authorization));

// 3) Multipart-Query-Signatur (uploadPart: ?partNumber=2&uploadId=...).
const mpHash = sha256hex(Buffer.from('part-2-bytes'));
const part = await signS3({ cfg, method: 'PUT', objectKey: key, query: { partNumber: '2', uploadId: 'ABC123' }, payloadHash: mpHash, now: fixedDate });
const partRef = refSign({
  method: 'PUT', canonicalUri: encodedUri, query: 'partNumber=2&uploadId=ABC123',
  headers: { host, 'x-amz-content-sha256': mpHash, 'x-amz-date': amzDate }, payloadHash: mpHash, region: cfg.region, amzDate, secret: cfg.secretKey,
});
expect('UploadPart-Query signS3 == Referenz', sigOf(part.headers.Authorization), partRef);
expect('UploadPart-URL trägt Query', part.url, `https://${host}${encodedUri}?partNumber=2&uploadId=ABC123`);

// CreateMultipart: ?uploads (Wert leer → "uploads=" im kanonischen Query).
const create = await signS3({ cfg, method: 'POST', objectKey: key, query: { uploads: '' }, payloadHash: EMPTY, now: fixedDate });
const createRef = refSign({ method: 'POST', canonicalUri: encodedUri, query: 'uploads=', headers: { host, 'x-amz-content-sha256': EMPTY, 'x-amz-date': amzDate }, payloadHash: EMPTY, region: cfg.region, amzDate, secret: cfg.secretKey });
expect('CreateMultipart ?uploads signS3 == Referenz', sigOf(create.headers.Authorization), createRef);

// 4) Resolver + Fähigkeiten.
const s3a = resolveStorageAdapter('custom-s3', cfg);
expect('custom-s3 → Adapter', s3a?.kind, 's3');
expect('S3 resumable + range', [s3a?.capabilities.resumableUpload, s3a?.capabilities.rangeDownload], [true, true]);

const dav = resolveStorageAdapter('webdav', { url: 'https://dav.example.com/', username: 'u', password: 'p' });
expect('webdav → Adapter', dav?.kind, 'webdav');
expect('WebDAV nicht resumable, aber range', [dav?.capabilities.resumableUpload, dav?.capabilities.rangeDownload], [false, true]);

const nc = resolveStorageAdapter('nextcloud', { url: 'https://cloud.example.com', username: 'max', password: 'p' });
expect('nextcloud → Adapter (kind nextcloud)', nc?.kind, 'nextcloud');

const gd = resolveStorageAdapter('google-drive', { accountId: 'account:abc' });
expect('google-drive → Adapter', gd?.kind, 'google-drive');

expect('sftp → null (zurückgestellt)', resolveStorageAdapter('sftp', {}), null);
expect('onedrive → null (deferred)', resolveStorageAdapter('onedrive', {}), null);
expect('unbekannt → null', resolveStorageAdapter('was-auch-immer', {}), null);

// isDirectTransferSupported (ohne native Hülle: webdav=false, s3/gdrive=true).
expect('direct: s3 unterstützt', isDirectTransferSupported('custom-s3'), true);
expect('direct: google-drive unterstützt', isDirectTransferSupported('google-drive'), true);
expect('direct: webdav nur nativ (hier false)', isDirectTransferSupported('webdav'), false);
expect('direct: sftp false', isDirectTransferSupported('sftp'), false);

// readS3Config: unvollständig wirft.
let threw = null;
try { readS3Config({ endpoint: 'https://x', bucket: 'b' }); } catch (e) { threw = e; }
expect('unvollständige S3-Config wirft', threw?.message, 'storage_adapter_s3_config_incomplete');

console.log(failed ? '\nFEHLGESCHLAGEN.' : '\nAlle Tests bestanden.');
process.exit(failed ? 1 : 0);
