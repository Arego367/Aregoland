// Aufgabe 486l — Unit-Tests für den Cloud-Backup-Byte-Transfer (client-direkt).
//
// Hintergrund (Variante C, 486k): Die Backup-Pakete gehen DIREKT vom Gerät in die
// eigene Cloud des Nutzers — der Aregoland-Server stellt KEINE signierte Upload-
// Adresse aus (er kennt die Cloud-Zugangsdaten nie). Das Gerät signiert jede
// S3-Anfrage selbst (AWS Signature V4). Hier abgesichert:
//
//   • Die SigV4-Signatur stimmt mit dem offiziellen AWS-Testvektor überein
//     (GET examplebucket/test.txt aus der AWS-Doku) — über eine unabhängige
//     Referenz-Implementierung, die selbst gegen den Vektor geprüft wird.
//   • signS3Request() im Modul erzeugt für Pfad-Stil-Anfragen exakt dieselbe
//     Signatur wie die geprüfte Referenz (PUT + GET).
//   • Anbieter-Dispatch: WebDAV/SFTP werfen BackupTransferUnavailableError
//     (kein Browser-Direktweg), fehlender Zugang wirft, unvollständige
//     S3-Config wirft.
//
// Lauf:  npx tsx tests/cloud-backup-transfer.smoke.mjs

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
  else console.log(`✓ ${label}  (erwartet ${e}, war ${a})`);
};

// ── Unabhängige Referenz-SigV4 (node:crypto) ─────────────────────────────────
const sha256hex = (s) => createHash('sha256').update(s).digest('hex');
const hmac = (key, s) => createHmac('sha256', key).update(s).digest();
function refSign({ method, canonicalUri, headers, payloadHash, region, amzDate, secret }) {
  const sortedKeys = Object.keys(headers).map((k) => k.toLowerCase()).sort();
  const canonicalHeaders = sortedKeys.map((k) => `${k}:${headers[k]}\n`).join('');
  const signedHeaders = sortedKeys.join(';');
  const canonicalRequest = [method, canonicalUri, '', canonicalHeaders, signedHeaders, payloadHash].join('\n');
  const dateStamp = amzDate.slice(0, 8);
  const scope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256hex(canonicalRequest)].join('\n');
  const kDate = hmac(`AWS4${secret}`, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, 's3');
  const kSigning = hmac(kService, 'aws4_request');
  return createHmac('sha256', kSigning).update(stringToSign).digest('hex');
}

// 1) Referenz gegen offiziellen AWS-Vektor (GET examplebucket/test.txt).
const AWS_SECRET = 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY';
const EMPTY = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const awsSig = refSign({
  method: 'GET',
  canonicalUri: '/test.txt',
  headers: {
    host: 'examplebucket.s3.amazonaws.com',
    range: 'bytes=0-9',
    'x-amz-content-sha256': EMPTY,
    'x-amz-date': '20130524T000000Z',
  },
  payloadHash: EMPTY,
  region: 'us-east-1',
  amzDate: '20130524T000000Z',
  secret: AWS_SECRET,
});
expect('Referenz reproduziert AWS-Doku-Signatur', awsSig, 'f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41');

// ── Modul laden ──────────────────────────────────────────────────────────────
const mod = await import('../src/app/lib/cloud-backup-transfer.ts');
const { signS3Request, uploadBackupObject, downloadBackupObject, listBackupObjects, parseListObjectsXml,
  BackupTransferUnavailableError, BackupTransferNoAccessError,
  isBackupTransferNetworkError, BACKUP_TRANSFER_NETWORK_CODE } = mod;

const cfg = {
  endpoint: 'https://fsn1.your-objectstorage.com',
  region: 'eu-central-1',
  bucket: 'mein-backup',
  accessKey: 'AKIAIOSFODNN7EXAMPLE',
  secretKey: AWS_SECRET,
};
const fixedDate = new Date('2026-06-17T08:09:10.123Z');
const amzDate = '20260617T080910Z';
const key = 'Aregoland/Menschen/people.UEMtZGV2.bkv1';
const encodedUri = `/${encodeURIComponent(cfg.bucket)}/${key.split('/').map(encodeURIComponent).join('/')}`;

// 2) Modul-PUT-Signatur == Referenz (Body-Hash eines Beispiel-Pakets).
const body = new TextEncoder().encode('BKv1-ciphertext-bytes');
const putHash = sha256hex(Buffer.from(body));
const putSigned = await signS3Request(cfg, 'PUT', key, putHash, fixedDate);
const putAuthSig = /Signature=([0-9a-f]+)/.exec(putSigned.headers.Authorization)?.[1];
const putRef = refSign({
  method: 'PUT', canonicalUri: encodedUri,
  headers: { host: 'fsn1.your-objectstorage.com', 'x-amz-content-sha256': putHash, 'x-amz-date': amzDate },
  payloadHash: putHash, region: cfg.region, amzDate, secret: cfg.secretKey,
});
expect('Modul-PUT-Signatur == Referenz', putAuthSig, putRef);
expect('Modul-PUT-URL Pfad-Stil', putSigned.url, `https://fsn1.your-objectstorage.com${encodedUri}`);
expect('x-amz-content-sha256 gesetzt', putSigned.headers['x-amz-content-sha256'], putHash);

