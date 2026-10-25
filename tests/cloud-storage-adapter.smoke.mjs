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
//   5) Anbieter „eigener PC" (aregoland-desktop): Roundtrip Schreiben/Lesen/
//      Teil-Lesen/Löschen gegen eine gefälschte Datei-Schicht der Desktop-Hülle,
//      404 für eine fehlende Datei, ehrlicher Fehler ohne Hülle — plus die
//      Geräte-Bindung (welcher PC hält den Ordner, und wer darf sie setzen).
//   6) Der Byte-Weg zur Hülle (958e): eine Datei über der IPC-Stückgröße kommt
//      byte-genau über mehrere Stücke an — genau dort brach der alte Weg
//      (JSON-Zahlen-Array) mit „Invalid array length" ab. Und: eine ÄLTERE Hülle
//      ohne die Stück-Commands fällt sauber auf den alten Weg zurück (die
//      Web-Seite kommt per OTA früher an als ein neuer Installer).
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
// 3835h (card 10): the provider rules run in the core's cards module (card 0.134.5).
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const mod = await import('../src/app/lib/cloud-storage-adapter.ts');
const backup = await import('../src/app/lib/cloud-backup-transfer.ts');
const {
  __test, resolveStorageAdapter, isDirectTransferSupported, isClientSideProvider, readS3Config,
  desktopSlotDeviceId, isDesktopSlotForDevice, resolveDesktopSlotBinding,
  DESKTOP_SLOT_DEVICE_FIELD,
} = mod;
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

// 2d) 2941j: ein Schlüssel mit `!*'()` — SigV4 kodiert sie im Pfad (RFC 3986),
// `encodeURIComponent` ließ sie stehen. Beide Signer gleich, beide == Referenz.
{
  const oddKey = "Aregoland/Wolke/Foto (1)!*'.bin";
  const rfc = (x) => encodeURIComponent(x).replace(/[!*'()]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  const oddUri = `/${rfc(cfg.bucket)}/${oddKey.split('/').map(rfc).join('/')}`;
  const oddPut = await signS3({ cfg, method: 'PUT', objectKey: oddKey, payloadHash: bodyHash, now: fixedDate });
  const oddBackup = await backup.signS3Request(cfg, 'PUT', oddKey, bodyHash, fixedDate);
  const oddRef = refSign({ method: 'PUT', canonicalUri: oddUri, headers: { host, 'x-amz-content-sha256': bodyHash, 'x-amz-date': amzDate }, payloadHash: bodyHash, region: cfg.region, amzDate, secret: cfg.secretKey });
  expect("Schlüssel mit !*'(): signS3 == Referenz (RFC 3986)", sigOf(oddPut.headers.Authorization), oddRef);
  expect("Schlüssel mit !*'(): Backup-Signer == Referenz", sigOf(oddBackup.headers.Authorization), oddRef);
  expect("Schlüssel mit !*'(): URL trägt den kodierten Pfad", [oddPut.url, oddBackup.url], [`https://${host}${oddUri}`, `https://${host}${oddUri}`]);
}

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

// ── 5) Anbieter „eigener PC" (aregoland-desktop) ─────────────────────────────
//
// Der Speicher ist ein Ordner auf der Platte, angesprochen über die Datei-Schicht
// der Desktop-Hülle. Ohne Hülle gibt es ihn nicht — dann muss jede Operation
// sauber werfen statt still ins Leere zu laufen. Der Fake unten ersetzt die
// Rust-Seite (`desktop_write_file`/`_read_file`/`_delete_file`) durch ein
// In-Memory-Dateisystem, inklusive des echten Fehlertexts für „gibt es nicht".

const desktop = resolveStorageAdapter('aregoland-desktop', {});
expect('aregoland-desktop → Adapter', desktop?.kind, 'aregoland-desktop');
expect('PC-Wolke ohne Multipart/Range', [desktop?.capabilities.resumableUpload, desktop?.capabilities.rangeDownload], [false, false]);

// Ohne Desktop-Hülle: nicht direkt-fähig, und die Operationen werfen ehrlich.
// Maßgeblich ist `isDesktopShell()` (= Tauri UND nicht die Android-Hülle), NICHT
// `isTauri()` — die Android-Hülle läuft ebenfalls auf Tauri, hat aber keinen
// Wolke-Ordner. Die Android-Abgrenzung selbst hängt an `getShellInfo()`; ihr
// Wächter-Smoke fiel im Schnitt 2870a69d.
expect('direct: eigener PC ohne Hülle false', isDirectTransferSupported('aregoland-desktop'), false);
let noAppErr = null;
try { await desktop.putWhole('user-cloud/dev/x', new Uint8Array([1]), 'application/octet-stream'); }
catch (e) { noAppErr = e; }
expect('ohne Hülle wirft putWhole', noAppErr?.message, 'storage_adapter_desktop_app_required');
expect('ohne Hülle: Unavailable-Fehler', noAppErr?.name, 'StorageAdapterUnavailableError');

// Ab hier: Desktop-Hülle vorhanden (Fake-Datei-Schicht).
const fakeDisk = new Map();
/**
 * Die Datei-Schicht der Hülle. `modern: true` kennt die Stück-Commands (958e:
 * base64 + Stückelung); `modern: false` ist eine ÄLTERE Hülle, die nur die alten
 * Commands hat — dort muss die Web-Seite sauber zurückfallen (sie kommt per OTA
 * früher an als ein neuer Installer).
 */
function installFakeShell({ modern }) {
  globalThis.__TAURI_INTERNALS__ = {
    invoke: async (cmd, args) => {
      if (modern) {
        if (cmd === 'desktop_write_chunk') {
          const part = Buffer.from(args.dataB64, 'base64');
          const prev = args.append ? (fakeDisk.get(args.storageKey) ?? new Uint8Array(0)) : new Uint8Array(0);
          const merged = new Uint8Array(prev.length + part.length);
          merged.set(prev, 0); merged.set(part, prev.length);
          fakeDisk.set(args.storageKey, merged);
          return null;
        }
        if (cmd === 'desktop_stat_file') {
          const f = fakeDisk.get(args.storageKey);
          return f ? f.length : null;
        }
        if (cmd === 'desktop_read_chunk') {
          const f = fakeDisk.get(args.storageKey);
          if (!f) throw new Error('read: No such file or directory (os error 2)');
          return Buffer.from(f.subarray(args.offset, args.offset + args.len)).toString('base64');
        }
      } else if (cmd.endsWith('_chunk') || cmd === 'desktop_stat_file') {
        // Wortlaut wie Tauri bei einem nicht registrierten Command.
        throw new Error(`Command ${cmd} not found`);
      }
      if (cmd === 'desktop_write_file') { fakeDisk.set(args.storageKey, Uint8Array.from(args.bytes)); return null; }
      if (cmd === 'desktop_read_file') {
        const found = fakeDisk.get(args.storageKey);
        if (!found) throw new Error('read: No such file or directory (os error 2)');
        return Array.from(found);
      }
      if (cmd === 'desktop_delete_file') { fakeDisk.delete(args.storageKey); return null; }
      throw new Error(`unbekanntes Kommando ${cmd}`);
    },
  };
}
installFakeShell({ modern: true });

expect('direct: eigener PC in der Hülle true', isDirectTransferSupported('aregoland-desktop'), true);

const deskKey = 'user-cloud/AL-DEV/cfile-42';
const deskBytes = new Uint8Array([9, 8, 7, 6, 5, 4, 3, 2, 1, 0]);
await desktop.putWhole(deskKey, deskBytes, 'application/octet-stream');
expect('Bytes liegen im Ordner', Array.from(fakeDisk.get(deskKey) ?? []), Array.from(deskBytes));
expect('Voll-Lesen liefert dieselben Bytes', Array.from(await desktop.getWhole(deskKey)), Array.from(deskBytes));
expect('Teil-Lesen schneidet aus (inklusive Ende)', Array.from(await desktop.getRange(deskKey, 2, 4)), [7, 6, 5]);
// Anfang hinter dem Datei-Ende: laut abbrechen statt leer zurückgeben — ein leeres
// Stück ließe den Motor stillschweigend einen nullgefüllten Puffer ausliefern.
let rangeErr = null;
try { await desktop.getRange(deskKey, 99, 120); } catch (e) { rangeErr = e; }
expect('Teil-Lesen hinter dem Ende wirft', rangeErr?.status, 416);

await desktop.delete(deskKey);
expect('Löschen entfernt die Datei', fakeDisk.has(deskKey), false);
await desktop.delete(deskKey); // zweites Mal: idempotent, kein Fehler

let goneErr = null;
try { await desktop.getWhole(deskKey); } catch (e) { goneErr = e; }
expect('fehlende Datei → 404', goneErr?.status, 404);

// Geräte-Bindung: ein Ketten-Eintrag gehört genau einem PC. Ohne Feld
// (Altbestand) gilt er als eigener; ein fremd gebundener Eintrag gehört nicht
// diesem Gerät — sonst schriebe ein zweiter PC in seinen eigenen Ordner und die
// Dateien lägen über mehrere Platten verstreut.
expect('Bindungs-Feldname', DESKTOP_SLOT_DEVICE_FIELD, 'desktop_device_id');
expect('ohne Bindung → keine ID', desktopSlotDeviceId({}), null);
expect('Bindung wird gelesen', desktopSlotDeviceId({ desktop_device_id: 'AL-PC1' }), 'AL-PC1');
expect('ohne Bindung zählt als eigener PC', isDesktopSlotForDevice({}, 'AL-PC1'), true);
expect('eigene Bindung', isDesktopSlotForDevice({ desktop_device_id: 'AL-PC1' }, 'AL-PC1'), true);
expect('fremde Bindung', isDesktopSlotForDevice({ desktop_device_id: 'AL-PC2' }, 'AL-PC1'), false);

// Zwei verschiedene Fragen: „komme ICH gerade an den Speicher?" (Plattform) und
// „lebt der Anbieter client-seitig?" (Metadaten + Brücken-Weg). Für „eigener PC"
// und WebDAV fallen sie auseinander — sonst liefe ein Gerät ohne direkten Zugang
// beim Speichern der Datei-Zeile in den (weggefallenen) Server-Commit.
delete globalThis.__TAURI_INTERNALS__;
expect('client-seitig: eigener PC auch ohne Hülle', isClientSideProvider('aregoland-desktop'), true);
expect('client-seitig: webdav auch ohne native Hülle', isClientSideProvider('webdav'), true);
expect('client-seitig: onedrive nein', isClientSideProvider('onedrive'), false);
expect('client-seitig: unbekannt nein', isClientSideProvider('was-auch-immer'), false);
expect('Gegenprobe: direkt ist plattform-abhängig',
  [isDirectTransferSupported('aregoland-desktop'), isDirectTransferSupported('webdav')], [false, false]);

// Wer bindet? Beim Speichern gewinnt die mitgereiste Bindung, dann die schon im
// Ordner stehende, und erst zuletzt darf sich die Desktop-Hülle selbst eintragen.
// Ein Handy/Browser darf eine bestehende Bindung NIE auf sich umbiegen — sonst
// zeigte der Eintrag auf ein Gerät ohne Wolke-Ordner.
const bind = (a) => resolveDesktopSlotBinding(a);
expect('Bindung: neu auf dem PC',
  bind({ incoming: null, existing: null, myDeviceId: 'AL-PC1', isDesktopShell: true }), 'AL-PC1');
expect('Bindung: Handy bindet nicht',
  bind({ incoming: null, existing: null, myDeviceId: 'AL-HANDY', isDesktopShell: false }), null);
expect('Bindung: Handy behält die bestehende',
  bind({ incoming: null, existing: 'AL-PC1', myDeviceId: 'AL-HANDY', isDesktopShell: false }), 'AL-PC1');
expect('Bindung: zweiter PC übernimmt nicht',
  bind({ incoming: null, existing: 'AL-PC1', myDeviceId: 'AL-PC2', isDesktopShell: true }), 'AL-PC1');
expect('Bindung: mitgereiste gewinnt',
  bind({ incoming: 'AL-PC1', existing: 'AL-PC2', myDeviceId: 'AL-PC2', isDesktopShell: true }), 'AL-PC1');

// Ab hier wieder mit Hülle (der Bindungs-Block oben hat sie abgeschaltet).
installFakeShell({ modern: true });

// Mehrere Stücke: eine Datei über der IPC-Stückgröße muss byte-genau ankommen.
// Genau hier brach der alte Weg (JSON-Zahlen-Array) ab „Invalid array length".
const bigKey = 'user-cloud/AL-DEV/gross';
const big = new Uint8Array(20 * 1024 * 1024 + 12345);
for (let i = 0; i < big.length; i += 7919) big[i] = (i % 251) + 1; // dünn, aber unverwechselbar
big[0] = 42; big[big.length - 1] = 99;
await desktop.putWhole(bigKey, big, 'application/octet-stream');
const bigBack = await desktop.getWhole(bigKey);
expect('große Datei: Länge stimmt', bigBack.length, big.length);
expect('große Datei: Ränder stimmen', [bigBack[0], bigBack[big.length - 1]], [42, 99]);
let bigDiff = 0;
for (let i = 0; i < big.length; i += 1009) if (bigBack[i] !== big[i]) bigDiff++;
expect('große Datei: Inhalt unverändert', bigDiff, 0);
await desktop.delete(bigKey);

// ÄLTERE Hülle ohne die Stück-Commands: sauberer Rückfall auf den alten Weg.
installFakeShell({ modern: false });
const oldKey = 'user-cloud/AL-DEV/alte-huelle';
const small = new Uint8Array([5, 4, 3, 2, 1]);
await desktop.putWhole(oldKey, small, 'application/octet-stream');
expect('alte Hülle: Schreiben fällt zurück', Array.from(fakeDisk.get(oldKey) ?? []), Array.from(small));
expect('alte Hülle: Lesen fällt zurück', Array.from(await desktop.getWhole(oldKey)), Array.from(small));
let oldGoneErr = null;
await desktop.delete(oldKey);
try { await desktop.getWhole(oldKey); } catch (e) { oldGoneErr = e; }
expect('alte Hülle: fehlende Datei → 404', oldGoneErr?.status, 404);

delete globalThis.__TAURI_INTERNALS__;

// 7) Eigener S3-Server: Pfad-Vorsatz + http-Regel (s3-endpoint.ts), beide Signierer.
{
  const ep = await import('../src/app/lib/s3-endpoint.ts');
  const priv = ['localhost', '127.0.0.1', '127.9.9.9', '10.1.2.3', '172.16.0.1', '172.31.255.1', '192.168.1.5', '[::1]', 'fd12::1', 'fe80::1', 'nas.local',
    // 2996m: same home-network rule as WebDAV (Tailscale names, home names).
    'nas.tail1234.ts.net', 'nas.home', 'nas.fritz.box', 'nas.lan', 'nas.internal'];
  const pub = ['example.com', '172.15.0.1', '172.32.0.1', '8.8.8.8', '11.0.0.1', '192.169.0.1', '[2001:db8::1]', 'locale.com',
    // 3005g: carrier-grade NAT (also Tailscale IPs) is not home network.
    '100.101.102.103', '100.64.0.1'];
  for (const h of priv) expect(`http an ${h} erlaubt`, ep.s3EndpointProblem(`http://${h}:9000`, 'b'), null);
  for (const h of pub) expect(`http an ${h} abgelehnt`, ep.s3EndpointProblem(`http://${h}`, 'b'), 'cloud.providers.setup.s3.httpRefused');
  expect('https an öffentlicher Adresse ok', ep.s3EndpointProblem('https://example.com', 'b'), null);

  const base = { endpoint: 'https://host.example/minio', bucket: 'bkt', accessKey: 'AK', secretKey: AWS_SECRET, region: 'eu-central-1' };
  // Bestand (ohne Marke): Vorsatz wie bisher ignoriert → Pfad unverändert.
  const legacy = readS3Config(base);
  const legacySigned = await signS3({ cfg: legacy, method: 'GET', objectKey: 'a/b.bin', payloadHash: EMPTY, now: fixedDate });
  expect('Bestand ohne Marke: kein Vorsatz im Pfad', legacySigned.url, 'https://host.example/bkt/a/b.bin');
  // Mit Marke: Vorsatz im Pfad, beide Signierer gleich, Signatur gegen Referenz.
  const seen = readS3Config({ ...base, endpointPrefixSeen: true });
  const sg = await signS3({ cfg: seen, method: 'PUT', objectKey: 'a/b.bin', payloadHash: EMPTY, now: fixedDate });
  expect('mit Marke: Vorsatz im Pfad (Adapter)', sg.url, 'https://host.example/minio/bkt/a/b.bin');
  const bk = await backup.signS3Request(seen, 'PUT', 'a/b.bin', EMPTY, fixedDate);
  expect('mit Marke: Vorsatz im Pfad (Backup-Signer)', bk.url, 'https://host.example/minio/bkt/a/b.bin');
  expect('mit Marke: beide Signierer gleiche Signatur', sigOf(sg.headers.Authorization), sigOf(bk.headers.Authorization));
  const refSig = refSign({
    method: 'PUT', canonicalUri: '/minio/bkt/a/b.bin',
    headers: { host: 'host.example', 'x-amz-content-sha256': EMPTY, 'x-amz-date': amzDate },
    payloadHash: EMPTY, region: 'eu-central-1', amzDate, secret: AWS_SECRET,
  });
  expect('mit Marke: Signatur == Referenz über den Pfad mit Vorsatz', sigOf(sg.headers.Authorization), refSig);
  // Bucket in der Adresse: nicht verdoppeln.
  const dbl = readS3Config({ ...base, endpoint: 'https://host.example/bkt', endpointPrefixSeen: true });
  const dblSigned = await signS3({ cfg: dbl, method: 'GET', objectKey: 'k', payloadHash: EMPTY, now: fixedDate });
  expect('Bucket in Adresse: nicht doppelt', dblSigned.url, 'https://host.example/bkt/k');
  const info = ep.inspectS3Endpoint('https://host.example/bkt/', 'bkt');
  expect('Bucket in Adresse wird erkannt', [info.prefixIsBucket, info.detectedPrefix, info.effectivePrefix], [true, '/bkt', '']);
  const info2 = ep.inspectS3Endpoint('https://host.example/minio/', 'bkt');
  expect('Vorsatz wird erkannt', [info2.prefixIsBucket, info2.detectedPrefix, info2.effectivePrefix], [false, '/minio', '/minio']);
  // Bucket-Level (ohne Objekt) trägt den Vorsatz ebenfalls.
  const head = await signS3({ cfg: seen, method: 'HEAD', objectKey: '', payloadHash: EMPTY, now: fixedDate });
  expect('Bucket-Anfrage mit Vorsatz', head.url, 'https://host.example/minio/bkt');
}

console.log(failed ? '\nFEHLGESCHLAGEN.' : '\nAlle Tests bestanden.');
process.exit(failed ? 1 : 0);