// 3) Modul-GET-Signatur == Referenz (Leer-Body-Hash).
const getSigned = await signS3Request(cfg, 'GET', key, EMPTY, fixedDate);
const getAuthSig = /Signature=([0-9a-f]+)/.exec(getSigned.headers.Authorization)?.[1];
const getRef = refSign({
  method: 'GET', canonicalUri: encodedUri,
  headers: { host: 'fsn1.your-objectstorage.com', 'x-amz-content-sha256': EMPTY, 'x-amz-date': amzDate },
  payloadHash: EMPTY, region: cfg.region, amzDate, secret: cfg.secretKey,
});
expect('Modul-GET-Signatur == Referenz', getAuthSig, getRef);

// 4) Anbieter-Dispatch.
let threw = null;
try { await uploadBackupObject(key, new Blob([body]), { provider: 'webdav', config: { url: 'https://x', username: 'u', password: 'p' } }); }
catch (e) { threw = e; }
expect('WebDAV → BackupTransferUnavailableError', threw instanceof BackupTransferUnavailableError, true);

threw = null;
try { await uploadBackupObject(key, new Blob([body]), { provider: 'sftp', config: { host: 'h', username: 'u', password: 'p' } }); }
catch (e) { threw = e; }
expect('SFTP → BackupTransferUnavailableError', threw instanceof BackupTransferUnavailableError, true);

threw = null;
store.clear(); // kein lokaler Zugang hinterlegt
try { await downloadBackupObject(key); }
catch (e) { threw = e; }
expect('kein Zugang → BackupTransferNoAccessError', threw instanceof BackupTransferNoAccessError, true);

threw = null;
try { await uploadBackupObject(key, new Blob([body]), { provider: 'custom-s3', config: { endpoint: 'https://x', bucket: 'b' } }); }
catch (e) { threw = e; }
expect('unvollständige S3-Config wirft', threw?.message, 'backup_transfer_s3_config_incomplete');

// 5) CORS/Netz-Erkennung (486r): ein abgelehnter fetch (z.B. fehlende CORS-Freigabe
// am Bucket) wirft „Failed to fetch" — der Transfer muss daraus einen klar als
// Netz-/CORS markierten Fehler machen, den die UI erkennt (statt still zu scheitern).
expect('isBackupTransferNetworkError erkennt Code', isBackupTransferNetworkError(`${BACKUP_TRANSFER_NETWORK_CODE}: Failed to fetch`), true);
expect('isBackupTransferNetworkError ignoriert HTTP-Fehler', isBackupTransferNetworkError('backup_transfer_s3_put_403: ...'), false);

const realFetch = globalThis.fetch;
globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
threw = null;
try {
  await uploadBackupObject(key, new Blob([body]), { provider: 'custom-s3', config: cfg });
} catch (e) { threw = e; }
globalThis.fetch = realFetch;
expect('fetch-Abbruch → als Netz/CORS markiert', isBackupTransferNetworkError(threw), true);

// 6) ListObjectsV2-XML-Parsen (486t — Discovery ohne Server-Index).
const xmlPage1 = `<?xml version="1.0"?><ListBucketResult>
  <Contents><Key>Aregoland/Menschen/people.ZGV2QQ.bkv1</Key><LastModified>2026-06-17T08:00:00.000Z</LastModified><Size>123</Size></Contents>
  <Contents><Key>Aregoland/Backups/account.ZGV2QQ.bkv1</Key><LastModified>2026-06-17T08:00:01.000Z</LastModified><Size>45</Size></Contents>
  <IsTruncated>true</IsTruncated><NextContinuationToken>TOK&amp;2</NextContinuationToken>
</ListBucketResult>`;
const parsed1 = parseListObjectsXml(xmlPage1);
expect('parse: zwei Objekte', parsed1.objects.length, 2);
expect('parse: erster Key', parsed1.objects[0].storageKey, 'Aregoland/Menschen/people.ZGV2QQ.bkv1');
expect('parse: Größe', parsed1.objects[0].sizeBytes, 123);
expect('parse: Folgetoken (Entity dekodiert)', parsed1.nextToken, 'TOK&2');

const xmlPage2 = `<ListBucketResult>
  <Contents><Key>Aregoland/Chats/chats.ZGV2QQ.bkv1</Key><LastModified>2026-06-17T08:00:02.000Z</LastModified><Size>9</Size></Contents>
  <IsTruncated>false</IsTruncated>
</ListBucketResult>`;
expect('parse: kein Folgetoken bei IsTruncated=false', parseListObjectsXml(xmlPage2).nextToken, null);

// 7) listBackupObjects: SigV4-Query + Paginierung über zwei Seiten (fetch gemockt).
let pageCalls = 0;
const realFetch2 = globalThis.fetch;
globalThis.fetch = async (url) => {
  ok2('list-URL trägt list-type=2 + prefix', url.includes('list-type=2') && url.includes('prefix='));
  pageCalls += 1;
  const xml = pageCalls === 1 ? xmlPage1 : xmlPage2;
  return { ok: true, status: 200, text: async () => xml };
};
function ok2(label, cond) { if (!cond) { console.log(`✗ ${label}`); failed = true; } }
const listed = await listBackupObjects('Aregoland/', { provider: 'custom-s3', config: cfg });
globalThis.fetch = realFetch2;
expect('listBackupObjects paginiert (2 Seiten → 3 Objekte)', listed.length, 3);
expect('listBackupObjects letzter Key (Seite 2)', listed[2].storageKey, 'Aregoland/Chats/chats.ZGV2QQ.bkv1');

console.log(failed ? '\nFEHLGESCHLAGEN.' : '\nAlle Tests bestanden.');
process.exit(failed ? 1 : 0);
